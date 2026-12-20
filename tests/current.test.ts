// §23 내보내기 "현재 유효 측정" 선별 — 요청서의 검증 기준(샘플 21건 → 11건)을 재현한 픽스처
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { selectCurrent, currentTable, LogRow, CURRENT_COLS } from '../src/export/current';

let seq = 0;
function row(hull: string, block: string, piece: string, kind: string, at: string, verdict: string, theta: number | null, y: boolean, flags = ''): LogRow {
  seq++;
  return {
    '호선': hull, '블록': block, 'PIECE': piece, '타입': piece === '기준' ? '' : 'T.BKT.', '기준 PIECE': piece === '기준' ? '' : '기준',
    '측정 종류': kind, '측정 일시': `2026-12-18 ${at}`, '판정': piece === '기준' ? '' : verdict, 'θ(°)': piece === '기준' ? null : theta,
    '허용 각도(°)': piece === '기준' ? null : 3, '품질 플래그': flags, '기기': 'SM-S918N', '장착 프로파일': '기본', '측정자': '홍길동',
    '가이드': '', '최신 측정': y ? 'Y' : '', '방향': '자이로', 'θ 하한(°)': null, 'θ 상한(°)': null,
    '측정 ID': `m${String(seq).padStart(3, '0')}`, '동기화': 'SYNCED',
  };
}

/** 요청서 검증 기준과 같은 모양의 21건 (원본 로그) */
export function sample21(): LogRow[] {
  seq = 0;
  return [
    // 3582/S66P — 최종 4건: 기준, FR108하, FR110하, FR108상
    row('3582', 'S66P', '기준', '기준 측정', '07:50:10', '', null, false),
    row('3582', 'S66P', '기준', '기준 재측정', '08:20:00', '', null, true),
    row('3582', 'S66P', 'FR108하', '초기 측정', '08:05:12', '불합격', 3.62, false),
    row('3582', 'S66P', 'FR108하', '재측정', '08:30:40', '합격', 1.204, true),
    row('3582', 'S66P', 'FR110하', '초기 측정', '08:10:02', '불합격', 3.432, false),
    row('3582', 'S66P', 'FR110하', '재측정', '08:14:55', '불합격', 3.379, false),
    row('3582', 'S66P', 'FR110하', '재측정', '08:22:31', '불합격', 3.265, false),
    row('3582', 'S66P', 'FR110하', '재측정', '08:31:08', '불합격', 3.11, false),
    row('3582', 'S66P', 'FR110하', '재측정', '08:46:31', '합격', 2.486, true),
    row('3582', 'S66P', 'FR108상', '초기 측정', '08:55:00', '합격', 0.912, true, '방향 끊김'),
    // 3529/E25S — 최종 3건: 기준, FR17, FR14
    row('3529', 'E25S', '기준', '기준 측정', '09:10:00', '', null, true),
    row('3529', 'E25S', 'FR17', '초기 측정', '09:20:11', '불합격', 3.8, false),
    row('3529', 'E25S', 'FR14', '초기 측정', '09:25:30', '불합격', 4.1, false),
    row('3529', 'E25S', 'FR17', '재측정', '09:31:02', '합격', 0.77, true),
    row('3529', 'E25S', 'FR14', '재측정', '09:40:45', '합격', 1.95, true, '자세 드리프트 큼'),
    // 3529/E25P — 최종 2건: 기준, FR17 (기준 재측정이 FR17보다 늦음 → 표시)
    row('3529', 'E25P', '기준', '기준 측정', '10:00:00', '', null, false),
    row('3529', 'E25P', 'FR17', '초기 측정', '10:15:20', '합격', 1.1, true),
    row('3529', 'E25P', '기준', '기준 재측정', '10:40:00', '', null, true),
    // 3584/E22P — 최종 2건: 기준, FR30
    row('3584', 'E22P', '기준', '기준 측정', '11:00:00', '', null, true),
    row('3584', 'E22P', 'FR30', '초기 측정', '11:10:00', '불합격', 3.05, false),
    row('3584', 'E22P', 'FR30', '재측정', '11:20:00', '합격', 2.9, true),
  ];
}

const keyOf = (r: LogRow) => `${r['호선']}/${r['블록']}/${r['PIECE']}`;

