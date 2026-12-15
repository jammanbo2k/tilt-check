// 내보내기: XLSX(jszip로 직접 생성) / CSV / JSON 백업·복원
import JSZip from 'jszip';
import { getAll, put, clearAll } from '../db/idb';
import { Hull, Block, Piece, Measurement, Calibration, Device, Attachment, KIND_LABEL, CODE_LABEL, QUALITY_FLAG_LABEL, BRACKET_DIMS } from '../db/types';

export interface ExportScope { hullId?: string; blockId?: string; from?: number; to?: number }

export const EXPORT_HEADERS = [
  '호선', '블록', 'PIECE', '역할', '타입', '기준 PIECE', '측정 종류', '측정 일시', '판정', '분류',
  'θ(°)', 'ΔX(°)', 'ΔY(°)', '끝단 변위(mm)', '경첩 수정(°)', '비틀기 수정(°)', '판 상단 이동(mm)',
  '루트 끝 이동(mm)', '마킹 이탈(mm)', '예상 갭(mm)', '면 기울기 α(°)', '자세 드리프트(°)', '다점 편차(°)',
  '허용 각도(°)', '허용 끝단(mm)', '품질 플래그', '기기', '장착 프로파일', '보정 일시', '측정자', '가이드', '최신 측정', '방향', '방향 차이(°)', '방향 오차(°)', '판정 오차(°)', 'θ 하한(°)', 'θ 상한(°)', '측정 ID', '동기화',
];

export async function buildRows(scope: ExportScope = {}): Promise<(string | number | null)[][]> {
  const [hulls, blocks, pieces, meas, cals, devs] = await Promise.all([
    getAll<Hull>('hulls'), getAll<Block>('blocks'), getAll<Piece>('pieces'),
    getAll<Measurement>('measurements'), getAll<Calibration>('calibrations'), getAll<Device>('devices'),
  ]);
  const H = new Map(hulls.map((h) => [h.id, h]));
  const B = new Map(blocks.map((b) => [b.id, b]));
  const P = new Map(pieces.map((p) => [p.id, p]));
  const C = new Map(cals.map((c) => [c.id, c]));
  const D = new Map(devs.map((d) => [d.id, d]));
  const rows: (string | number | null)[][] = [];
  const r2 = (x: number | undefined, d = 3) => (x === undefined || !isFinite(x) ? null : Math.round(x * 10 ** d) / 10 ** d);
  const sorted = meas.slice().sort((a, b) => a.createdAt - b.createdAt);
  const latest = new Map<string, string>();
  for (const m of sorted) latest.set(m.pieceId, m.id);
  for (const m of sorted) {
    const p = P.get(m.pieceId); if (!p) continue;
    const b = B.get(p.blockId); if (!b) continue;
    const h = H.get(b.hullId); if (!h) continue;
    if (scope.hullId && h.id !== scope.hullId) continue;
    if (scope.blockId && b.id !== scope.blockId) continue;
    if (scope.from && m.createdAt < scope.from) continue;
    if (scope.to && m.createdAt > scope.to) continue;
    const ref = p.refPieceId ? P.get(p.refPieceId) : undefined;
    const res = m.result;
    const cal = m.calibrationId ? C.get(m.calibrationId) : undefined;
    rows.push([
      h.hullNo, b.blockNo, p.pieceNo, p.role === 'REFERENCE' ? '기준' : '대상', p.bracketType ? BRACKET_DIMS[p.bracketType].code : '', ref?.pieceNo ?? '',
      KIND_LABEL[m.kind], fmtDate(m.createdAt),
      res ? (res.pass ? '합격' : res.undetermined ? '판정 불가' : '불합격') : '',
      res ? res.codes.map((c) => CODE_LABEL[c] ?? c).join(', ') : '',
      r2(res?.thetaDeg), r2(res?.dXdeg), r2(res?.dYdeg), r2(res?.tipMm, 1),
      r2(res?.cRootDeg), r2(res?.cTwistDeg), r2(res?.plateTopMm, 1), r2(res?.twistShiftMm, 1),
      r2(res?.markShiftMm, 1), r2(res?.gapMm, 1), r2(m.alphaDeg, 2), r2(m.driftDeg), r2(m.spreadDeg),
      r2(res?.tolAngleDeg), r2(res?.tolTipMm, 1),
      m.qualityFlags.map((f) => QUALITY_FLAG_LABEL[f] ?? f).join(', '),
      D.get(m.deviceId)?.label ?? m.deviceId.slice(0, 8), m.mountProfile, cal ? fmtDate(cal.createdAt) : '',
      m.inspector, res ? res.steps.map((s) => s.text).join(' / ') : '', latest.get(m.pieceId) === m.id ? 'Y' : '',
      res?.heading ? (res.heading.known ? '자이로' : '끊김') : '', r2(res?.heading?.known ? res.heading.dPsiDeg : undefined, 1),
      r2(res?.heading?.known ? res.heading.uncDeg : undefined, 1), r2(res?.errBoundDeg), r2(res?.thetaLoDeg), r2(res?.thetaHiDeg),
      m.id, m.syncState,
    ]);
  }
  return rows;
}

