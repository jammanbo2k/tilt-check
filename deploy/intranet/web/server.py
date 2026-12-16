"""
TILT CHECK 사내 서버 — 앱 화면(정적 파일) + 동기화 API (표준 라이브러리만 사용)

  GET  /                       앱 (site/ 폴더)
  GET  /healthz                상태 확인 (DB 연결 여부 포함)
  GET  /api/v1/config          앱이 시작할 때 읽는 서버 설정 (동기화 자동 연결)
  POST /api/v1/sync/push       휴대폰 → 서버 (멱등, updatedAt 최신 우선)
  GET  /api/v1/sync/pull       서버 → 휴대폰 (커서 이후 변경분)
  PUT  /api/v1/blobs/{id}      측정 사진 업로드
  GET  /api/v1/blobs/{id}      측정 사진 보기 (사무실 확인용)

환경 변수
  PORT (기본 8080), SITE_DIR (기본 ./site)
  DATABASE_URL  또는  PGHOST / PGPORT / PGDATABASE / PGUSER / PGPASSWORD / PGSSLMODE
  SYNC_TOKEN    (선택) 설정하면 동기화 요청에 Bearer 토큰을 요구
DB 설정이 없으면 앱 화면만 제공하고 동기화 API는 503으로 응답한다.
config/db.env(KEY=VALUE 줄)가 있으면 환경 변수 대신 읽는다 (values.yaml에 환경 변수를 넣을 수 없을 때의 대안).
"""
import json
import os
import re
import sys
import threading
import time
import traceback
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlparse, parse_qs, unquote

import pgmini

HERE = os.path.dirname(os.path.abspath(__file__))
ENTITIES = {'hull', 'block', 'piece', 'measurement', 'calibration', 'device', 'attachment'}
MAX_JSON = 8 * 1024 * 1024
MAX_BLOB = 15 * 1024 * 1024
PULL_LIMIT = 1000
ID_RE = re.compile(r'^[A-Za-z0-9._:-]{1,80}$')
MIME = {
    '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
    '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.svg': 'image/svg+xml',
    '.png': 'image/png', '.jpg': 'image/jpeg', '.ico': 'image/x-icon', '.map': 'application/json',
    '.txt': 'text/plain; charset=utf-8',
}


def load_env_file():
    p = os.path.join(HERE, 'config', 'db.env')
    if not os.path.exists(p):
        return
    for line in open(p, encoding='utf-8'):
        line = line.strip()
        if line and not line.startswith('#') and '=' in line:
            k, v = line.split('=', 1)
            os.environ.setdefault(k.strip(), v.strip().strip('"').strip("'"))


load_env_file()
PORT = int(os.environ.get('PORT', '8080'))
SITE_DIR = os.path.abspath(os.environ.get('SITE_DIR', os.path.join(HERE, 'site')))
SYNC_TOKEN = os.environ.get('SYNC_TOKEN', '').strip()
DB_CONF = pgmini.connect_from_env()

