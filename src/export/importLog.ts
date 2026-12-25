/**
 * 내보낸 엑셀·CSV(원본 로그 또는 「측정 결과」 시트)에서 기록 되살리기 (v1.10.2, §25)
 *
 * 휴대폰 저장 공간이 지워졌을 때, 예전에 내보낸 파일에 남은 값으로 호선·블록·PIECE·측정을 다시 만든다.
 * 센서 원자료(방향 벡터·측정점)는 파일에 없으므로 가져온 측정은 `imported`로 표시하고
 *  - 기록·내보내기에만 쓰며, 새 측정의 기준으로는 쓰지 않는다 (latestRef에서 제외)
 *  - 재계산·수정 가이드(3D)를 만들지 않는다
 * 같은 파일을 다시 가져와도 늘어나지 않는다 (측정 ID, 없으면 키+일시로 만든 ID).
 */
import JSZip from 'jszip';
import { Hull, Block, Piece, Measurement, Device, KIND_LABEL, CODE_LABEL, QUALITY_FLAG_LABEL, BracketType, MeasurementKind } from '../db/types';
import type { StoredResult } from '../db/types';
import { pieceKey } from '../db/pieceName';

export type Cell = string | number | null;
export type Row = Record<string, Cell>;
const REQUIRED = ['호선', '블록', 'PIECE', '측정 일시'];

// ── 파일 읽기 ──
const xmlDec = (s: string) => s.replace(/&(#x?[0-9a-fA-F]+|amp|lt|gt|quot|apos);/g, (_, e: string) =>
  e === 'amp' ? '&' : e === 'lt' ? '<' : e === 'gt' ? '>' : e === 'quot' ? '"' : e === 'apos' ? "'"
    : String.fromCodePoint(e[1] === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10)));
const textOf = (xml: string) => [...xml.matchAll(/<t\b[^>]*>([\s\S]*?)<\/t>/g)].map((m) => xmlDec(m[1])).join('');
const colIdx = (ref: string) => { let n = 0; for (const ch of ref.replace(/\d+$/, '')) n = n * 26 + (ch.charCodeAt(0) - 64); return n - 1; };

/** XLSX 시트들을 2차원 표로 (공유 문자열·인라인 문자열·숫자) */
export async function readXlsxSheets(buf: ArrayBuffer | Uint8Array): Promise<{ name: string; rows: Cell[][] }[]> {
  const zip = await JSZip.loadAsync(buf);
  const wb = await zip.file('xl/workbook.xml')?.async('string');
  if (!wb) throw new Error('엑셀 파일이 아닙니다.');
  const rels = (await zip.file('xl/_rels/workbook.xml.rels')?.async('string')) ?? '';
  const attr = (tag: string, k: string) => new RegExp(`\\s${k}="([^"]*)"`).exec(tag)?.[1];
  const relMap = new Map([...rels.matchAll(/<Relationship\b[^>]*>/g)].map((m) => [attr(m[0], 'Id'), attr(m[0], 'Target')]));
  const sst = ((await zip.file('xl/sharedStrings.xml')?.async('string')) ?? '');
  const shared = [...sst.matchAll(/<si\b[^>]*>([\s\S]*?)<\/si>/g)].map((m) => textOf(m[1]));
  const out: { name: string; rows: Cell[][] }[] = [];
  for (const sm of wb.matchAll(/<sheet\b[^>]*>/g)) {
    const m = [sm[0], attr(sm[0], 'name') ?? '', attr(sm[0], 'r:id') ?? ''];
    const target = relMap.get(m[2]);
    if (!target) continue;
    const path = target.startsWith('/') ? target.slice(1) : `xl/${target.replace(/^\.\//, '')}`;
    const xml = await zip.file(path)?.async('string');
    if (!xml) continue;
    const rows: Cell[][] = [];
    for (const rm of xml.matchAll(/<row\b([^>]*?)(?:\/>|>([\s\S]*?)<\/row>)/g)) {
      const rAttr = /\br="(\d+)"/.exec(rm[1]);
      const ri = rAttr ? +rAttr[1] - 1 : rows.length;
      const row: Cell[] = [];
      for (const cm of (rm[2] ?? '').matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
        const attrs = cm[1], body = cm[2] ?? '';
        const ref = /\br="([A-Z]+\d+)"/.exec(attrs)?.[1];
        const ci = ref ? colIdx(ref) : row.length;
        const t = /\bt="([^"]+)"/.exec(attrs)?.[1];
        const v = /<v>([\s\S]*?)<\/v>/.exec(body)?.[1];
        let val: Cell = null;
        if (t === 's') val = v !== undefined ? shared[+v] ?? '' : null;
        else if (t === 'inlineStr') val = textOf(body);
        else if (t === 'str' || t === 'e') val = v !== undefined ? xmlDec(v) : null;
        else if (t === 'b') val = v === '1' ? 'TRUE' : 'FALSE';
        else if (v !== undefined) val = Number(v);
        row[ci] = val;
      }
      rows[ri] = Array.from(row, (x) => (x === undefined ? null : x));
    }
    out.push({ name: xmlDec(m[1]), rows: Array.from(rows, (x) => x ?? []) });
  }
  return out;
}

