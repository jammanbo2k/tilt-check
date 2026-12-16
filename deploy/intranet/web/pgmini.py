"""
pgmini — 외부 패키지 없이 PostgreSQL에 붙는 최소 클라이언트 (표준 라이브러리만 사용)

폐쇄망 빌드에서 pip 설치가 막혀도 동작하도록 TILT CHECK 동기화 서버에 내장한다.
지원 범위:
  - 프로토콜 3.0, SSL(prefer/require/disable), 인증: SCRAM-SHA-256 / MD5 / 평문
  - 확장 쿼리(Parse/Bind/Execute)로 매개변수($1, $2 …)를 안전하게 전달 (텍스트 형식)
  - 단순 쿼리(여러 문장, 스키마 생성용)
결과 값은 형식 OID에 따라 int / float / bool / bytes / str(그 밖: json·text·timestamp 등)로 돌려준다.
"""
import base64
import hashlib
import hmac
import os
import socket
import ssl
import struct


class PgError(Exception):
    def __init__(self, fields):
        self.fields = fields
        super().__init__(f"{fields.get('S', 'ERROR')} {fields.get('C', '')}: {fields.get('M', '')}")

    @property
    def code(self):
        return self.fields.get('C')


_INT_OIDS = {20, 21, 23, 26}
_FLOAT_OIDS = {700, 701, 1700}


def _convert(oid, raw):
    if raw is None:
        return None
    s = raw.decode('utf-8') if oid != 17 else None
    if oid in _INT_OIDS:
        return int(s)
    if oid in _FLOAT_OIDS:
        return float(s)
    if oid == 16:
        return s == 't'
    if oid == 17:  # bytea (hex 출력)
        t = raw.decode('ascii')
        return bytes.fromhex(t[2:]) if t.startswith('\\x') else t.encode()
    return s


def _param(v):
    if v is None:
        return None
    if isinstance(v, bool):
        return b't' if v else b'f'
    if isinstance(v, (bytes, bytearray, memoryview)):
        return ('\\x' + bytes(v).hex()).encode('ascii')
    return str(v).encode('utf-8')


