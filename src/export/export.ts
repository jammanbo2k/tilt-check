// 내보내기: XLSX(jszip로 직접 생성) / CSV / JSON 백업·복원
import JSZip from 'jszip';
import { getAll, put, clearAll, byIndex } from '../db/idb';
import { Hull, Block, Piece, Measurement, Calibration, Device, Attachment, KIND_LABEL, CODE_LABEL, QUALITY_FLAG_LABEL, BRACKET_DIMS } from '../db/types';
import { normNo, queueForSync } from '../db/repo';
import { pieceKey } from '../db/pieceName';
import { readLogFile, planImport } from './importLog';
import { LogRow, Cell, selectCurrent, currentTable, summaryLine, CurrentResult, OptionalCol } from './current';

export interface ExportScope { hullId?: string; blockId?: string; from?: number; to?: number }

export const EXPORT_HEADERS = [
  '호선', '블록', 'PIECE', '역할', '타입', '기준 PIECE', '측정 종류', '측정 일시', '판정', '분류',
  'θ(°)', 'ΔX(°)', 'ΔY(°)', '끝단 변위(mm)', '경첩 수정(°)', '비틀기 수정(°)', '판 상단 이동(mm)',
  '루트 끝 이동(mm)', '마킹 이탈(mm)', '예상 갭(mm)', '면 기울기 α(°)', '자세 드리프트(°)', '다점 편차(°)',
  '허용 각도(°)', '허용 끝단(mm)', '품질 플래그', '기기', '장착 프로파일', '보정 일시', '측정자', '가이드', '최신 측정', '방향', '방향 차이(°)', '방향 오차(°)', '판정 오차(°)', 'θ 하한(°)', 'θ 상한(°)', '측정 ID', '동기화',
];

/** 원본 측정 로그 (측정 1건 = 1행, 열 = EXPORT_HEADERS). 앱 DB는 읽기만 한다. */
export async function buildLog(scope: ExportScope = {}): Promise<LogRow[]> {
  const [hulls, blocks, pieces, meas, cals, devs] = await Promise.all([
    getAll<Hull>('hulls'), getAll<Block>('blocks'), getAll<Piece>('pieces'),
    getAll<Measurement>('measurements'), getAll<Calibration>('calibrations'), getAll<Device>('devices'),
  ]);
  const H = new Map(hulls.map((h) => [h.id, h]));
  const B = new Map(blocks.map((b) => [b.id, b]));
  const P = new Map(pieces.map((p) => [p.id, p]));
  const C = new Map(cals.map((c) => [c.id, c]));
  const D = new Map(devs.map((d) => [d.id, d]));
  const r2 = (x: number | undefined, d = 3) => (x === undefined || !isFinite(x) ? null : Math.round(x * 10 ** d) / 10 ** d);
  const inScope: { m: Measurement; p: Piece; b: Block; h: Hull }[] = [];
  for (const m of meas) {
    const p = P.get(m.pieceId); if (!p) continue;
    const b = B.get(p.blockId); if (!b) continue;
    const h = H.get(b.hullId); if (!h) continue;
    if (scope.hullId && h.id !== scope.hullId) continue;
    if (scope.blockId && b.id !== scope.blockId) continue;
    if (scope.from && m.createdAt < scope.from) continue;
    if (scope.to && m.createdAt > scope.to) continue;
    inScope.push({ m, p, b, h });
  }
  inScope.sort((a, b) => a.m.createdAt - b.m.createdAt || (a.m.id < b.m.id ? -1 : 1));
  // 최신 측정 = PIECE별로 내보내는 범위 안에서 가장 늦은 측정
  const latest = new Map<string, string>();
  for (const { m } of inScope) latest.set(m.pieceId, m.id);
  return inScope.map(({ m, p, b, h }) => {
    const ref = p.refPieceId ? P.get(p.refPieceId) : undefined;
    const res = m.result;
    const cal = m.calibrationId ? C.get(m.calibrationId) : undefined;
    const vals: (string | number | null)[] = [
      h.hullNo, b.blockNo, p.pieceNo, p.role === 'REFERENCE' ? '기준' : '대상', p.bracketType ? BRACKET_DIMS[p.bracketType].code : '', ref?.pieceNo ?? '',
      KIND_LABEL[m.kind], fmtDate(m.createdAt),
      res ? (m.recheck ? '재확인 필요' : res.pass ? '합격' : res.implausible ? '측정 확인' : res.undetermined ? '판정 불가' : '불합격') : '',
      res ? res.codes.map((c) => CODE_LABEL[c] ?? c).join(', ') : '',
      r2(res?.thetaDeg), r2(res?.dXdeg), r2(res?.dYdeg), r2(res?.tipMm, 1),
      r2(res?.cRootDeg), r2(res?.cTwistDeg), r2(res?.plateTopMm, 1), r2(res?.twistShiftMm, 1),
      r2(res?.markShiftMm, 1), r2(res?.gapMm, 1), r2(m.alphaDeg, 2), r2(m.driftDeg), r2(m.spreadDeg),
      r2(res?.tolAngleDeg), r2(res?.tolTipMm, 1),
      m.qualityFlags.map((f) => QUALITY_FLAG_LABEL[f] ?? f).join(', '),
      D.get(m.deviceId)?.label ?? m.deviceId.slice(0, 8), m.mountProfile, cal ? fmtDate(cal.createdAt) : '',
      m.inspector, res ? (res.steps.length ? res.steps.map((st) => st.text).join(' / ') : res.guideText ?? '') : '', latest.get(m.pieceId) === m.id ? 'Y' : '',
      res?.heading ? (res.heading.known ? '자이로' : '끊김') : '', r2(res?.heading?.known ? res.heading.dPsiDeg : undefined, 1),
      r2(res?.heading?.known ? res.heading.uncDeg : undefined, 1), r2(res?.errBoundDeg), r2(res?.thetaLoDeg), r2(res?.thetaHiDeg),
      m.id, m.syncState,
    ];
    const row: LogRow = { _t: m.createdAt };
    EXPORT_HEADERS.forEach((hd, i) => { row[hd] = vals[i]; });
    return row;
  });
}

