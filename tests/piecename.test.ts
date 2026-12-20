import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pieceKey, parsePieceName, makePieceName } from '../src/db/pieceName';

test('PIECE 키: 위치(상·중·하)는 구분, 표기 차이는 무시', () => {
  const ks = ['FR108', 'FR108상', 'FR108중', 'FR108하'].map(pieceKey);
  assert.equal(new Set(ks).size, 4);
  assert.equal(pieceKey('Fr.108하'), pieceKey('FR108하'));
  assert.equal(pieceKey('fr108 하'), pieceKey('FR108하'));
  assert.notEqual(pieceKey('FR108하'), pieceKey('FR1080하'));
  assert.equal(pieceKey('T-001'), 'T-001');
});

test('PIECE 이름 나누기·만들기', () => {
  assert.deepEqual(parsePieceName('FR108하'), { prefix: 'FR', num: '108', level: '하' });
  assert.deepEqual(parsePieceName('FR108'), { prefix: 'FR', num: '108', level: '' });
  assert.deepEqual(parsePieceName('Fr.45상'), { prefix: 'Fr.', num: '45', level: '상' });
  assert.equal(parsePieceName('T-001'), null);
  assert.equal(parsePieceName('기준'), null);
  assert.equal(makePieceName('FR', '108', '중'), 'FR108중');
});