/** CSV (UTF-8, BOM, 따옴표) */
export function readCsv(text: string): Cell[][] {
  const s = text.replace(/^\uFEFF/, '');
  const rows: Cell[][] = [];
  let row: Cell[] = [], cur = '', q = false;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (q) {
      if (ch === '"') { if (s[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += ch;
    } else if (ch === '"') q = true;
    else if (ch === ',') { row.push(cur); cur = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && s[i + 1] === '\n') i++;
      row.push(cur); rows.push(row); row = []; cur = '';
    } else cur += ch;
  }
  if (cur !== '' || row.length) { row.push(cur); rows.push(row); }
  return rows.map((r) => r.map((c) => (c === '' ? null : c)));
}

/** 표 → 머리글 이름으로 된 행 (필수 열이 있는 첫 시트·첫 머리글 행) */
export function tableToRows(tables: Cell[][][]): Row[] {
  for (const t of tables) {
    const hi = t.findIndex((r) => REQUIRED.every((k) => r.some((c) => String(c ?? '').trim() === k)));
    if (hi < 0) continue;
    const hdr = t[hi].map((c) => String(c ?? '').trim());
    const rows: Row[] = [];
    for (const r of t.slice(hi + 1)) {
      if (!r || r.every((c) => c === null || String(c).trim() === '')) continue;
      const o: Row = {};
      hdr.forEach((k, i) => { if (k) o[k] = r[i] ?? null; });
      rows.push(o);
    }
    return rows;
  }
  throw new Error(`호선·블록·PIECE·측정 일시 열이 있는 시트를 찾지 못했습니다.`);
}

export async function readLogFile(file: Blob, name = ''): Promise<Row[]> {
  const head = new Uint8Array(await file.slice(0, 8).arrayBuffer());
  if (head[0] === 0x48 && head[1] === 0x48 && head[2] === 0x49 && head[3] === 0x44) // 'HHID…'
    throw new Error('회사 문서 보안(DRM)으로 암호화된 파일입니다. 휴대폰에 내려받은 원래 파일을 고르세요.');
  if (head[0] === 0x50 && head[1] === 0x4b) return tableToRows((await readXlsxSheets(await file.arrayBuffer())).map((s) => s.rows));
  if (/\.csv$/i.test(name) || head[0] === 0xef || head[0] === 0x22 || head[0] < 0x80) return tableToRows([readCsv(await file.text())]);
  throw new Error('엑셀(XLSX) 또는 CSV 파일이 아닙니다.');
}

// ── 행 → 기록 ──
const str = (v: Cell | undefined) => (v === null || v === undefined ? '' : String(v).trim());
const num = (v: Cell | undefined): number | undefined => {
  if (v === null || v === undefined || String(v).trim() === '') return undefined;
  const n = typeof v === 'number' ? v : Number(String(v).replace(/,/g, ''));
  return isFinite(n) ? n : undefined;
};
const rev = (m: Record<string, string>) => new Map(Object.entries(m).map(([k, v]) => [v, k]));
const KIND_OF = rev(KIND_LABEL as Record<string, string>);
const CODE_OF = rev(CODE_LABEL);
const FLAG_OF = rev(QUALITY_FLAG_LABEL);
/** 짧은 해시 (같은 입력 → 같은 ID) */
function hash(s: string): string {
  let h1 = 0x811c9dc5, h2 = 0x01000193;
  for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); h1 = Math.imul(h1 ^ c, 16777619); h2 = Math.imul(h2 + c, 2246822519) ^ (h2 >>> 13); }
  return ((h1 >>> 0).toString(16).padStart(8, '0') + (h2 >>> 0).toString(16).padStart(8, '0'));
}
/** '2026-12-18 08:46:31' (휴대폰 현지 시각) 또는 엑셀 날짜 일련번호 → ms */
export function parseWhen(v: Cell): number | undefined {
  if (typeof v === 'number' && v > 20000 && v < 80000) { // 엑셀 날짜 일련번호 (1899-12-30 기준, 현지 시각)
    const d = Math.floor(v), f = v - d;
    const base = new Date(1899, 11, 30);
    base.setDate(base.getDate() + d);
    return base.getTime() + Math.round(f * 864e5);
  }
  const m = /^(\d{4})[-./](\d{1,2})[-./](\d{1,2})[ T]+(\d{1,2}):(\d{2})(?::(\d{2}))?/.exec(str(v));
  if (!m) return undefined;
  return new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +(m[6] ?? 0)).getTime();
}

