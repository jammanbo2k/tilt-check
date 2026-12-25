// 작업 블록 설정 / 기준 측정 진입 / 대상 PIECE 번호 입력 / PIECE 상세·편집
import { h, toast, field, svg, fmt, ask } from '../dom';
import { screen, tabScreen, badge } from '../layout';
import { linkLine } from '../headingStatus';
import { pocketButton, isPocket, pocketSoon } from '../pocket';
import { pieceKey, parsePieceName, makePieceName, LEVELS, LEVEL_LABEL, Level } from '../../db/pieceName';
import { BRACKET_DIMS } from '../../db/types';
import { verdictOfM, verdictText, VERDICT_BADGE, VERDICT_ICO, VERDICT_CLS, thetaText } from '../verdict';
import { app, ageText } from '../state';
import {
  listHulls, listBlocks, listPieces, findOrCreateHull, findOrCreateBlock, findPiece, savePiece, getPiece,
  piecePath, pathLabel, listTargetsOf, measurementsOf, saveSettings, normNo, latestRef, getHull, getBlock, movePieceToBlock,
} from '../../db/repo';
import { Piece, Block, Hull, CODE_LABEL, KIND_LABEL, QUALITY_FLAG_LABEL } from '../../db/types';
import { uuid } from '../../db/idb';
import { ALIGN_LABEL } from '../../math/frames';
import { alignSensitivityDeg, autoRootLabels } from '../../math/compare';
import { alignPicto, rootPicto } from '../pictos';
import { go } from '../router';

const ROLE_LABEL = { REFERENCE: '기준', TARGET: '대상' } as const;

function regexOk(pattern: string, v: string): boolean {
  if (!pattern) return true;
  try { return new RegExp(pattern).test(v); } catch { return true; }
}

/** 현재 작업 블록 (설정에 기억된 호선·블록) */
export async function workBlock(): Promise<{ hull: Hull; block: Block } | null> {
  const s = app.settings;
  if (!s.lastHullNo || !s.lastBlockNo) return null;
  const hull = (await listHulls()).find((x) => x.hullNo === s.lastHullNo);
  if (!hull) return null;
  const block = (await listBlocks(hull.id)).find((b) => b.blockNo === s.lastBlockNo);
  return block ? { hull, block } : null;
}

/** 블록의 기준 PIECE (블록당 1개) */
export async function blockReference(blockId: string): Promise<Piece | undefined> {
  return (await listPieces(blockId)).find((p) => p.role === 'REFERENCE');
}

export function standardPieceFields(): Pick<Piece, 'alignCode' | 'root' | 'axesConfirmed'> {
  const s = app.settings;
  return {
    alignCode: s.standardAlign,
    axesConfirmed: true,
    root: { edge: s.standardRootEdge, ...autoRootLabels(s.standardAlign, s.standardRootEdge) },
  };
}

/** 한 글자만 더하거나 빠지거나 바뀐 번호인지 (E27S ↔ E270S). 끝 글자만 다른 좌·우현(E27P/E27S)과 연속 번호는 정상으로 본다 */
export function similarNo(a: string, b: string): boolean {
  if (a === b || Math.abs(a.length - b.length) !== 1) return false;
  const [s, l] = a.length < b.length ? [a, b] : [b, a];
  for (let i = 0; i < l.length; i++) if (l.slice(0, i) + l.slice(i + 1) === s) return true;
  return false;
}

