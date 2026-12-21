// §25 내보낸 엑셀·CSV에서 기록 되살리기 — 읽기·변환 (DB 합치기는 e2e flow14)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import JSZip from 'jszip';
import { readXlsxSheets, readCsv, tableToRows, planImport, parseWhen, readLogFile, Row } from '../src/export/importLog';
import { toXLSX, toCSV, EXPORT_HEADERS, buildCurrentExport, currentXLSX, currentCSV } from '../src/export/export';
import { selectCurrent, LogRow } from '../src/export/current';
import { sample21 } from './current.test';

const STD = { alignCode: 'LEFT' as const, root: { edge: 'X+' as const, lengthLabel: '', heightLabel: '' } as any };
const asTable = (rows: LogRow[]) => rows.map((r) => EXPORT_HEADERS.map((h) => (r[h] === undefined ? null : r[h]) as string | number | null));
const toLog = (rows: Row[]): LogRow[] => rows.map((r) => ({ ...r, _t: parseWhen(r['측정 일시'])! }));

test('원본 로그 21건 → 호선 3 · 블록 · PIECE · 측정 21', () => {
  const plan = planImport(sample21() as Row[], STD);
  assert.equal(plan.measurements.length, 21);
  assert.equal(plan.skippedRows.length, 0);
  assert.deepEqual(plan.hulls.map((h) => h.hullNo).sort(), ['3529', '3582', '3584']);
  const refs = plan.pieces.filter((p) => p.role === 'REFERENCE');
  assert.equal(refs.length, plan.blocks.length, '블록마다 기준 하나');
  for (const p of plan.pieces.filter((x) => x.role === 'TARGET')) {
    const ref = refs.find((r) => r.id === p.refPieceId);
    assert.ok(ref, `${p.pieceNo} 기준 연결`);
    assert.equal(ref!.blockId, p.blockId);
    assert.equal(p.alignCode, 'LEFT');
    assert.equal(p.bracketType, 'TB');
  }
  for (const m of plan.measurements) {
    assert.equal(m.imported, 'file');
    assert.ok(m.qualityFlags.includes('IMPORTED'));
  }
  const fr = plan.measurements.find((m) => m.id === 'm009')!; // FR110하 08:46:31 합격 2.486
  assert.equal(fr.kind, 'TGT_RECHECK');
  assert.equal(fr.result!.pass, true);
  assert.equal(fr.result!.thetaDeg, 2.486);
  assert.equal(new Date(fr.createdAt).getHours(), 8);
  assert.equal(new Date(fr.createdAt).getMinutes(), 46);
  const ref = plan.measurements.find((m) => m.id === 'm002')!;
  assert.equal(ref.kind, 'REF_RECHECK');
  assert.equal(ref.result, undefined);
  // 품질 플래그 되돌리기
  assert.ok(plan.measurements.find((m) => m.id === 'm010')!.qualityFlags.includes('HEADING_LOST'));
});

test('같은 브라켓의 다른 표기(Fr.108하 / FR108하)는 한 PIECE, 상·중·하는 다른 PIECE', () => {
  const rows = sample21() as Row[];
  rows.push({ ...rows[3], 'PIECE': 'Fr.108하', '측정 일시': '2026-12-18 09:00:00', '측정 ID': 'mx1' });
  rows.push({ ...rows[3], 'PIECE': 'FR108중', '측정 일시': '2026-12-18 09:01:00', '측정 ID': 'mx2' });
  const plan = planImport(rows, STD);
  const blk = plan.blocks.find((b) => b.blockNo === 'S66P')!;
  const names = plan.pieces.filter((p) => p.blockId === blk.id).map((p) => p.pieceNo).sort();
  assert.deepEqual(names, ['FR108상', 'FR108중', 'FR108하', 'FR110하', '기준']);
  const p108 = plan.pieces.find((p) => p.pieceNo === 'FR108하')!;
  assert.equal(plan.measurements.filter((m) => m.pieceId === p108.id).length, 3);
});

test('측정 ID가 없으면 키+일시로 같은 ID (다시 가져와도 같음)', () => {
  const rows = (sample21() as Row[]).map((r) => ({ ...r, '측정 ID': null }));
  const a = planImport(rows, STD).measurements.map((m) => m.id);
  const b = planImport(rows, STD).measurements.map((m) => m.id);
  assert.deepEqual(a, b);
  assert.equal(new Set(a).size, 21);
});

test('빈 값·읽을 수 없는 일시는 건너뛰고 줄 번호를 알려 줌', () => {
  const rows = sample21() as Row[];
  rows[4] = { ...rows[4], '측정 일시': '어제' };
  rows[5] = { ...rows[5], 'PIECE': '' };
  const plan = planImport(rows, STD);
  assert.equal(plan.measurements.length, 19);
  assert.deepEqual(plan.skippedRows.map((s) => s.line), [6, 7]);
});

test('엑셀 날짜 일련번호', () => {
  const t = parseWhen(46374.36563657407)!; // 2026-12-18 08:46:31 (현지)
  const d = new Date(t);
  assert.deepEqual([d.getFullYear(), d.getMonth() + 1, d.getDate(), d.getHours(), d.getMinutes(), d.getSeconds()], [2026, 12, 18, 8, 46, 31]);
  assert.equal(parseWhen('2026.12.18 8:46'), new Date(2026, 11, 18, 8, 46, 0).getTime());
});