export interface ImportPlan {
  hulls: Hull[]; blocks: Block[]; pieces: Piece[]; measurements: Measurement[]; devices: Device[];
  skippedRows: { line: number; reason: string }[];
}

/** 파일 행 → 호선·블록·PIECE·측정 (DB와 무관한 순수 변환). std: 새 PIECE에 쓸 회사 표준 정렬 */
export function planImport(rows: Row[], std: Pick<Piece, 'alignCode' | 'root'>, now = Date.now()): ImportPlan {
  const plan: ImportPlan = { hulls: [], blocks: [], pieces: [], measurements: [], devices: [], skippedRows: [] };
  const H = new Map<string, Hull>(), B = new Map<string, Block>(), P = new Map<string, Piece>(), D = new Map<string, Device>();
  const seen = new Set<string>();
  rows.forEach((r, i): void => {
    const line = i + 2; // 머리글 다음 줄부터
    const hullNo = str(r['호선']).toUpperCase(), blockNo = str(r['블록']).toUpperCase(), pieceNo = str(r['PIECE']);
    const t = parseWhen(r['측정 일시']);
    if (!hullNo || !blockNo || !pieceNo) { plan.skippedRows.push({ line, reason: '호선·블록·PIECE 비어 있음' }); return; }
    if (t === undefined) { plan.skippedRows.push({ line, reason: `측정 일시를 읽을 수 없음 (${str(r['측정 일시'])})` }); return; }
    const isRef = str(r['역할']) ? str(r['역할']) === '기준' : pieceNo === '기준';
    let hull = H.get(hullNo);
    if (!hull) { hull = { id: `x-h-${hash(hullNo)}`, hullNo, createdAt: t, updatedAt: t } as Hull; H.set(hullNo, hull); }
    const bk = `${hullNo}|${blockNo}`;
    let block = B.get(bk);
    if (!block) { block = { id: `x-b-${hash(bk)}`, hullId: hull.id, blockNo, createdAt: t, updatedAt: t } as Block; B.set(bk, block); }
    const pk = `${bk}|${isRef ? '기준' : pieceKey(pieceNo)}`;
    let piece = P.get(pk);
    if (!piece) {
      piece = { id: `x-p-${hash(pk)}`, blockId: block.id, pieceNo, role: isRef ? 'REFERENCE' : 'TARGET', alignCode: std.alignCode, root: std.root, axesConfirmed: true, createdAt: t, updatedAt: t } as Piece;
      P.set(pk, piece);
    }
    const typ = str(r['타입']).toUpperCase();
    const bt: BracketType | undefined = typ.startsWith('T') ? 'TB' : typ.startsWith('S') ? 'SB' : undefined;
    if (bt && !isRef) piece.bracketType = bt;
    piece.createdAt = Math.min(piece.createdAt, t);
    piece.updatedAt = Math.max(piece.updatedAt, t);
    const kindLabel = str(r['측정 종류']);
    const kind = (KIND_OF.get(kindLabel) ?? (isRef ? 'REF' : 'TGT_INITIAL')) as MeasurementKind;
    const idCol = str(r['측정 ID']);
    const id = idCol && /^[A-Za-z0-9._:-]{1,80}$/.test(idCol) ? idCol : `x-m-${hash(`${pk}|${t}|${kind}`)}`;
    if (seen.has(id)) { plan.skippedRows.push({ line, reason: '파일 안에서 같은 측정이 두 번 나옴' }); return; }
    seen.add(id);
    const devLabel = str(r['기기']) || '가져온 기기';
    let dev = D.get(devLabel);
    if (!dev) { dev = { id: `x-d-${hash(devLabel)}`, label: devLabel, axisSign: 1, g0: 9.81, userAgent: '엑셀에서 가져옴', createdAt: now }; D.set(devLabel, dev); }
    const verdict = str(r['판정']);
    const flags = str(r['품질 플래그']).split(/\s*,\s*/).filter(Boolean).map((f) => FLAG_OF.get(f) ?? f);
    const guide = str(r['가이드']);
    let result: StoredResult | undefined;
    if (!isRef && verdict) {
      const codes = str(r['분류']).split(/\s*,\s*/).filter(Boolean).map((c) => CODE_OF.get(c) ?? c);
      const dir = str(r['방향']);
      result = {
        thetaDeg: num(r['θ(°)']) ?? NaN, dXdeg: num(r['ΔX(°)']) ?? NaN, dYdeg: num(r['ΔY(°)']) ?? NaN, tipMm: num(r['끝단 변위(mm)']),
        alphaRefDeg: 0, alphaTgtDeg: num(r['면 기울기 α(°)']) ?? 0, sens1degDeg: 0,
        cRootDeg: num(r['경첩 수정(°)']) ?? NaN, cTwistDeg: num(r['비틀기 수정(°)']) ?? NaN, sigmaMin: 0,
        plateTopMm: num(r['판 상단 이동(mm)']), twistShiftMm: num(r['루트 끝 이동(mm)']), markShiftMm: num(r['마킹 이탈(mm)']), gapMm: num(r['예상 갭(mm)']),
        codes: (codes.length ? codes : [verdict === '합격' ? 'PASS' : verdict === '판정 불가' || verdict === '재확인 필요' ? 'UNDET' : verdict === '측정 확인' ? 'CHECK' : 'ADJUST']) as any,
        pass: verdict === '합격', undetermined: verdict === '판정 불가' || verdict === '재확인 필요', implausible: verdict === '측정 확인' || undefined,
        errBoundDeg: num(r['판정 오차(°)']), thetaLoDeg: num(r['θ 하한(°)']), thetaHiDeg: num(r['θ 상한(°)']),
        large: false, steps: [], notes: guide ? [`당시 가이드: ${guide}`] : [], guideText: guide || undefined,
        tolAngleDeg: num(r['허용 각도(°)']) ?? 3, tolTipMm: num(r['허용 끝단(mm)']),
        heading: dir === '자이로' ? { known: true, dPsiDeg: num(r['방향 차이(°)']) ?? 0, uncDeg: num(r['방향 오차(°)']) ?? 0 }
          : dir === '끊김' ? { known: false, dPsiDeg: 0, uncDeg: 180 } : undefined,
      } as StoredResult;
    }
    plan.measurements.push({
      id, pieceId: piece.id, kind, points: [], uPiece: [0, 0, 1], alphaDeg: num(r['면 기울기 α(°)']) ?? 0,
      spreadDeg: num(r['다점 편차(°)']), driftDeg: num(r['자세 드리프트(°)']),
      deviceId: dev.id, mountProfile: str(r['장착 프로파일']) || '기본', alignCode: piece.alignCode,
      result, qualityFlags: [...new Set([...flags, 'IMPORTED'])], checklist: {}, inspector: str(r['측정자']),
      createdAt: t, syncState: 'PENDING', imported: 'file',
    } as Measurement);
  });
  // 대상 PIECE의 기준 PIECE = 같은 블록의 '기준'
  const refOf = new Map([...P.values()].filter((p) => p.role === 'REFERENCE').map((p) => [p.blockId, p.id]));
  for (const p of P.values()) if (p.role === 'TARGET') p.refPieceId = refOf.get(p.blockId);
  plan.hulls = [...H.values()]; plan.blocks = [...B.values()]; plan.pieces = [...P.values()]; plan.devices = [...D.values()];
  return plan;
}