/** 작업 블록 설정·변경 */
export async function blockScreen(_p: any, q: URLSearchParams): Promise<HTMLElement> {
  const s = app.settings;
  const next = q.get('next') || '#/';
  const hull = h('input', { value: s.lastHullNo, placeholder: '예: 8123', autocapitalize: 'characters', list: 'hull-list' }) as HTMLInputElement;
  const block = h('input', { value: s.lastBlockNo, placeholder: '예: B12P', autocapitalize: 'characters' }) as HTMLInputElement;
  const hulls = await listHulls();
  // 최근 블록 바로 선택
  const recent: { hull: Hull; block: Block }[] = [];
  for (const hh of hulls) for (const b of await listBlocks(hh.id)) recent.push({ hull: hh, block: b });
  recent.sort((a, b) => b.block.updatedAt - a.block.updatedAt);
  const save = async (hn: string, bn: string) => {
    hn = normNo(hn); bn = normNo(bn);
    if (!hn || !bn) return toast('호선과 블록을 입력하세요.', 'warn');
    if (!regexOk(s.hullRegex, hn) || !regexOk(s.blockRegex, bn)) return toast('번호 형식이 설정의 규칙과 다릅니다.', 'warn');
    const known = hulls.find((x) => normNo(x.hullNo) === hn);
    if (known) {
      const names = (await listBlocks(known.id)).map((b) => b.blockNo);
      const near = names.some((x) => normNo(x) === bn) ? undefined : names.find((x) => similarNo(normNo(x), bn));
      if (near) {
        const v = await ask('블록 번호를 확인하세요', `${hn}에 비슷한 블록 ${near}이(가) 이미 있습니다. 지금 입력한 번호는 ${bn}입니다.`, [
          { label: `${near}으로 작업`, value: 'near', kind: 'primary' }, { label: `${bn}은 새 블록`, value: 'new' }]);
        if (!v) return;
        if (v === 'near') bn = normNo(near);
      }
    }
    const hh = await findOrCreateHull(hn);
    await findOrCreateBlock(hh.id, bn);
    await saveSettings({ lastHullNo: hn, lastBlockNo: bn });
    toast(`작업 블록: ${hn} / ${bn}`, 'ok');
    go(next);
  };
  return screen('작업 블록', '#/',
    h('div', { class: 'card' },
      h('datalist', { id: 'hull-list' }, hulls.map((x) => h('option', { value: x.hullNo }))),
      h('p', { class: 'hint' }, '한 번 정하면 다른 블록으로 옮길 때까지 계속 씁니다.'),
      h('div', { class: 'grid2f' }, field('호선', hull), field('블록', block)),
      h('button', { class: 'btn primary big', onclick: () => save(hull.value, block.value) }, '이 블록으로 작업')),
    recent.length ? h('div', { class: 'card' }, h('h3', null, '최근 블록'),
      recent.slice(0, 8).map((r) => h('button', { class: 'list-item as-btn', onclick: () => save(r.hull.hullNo, r.block.blockNo) },
        h('b', null, `${r.hull.hullNo} / ${r.block.blockNo}`), h('span', { class: 'muted' }, '선택')))) : null);
}

/** 기준 측정: 블록의 기준 PIECE로 바로 이동 (없으면 자동 생성) */
export async function refEntry(): Promise<HTMLElement> {
  const wb = await workBlock();
  if (!wb) { setTimeout(() => go('#/block?next=' + encodeURIComponent('#/ref'))); return screen('기준 측정', '#/', h('p', null, '작업 블록을 먼저 정합니다…')); }
  let ref = await blockReference(wb.block.id);
  if (!ref) {
    ref = await savePiece({
      id: uuid(), blockId: wb.block.id, pieceNo: '기준', role: 'REFERENCE', ...standardPieceFields(),
      createdAt: Date.now(), updatedAt: Date.now(),
    });
  }
  setTimeout(() => go(`#/measure/${ref!.id}`));
  return screen('기준 측정', '#/', h('p', null, '이동 중…'));
}

/** 마지막 번호의 끝 숫자를 1 올린 다음 번호 (자릿수 유지). 이미 있으면 계속 올림 */
export function nextPieceNo(last: string, exists: (no: string) => boolean): string | null {
  const m = /^(.*?)(\d+)(\D*)$/.exec(last);
  if (!m) return null;
  let n = parseInt(m[2], 10);
  for (let i = 0; i < 200; i++) {
    n++;
    const cand = `${m[1]}${String(n).padStart(m[2].length, '0')}${m[3]}`;
    if (!exists(cand)) return cand;
  }
  return null;
}