/** 원본 로그를 표 행으로 (전체 이력 내보내기용) */
export async function buildRows(scope: ExportScope = {}): Promise<(string | number | null)[][]> {
  return (await buildLog(scope)).map((r) => EXPORT_HEADERS.map((hd) => (r[hd] === undefined ? null : r[hd])));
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
  return toXLSXBook([{ name: sheetName, rows: [headers, ...rows], headerRows: [0], freeze: true, filter: true }]);
}

/** 셀 안에 넣는 그림 (행·열은 시트 기준 0부터) */
export interface XImage { row: number; col: number; data: Uint8Array; ext: 'jpeg' | 'png'; w: number; h: number }
export interface SheetSpec {
  name: string;
  rows: Cell[][];                       // 첫 행이 머리글이면 headerRows에 0
  headerRows?: number[];                // 굵게·노란 칠 (0부터)
  widths?: number[];                    // 열 너비 (문자 수)
  rowHeights?: Record<number, number>;  // 행 높이 (pt, 0부터)
  freeze?: boolean;                     // 첫 행 고정
  vcenter?: boolean;                    // 데이터 셀 세로 가운데 (사진 행에서 글자가 아래로 붙지 않게)
  filter?: boolean;                     // 첫 행 자동 필터
  images?: XImage[];
}
const EMU = 9525; // px → EMU
const colPx = (w: number) => Math.floor(w * 7 + 5);
const rowPx = (pt: number) => Math.round(pt * 96 / 72);