export function fmtDate(t: number): string {
  const d = new Date(t);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}

// ── CSV (Excel 한글 호환 BOM) ──
export function toCSV(headers: string[], rows: (string | number | null)[][]): Blob {
  const esc = (v: string | number | null) => {
    if (v === null || v === undefined) return '';
    const s = String(v);
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const text = [headers, ...rows].map((r) => r.map(esc).join(',')).join('\r\n');
  return new Blob(['﻿' + text], { type: 'text/csv;charset=utf-8' });
}

// ── XLSX ──
const xmlEsc = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
    // XML 1.0에서 허용되지 않는 제어문자 제거
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '');

function colName(i: number): string {
  let s = '';
  i++;
  while (i > 0) { const m = (i - 1) % 26; s = String.fromCharCode(65 + m) + s; i = Math.floor((i - 1) / 26); }
  return s;
}

export async function toXLSX(sheetName: string, headers: string[], rows: (string | number | null)[][]): Promise<Blob> {
  const all = [headers, ...rows];
  const sheetRows = all.map((row, ri) => {
    const cells = row.map((v, ci) => {
      const ref = `${colName(ci)}${ri + 1}`;
      if (v === null || v === undefined || v === '') return '';
      if (typeof v === 'number') return `<c r="${ref}"${ri === 0 ? ' s="1"' : ''}><v>${v}</v></c>`;
      return `<c r="${ref}" t="inlineStr"${ri === 0 ? ' s="1"' : ''}><is><t xml:space="preserve">${xmlEsc(String(v))}</t></is></c>`;
    }).join('');
    return `<row r="${ri + 1}">${cells}</row>`;
  }).join('');
  const cols = headers.map((h, i) => `<col min="${i + 1}" max="${i + 1}" width="${Math.min(40, Math.max(10, h.length * 2 + 4))}" customWidth="1"/>`).join('');
  const sheet = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><cols>${cols}</cols><sheetData>${sheetRows}</sheetData><autoFilter ref="A1:${colName(headers.length - 1)}${all.length}"/></worksheet>`;
  const zip = new JSZip();
  zip.file('[Content_Types].xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>`);
  zip.file('_rels/.rels', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`);
  zip.file('xl/workbook.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="${xmlEsc(sheetName).slice(0, 31)}" sheetId="1" r:id="rId1"/></sheets><definedNames><definedName name="_xlnm._FilterDatabase" localSheetId="0" hidden="1">'${xmlEsc(sheetName).slice(0, 31)}'!$A$1:$${colName(headers.length - 1)}$${all.length}</definedName></definedNames></workbook>`);
  zip.file('xl/_rels/workbook.xml.rels', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`);
  zip.file('xl/styles.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFFFE08A"/><bgColor indexed="64"/></patternFill></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="2"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`);
  zip.file('xl/worksheets/sheet1.xml', sheet);
  return zip.generateAsync({ type: 'blob', compression: 'DEFLATE', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
}

// ── JSON 백업/복원 ──
const BACKUP_STORES = ['hulls', 'blocks', 'pieces', 'devices', 'calibrations', 'measurements', 'kv'] as const;

async function blobToB64(b: Blob): Promise<string> {
  const buf = new Uint8Array(await b.arrayBuffer());
  let s = '';
  for (let i = 0; i < buf.length; i += 0x8000) s += String.fromCharCode(...buf.subarray(i, i + 0x8000));
  return btoa(s);
}
function b64ToBlob(b64: string, mime: string): Blob {
  const bin = atob(b64);
  const u = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
  return new Blob([u], { type: mime });
}

export async function backupJSON(): Promise<Blob> {
  const data: Record<string, any[]> = {};
  for (const s of BACKUP_STORES) data[s] = await getAll<any>(s);
  const atts = await getAll<Attachment>('attachments');
  data.attachments = await Promise.all(atts.map(async (a) => ({ ...a, blob: await blobToB64(a.blob) })));
  return new Blob([JSON.stringify({ app: 'tilt-check', version: 1, exportedAt: Date.now(), data })], { type: 'application/json' });
}

export async function restoreJSON(file: Blob, mode: 'merge' | 'replace'): Promise<number> {
  const obj = JSON.parse(await file.text());
  if (obj?.app !== 'tilt-check' || !obj.data) throw new Error('TILT CHECK 백업 파일이 아닙니다.');
  if (mode === 'replace') await clearAll();
  let n = 0;
  for (const s of BACKUP_STORES) {
    for (const row of obj.data[s] ?? []) { await put(s, row); n++; }
  }
  for (const a of obj.data.attachments ?? []) { await put('attachments', { ...a, blob: b64ToBlob(a.blob, a.mime) }); n++; }
  return n;
}

export function download(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}
