/**
 * PIECE 이름 규칙 (v1.10)
 *   앞부분(기본 'FR') + 프레임 번호 + 위치(없음·상·중·하)
 *   FR108, FR108상, FR108중, FR108하 는 서로 다른 브라켓이다.
 * 같은 브라켓을 가리키는 표기 차이(대소문자, 공백, 'FR.108' 의 점)는 같은 것으로 본다.
 */
export const LEVELS = ['', '상', '중', '하'] as const;
export type Level = (typeof LEVELS)[number];
export const LEVEL_LABEL: Record<Level, string> = { '': '없음', '상': '상', '중': '중', '하': '하' };

/** 묶음·찾기용 키: 대소문자·공백 무시, 앞부분 뒤 점 무시 ('Fr.108하' = 'FR108하'). 위치(상·중·하)는 구분 */
export function pieceKey(name: string): string {
  return name.normalize('NFC').replace(/\s+/g, '').toUpperCase().replace(/^([A-Z]+)\.(?=\d)/, '$1');
}

/** 'FR108하' → { prefix: 'FR', num: '108', level: '하' }. 규칙과 다른 이름(예: T-001, 기준)은 null */
export function parsePieceName(name: string): { prefix: string; num: string; level: Level } | null {
  const m = /^([A-Za-z]*\.?)(\d+)(상|중|하)?$/.exec(name.normalize('NFC').trim());
  return m ? { prefix: m[1], num: m[2], level: (m[3] ?? '') as Level } : null;
}

export const makePieceName = (prefix: string, num: string, level: Level) => `${prefix}${num}${level}`;
