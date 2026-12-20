/**
 * 내보내기용 "현재 유효 측정" 선별 (v1.10, §23)
 *
 * 입력: 원본 측정 로그 행(측정 1건 = 1행, 열 이름은 원본 내보내기와 같음). 원본은 바꾸지 않는다.
 * 출력: 키(호선, 블록, PIECE)당 1행 + 경고 목록 + 제외 목록 + 집계.
 *
 * 규칙
 *  1. 키 = (호선, 블록, PIECE). 기준 행은 (호선, 블록, "기준") 한 키.
 *     FR108, FR108상, FR108중, FR108하는 서로 다른 브라켓(다른 키). 표기 차이(대소문자, 'Fr.108')만 같은 키로 본다.
 *  2. 키별로 측정 일시가 가장 늦은 1건. 1차 기준은 최신 측정 = "Y".
 *     "Y"가 정확히 1건이고 그 행의 측정 일시가 키의 최대 측정 일시와 같을 때만 내보낸다.
 *     "Y" 0건·2건 이상·불일치 키는 내보내지 않고 경고 목록으로 보낸다 (후보 = 측정 일시 최대 행).
 *  3. 이전 측정은 제외. 대신 측정 횟수(키 전체 건수)와 최초 측정 일시를 보조 열로 남긴다.
 *  4. 마지막 측정에 품질 플래그가 있어도 이전 값으로 되돌리지 않는다 (그대로 + 플래그 표시).
 *  5. 같은 블록의 기준 측정이 PIECE 최종 측정보다 늦으면 "기준 변경 후 미재측정" = Y. 판정은 그대로.
 * 정렬: 호선 → 블록 → 기준 먼저 → PIECE (숫자는 크기순, 한글 포함 자연 정렬).
 * 같은 입력이면 행 순서와 상관없이 같은 결과 (멱등).
 */

import { pieceKey } from '../db/pieceName';

export type Cell = string | number | null;
/** 원본 로그 1행. 열 이름 → 값. `_t`(측정 시각 ms)가 있으면 초 단위 문자열보다 우선 쓴다. */
export type LogRow = Record<string, Cell> & { _t?: number };

export const REF_PIECE = '기준';

/** Export 기본 열 (요청 순서) */
export const CURRENT_COLS = [
  '호선', '블록', 'PIECE', '타입', '측정 종류', '측정 일시', '판정', 'θ(°)', '허용 각도(°)', '품질 플래그',
  '측정자', '가이드', '측정 ID', '측정 횟수', '최초 측정 일시', '기준 변경 후 미재측정',
] as const;
/** 옵션으로 켤 수 있는 열 (원본에만 있던 열) */
export const OPTIONAL_COLS = ['기준 PIECE', '최신 측정', '방향', 'θ 하한(°)', 'θ 상한(°)', '기기', '장착 프로파일', '동기화'] as const;
export type OptionalCol = (typeof OPTIONAL_COLS)[number];

export interface CurrentRow {
  key: string;
  row: LogRow;          // 선택된 최종 측정 (원본 행 그대로)
  count: number;        // 키 전체 측정 건수
  firstAt: string;      // 최초 측정 일시
  refChangedAfter: boolean; // 규칙 5
  memberIds: string[];  // 키의 모든 측정 ID, 최종 → 오래된 순 (사진 모을 때 사용)
}
export interface KeyWarning {
  hull: string; block: string; piece: string;
  reason: string;
  count: number;
  yCount: number;
  yAt: string;          // Y 행 측정 일시 (여러 건이면 쉼표로)
  maxAt: string;        // 키의 최대 측정 일시
  candidate: LogRow;    // 측정 일시 최대 행 (우선 후보)
}
export interface ExcludedRow { row: LogRow; reason: '이전 측정' | '경고 키 보류' }
export interface CurrentResult {
  rows: CurrentRow[];
  warnings: KeyWarning[];
  excluded: ExcludedRow[];
  stats: { original: number; keys: number; final: number; excluded: number; superseded: number; held: number; warningKeys: number };
}

const collator = new Intl.Collator('ko', { numeric: true, sensitivity: 'base' });
const str = (v: Cell | undefined) => (v === null || v === undefined ? '' : String(v).trim());
const isRef = (piece: string) => piece === REF_PIECE;
/** 비교용 시각: _t(ms) 우선, 없으면 'YYYY-MM-DD HH:MM:SS' 문자열을 ms로 */
function tOf(r: LogRow): number {
  if (typeof r._t === 'number' && isFinite(r._t)) return r._t;
  const s = str(r['측정 일시']);
  const m = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?/.exec(s);
  if (!m) return NaN;
  return Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +(m[6] ?? 0)); // 같은 파일 안 비교용 (시간대 무관)
}
/** 키 안 정렬: 시각 → 측정 ID (같은 시각에도 순서가 늘 같게) */
const byTime = (a: LogRow, b: LogRow) => (tOf(a) - tOf(b)) || collator.compare(str(a['측정 ID']), str(b['측정 ID']));
/** 출력 정렬: 호선 → 블록 → 기준 먼저 → PIECE */
export function compareKey(a: { hull: string; block: string; piece: string }, b: { hull: string; block: string; piece: string }): number {
  return collator.compare(a.hull, b.hull) || collator.compare(a.block, b.block)
    || (isRef(a.piece) === isRef(b.piece) ? 0 : isRef(a.piece) ? -1 : 1)
    || collator.compare(pieceKey(a.piece), pieceKey(b.piece));
}
const keyParts = (r: LogRow) => ({ hull: str(r['호선']), block: str(r['블록']), piece: str(r['PIECE']) });