SCHEMA = """
CREATE SEQUENCE IF NOT EXISTS tc_seq;
CREATE TABLE IF NOT EXISTS tc_items (
  entity      text   NOT NULL,
  id          text   NOT NULL,
  payload     jsonb  NOT NULL,
  updated_at  bigint NOT NULL,
  device_id   text,
  seq         bigint NOT NULL,
  received_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (entity, id)
);
CREATE INDEX IF NOT EXISTS tc_items_seq ON tc_items (seq);
CREATE TABLE IF NOT EXISTS tc_blobs (
  id           text PRIMARY KEY,
  content_type text,
  size         integer,
  data         bytea NOT NULL,
  received_at  timestamptz NOT NULL DEFAULT now()
);
-- 사무실 조회용 뷰: 측정 1건 = 1행 (호선·블록·PIECE·타입·판정·수정량, 시각은 한국 시간)
DROP VIEW IF EXISTS tc_measurements;
CREATE VIEW tc_measurements AS
SELECT
  m.id                                                   AS measurement_id,
  (to_timestamp((m.payload->>'createdAt')::bigint / 1000.0) AT TIME ZONE 'Asia/Seoul') AS measured_at_kst,
  h.payload->>'hullNo'                                   AS hull_no,
  b.payload->>'blockNo'                                  AS block_no,
  p.payload->>'pieceNo'                                  AS piece_no,
  CASE p.payload->>'role' WHEN 'REFERENCE' THEN '기준' ELSE '대상' END AS role,
  CASE p.payload->>'bracketType' WHEN 'TB' THEN 'T.BKT.' WHEN 'SB' THEN 'S.BKT.' END AS bracket_type,
  m.payload->>'kind'                                     AS kind,
  CASE WHEN m.payload->'result' IS NULL THEN NULL
       WHEN (m.payload->'result'->>'undetermined')::boolean THEN '판정 불가'
       WHEN (m.payload->'result'->>'pass')::boolean THEN '합격' ELSE '수정 필요' END AS verdict,
  round((m.payload->'result'->>'thetaDeg')::numeric, 2)     AS theta_deg,
  (m.payload->'result'->>'tolAngleDeg')::numeric         AS tol_deg,
  round((m.payload->'result'->>'cRootDeg')::numeric, 2)     AS front_back_deg,
  round((m.payload->'result'->>'cTwistDeg')::numeric, 2)    AS left_right_deg,
  round((m.payload->'result'->>'plateTopMm')::numeric, 1)   AS front_back_mm,
  round((m.payload->'result'->>'twistShiftMm')::numeric, 1) AS left_right_mm,
  m.payload->>'inspector'                                AS inspector,
  m.payload->'qualityFlags'                              AS quality_flags,
  m.payload->>'deviceId'                                 AS device_id,
  m.received_at
FROM tc_items m
LEFT JOIN tc_items p ON p.entity = 'piece' AND p.id = m.payload->>'pieceId'
LEFT JOIN tc_items b ON b.entity = 'block' AND b.id = p.payload->>'blockId'
LEFT JOIN tc_items h ON h.entity = 'hull'  AND h.id = b.payload->>'hullId'
WHERE m.entity = 'measurement';
"""


class Db:
    """연결 1개를 잠금으로 직렬화 (현장 휴대폰 수십 대 규모에 충분, seq 순서 보장)"""

    def __init__(self, conf):
        self.conf = conf
        self.lock = threading.Lock()
        self.conn = None
        self.ready = False
        self.last_error = ''

    def _connect(self):
        if self.conn is None:
            self.conn = pgmini.Connection(**self.conf)
            if not self.ready:
                self.conn.simple(SCHEMA)
                self.ready = True

    def run(self, fn):
        with self.lock:
            for attempt in (1, 2):
                try:
                    self._connect()
                    out = fn(self.conn)
                    self.last_error = ''
                    return out
                except (OSError, ConnectionError) as e:
                    self.last_error = str(e)
                    try:
                        if self.conn:
                            self.conn.close()
                    finally:
                        self.conn = None
                    if attempt == 2:
                        raise
                except pgmini.PgError as e:
                    self.last_error = str(e)
                    try:
                        self.conn.simple('ROLLBACK')
                    except Exception:
                        self.conn = None
                    raise


DB = Db(DB_CONF) if DB_CONF else None


def push_items(conn, device_id, items):
    accepted, rejected = [], []
    conn.simple('BEGIN')
    try:
        for it in items:
            iid = str(it.get('id', ''))
            ent = it.get('entity')
            upd = it.get('updatedAt')
            if ent not in ENTITIES or not ID_RE.match(iid) or not isinstance(upd, (int, float)):
                rejected.append({'id': iid, 'reason': '형식 오류'})
                continue
            payload = it.get('payload')
            if ent == 'attachment' and isinstance(payload, dict):
                payload = {k: v for k, v in payload.items() if k != 'blob'}
            conn.execute(
                """INSERT INTO tc_items (entity, id, payload, updated_at, device_id, seq)
                   VALUES ($1, $2, $3::jsonb, $4, $5, nextval('tc_seq'))
                   ON CONFLICT (entity, id) DO UPDATE
                     SET payload = EXCLUDED.payload, updated_at = EXCLUDED.updated_at,
                         device_id = EXCLUDED.device_id, seq = EXCLUDED.seq, received_at = now()
                   WHERE tc_items.updated_at < EXCLUDED.updated_at""",
                (ent, iid, json.dumps(payload, ensure_ascii=False), int(upd), device_id))
            accepted.append(iid)  # 더 오래된 값이면 무시하지만 받은 것으로 처리 (멱등)
        conn.simple('COMMIT')
    except Exception:
        conn.simple('ROLLBACK')
        raise
    return {'accepted': accepted, 'rejected': rejected}


