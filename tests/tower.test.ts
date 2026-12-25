// §17 브라켓 배치: 회사 표준 정렬(밀착 변)·루트변 → 닿는 부재, 칸, 휴대폰 방향
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { towerPlacement, placementText, towerPlanSVG } from '../src/viz/tower';
import { autoRootLabels } from '../src/math/compare';
import { targetGuideSVG } from '../src/viz/guides';

test('왼쪽 변 밀착 + 루트 오른쪽 변 → ② 수직판, 바깥쪽 칸, 머리는 외판 쪽', () => {
  const pl = towerPlacement('LEFT', 'X+');
  assert.equal(pl.member, 'WEB');
  assert.equal(pl.quadrant, 'OUTER');
  assert.equal(pl.head, 'SHELL');
  assert.ok(pl.c[1] > 200 + 5, '③ 보다 바깥쪽');
  assert.ok(pl.c[1] + 76 <= 400, '판 안');
  // 밀착 변(휴대폰 왼쪽 변 = −u 쪽)이 ② (a=0) 를 향함
  assert.ok(Math.abs(pl.touch[0] + pl.u[0]) < 1e-9 && Math.abs(pl.touch[1] + pl.u[1]) < 1e-9);
  assert.ok(Math.abs(pl.c[0] - pl.touch[0] * -45) < 1e-9);
  // 바깥쪽에서 외판을 바라볼 때 휴대폰은 ②의 오른쪽(−r 쪽)
  assert.equal(pl.side, -1);
  const t = placementText(pl, autoRootLabels('LEFT', 'X+'));
  assert.match(t.after, /② 수직판에 붙이세요/);
  assert.match(t.after, /외판 쪽/);
});

test('윗변 밀착 + 루트 부재 너머 → ③ 브라켓, 바깥쪽 칸 (v1.3 표준)', () => {
  const pl = towerPlacement('TOP', 'Y+');
  assert.equal(pl.member, 'BRACKET');
  assert.equal(pl.quadrant, 'OUTER');
  assert.equal(pl.head, 'SHELL');
  assert.ok(pl.c[1] - 76 >= 205);
});

test('루트가 휴대폰 쪽 변이면 ③ 브라켓 외판 쪽 칸', () => {
  const pl = towerPlacement('TOP', 'Y-');
  assert.equal(pl.member, 'BRACKET');
  assert.equal(pl.quadrant, 'INNER');
  assert.equal(pl.head, 'OUT');
  assert.ok(pl.c[1] + 76 <= 195);
});

test('오른쪽 변 밀착 + 루트 왼쪽 변 → ② 수직판, 휴대폰은 ②의 반대편', () => {
  const pl = towerPlacement('RIGHT', 'X-');
  assert.equal(pl.member, 'WEB');
  assert.equal(pl.head, 'SHELL');
  assert.equal(pl.side, 1);
});

test('그림 문자열 생성 (밀착 변·머리 표시 포함)', () => {
  for (const [a, e] of [['LEFT', 'X+'], ['TOP', 'Y+'], ['RIGHT', 'X-'], ['BOTTOM', 'Y-']] as const) {
    const svg = targetGuideSVG(a, e);
    assert.match(svg, /g-touch/);
    assert.match(svg, /g-head/);
    assert.match(towerPlanSVG(a, e, autoRootLabels(a, e)), /tp-touch/);
  }
});

test('안정 유지 시간 기본값 700 ms (v1.6)', async () => {
  const { DEFAULT_SETTINGS } = await import('../src/db/types');
  assert.equal(DEFAULT_SETTINGS.holdMs, 700);
  assert.equal(DEFAULT_SETTINGS.settingsVersion, 8);
  // v1.10: 회사 표준(왼쪽 변 → normal 부재, 루트 오른쪽 변), PIECE 앞부분 'FR'
  assert.equal(DEFAULT_SETTINGS.standardAlign, 'LEFT');
  assert.equal(DEFAULT_SETTINGS.standardRootEdge, 'X+');
  assert.equal(DEFAULT_SETTINGS.piecePrefix, 'FR');
  assert.equal(DEFAULT_SETTINGS.tolAngleDeg, 3);
  assert.equal(DEFAULT_SETTINGS.motionThrDeg, 1);
  assert.equal(DEFAULT_SETTINGS.semThrDeg, 0.05);
});