export function selectCurrent(log: LogRow[]): CurrentResult {
  // 1. 키별로 모으기
  const groups = new Map<string, LogRow[]>();
  for (const r of log) {
    const k = keyParts(r);
    // PIECE는 표기 차이만 무시 (FR108하 = Fr.108하). FR108·FR108상·FR108중·FR108하는 서로 다른 키
    const key = `${k.hull}\u0001${k.block}\u0001${isRef(k.piece) ? REF_PIECE : pieceKey(k.piece)}`;
    (groups.get(key) ?? groups.set(key, []).get(key)!).push(r);
  }
  // 블록별 가장 늦은 기준 측정 시각 (규칙 5)
  const refLatest = new Map<string, number>();
  for (const [key, rows] of groups) {
    const [hull, block, piece] = key.split('\u0001');
    if (!isRef(piece)) continue;
    const t = Math.max(...rows.map(tOf).filter(isFinite));
    if (isFinite(t)) refLatest.set(`${hull}\u0001${block}`, t);
  }

  const out: CurrentRow[] = [];
  const warnings: KeyWarning[] = [];
  const excluded: ExcludedRow[] = [];
  // 표시용 PIECE 이름은 그 키의 가장 늦은 측정 행 그대로
  const keys = [...groups.entries()].map(([key, rows]) => {
    const [hull, block] = key.split('\u0001');
    const last = rows.slice().sort(byTime).pop()!;
    return { key, hull, block, piece: str(last['PIECE']) };
  }).sort((a, b) => compareKey(a, b) || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));

  for (const k of keys) {
    const rows = groups.get(k.key)!.slice().sort(byTime);
    const last = rows[rows.length - 1];
    const maxT = tOf(last);
    const ys = rows.filter((r) => str(r['최신 측정']).toUpperCase() === 'Y');
    // 2. 검증
    let reason = '';
    if (ys.length === 0) reason = "최신 측정 'Y'가 없음";
    else if (ys.length > 1) reason = `최신 측정 'Y'가 ${ys.length}건`;
    else if (!(tOf(ys[0]) === maxT)) reason = "'Y' 행이 가장 늦은 측정이 아님";
    if (reason) {
      warnings.push({
        hull: k.hull, block: k.block, piece: k.piece, reason, count: rows.length, yCount: ys.length,
        yAt: ys.map((r) => str(r['측정 일시'])).join(', '), maxAt: str(last['측정 일시']), candidate: last,
      });
      for (const r of rows) excluded.push({ row: r, reason: '경고 키 보류' });
      continue;
    }
    // 같은 최대 시각에 여러 행이 있으면 'Y' 행을 고른다 (규칙 2의 1차 기준)
    const chosen = ys[0];
    for (const r of rows) if (r !== chosen) excluded.push({ row: r, reason: '이전 측정' });
    const refT = refLatest.get(`${k.hull}\u0001${k.block}`);
    out.push({
      key: k.key, row: chosen, count: rows.length, firstAt: str(rows[0]['측정 일시']),
      refChangedAfter: !isRef(k.piece) && refT !== undefined && refT > tOf(chosen),
      memberIds: [chosen, ...rows.filter((r) => r !== chosen).reverse()].map((r) => str(r['측정 ID'])),
    });
  }
  const held = excluded.filter((e) => e.reason === '경고 키 보류').length;
  return {
    rows: out, warnings, excluded,
    stats: {
      original: log.length, keys: keys.length, final: out.length, excluded: log.length - out.length,
      superseded: log.length - out.length - held, held, warningKeys: warnings.length,
    },
  };
}

/** 최종 행을 표로 (기본 열 + 고른 옵션 열) */
export function currentTable(res: CurrentResult, optional: readonly OptionalCol[] = []): { headers: string[]; rows: Cell[][] } {
  const headers: string[] = [...CURRENT_COLS, ...OPTIONAL_COLS.filter((c) => optional.includes(c))];
  const rows = res.rows.map((c) => headers.map((hd): Cell => {
    if (hd === '측정 횟수') return c.count;
    if (hd === '최초 측정 일시') return c.firstAt;
    if (hd === '기준 변경 후 미재측정') return c.refChangedAfter ? 'Y' : '';
    const v = c.row[hd];
    return v === undefined ? null : v;
  }));
  return { headers, rows };
}

/** Export 로그 문구 (화면·로그 시트 공용) */
export function summaryLine(s: CurrentResult['stats']): string {
  return `원본 ${s.original}건 → 최종 ${s.final}건 (제외 ${s.excluded}건: 이전 측정 ${s.superseded}건, 경고 보류 ${s.held}건) · 경고 ${s.warningKeys}개 키`;
}
