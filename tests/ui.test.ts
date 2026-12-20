import { test } from 'node:test';
import assert from 'node:assert/strict';
import { eul } from '../src/math/compare';

// nextPieceNo 는 DOM 모듈에 있어 같은 로직을 여기서 검증
function nextPieceNo(last: string, exists: (no: string) => boolean): string | null {
  const m = /^(.*?)(\d+)(\D*)$/.exec(last);
  if (!m) return null;
  let n = parseInt(m[2], 10);
  for (let i = 0; i < 200; i++) { n++; const c = `${m[1]}${String(n).padStart(m[2].length, '0')}${m[3]}`; if (!exists(c)) return c; }
  return null;
}

test('다음 PIECE 번호: 자릿수 유지, 이미 있는 번호 건너뜀', () => {
  assert.equal(nextPieceNo('T-001', () => false), 'T-002');
  assert.equal(nextPieceNo('Fr.45', () => false), 'Fr.46');
  assert.equal(nextPieceNo('FR108하', () => false), 'FR109하'); // v1.10: 위치(상·중·하)는 유지
  assert.equal(nextPieceNo('FR108', (n) => n === 'FR109'), 'FR110');
  assert.equal(nextPieceNo('Fr.99', (n) => n === 'Fr.100'), 'Fr.101');
  assert.equal(nextPieceNo('P-099', () => false), 'P-100');
  assert.equal(nextPieceNo('B12-7A', () => false), 'B12-8A');
  const have = new Set(['T-002', 'T-003']);
  assert.equal(nextPieceNo('T-001', (n) => have.has(n)), 'T-004');
  assert.equal(nextPieceNo('기준', () => false), null);
});

test('을/를 조사', () => {
  assert.equal(eul('수직판 쪽 끝'), '수직판 쪽 끝을');
  assert.equal(eul('판 상단'), '판 상단을');
  assert.equal(eul('루트'), '루트를');
});
