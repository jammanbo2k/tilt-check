// §20 브라켓 타입별 (타워브라켓 T.BKT. / 지주브라켓 S.BKT.) mm 수정 안내
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { evaluate, mmText, RootInfo, DEFAULT_TERMS } from '../src/math/compare';
import { BRACKET_DIMS } from '../src/db/types';
import { V3, DEG, normalize } from '../src/math/vec';

const TERMS = { ...DEFAULT_TERMS, top: '바깥쪽 끝', upVerb: '올리세요', downVerb: '내리세요', hingeLead: '수평판 ', twistLead: '수평판 ', hingeShort: '앞뒤', twistShort: '좌우' } as any;
const ROOT: RootInfo = { edge: 'X+', labelPlus: '왼쪽', labelMinus: '오른쪽' };
const tilt = (ax: number, ay: number): V3 => normalize([-Math.tan(ay * DEG), Math.tan(ax * DEG), 1]);

test('타입 치수: TB 루트 400 × 깊이 430, SB 360 × 360, 두께 20', () => {
  assert.deepEqual([BRACKET_DIMS.TB.rootLenMm, BRACKET_DIMS.TB.depthMm, BRACKET_DIMS.TB.tMm], [400, 430, 20]);
  assert.deepEqual([BRACKET_DIMS.SB.rootLenMm, BRACKET_DIMS.SB.depthMm, BRACKET_DIMS.SB.tMm], [360, 360, 20]);
});

test('mm 표시는 1 mm 단위, 0.5 mm 미만은 "1 mm 미만"', () => {
  assert.equal(mmText(3.75), '4 mm');
  assert.equal(mmText(22.49), '22 mm');
  assert.equal(mmText(0.4), '1 mm 미만');
});

for (const t of ['TB', 'SB'] as const) {
  test(`${t}: 앞뒤 = 깊이×tan, 좌우 = 루트 길이×tan, 판정은 각도 그대로`, () => {
    const d = BRACKET_DIMS[t];
    const base = { uRef: tilt(2, 1), uTgt: tilt(2, 1 + 4), tolAngleDeg: 3, root: ROOT, sigmaThr: 0.26, terms: TERMS };
    const deg = evaluate(base);
    const mm = evaluate({ ...base, guideMm: { depthMm: d.depthMm, rootLenMm: d.rootLenMm, stepMm: 1 } });
    assert.equal(mm.pass, deg.pass);
    assert.deepEqual(mm.codes, deg.codes, '분류는 그대로 (MANUAL 등으로 바뀌지 않음)');
    assert.equal(mm.steps.length, deg.steps.length);
    for (const st of mm.steps) {
      const L = st.kind === 'HINGE' ? d.depthMm : d.rootLenMm;
      const want = Math.round(L * Math.tan(st.mainDeg * DEG));
      assert.ok(st.text.includes(`${want} mm`), `${st.kind}: ${st.text} (기대 ${want} mm)`);
      assert.ok(!st.text.includes('°'), st.text);
    }
    assert.ok(mm.plateTopMm !== undefined && mm.twistShiftMm !== undefined);
  });
}

test('허용 3°: 2.9° 틀어짐은 합격, 3.5°는 수정 필요', () => {
  const ok = evaluate({ uRef: tilt(0, 0), uTgt: tilt(2.9, 0), tolAngleDeg: 3, root: ROOT, sigmaThr: 0.26, terms: TERMS });
  const ng = evaluate({ uRef: tilt(0, 0), uTgt: tilt(3.5, 0), tolAngleDeg: 3, root: ROOT, sigmaThr: 0.26, terms: TERMS });
  assert.equal(ok.pass, true);
  assert.equal(ng.pass, false);
});