test('검증 기준: 원본 21건 → 최종 11건, 키별 구성', () => {
  const log = sample21();
  assert.equal(log.length, 21);
  const res = selectCurrent(log);
  assert.equal(res.stats.original, 21);
  assert.equal(res.stats.final, 11);
  assert.equal(res.stats.excluded, 10);
  assert.equal(res.stats.superseded, 10);
  assert.equal(res.warnings.length, 0);
  const byBlock = (h: string, b: string) => res.rows.filter((c) => c.row['호선'] === h && c.row['블록'] === b).map((c) => c.row['PIECE']);
  // 정렬: 기준 먼저, PIECE 자연 정렬
  assert.deepEqual(byBlock('3582', 'S66P'), ['기준', 'FR108상', 'FR108하', 'FR110하']);
  assert.deepEqual(byBlock('3529', 'E25S'), ['기준', 'FR14', 'FR17']);
  assert.deepEqual(byBlock('3529', 'E25P'), ['기준', 'FR17']);
  assert.deepEqual(byBlock('3584', 'E22P'), ['기준', 'FR30']);
  // 호선 → 블록 순
  assert.deepEqual([...new Set(res.rows.map((c) => `${c.row['호선']}/${c.row['블록']}`))], ['3529/E25P', '3529/E25S', '3582/S66P', '3584/E22P']);
});

test('검증 기준: 3582/S66P/FR110하는 08:46:31 합격 θ=2.486만 남고 불합격 4건 제외', () => {
  const res = selectCurrent(sample21());
  const c = res.rows.find((x) => keyOf(x.row) === '3582/S66P/FR110하')!;
  assert.equal(c.row['측정 일시'], '2026-12-18 08:46:31');
  assert.equal(c.row['판정'], '합격');
  assert.equal(c.row['θ(°)'], 2.486);
  assert.equal(c.count, 5);
  assert.equal(c.firstAt, '2026-12-18 08:10:02');
  const gone = res.excluded.filter((e) => keyOf(e.row) === '3582/S66P/FR110하').map((e) => e.row['θ(°)']).sort();
  assert.deepEqual(gone, [3.11, 3.265, 3.379, 3.432]);
  assert.ok(res.excluded.every((e) => e.reason === '이전 측정'));
});

test('규칙 4: 최종 측정의 품질 플래그는 그대로 (이전 값으로 되돌리지 않음)', () => {
  const res = selectCurrent(sample21());
  const a = res.rows.find((x) => keyOf(x.row) === '3582/S66P/FR108상')!;
  assert.equal(a.row['품질 플래그'], '방향 끊김');
  const b = res.rows.find((x) => keyOf(x.row) === '3529/E25S/FR14')!;
  assert.equal(b.row['품질 플래그'], '자세 드리프트 큼');
  assert.equal(b.row['θ(°)'], 1.95);
});

test('규칙 5: 기준 재측정이 PIECE 최종 측정보다 늦으면 표시, 판정은 그대로', () => {
  const res = selectCurrent(sample21());
  const t = currentTable(res);
  const col = t.headers.indexOf('기준 변경 후 미재측정');
  const flagged = t.rows.filter((r) => r[col] === 'Y').map((r) => `${r[0]}/${r[1]}/${r[2]}`);
  assert.deepEqual(flagged, ['3529/E25P/FR17']);
  const fr17 = res.rows.find((x) => keyOf(x.row) === '3529/E25P/FR17')!;
  assert.equal(fr17.row['판정'], '합격');
  // 3582/S66P: 기준 재측정(08:20)이 FR108하 최종(08:30)보다 이르므로 표시 없음
  assert.ok(!res.rows.find((x) => keyOf(x.row) === '3582/S66P/FR108하')!.refChangedAfter);
});

test('Export 열: 기본 16열, 옵션 열은 고를 때만', () => {
  const res = selectCurrent(sample21());
  const t = currentTable(res);
  assert.deepEqual(t.headers, [...CURRENT_COLS]);
  for (const gone of ['최신 측정', 'θ 하한(°)', 'θ 상한(°)', '방향', '기기', '장착 프로파일', '동기화']) assert.ok(!(t.headers as string[]).includes(gone), gone);
  const t2 = currentTable(res, ['기기', '최신 측정']);
  assert.deepEqual(t2.headers.slice(-2), ['최신 측정', '기기']);
  assert.ok(t2.rows.every((r) => r[t2.headers.indexOf('최신 측정')] === 'Y'));
});