class Connection:
    def __init__(self, host, port=5432, user='postgres', password='', database=None,
                 sslmode='prefer', connect_timeout=10, application_name='tilt-check'):
        self.params = {}
        self._buf = b''
        self._sock = socket.create_connection((host, int(port)), timeout=connect_timeout)
        self._sock.setsockopt(socket.IPPROTO_TCP, socket.TCP_NODELAY, 1)
        if sslmode != 'disable':
            self._sock.sendall(struct.pack('!ii', 8, 80877103))
            ans = self._recv_exact(1)
            if ans == b'S':
                ctx = ssl.create_default_context()
                if sslmode in ('prefer', 'require'):
                    ctx.check_hostname = False
                    ctx.verify_mode = ssl.CERT_NONE
                self._sock = ctx.wrap_socket(self._sock, server_hostname=host)
            elif sslmode in ('require', 'verify-ca', 'verify-full'):
                raise PgError({'M': '서버가 SSL을 지원하지 않습니다 (sslmode=%s)' % sslmode})
        self._sock.settimeout(60)
        body = b''
        for k, v in (('user', user), ('database', database or user), ('application_name', application_name),
                     ('client_encoding', 'UTF8')):
            body += k.encode() + b'\0' + str(v).encode() + b'\0'
        body += b'\0'
        self._sock.sendall(struct.pack('!ii', 8 + len(body), 196608) + body)
        self._auth(user, password)
        self._wait_ready()

    # ── 저수준 입출력 ──
    def _recv_exact(self, n):
        while len(self._buf) < n:
            chunk = self._sock.recv(65536)
            if not chunk:
                raise ConnectionError('PostgreSQL 연결이 끊겼습니다')
            self._buf += chunk
        out, self._buf = self._buf[:n], self._buf[n:]
        return out

    def _read_msg(self):
        head = self._recv_exact(5)
        t, ln = head[:1], struct.unpack('!i', head[1:])[0]
        return t, self._recv_exact(ln - 4)

    def _send(self, t, body=b''):
        self._sock.sendall(t + struct.pack('!i', len(body) + 4) + body)

    @staticmethod
    def _error_fields(body):
        f = {}
        for part in body.split(b'\0'):
            if part:
                f[chr(part[0])] = part[1:].decode('utf-8', 'replace')
        return f

    # ── 인증 ──
    def _auth(self, user, password):
        while True:
            t, body = self._read_msg()
            if t == b'E':
                raise PgError(self._error_fields(body))
            if t != b'R':
                raise PgError({'M': '예상하지 못한 인증 응답 %r' % t})
            code = struct.unpack('!i', body[:4])[0]
            if code == 0:
                return
            if code == 3:
                self._send(b'p', password.encode() + b'\0')
            elif code == 5:
                salt = body[4:8]
                inner = hashlib.md5(password.encode() + user.encode()).hexdigest().encode()
                self._send(b'p', b'md5' + hashlib.md5(inner + salt).hexdigest().encode() + b'\0')
            elif code == 10:
                mechs = [m for m in body[4:].split(b'\0') if m]
                if b'SCRAM-SHA-256' not in mechs:
                    raise PgError({'M': '지원하지 않는 SASL 방식: %r' % mechs})
                self._scram(password)
            else:
                raise PgError({'M': '지원하지 않는 인증 방식 코드 %d' % code})

    def _scram(self, password):
        nonce = base64.b64encode(os.urandom(18)).decode()
        first_bare = 'n=,r=' + nonce
        first = ('n,,' + first_bare).encode()
        self._send(b'p', b'SCRAM-SHA-256\0' + struct.pack('!i', len(first)) + first)
        t, body = self._read_msg()
        if t == b'E':
            raise PgError(self._error_fields(body))
        server_first = body[4:].decode()
        attrs = dict(kv.split('=', 1) for kv in server_first.split(','))
        if not attrs['r'].startswith(nonce):
            raise PgError({'M': 'SCRAM nonce 불일치'})
        salt = base64.b64decode(attrs['s'])
        iters = int(attrs['i'])
        salted = hashlib.pbkdf2_hmac('sha256', password.encode('utf-8'), salt, iters)
        client_key = hmac.new(salted, b'Client Key', hashlib.sha256).digest()
        stored_key = hashlib.sha256(client_key).digest()
        final_wo_proof = 'c=biws,r=' + attrs['r']
        auth_msg = ','.join((first_bare, server_first, final_wo_proof)).encode()
        sig = hmac.new(stored_key, auth_msg, hashlib.sha256).digest()
        proof = bytes(a ^ b for a, b in zip(client_key, sig))
        server_key = hmac.new(salted, b'Server Key', hashlib.sha256).digest()
        self._expect_server_sig = hmac.new(server_key, auth_msg, hashlib.sha256).digest()
        self._send(b'p', (final_wo_proof + ',p=' + base64.b64encode(proof).decode()).encode())
        t, body = self._read_msg()
        if t == b'E':
            raise PgError(self._error_fields(body))
        code = struct.unpack('!i', body[:4])[0]
        if code != 12:
            raise PgError({'M': 'SCRAM 최종 응답 없음'})
        v = dict(kv.split('=', 1) for kv in body[4:].decode().split(','))
        if base64.b64decode(v.get('v', '')) != self._expect_server_sig:
            raise PgError({'M': 'SCRAM 서버 서명 불일치'})

    def _wait_ready(self):
        err = None
        while True:
            t, body = self._read_msg()
            if t == b'S':
                k, v, _ = body.split(b'\0', 2)
                self.params[k.decode()] = v.decode()
            elif t == b'E':
                err = PgError(self._error_fields(body))
            elif t == b'Z':
                if err:
                    raise err
                return
            # K(BackendKeyData), N(Notice) 등은 무시

    # ── 질의 ──
    def execute(self, sql, params=()):
        """매개변수 질의 1건. 반환: (행 목록, 열 이름 목록, 명령 태그)"""
        enc = [_param(p) for p in params]
        parse = b'\0' + sql.encode('utf-8') + b'\0' + struct.pack('!h', 0)
        bind = b'\0\0' + struct.pack('!h', 0) + struct.pack('!h', len(enc))
        for p in enc:
            bind += struct.pack('!i', -1) if p is None else struct.pack('!i', len(p)) + p
        bind += struct.pack('!h', 0)
        msg = (b'P' + struct.pack('!i', len(parse) + 4) + parse
               + b'B' + struct.pack('!i', len(bind) + 4) + bind
               + b'D' + struct.pack('!i', 6) + b'P\0'
               + b'E' + struct.pack('!i', 9) + b'\0' + struct.pack('!i', 0)
               + b'S' + struct.pack('!i', 4))
        self._sock.sendall(msg)
        return self._collect()

    def simple(self, sql):
        """여러 문장 단순 질의 (스키마 생성 등)"""
        self._send(b'Q', sql.encode('utf-8') + b'\0')
        return self._collect()

    def _collect(self):
        rows, cols, oids, tag, err = [], [], [], None, None
        while True:
            t, body = self._read_msg()
            if t == b'T':
                n = struct.unpack('!h', body[:2])[0]
                pos = 2
                cols, oids = [], []
                for _ in range(n):
                    end = body.index(b'\0', pos)
                    cols.append(body[pos:end].decode())
                    pos = end + 1
                    oids.append(struct.unpack('!i', body[pos + 6:pos + 10])[0])
                    pos += 18
            elif t == b'D':
                n = struct.unpack('!h', body[:2])[0]
                pos, row = 2, []
                for i in range(n):
                    ln = struct.unpack('!i', body[pos:pos + 4])[0]
                    pos += 4
                    if ln < 0:
                        row.append(None)
                    else:
                        row.append(_convert(oids[i] if i < len(oids) else 25, body[pos:pos + ln]))
                        pos += ln
                rows.append(tuple(row))
            elif t == b'C':
                tag = body.rstrip(b'\0').decode()
            elif t == b'E':
                err = PgError(self._error_fields(body))
            elif t == b'Z':
                if err:
                    raise err
                return rows, cols, tag
            # 1,2,3(Parse/Bind/Close 완료), n(NoData), N(Notice), S, I(빈 질의) 무시

    def close(self):
        try:
            self._send(b'X')
        except OSError:
            pass
        try:
            self._sock.close()
        except OSError:
            pass


def connect_from_env(env=os.environ):
    """DATABASE_URL(postgresql://user:pass@host:port/db?sslmode=…) 또는 PGHOST/PGPORT/PGDATABASE/PGUSER/PGPASSWORD/PGSSLMODE"""
    from urllib.parse import urlparse, unquote, parse_qs
    url = env.get('DATABASE_URL', '').strip()
    if url:
        u = urlparse(url)
        q = parse_qs(u.query)
        return dict(host=u.hostname, port=u.port or 5432, user=unquote(u.username or ''),
                    password=unquote(u.password or ''), database=(u.path or '/')[1:] or None,
                    sslmode=q.get('sslmode', ['prefer'])[0])
    if env.get('PGHOST'):
        return dict(host=env['PGHOST'], port=int(env.get('PGPORT', '5432')), user=env.get('PGUSER', 'postgres'),
                    password=env.get('PGPASSWORD', ''), database=env.get('PGDATABASE') or None,
                    sslmode=env.get('PGSSLMODE', 'prefer'))
    return None