/** 대상 측정: PIECE 번호 한 칸 */
export async function targetEntry(): Promise<HTMLElement> {
  const wb = await workBlock();
  if (!wb) { setTimeout(() => go('#/block?next=' + encodeURIComponent('#/target'))); return screen('대상 측정', '#/', h('p', null, '작업 블록을 먼저 정합니다…')); }
  const ref = await blockReference(wb.block.id);
  const refMeas = ref ? await latestRef(ref.id) : undefined;
  const blockLabel = `${wb.hull.hullNo}  ${wb.block.blockNo}`;
  if (!ref || !refMeas) {
    return tabScreen('target', '대상 측정', {}, blockCard(blockLabel, '#/target'),
      h('div', { class: 'card' }, h('h3', null, '이 블록의 기준을 먼저 재세요'), h('p', { class: 'muted' }, '대상 PIECE는 같은 블록의 기준과 비교합니다.'),
        h('a', { class: 'btn primary big', href: '#/ref' }, '기준 측정')));
  }
  const all = await listPieces(wb.block.id);
  const keys = new Set(all.map((p) => pieceKey(p.pieceNo)));
  const targets = all.filter((p) => p.role === 'TARGET').sort((a, b) => b.createdAt - a.createdAt);
  const suggestion = targets[0] ? nextPieceNo(targets[0].pieceNo, (n) => keys.has(pieceKey(n))) : null;

  // PIECE 번호 = 앞부분(기본 'FR') + 프레임 번호 + 위치(없음·상·중·하). FR108, FR108상, FR108중, FR108하는 서로 다른 브라켓 (v1.10)
  const prefix = app.settings.piecePrefix ?? 'FR';
  const input = h('input', { class: 'piece-input', placeholder: '번호', inputmode: 'numeric', pattern: '[0-9]*', autocomplete: 'off', enterkeyhint: 'go', 'aria-label': `PIECE 번호 (${prefix} 뒤 숫자)` }) as HTMLInputElement;
  // 위치 기본값: 마지막으로 잰 브라켓과 같은 위치 (같은 높이의 프레임을 이어서 재는 경우가 많음)
  let level: Level = (targets[0] && parsePieceName(targets[0].pieceNo)?.level) || '';
  const preview = h('b', { class: 'piece-preview' });
  const nameNow = () => { const n = input.value.replace(/[^0-9]/g, ''); return n ? makePieceName(prefix, n, level) : ''; };
  const refresh = () => {
    preview.textContent = nameNow() || `${prefix}○○${level}`;
    levelBtns.forEach((b) => { const on = b.dataset.level === level; b.classList.toggle('on', on); b.setAttribute('aria-pressed', String(on)); });
  };
  const levelBtns = LEVELS.map((lv) => {
    const b = h('button', { class: 'seg', type: 'button', 'aria-pressed': 'false', onclick: () => { level = lv; refresh(); } }, LEVEL_LABEL[lv]) as HTMLButtonElement;
    b.dataset.level = lv;
    return b;
  });
  input.addEventListener('input', () => { const v = input.value.replace(/[^0-9]/g, ''); if (v !== input.value) input.value = v; refresh(); });
  const start = async (name: string) => {
    const pn = name.trim().replace(/\s+/g, '');
    if (!pn) { input.focus(); return toast(`${prefix} 뒤 번호를 입력하세요.`, 'warn'); }
    if (!regexOk(app.settings.pieceRegex, pn)) return toast('PIECE 번호 형식이 설정의 규칙과 다릅니다.', 'warn');
    let p = await findPiece(wb.block.id, pn);
    if (p && p.role === 'REFERENCE') return toast('기준 PIECE 번호입니다. 다른 번호를 입력하세요.', 'warn');
    if (!p) {
      p = await savePiece({
        id: uuid(), blockId: wb.block.id, pieceNo: pn, role: 'TARGET', refPieceId: ref.id, ...standardPieceFields(),
        createdAt: Date.now(), updatedAt: Date.now(),
      });
    }
    go(`#/measure/${p.id}`);
  };
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter') start(nameNow()); });
  refresh();
  // 기준 측정 직후에는 곧 주머니 모드가 되므로 자판을 띄우지 않는다 (v1.9.1)
  setTimeout(() => { if (!suggestion && !isPocket() && !pocketSoon()) input.focus(); }, 60);
  const rows = await Promise.all(targets.slice(0, 30).map(async (t) => {
    const last = (await measurementsOf(t.id)).filter((m) => m.result).pop();
    return h('a', { class: 'res-row', href: last ? `#/result/${last.id}` : `#/measure/${t.id}` },
      h('span', { class: `res-ico ${!last ? 'r' : VERDICT_CLS[verdictOfM(last)]}` }, !last ? '·' : VERDICT_ICO[verdictOfM(last)]),
      h('div', null, h('b', null, t.pieceNo, t.bracketType ? h('span', { class: 'type-tag' }, BRACKET_DIMS[t.bracketType].code) : null), h('span', { class: 'when' }, last ? ageText(Date.now() - last.createdAt) : '측정 전')),
      h('div', { class: 'val' }, last ? thetaText(last.result!) : '', h('small', null, !last ? '' : verdictText(last))));
  }));
  return tabScreen('target', '대상 측정', {}, blockCard(blockLabel, '#/target'),
    h('div', { class: 'piece-entry' },
      h('label', { class: 'flabel' }, 'PIECE 번호'),
      h('div', { class: 'piece-field' }, h('span', { class: 'piece-prefix' }, prefix), input),
      h('div', { class: 'piece-level' }, h('span', { class: 'flabel' }, '위치'), h('div', { class: 'segbar' }, levelBtns)),
      h('div', { class: 'piece-name-line' }, h('span', null, 'PIECE'), preview),
      suggestion ? h('button', { class: 'next-chip', onclick: () => start(suggestion) }, h('span', null, '다음 번호'), h('b', null, suggestion)) : null,
      h('button', { class: 'btn primary big', onclick: () => start(nameNow()) }, '확인'),
      h('span', { class: 'hint', style: { textAlign: 'center' } }, `기준 측정 ${ageText(Date.now() - refMeas.createdAt)} · 유효 ${app.settings.refValidityMin}분`)),
    linkLine(refMeas, () => pocketButton(refMeas)),
    rows.length ? h('div', { class: 'section-title' }, `이 블록의 PIECE ${targets.length}개`) : null,
    rows.length ? h('div', { class: 'card' }, rows) : null);
}