def pull_items(conn, since):
    try:
        cur = int(since or 0)
    except ValueError:
        cur = 0
    rows, _, _ = conn.execute(
        """SELECT entity, id, payload::text, updated_at, seq FROM tc_items
           WHERE seq > $1 AND entity <> 'attachment' ORDER BY seq LIMIT $2""", (cur, PULL_LIMIT))
    items = [{'entity': r[0], 'id': r[1], 'op': 'upsert', 'payload': json.loads(r[2]), 'updatedAt': r[3]} for r in rows]
    nxt = rows[-1][4] if rows else cur
    if not rows:
        r2, _, _ = conn.execute("SELECT coalesce(max(seq), 0) FROM tc_items")
        nxt = r2[0][0] if r2 else cur  # 변경분이 없으면 서버 최신 seq (DB를 새로 만든 경우에도 따라잡음)
    return {'items': items, 'nextCursor': str(nxt)}


class Handler(BaseHTTPRequestHandler):
    server_version = 'TiltCheck/1.0'
    protocol_version = 'HTTP/1.1'

    def log_message(self, fmt, *args):
        sys.stderr.write('%s %s\n' % (time.strftime('%Y-%m-%d %H:%M:%S'), fmt % args))

    # ── 응답 도우미 ──
    def _send(self, code, body=b'', ctype='application/json; charset=utf-8', extra=None, head=False):
        self.send_response(code)
        self.send_header('Content-Type', ctype)
        self.send_header('Content-Length', str(len(body)))
        self.send_header('X-Content-Type-Options', 'nosniff')
        self.send_header('Referrer-Policy', 'no-referrer')
        for k, v in (extra or {}).items():
            self.send_header(k, v)
        self.end_headers()
        if not head and body:
            self.wfile.write(body)

    def _json(self, code, obj):
        self._send(code, json.dumps(obj, ensure_ascii=False).encode('utf-8'), extra={'Cache-Control': 'no-store'})

    def _body(self, limit):
        n = int(self.headers.get('Content-Length') or 0)
        if n > limit:
            raise ValueError('요청이 너무 큽니다')
        return self.rfile.read(n) if n else b''

    def _authorized(self):
        if not SYNC_TOKEN:
            return True
        return self.headers.get('Authorization', '') == 'Bearer ' + SYNC_TOKEN

    # ── 라우팅 ──
    def do_HEAD(self):
        self.do_GET(head=True)

    def do_GET(self, head=False):
        path = urlparse(self.path).path
        if path == '/healthz':
            return self._json(200, {'ok': True, 'db': bool(DB), 'dbError': DB.last_error if DB else ''})
        if path == '/api/v1/config':
            return self._json(200, {'sync': bool(DB), 'syncUrl': 'same-origin' if DB else '',
                                    'tokenRequired': bool(SYNC_TOKEN)})
        if path == '/api/v1/sync/pull':
            return self._api(lambda: DB.run(lambda c: pull_items(c, parse_qs(urlparse(self.path).query).get('since', [''])[0])))
        m = re.match(r'^/api/v1/blobs/([^/]+)$', path)
        if m:
            return self._blob_get(unquote(m.group(1)), head)
        if path.startswith('/api/'):
            return self._json(404, {'error': 'not found'})
        return self._static(path, head)

    def do_POST(self):
        path = urlparse(self.path).path
        if path == '/api/v1/sync/push':
            def work():
                data = json.loads(self._body(MAX_JSON) or b'{}')
                items = data.get('items') or []
                if not isinstance(items, list) or len(items) > 100:
                    raise ValueError('items는 100건 이하 배열이어야 합니다')
                dev = str(data.get('deviceId', ''))[:80]
                return DB.run(lambda c: push_items(c, dev, items))
            return self._api(work)
        return self._json(404, {'error': 'not found'})

    def do_PUT(self):
        m = re.match(r'^/api/v1/blobs/([^/]+)$', urlparse(self.path).path)
        if not m:
            return self._json(404, {'error': 'not found'})
        bid = unquote(m.group(1))

        def work():
            if not ID_RE.match(bid):
                raise ValueError('id 형식 오류')
            data = self._body(MAX_BLOB)
            ctype = (self.headers.get('Content-Type') or 'application/octet-stream')[:100]
            DB.run(lambda c: c.execute(
                """INSERT INTO tc_blobs (id, content_type, size, data) VALUES ($1, $2, $3, $4)
                   ON CONFLICT (id) DO UPDATE SET content_type = EXCLUDED.content_type, size = EXCLUDED.size,
                   data = EXCLUDED.data, received_at = now()""", (bid, ctype, len(data), data)))
            return {'ok': True}
        return self._api(work)

    def _api(self, work):
        if not DB:
            return self._json(503, {'error': '동기화 서버의 DB가 설정되지 않았습니다'})
        if not self._authorized():
            return self._json(401, {'error': '인증 실패'})
        try:
            return self._json(200, work())
        except ValueError as e:
            return self._json(400, {'error': str(e)})
        except Exception as e:
            traceback.print_exc()
            return self._json(500, {'error': '서버 오류: %s' % e})

    def _blob_get(self, bid, head):
        if not DB:
            return self._json(503, {'error': 'DB 미설정'})
        if not self._authorized():
            return self._json(401, {'error': '인증 실패'})
        try:
            rows, _, _ = DB.run(lambda c: c.execute('SELECT content_type, data FROM tc_blobs WHERE id = $1', (bid,)))
        except Exception as e:
            return self._json(500, {'error': str(e)})
        if not rows:
            return self._json(404, {'error': 'not found'})
        return self._send(200, rows[0][1], rows[0][0] or 'application/octet-stream', {'Cache-Control': 'private, max-age=86400'}, head)

    def _static(self, path, head):
        rel = unquote(path).lstrip('/') or 'index.html'
        full = os.path.abspath(os.path.join(SITE_DIR, rel))
        if not (full == SITE_DIR or full.startswith(SITE_DIR + os.sep)) or not os.path.isfile(full):
            return self._send(404, '없는 주소입니다'.encode('utf-8'), 'text/plain; charset=utf-8', head=head)
        with open(full, 'rb') as f:
            body = f.read()
        ext = os.path.splitext(full)[1].lower()
        # 앱 파일 이름에 버전이 없으므로 매번 서버에 확인 (오프라인 캐시는 서비스워커가 담당)
        extra = {'Cache-Control': 'no-cache'}
        if rel == 'sw.js':
            extra['Service-Worker-Allowed'] = '/'
        return self._send(200, body, MIME.get(ext, 'application/octet-stream'), extra, head)


def main():
    if DB:
        try:
            DB.run(lambda c: c.execute('SELECT 1'))
            print('DB 연결됨: %s:%s/%s' % (DB_CONF['host'], DB_CONF['port'], DB_CONF.get('database')), flush=True)
        except Exception as e:
            print('DB 연결 실패 (요청 때 다시 시도): %s' % e, flush=True)
    else:
        print('DB 설정 없음: 앱 화면만 제공, 동기화 API는 503', flush=True)
    srv = ThreadingHTTPServer(('0.0.0.0', PORT), Handler)
    srv.daemon_threads = True
    print('TILT CHECK 서버 시작: 포트 %d, 앱 폴더 %s' % (PORT, SITE_DIR), flush=True)
    srv.serve_forever()


if __name__ == '__main__':
    main()