export async function toXLSXBook(sheets: SheetSpec[]): Promise<Blob> {
  const zip = new JSZip();
  const ct: string[] = [];
  const wbSheets: string[] = [];
  const wbRels: string[] = [];
  const defined: string[] = [];
  let imgNo = 0;
  sheets.forEach((sh, si) => {
    const n = si + 1;
    const ncol = Math.max(1, ...sh.rows.map((r) => r.length));
    const widths = Array.from({ length: ncol }, (_, i) => sh.widths?.[i] ?? Math.min(40, Math.max(10, String(sh.rows[0]?.[i] ?? '').length * 2 + 4)));
    const head = new Set(sh.headerRows ?? []);
    const sheetRows = sh.rows.map((row, ri) => {
      const st = head.has(ri) ? ' s="1"' : sh.vcenter ? ' s="2"' : '';
      const cells = row.map((v, ci) => {
        const ref = `${colName(ci)}${ri + 1}`;
        if (v === null || v === undefined || v === '') return st ? `<c r="${ref}"${st}/>` : '';
        if (typeof v === 'number') return `<c r="${ref}"${st}><v>${v}</v></c>`;
        return `<c r="${ref}" t="inlineStr"${st}><is><t xml:space="preserve">${xmlEsc(String(v))}</t></is></c>`;
      }).join('');
      const ht = sh.rowHeights?.[ri];
      return `<row r="${ri + 1}"${ht ? ` ht="${ht}" customHeight="1"` : ''}>${cells}</row>`;
    }).join('');
    const cols = widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join('');
    const pane = sh.freeze ? '<pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/>' : '';
    const lastRef = `${colName(ncol - 1)}${Math.max(1, sh.rows.length)}`;
    const filter = sh.filter ? `<autoFilter ref="A1:${lastRef}"/>` : '';
    const hasImg = !!sh.images?.length;
    zip.file(`xl/worksheets/sheet${n}.xml`, `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheetViews><sheetView workbookViewId="0"${si === 0 ? ' tabSelected="1"' : ''}>${pane}</sheetView></sheetViews><cols>${cols}</cols><sheetData>${sheetRows}</sheetData>${filter}${hasImg ? '<drawing r:id="rId1"/>' : ''}</worksheet>`);
    ct.push(`<Override PartName="/xl/worksheets/sheet${n}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`);
    const nm = xmlEsc(sh.name).slice(0, 31);
    wbSheets.push(`<sheet name="${nm}" sheetId="${n}" r:id="rId${n}"/>`);
    wbRels.push(`<Relationship Id="rId${n}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${n}.xml"/>`);
    if (sh.filter) defined.push(`<definedName name="_xlnm._FilterDatabase" localSheetId="${si}" hidden="1">'${nm}'!$A$1:$${colName(ncol - 1)}$${Math.max(1, sh.rows.length)}</definedName>`);
    if (hasImg) {
      // 그림은 셀 안에 비율 유지로 맞추고 '셀에 맞춰 이동·크기 조정' (정렬·필터 때 행과 함께 움직임)
      const rels: string[] = [];
      const anchors = sh.images!.map((im, k) => {
        imgNo++;
        const media = `image${imgNo}.${im.ext}`;
        zip.file(`xl/media/${media}`, im.data);
        rels.push(`<Relationship Id="rId${k + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="../media/${media}"/>`);
        const cw = colPx(widths[im.col] ?? 10), rh = rowPx(sh.rowHeights?.[im.row] ?? 15);
        const pad = 4, sc = Math.min((cw - 2 * pad) / im.w, (rh - 2 * pad) / im.h);
        const w = Math.max(1, Math.floor(im.w * sc)), hgt = Math.max(1, Math.floor(im.h * sc));
        const x0 = Math.floor((cw - w) / 2), y0 = Math.floor((rh - hgt) / 2);
        return `<xdr:twoCellAnchor editAs="twoCell"><xdr:from><xdr:col>${im.col}</xdr:col><xdr:colOff>${x0 * EMU}</xdr:colOff><xdr:row>${im.row}</xdr:row><xdr:rowOff>${y0 * EMU}</xdr:rowOff></xdr:from><xdr:to><xdr:col>${im.col}</xdr:col><xdr:colOff>${(x0 + w) * EMU}</xdr:colOff><xdr:row>${im.row}</xdr:row><xdr:rowOff>${(y0 + hgt) * EMU}</xdr:rowOff></xdr:to><xdr:pic><xdr:nvPicPr><xdr:cNvPr id="${k + 2}" name="사진 ${k + 1}"/><xdr:cNvPicPr><a:picLocks noChangeAspect="1"/></xdr:cNvPicPr></xdr:nvPicPr><xdr:blipFill><a:blip r:embed="rId${k + 1}"/><a:stretch><a:fillRect/></a:stretch></xdr:blipFill><xdr:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${w * EMU}" cy="${hgt * EMU}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></xdr:spPr></xdr:pic><xdr:clientData/></xdr:twoCellAnchor>`;
      }).join('');
      zip.file(`xl/drawings/drawing${n}.xml`, `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<xdr:wsDr xmlns:xdr="http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">${anchors}</xdr:wsDr>`);
      zip.file(`xl/drawings/_rels/drawing${n}.xml.rels`, `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${rels.join('')}</Relationships>`);
      zip.file(`xl/worksheets/_rels/sheet${n}.xml.rels`, `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/drawing" Target="../drawings/drawing${n}.xml"/></Relationships>`);
      ct.push(`<Override PartName="/xl/drawings/drawing${n}.xml" ContentType="application/vnd.openxmlformats-officedocument.drawing+xml"/>`);
    }
  });
  zip.file('[Content_Types].xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="jpeg" ContentType="image/jpeg"/><Default Extension="png" ContentType="image/png"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>${ct.join('')}<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>`);
  zip.file('_rels/.rels', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`);
  zip.file('xl/workbook.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${wbSheets.join('')}</sheets>${defined.length ? `<definedNames>${defined.join('')}</definedNames>` : ''}</workbook>`);
  zip.file('xl/_rels/workbook.xml.rels', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${wbRels.join('')}<Relationship Id="rId${sheets.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`);
  zip.file('xl/styles.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFFFE08A"/><bgColor indexed="64"/></patternFill></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="3"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"/><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0" applyAlignment="1"><alignment vertical="center"/></xf></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`);
  return zip.generateAsync({ type: 'blob', compression: 'DEFLATE', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
}

// ── 현재 유효 측정 내보내기 (§23): 키당 1행 + 사진 + Export 로그 ──
export interface PreparedImage { data: Uint8Array; ext: 'jpeg' | 'png'; w: number; h: number }
export interface CurrentExportOptions {
  optional?: OptionalCol[];   // 옵션 열
  photos?: boolean;           // 엑셀에 사진 넣기 (기본 켬)
  maxPhotos?: number;         // 한 행에 넣는 사진 수 (기본 4)
  scopeLabel?: string;        // 로그 시트에 적을 범위
  /** 사진 축소·방향 보정 (브라우저: canvas). 없으면 원본 그대로 */
  prepare?: (blob: Blob) => Promise<PreparedImage | null>;
  /** 측정 ID → 사진 (기본: 앱 DB) */
  photosOf?: (measurementId: string) => Promise<Attachment[]>;
}
export interface CurrentExport { res: CurrentResult; headers: string[]; rows: Cell[][]; photoNotes: string[]; images: { rowIdx: number; images: PreparedImage[] }[] }

const COL_W: Record<string, number> = {
  '호선': 8, '블록': 8, 'PIECE': 11, '타입': 8, '측정 종류': 11, '측정 일시': 19, '판정': 8, 'θ(°)': 8, '허용 각도(°)': 9,
  '품질 플래그': 18, '측정자': 9, '가이드': 44, '측정 ID': 38, '측정 횟수': 8, '최초 측정 일시': 19, '기준 변경 후 미재측정': 12,
  '사진': 16, '기준 PIECE': 9, '최신 측정': 8, '방향': 8, 'θ 하한(°)': 9, 'θ 상한(°)': 9, '기기': 14, '장착 프로파일': 12, '동기화': 9,
};
const PHOTO_COL_W = 22, PHOTO_ROW_PT = 84;

export async function buildCurrentExport(log: LogRow[], o: CurrentExportOptions = {}): Promise<CurrentExport> {
  const res = selectCurrent(log);
  const t = currentTable(res, o.optional ?? []);
  const maxPh = o.maxPhotos ?? 4;
  const photosOf = o.photosOf ?? ((id: string) => byIndex<Attachment>('attachments', 'measurementId', id));
  const photoNotes: string[] = [];
  const images: CurrentExport['images'] = [];
  for (let i = 0; i < res.rows.length; i++) {
    const c = res.rows[i];
    // 근거 사진: 최종 측정 사진 먼저, 그다음 이전 측정(최근 것부터). 이전 측정 행은 빠져도 사진은 이 행에 남긴다
    const lists = await Promise.all(c.memberIds.map((id) => photosOf(id)));
    const fin = lists[0].slice().sort((a, b) => a.createdAt - b.createdAt);
    const prev = lists.slice(1).flatMap((l) => l.slice().sort((a, b) => a.createdAt - b.createdAt));
    const all = [...fin, ...prev];
    photoNotes.push(!all.length ? '' : `${all.length}장${prev.length ? ` (최종 ${fin.length} · 이전 ${prev.length})` : ''}${all.length > maxPh ? ` · 앞 ${maxPh}장 표시` : ''}`);
    if (o.photos !== false && all.length) {
      const prepped: PreparedImage[] = [];
      for (const a of all.slice(0, maxPh)) {
        const p = o.prepare ? await o.prepare(a.blob) : await rawImage(a);
        if (p) prepped.push(p);
      }
      if (prepped.length) images.push({ rowIdx: i, images: prepped });
    }
  }
  return { res, headers: t.headers, rows: t.rows, photoNotes, images };
}

async function rawImage(a: Attachment): Promise<PreparedImage | null> {
  const ext = /png/i.test(a.mime) ? 'png' : /jpe?g/i.test(a.mime) ? 'jpeg' : null;
  if (!ext) return null;
  return { data: new Uint8Array(await a.blob.arrayBuffer()), ext, w: 4, h: 3 };
}

/** 엑셀: 「측정 결과」(키당 1행, 사진) + 「Export 로그」(집계·경고·제외 내역) */
export async function currentXLSX(ce: CurrentExport, scopeLabel = '전체'): Promise<Blob> {
  const maxImgs = Math.max(0, ...ce.images.map((x) => x.images.length));
  const headers = [...ce.headers, '사진', ...Array.from({ length: maxImgs }, (_, i) => `사진 ${i + 1}`)];
  const rows: Cell[][] = ce.rows.map((r, i) => [...r, ce.photoNotes[i] || null]);
  const rowHeights: Record<number, number> = {};
  const imgs: XImage[] = [];
  const base = ce.headers.length + 1;
  for (const x of ce.images) {
    rowHeights[x.rowIdx + 1] = PHOTO_ROW_PT;
    x.images.forEach((im, k) => imgs.push({ row: x.rowIdx + 1, col: base + k, ...im }));
  }
  const widths = headers.map((hd) => (hd.startsWith('사진 ') ? PHOTO_COL_W : COL_W[hd] ?? 12));
  const main: SheetSpec = { name: '측정 결과', rows: [headers, ...rows], headerRows: [0], widths, rowHeights, freeze: true, filter: true, vcenter: true, images: imgs };

  const { res } = ce;
  const s = res.stats;
  const L: Cell[][] = [];
  const hdr: number[] = [];
  const push = (r: Cell[], header = false) => { if (header) hdr.push(L.length); L.push(r); };
  push(['Export 로그', ''], true);
  push(['범위', scopeLabel]);
  push(['원본 측정', `${s.original}건`]);
  push(['키 (호선+블록+PIECE)', `${s.keys}개`]);
  push(['최종 (Export)', `${s.final}건`]);
  push(['제외', `${s.excluded}건 (이전 측정 ${s.superseded}건 · 경고 보류 ${s.held}건)`]);
  push(['경고 (Export 안 함)', `${s.warningKeys}개 키`]);
  push(['요약', summaryLine(s)]);
  push(['규칙', '키별 측정 일시가 가장 늦은 1건(최신 측정 Y와 일치할 때만). 원본 기록은 앱에 그대로 보존.']);
  push([]);
  push(['경고 목록', '사유', '측정 수', "'Y' 건수", "'Y' 측정 일시", '가장 늦은 측정 일시', '후보 측정 ID (가장 늦은 측정)', '후보 판정', '후보 θ(°)', '후보 품질 플래그'], true);
  if (!res.warnings.length) push(['(없음)']);
  for (const w of res.warnings) push([`${w.hull} / ${w.block} / ${w.piece}`, w.reason, w.count, w.yCount, w.yAt, w.maxAt, w.candidate['측정 ID'] ?? null, w.candidate['판정'] ?? null, w.candidate['θ(°)'] ?? null, w.candidate['품질 플래그'] ?? null]);
  push([]);
  push(['제외된 측정 (원본은 보존)', '측정 종류', '측정 일시', '판정', 'θ(°)', '품질 플래그', '측정 ID', '사유'], true);
  if (!res.excluded.length) push(['(없음)']);
  for (const e of res.excluded) {
    const r = e.row;
    push([`${r['호선']} / ${r['블록']} / ${r['PIECE']}`, r['측정 종류'] ?? null, r['측정 일시'] ?? null, r['판정'] ?? null, r['θ(°)'] ?? null, r['품질 플래그'] ?? null, r['측정 ID'] ?? null, e.reason]);
  }
  const logSheet: SheetSpec = { name: 'Export 로그', rows: L, headerRows: hdr, widths: [26, 30, 12, 12, 22, 20, 38, 12, 10, 18] };
  return toXLSXBook([main, logSheet]);
}

/** CSV: 키당 1행 (+ 사진 장수). 로그는 화면에 보인다 */
export function currentCSV(ce: CurrentExport): Blob {
  return toCSV([...ce.headers, '사진'], ce.rows.map((r, i) => [...r, ce.photoNotes[i] || null]));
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

export interface RestoreReport { added: number; skipped: number; measurements: number; photos: number; merged: { hulls: number; blocks: number; pieces: number } }

/**
 * 백업 복원
 *  - replace: 지금 데이터를 모두 지우고 백업 그대로 (설정 포함)
 *  - merge (권장): 지금 데이터는 그대로 두고 백업의 기록을 더한다 (v1.10.1)
 *      같은 호선 번호 · 같은 호선의 블록 · 같은 블록의 PIECE(표기 차이 무시, 상·중·하 구분)는 하나로 합치고
 *      이미 있는 측정·보정·사진(같은 ID)은 건너뛴다. 지금 설정·기기·작업 블록은 바꾸지 않는다.
 *      가져온 기록은 동기화 대기열에 넣어 사내 DB에도 올라가게 한다.
 */
export async function restoreJSON(file: Blob, mode: 'merge' | 'replace'): Promise<RestoreReport> {
  const obj = JSON.parse(await file.text());
  if (obj?.app !== 'tilt-check' || !obj.data) throw new Error('TILT CHECK 백업 파일이 아닙니다.');
  const d = obj.data as Record<string, any[]>;
  const rep: RestoreReport = { added: 0, skipped: 0, measurements: 0, photos: 0, merged: { hulls: 0, blocks: 0, pieces: 0 } };
  if (mode === 'replace') {
    await clearAll();
    for (const s of BACKUP_STORES) for (const row of d[s] ?? []) { await put(s, row); rep.added++; }
    for (const a of d.attachments ?? []) { await put('attachments', { ...a, blob: b64ToBlob(a.blob, a.mime) }); rep.added++; rep.photos++; }
    rep.measurements = (d.measurements ?? []).length;
    return rep;
  }
  const [hulls, blocks, pieces, devs, cals, meas, atts] = await Promise.all([
    getAll<Hull>('hulls'), getAll<Block>('blocks'), getAll<Piece>('pieces'), getAll<Device>('devices'),
    getAll<Calibration>('calibrations'), getAll<Measurement>('measurements'), getAll<Attachment>('attachments'),
  ]);
  const hullByNo = new Map(hulls.map((x) => [normNo(x.hullNo), x.id]));
  const blockByKey = new Map(blocks.map((x) => [`${x.hullId}|${normNo(x.blockNo)}`, x.id]));
  const pieceByKey = new Map(pieces.map((x) => [`${x.blockId}|${pieceKey(x.pieceNo)}`, x.id]));
  const has = { dev: new Set(devs.map((x) => x.id)), cal: new Set(cals.map((x) => x.id)), meas: new Set(meas.map((x) => x.id)), att: new Set(atts.map((x) => x.id)) };
  const hullMap = new Map<string, string>(), blockMap = new Map<string, string>(), pieceMap = new Map<string, string>();
  const now = Date.now();

  for (const x of (d.hulls ?? []) as Hull[]) {
    const id = hullByNo.get(normNo(x.hullNo));
    if (id) { hullMap.set(x.id, id); rep.merged.hulls++; rep.skipped++; continue; }
    await put('hulls', x); hullByNo.set(normNo(x.hullNo), x.id); hullMap.set(x.id, x.id); rep.added++;
    await queueForSync('hull', x.id, x, x.updatedAt ?? now);
  }
  for (const x of (d.blocks ?? []) as Block[]) {
    const hullId = hullMap.get(x.hullId) ?? x.hullId;
    const k = `${hullId}|${normNo(x.blockNo)}`;
    const id = blockByKey.get(k);
    if (id) { blockMap.set(x.id, id); rep.merged.blocks++; rep.skipped++; continue; }
    const nb = { ...x, hullId };
    await put('blocks', nb); blockByKey.set(k, x.id); blockMap.set(x.id, x.id); rep.added++;
    await queueForSync('block', x.id, nb, x.updatedAt ?? now);
  }
  // 기준 PIECE 먼저 (대상의 refPieceId를 바꿔 달기 위해)
  const bp = ((d.pieces ?? []) as Piece[]).slice().sort((a, b) => (a.role === 'REFERENCE' ? 0 : 1) - (b.role === 'REFERENCE' ? 0 : 1));
  for (const x of bp) {
    const blockId = blockMap.get(x.blockId) ?? x.blockId;
    const k = `${blockId}|${pieceKey(x.pieceNo)}`;
    const id = pieceByKey.get(k);
    if (id) { pieceMap.set(x.id, id); rep.merged.pieces++; rep.skipped++; continue; }
    const np = { ...x, blockId, refPieceId: x.refPieceId ? pieceMap.get(x.refPieceId) ?? x.refPieceId : x.refPieceId };
    await put('pieces', np); pieceByKey.set(k, x.id); pieceMap.set(x.id, x.id); rep.added++;
    await queueForSync('piece', x.id, np, x.updatedAt ?? now);
  }
  for (const x of (d.devices ?? []) as Device[]) {
    if (has.dev.has(x.id)) { rep.skipped++; continue; }
    await put('devices', x); rep.added++;
  }
  for (const x of (d.calibrations ?? []) as Calibration[]) {
    if (has.cal.has(x.id)) { rep.skipped++; continue; }
    await put('calibrations', x); rep.added++;
    await queueForSync('calibration', x.id, x, x.createdAt ?? now);
  }
  for (const x of (d.measurements ?? []) as Measurement[]) {
    if (has.meas.has(x.id)) { rep.skipped++; continue; }
    const nm = { ...x, pieceId: pieceMap.get(x.pieceId) ?? x.pieceId, syncState: 'PENDING' as const };
    await put('measurements', nm); rep.added++; rep.measurements++;
    await queueForSync('measurement', x.id, nm, (x as any).updatedAt ?? x.createdAt);
  }
  for (const a of d.attachments ?? []) {
    if (has.att.has(a.id)) { rep.skipped++; continue; }
    const na = { ...a, blob: b64ToBlob(a.blob, a.mime), syncState: 'PENDING' };
    await put('attachments', na); rep.added++; rep.photos++;
    const { blob, ...meta } = na;
    await queueForSync('attachment', a.id, meta, a.createdAt ?? now);
  }
  return rep; // kv(설정·기기·작업 블록)는 합치지 않는다
}

export interface ImportReport { rows: number; measurements: number; skipped: number; bad: { line: number; reason: string }[]; hulls: number; blocks: number; pieces: number }

/** 내보낸 엑셀·CSV에서 기록 되살리기 (§25). 이미 있는 호선·블록·PIECE에는 합치고, 같은 측정은 건너뛴다 */
export async function importLogFile(file: Blob, name: string, std: Parameters<typeof planImport>[1]): Promise<ImportReport> {
  const rows = await readLogFile(file, name);
  const plan = planImport(rows, std);
  const rep: ImportReport = { rows: rows.length, measurements: 0, skipped: 0, bad: plan.skippedRows, hulls: 0, blocks: 0, pieces: 0 };
  const [hulls, blocks, pieces, devs, meas] = await Promise.all([
    getAll<Hull>('hulls'), getAll<Block>('blocks'), getAll<Piece>('pieces'), getAll<Device>('devices'), getAll<Measurement>('measurements'),
  ]);
  const hullByNo = new Map(hulls.map((x) => [normNo(x.hullNo), x.id]));
  const blockByKey = new Map(blocks.map((x) => [`${x.hullId}|${normNo(x.blockNo)}`, x.id]));
  const pieceByKey = new Map(pieces.map((x) => [`${x.blockId}|${x.role === 'REFERENCE' ? '기준' : pieceKey(x.pieceNo)}`, x.id]));
  const devByLabel = new Map(devs.map((x) => [x.label, x.id]));
  const hasMeas = new Set(meas.map((x) => x.id));
  // 같은 측정 = 같은 PIECE·같은 초·같은 종류 (측정 ID 없이 내보낸 CSV를 다시 넣어도 늘지 않게)
  const sig = (pieceId: string, t: number, kind: string) => `${pieceId}|${Math.floor(t / 1000)}|${kind}`;
  const hasSig = new Set(meas.map((x) => sig(x.pieceId, x.createdAt, x.kind)));
  const hullMap = new Map<string, string>(), blockMap = new Map<string, string>(), pieceMap = new Map<string, string>(), devMap = new Map<string, string>();
  const now = Date.now();
  for (const x of plan.hulls) {
    const id = hullByNo.get(normNo(x.hullNo));
    if (id) { hullMap.set(x.id, id); continue; }
    await put('hulls', x); hullByNo.set(normNo(x.hullNo), x.id); hullMap.set(x.id, x.id); rep.hulls++;
    await queueForSync('hull', x.id, x, x.updatedAt ?? now);
  }
  for (const x of plan.blocks) {
    const hullId = hullMap.get(x.hullId) ?? x.hullId;
    const k = `${hullId}|${normNo(x.blockNo)}`;
    const id = blockByKey.get(k);
    if (id) { blockMap.set(x.id, id); continue; }
    const nb = { ...x, hullId };
    await put('blocks', nb); blockByKey.set(k, x.id); blockMap.set(x.id, x.id); rep.blocks++;
    await queueForSync('block', x.id, nb, x.updatedAt ?? now);
  }
  const bp = plan.pieces.slice().sort((a, b) => (a.role === 'REFERENCE' ? 0 : 1) - (b.role === 'REFERENCE' ? 0 : 1));
  for (const x of bp) {
    const blockId = blockMap.get(x.blockId) ?? x.blockId;
    const k = `${blockId}|${x.role === 'REFERENCE' ? '기준' : pieceKey(x.pieceNo)}`;
    const id = pieceByKey.get(k);
    if (id) { pieceMap.set(x.id, id); continue; }
    const np = { ...x, blockId, refPieceId: x.refPieceId ? pieceMap.get(x.refPieceId) ?? x.refPieceId : undefined };
    await put('pieces', np); pieceByKey.set(k, x.id); pieceMap.set(x.id, x.id); rep.pieces++;
    await queueForSync('piece', x.id, np, x.updatedAt ?? now);
  }
  for (const x of plan.devices) {
    const id = devByLabel.get(x.label);
    if (id) { devMap.set(x.id, id); continue; }
    await put('devices', x); devByLabel.set(x.label, x.id); devMap.set(x.id, x.id);
  }
  for (const x of plan.measurements) {
    const pieceId = pieceMap.get(x.pieceId) ?? x.pieceId;
    const sg = sig(pieceId, x.createdAt, x.kind);
    if (hasMeas.has(x.id) || hasSig.has(sg)) { rep.skipped++; continue; }
    const nm = { ...x, pieceId, deviceId: devMap.get(x.deviceId) ?? x.deviceId };
    await put('measurements', nm); hasMeas.add(x.id); hasSig.add(sg); rep.measurements++;
    await queueForSync('measurement', x.id, nm, x.createdAt);
  }
  return rep;
}

/** 백업 파일 이름 (휴대폰 현지 날짜) */
export const backupName = (d = new Date()) => `tilt-check_backup_${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}${String(d.getHours()).padStart(2, '0')}${String(d.getMinutes()).padStart(2, '0')}.json`;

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