export function blockCard(label: string, next: string): HTMLElement {
  return h('div', { class: 'block-card' },
    h('div', null, h('small', null, '작업 블록'), h('b', null, label)),
    h('a', { class: 'btn small', href: `#/block?next=${encodeURIComponent(next)}` }, '변경'));
}

/** 편집: 번호·메모만 (정렬·루트는 회사 표준) */
export async function pieceFormScreen(params: Record<string, string>): Promise<HTMLElement> {
  const p = await getPiece(params.id);
  if (!p) throw new Error('PIECE를 찾을 수 없습니다.');
  const pieceI = h('input', { value: p.pieceNo }) as HTMLInputElement;
  const note = h('input', { value: p.note ?? '' }) as HTMLInputElement;
  // 다른 블록에서 잰 것으로 잘못 기록했을 때 옮기기 (§26)
  const here = await piecePath(p);
  const others: { hull: Hull; block: Block }[] = [];
  if (p.role === 'TARGET') for (const hh of await listHulls()) for (const b of await listBlocks(hh.id)) if (b.id !== p.blockId) others.push({ hull: hh, block: b });
  const moveSel = h('select', null, h('option', { value: '' }, '블록을 고르세요'), others.map((o) => h('option', { value: o.block.id }, `${o.hull.hullNo} / ${o.block.blockNo}`))) as HTMLSelectElement;
  const moveCard = others.length ? h('div', { class: 'card' }, h('h3', null, '다른 블록으로 옮기기'),
    h('p', { class: 'hint' }, `지금 ${here.hull.hullNo} / ${here.block.blockNo}에 있습니다. 작업 블록을 잘못 두고 쟀을 때 쓰세요. 측정값과 판정은 바뀌지 않습니다.`),
    field('옮길 블록', moveSel),
    h('button', { class: 'btn', onclick: async () => {
      const to = others.find((o) => o.block.id === moveSel.value);
      if (!to) return toast('옮길 블록을 고르세요.', 'warn');
      const label = `${to.hull.hullNo} / ${to.block.blockNo}`;
      const v = await ask('블록 옮기기', `${p.pieceNo}의 측정 ${(await measurementsOf(p.id)).length}건을 ${label}(으)로 옮깁니다.`, [{ label: '옮기기', value: 'y', kind: 'primary' }, { label: '취소', value: '' }]);
      if (v !== 'y') return;
      try { const id = await movePieceToBlock(p, to.block.id); toast(`${label}(으)로 옮겼습니다.`, 'ok'); go(`#/piece/${id}`); } catch (e: any) { toast(String(e.message ?? e), 'err'); }
    } }, '옮기기')) : null;
  return screen('PIECE 편집', `#/piece/${p.id}`,
    h('div', { class: 'card' },
      field('PIECE 번호', pieceI), field('메모', note),
      h('button', { class: 'btn primary big', onclick: async () => {
        if (!normNo(pieceI.value)) return toast('번호를 입력하세요.', 'warn');
        try {
          await savePiece({ ...p, pieceNo: pieceI.value, note: note.value.trim() || undefined });
          toast('저장했습니다.', 'ok');
          go(`#/piece/${p.id}`);
        } catch (e: any) { toast(String(e.message ?? e), 'err'); }
      } }, '저장')), moveCard);
}