test('앱이 만든 원본 로그 XLSX를 그대로 읽음 → 선별 21 → 11 유지', async () => {
  const blob = await toXLSX('측정 기록', EXPORT_HEADERS, asTable(sample21()));
  const rows = await readLogFile(blob, 'x.xlsx');
  assert.equal(rows.length, 21);
  assert.equal(rows[8]['PIECE'], 'FR110하');
  assert.equal(rows[8]['θ(°)'], 2.486);
  assert.equal(selectCurrent(toLog(rows)).rows.length, 11);
});

test('앱이 만든 「측정 결과」 XLSX(현재 유효만)도 읽음', async () => {
  const ce = await buildCurrentExport(sample21(), { photosOf: async () => [] });
  const blob = await currentXLSX(ce, '전체');
  const sheets = await readXlsxSheets(await blob.arrayBuffer());
  assert.deepEqual(sheets.map((s) => s.name), ['측정 결과', 'Export 로그']);
  const rows = tableToRows(sheets.map((s) => s.rows));
  assert.equal(rows.length, 11);
  const plan = planImport(rows, STD);
  assert.equal(plan.measurements.length, 11);
  const fr = plan.measurements.find((m) => m.result?.thetaDeg === 2.486);
  assert.ok(fr);
});

test('엑셀 프로그램이 다시 저장한 형식 (공유 문자열·서식 있는 글자·숫자)', async () => {
  const zip = new JSZip();
  zip.file('xl/workbook.xml', '<workbook xmlns:r="r"><sheets><sheet xmlns:r="r" name="원본 &amp; 로그" sheetId="1" state="visible" r:id="rId1"/></sheets></workbook>');
  // openpyxl·엑셀은 속성 순서가 다르고 Target이 절대 경로일 수 있음
  zip.file('xl/_rels/workbook.xml.rels', '<Relationships><Relationship Type="ws" Target="/xl/worksheets/sheet1.xml" Id="rId1"/></Relationships>');
  const strs = ['호선', '블록', 'PIECE', '측정 일시', '측정 종류', '판정', 'θ(°)', '3582', 'S66P', '재측정', '합격'];
  zip.file('xl/sharedStrings.xml', `<sst>${strs.map((s) => `<si><t>${s}</t></si>`).join('')}<si><r><t>FR</t></r><r><rPr/><t>110하</t></r></si></sst>`);
  const c = (ref: string, i: number) => `<c r="${ref}" t="s"><v>${i}</v></c>`;
  zip.file('xl/worksheets/sheet1.xml', `<worksheet><sheetData>
    <row r="1"><c r="A1" t="inlineStr"><is><t>제목 줄</t></is></c></row>
    <row r="3">${c('A3', 0)}${c('B3', 1)}${c('C3', 2)}${c('D3', 3)}${c('E3', 4)}${c('F3', 5)}${c('G3', 6)}</row>
    <row r="4">${c('A4', 7)}${c('B4', 8)}${c('C4', 11)}<c r="D4" s="3"><v>46374.36563657407</v></c>${c('E4', 9)}${c('F4', 10)}<c r="G4"><v>2.486</v></c></row>
  </sheetData></worksheet>`);
  const buf = await zip.generateAsync({ type: 'uint8array' });
  const rows = await readLogFile(new Blob([buf.buffer as ArrayBuffer]), 'a.xlsx');
  assert.equal(rows.length, 1);
  assert.equal(rows[0]['PIECE'], 'FR110하');
  const plan = planImport(rows, STD);
  assert.equal(plan.measurements[0].result!.thetaDeg, 2.486);
  assert.equal(plan.measurements[0].kind, 'TGT_RECHECK');
  assert.equal(new Date(plan.measurements[0].createdAt).getMinutes(), 46);
  assert.equal(plan.pieces.length, 1, '기준 행이 없으면 대상만');
  assert.equal(plan.pieces[0].refPieceId, undefined);
});

test('CSV (BOM·따옴표·줄바꿈) — 원본 로그·측정 결과', async () => {
  const raw = toCSV(EXPORT_HEADERS, asTable(sample21()));
  const rows = await readLogFile(raw, 'x.csv');
  assert.equal(rows.length, 21);
  assert.equal(planImport(rows, STD).measurements.length, 21);
  const cur = currentCSV(await buildCurrentExport(sample21(), { photosOf: async () => [] }));
  const rows2 = await readLogFile(cur, 'y.csv');
  assert.equal(rows2.length, 11);
  assert.deepEqual(readCsv('a,"b,""c""\n",d\r\n1,2,3'), [['a', 'b,"c"\n', 'd'], ['1', '2', '3']]);
});

test('회사 DRM으로 암호화된 파일은 이유를 알려 줌', async () => {
  const drm = new Blob([new TextEncoder().encode('HHIDRMC\u0000' + 'x'.repeat(100))]);
  await assert.rejects(readLogFile(drm, 'a.xlsx'), /DRM/);
});