test('경고: Y 0건 · 2건 · 불일치 키는 내보내지 않고 경고 목록 (후보 = 측정 일시 최대)', () => {
  seq = 100;
  const log = [
    ...sample21(),
    // Y 없음
    row('3600', 'A10P', 'FR1', '초기 측정', '12:00:00', '불합격', 3.5, false),
    row('3600', 'A10P', 'FR1', '재측정', '12:10:00', '합격', 1.0, false),
    // Y 2건
    row('3600', 'A10P', 'FR2', '초기 측정', '12:01:00', '합격', 1.2, true),
    row('3600', 'A10P', 'FR2', '재측정', '12:11:00', '합격', 0.8, true),
    // Y가 가장 늦은 측정이 아님
    row('3600', 'A10P', 'FR3', '초기 측정', '12:02:00', '합격', 1.3, true),
    row('3600', 'A10P', 'FR3', '재측정', '12:12:00', '불합격', 3.3, false),
  ];
  const res = selectCurrent(log);
  assert.equal(res.stats.original, 27);
  assert.equal(res.stats.final, 11);
  assert.equal(res.stats.warningKeys, 3);
  assert.equal(res.stats.held, 6);
  assert.equal(res.stats.superseded, 10);
  assert.deepEqual(res.warnings.map((w) => [w.piece, w.reason, w.yCount]), [
    ['FR1', "최신 측정 'Y'가 없음", 0], ['FR2', "최신 측정 'Y'가 2건", 2], ['FR3', "'Y' 행이 가장 늦은 측정이 아님", 1]]);
  for (const w of res.warnings) assert.equal(w.candidate['측정 일시'], w.maxAt);
  assert.equal(res.warnings[2].candidate['θ(°)'], 3.3);
  assert.ok(!res.rows.some((c) => c.row['호선'] === '3600'));
});

test('멱등: 입력 순서를 바꿔 여러 번 돌려도 결과가 같음, 원본은 그대로', () => {
  const base = sample21();
  const snapshot = JSON.stringify(base);
  const a = selectCurrent(base);
  const shuffled = base.slice().reverse();
  for (let i = 0; i < shuffled.length; i += 3) [shuffled[i], shuffled[shuffled.length - 1 - i]] = [shuffled[shuffled.length - 1 - i], shuffled[i]];
  const b = selectCurrent(shuffled);
  const c = selectCurrent(base);
  const pack = (r: ReturnType<typeof selectCurrent>) => JSON.stringify({ t: currentTable(r), w: r.warnings, e: r.excluded.map((x) => x.row['측정 ID']), s: r.stats });
  assert.equal(pack(a), pack(b));
  assert.equal(pack(a), pack(c));
  assert.equal(JSON.stringify(base), snapshot); // 원본 행을 바꾸지 않음
});

test('PIECE 이름: FR108 · FR108상 · FR108중 · FR108하는 서로 다른 브라켓 (각각 1행), 표기 차이는 같은 키', () => {
  seq = 200;
  const log = [
    row('3590', 'B10P', '기준', '기준 측정', '13:00:00', '', null, true),
    row('3590', 'B10P', 'FR108', '초기 측정', '13:05:00', '합격', 1.0, true),
    row('3590', 'B10P', 'FR108하', '초기 측정', '13:06:00', '불합격', 3.4, false),
    row('3590', 'B10P', 'FR108상', '초기 측정', '13:07:00', '합격', 0.6, true),
    row('3590', 'B10P', 'FR108중', '초기 측정', '13:08:00', '합격', 0.9, true),
    // 같은 브라켓(FR108하)을 다른 표기로 다시 잼 → 한 키로 묶이고 늦은 측정이 남음
    row('3590', 'B10P', 'Fr.108하', '재측정', '13:20:00', '합격', 1.7, true),
    row('3590', 'B10P', 'FR110하', '초기 측정', '13:09:00', '합격', 2.2, true),
  ];
  const res = selectCurrent(log);
  assert.equal(res.stats.final, 6);
  assert.deepEqual(res.rows.map((c) => c.row['PIECE']), ['기준', 'FR108', 'FR108상', 'FR108중', 'Fr.108하', 'FR110하']);
  const ha = res.rows.find((c) => c.row['PIECE'] === 'Fr.108하')!;
  assert.equal(ha.count, 2);
  assert.equal(ha.row['θ(°)'], 1.7);
  assert.equal(res.warnings.length, 0);
});