/** PIECE 상세 */
export async function pieceDetailScreen(params: Record<string, string>): Promise<HTMLElement> {
  const p = await getPiece(params.id);
  if (!p) throw new Error('PIECE를 찾을 수 없습니다.');
  const pp = await piecePath(p);
  const ms = await measurementsOf(p.id);
  const items = ms.slice().reverse().map((m) => {
    const r = m.result;
    return h('a', { class: 'list-item', href: `#/result/${m.id}` },
      h('div', null,
        h('b', null, KIND_LABEL[m.kind]),
        h('div', { class: 'muted' }, `${new Date(m.createdAt).toLocaleString()} · ${m.inspector}`),
        m.qualityFlags.length ? h('div', { class: 'flags' }, m.qualityFlags.map((f) => h('span', { class: 'flag' }, QUALITY_FLAG_LABEL[f] ?? f))) : null),
      r ? h('div', { class: 'right' }, badge(verdictText(m), VERDICT_BADGE[verdictOfM(m)]), h('div', { class: 'muted' }, `θ ${thetaText(r)}`))
        : h('div', { class: 'right' }, h('div', null, `α ${fmt(m.alphaDeg, 1)}°`), m.driftDeg !== undefined ? h('div', { class: 'muted' }, `드리프트 ${fmt(m.driftDeg, 3)}°`) : null));
  });
  const extra: HTMLElement[] = [];
  if (p.role === 'REFERENCE') {
    const tg = await listTargetsOf(p.id);
    const tgEls = await Promise.all(tg.map(async (t) => {
      const last = (await measurementsOf(t.id)).filter((m) => m.result).pop();
      return h('a', { class: 'list-item', href: `#/piece/${t.id}` }, h('b', null, t.pieceNo),
        last?.result ? badge(verdictOfM(last) === 'FAIL' ? last.result.codes.filter((c) => c !== 'UNOBS').map((c) => CODE_LABEL[c]).join('·') : verdictText(last), VERDICT_BADGE[verdictOfM(last)]) : badge('미측정', 'neutral'));
    }));
    const lr = await latestRef(p.id);
    extra.push(h('div', { class: 'card' },
      h('h3', null, '최근 기준 측정'),
      lr ? h('table', { class: 'kv' },
        h('tr', null, h('th', null, '측정'), h('td', null, `${ageText(Date.now() - lr.createdAt)} (유효 ${app.settings.refValidityMin}분)`)),
        h('tr', null, h('th', null, '면 기울기 α'), h('td', null, `${fmt(lr.alphaDeg, 2)}°`)),
        h('tr', null, h('th', null, '마킹선 1° 이탈 시 오차'), h('td', null, `≈ ${fmt(alignSensitivityDeg(lr.alphaDeg), 3)}°`))) : h('p', { class: 'muted' }, '아직 기준 측정이 없습니다.')),
      h('div', { class: 'card' }, h('h3', null, `이 블록의 대상 PIECE (${tg.length})`), tgEls.length ? tgEls : h('p', { class: 'muted' }, '없음')));
  } else if (p.root) {
    extra.push(h('div', { class: 'card' }, h('h3', null, '루트선'),
      svg(rootPicto(p.root.edge, { align: p.alignCode, labelPlus: p.root.labelPlus, labelMinus: p.root.labelMinus, customHAngleDeg: p.root.customHAngleDeg, size: 220 }))));
  }
  const hasTgt = ms.some((m) => m.kind.startsWith('TGT'));
  return screen(pathLabel(pp), '#/records',
    h('div', { class: 'card' },
      h('div', { class: 'row between' }, badge(`${ROLE_LABEL[p.role]} PIECE`, p.role === 'REFERENCE' ? 'info' : 'neutral'), h('a', { class: 'btn small', href: `#/piece/${p.id}/edit` }, '번호·블록 편집')),
      h('table', { class: 'kv' },
        h('tr', null, h('th', null, '정렬'), h('td', null, `${ALIGN_LABEL[p.alignCode]}을 normal 부재에 밀착`)),
        p.note ? h('tr', null, h('th', null, '메모'), h('td', null, p.note)) : null),
      svg(alignPicto(p.alignCode, 180))),
    ...extra,
    h('div', { class: 'card' }, h('h3', null, `측정 이력 (${ms.length})`), items.length ? items : h('p', { class: 'muted' }, '없음')),
    h('div', { class: 'sticky-actions' },
      p.role === 'REFERENCE'
        ? h('a', { class: 'btn primary big', href: `#/measure/${p.id}` }, ms.length ? '기준 재측정' : '기준 측정')
        : h('div', { class: 'row gap' },
          h('a', { class: 'btn primary', href: `#/measure/${p.id}` }, hasTgt ? '다시 측정' : '측정'),
          hasTgt ? h('a', { class: 'btn', href: `#/live/${p.id}` }, '실시간 맞춤') : null)));
}

export { getHull, getBlock };
