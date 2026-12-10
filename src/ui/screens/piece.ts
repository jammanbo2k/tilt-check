// 작업 블록 설정 / 기준 측정 진입 / 대상 PIECE 번호 입력 / PIECE 상세·편집
import { h, toast, field, svg, fmt } from '../dom';
import { screen, badge } from '../layout';
import { app, ageText } from '../state';
import {
  listHulls, listBlocks, listPieces, findOrCreateHull, findOrCreateBlock, findPiece, savePiece, getPiece,
  piecePath, pathLabel, listTargetsOf, measurementsOf, saveSettings, normNo, latestRef, getHull, getBlock,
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

function standardPieceFields(): Pick<Piece, 'alignCode' | 'root' | 'axesConfirmed'> {
  const s = app.settings;
  return {
    alignCode: s.standardAlign,
    axesConfirmed: true,
    root: { edge: s.standardRootEdge, ...autoRootLabels(s.standardAlign, s.standardRootEdge) },
  };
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

/** 대상 측정: PIECE 번호 한 칸 */
export async function targetEntry(): Promise<HTMLElement> {
  const wb = await workBlock();
  if (!wb) { setTimeout(() => go('#/block?next=' + encodeURIComponent('#/target'))); return screen('대상 측정', '#/', h('p', null, '작업 블록을 먼저 정합니다…')); }
  const ref = await blockReference(wb.block.id);
  const refMeas = ref ? await latestRef(ref.id) : undefined;
  const blockLabel = `${wb.hull.hullNo} / ${wb.block.blockNo}`;
  if (!ref || !refMeas) {
    return screen('대상 측정', '#/', blockCard(blockLabel, '#/target'),
      h('div', { class: 'warnbox' }, h('b', null, '이 블록의 기준 측정이 없습니다.'), h('p', null, '대상을 재기 전에 기준 PIECE를 먼저 측정하세요.'),
        h('a', { class: 'btn primary big', href: '#/ref' }, '기준 측정')));
  }
  const input = h('input', { class: 'piece-input', placeholder: 'PIECE 번호', autocapitalize: 'characters', autocomplete: 'off', enterkeyhint: 'go' }) as HTMLInputElement;
  const submit = async () => {
    const pn = normNo(input.value);
    if (!pn) { input.focus(); return toast('PIECE 번호를 입력하세요.', 'warn'); }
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
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter') submit(); });
  setTimeout(() => input.focus(), 50);
  // 이 블록의 대상 목록 (탭하면 재측정)
  const targets = (await listTargetsOf(ref.id)).sort((a, b) => b.updatedAt - a.updatedAt);
  const rows = await Promise.all(targets.map(async (t) => {
    const last = (await measurementsOf(t.id)).filter((m) => m.result).pop();
    return h('a', { class: 'list-item', href: `#/measure/${t.id}` },
      h('div', null, h('b', null, t.pieceNo), last ? h('div', { class: 'muted' }, ageText(Date.now() - last.createdAt)) : null),
      last?.result ? badge(last.result.pass ? '합격' : `θ ${fmt(last.result.thetaDeg, 2)}°`, last.result.pass ? 'ok' : 'err') : badge('미측정', 'neutral'));
  }));
  return screen('대상 측정', '#/', blockCard(blockLabel, '#/target'),
    h('div', { class: 'card' },
      input,
      h('button', { class: 'btn primary big', onclick: submit }, '측정'),
      h('p', { class: 'hint' }, `기준 측정: ${ageText(Date.now() - refMeas.createdAt)} (유효 ${app.settings.refValidityMin}분)`)),
    rows.length ? h('div', { class: 'card' }, h('h3', null, '이 블록의 대상 (탭하면 다시 측정)'), rows) : null);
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
      } }, '저장')));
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
      r ? h('div', { class: 'right' }, badge(r.pass ? '합격' : '불합격', r.pass ? 'ok' : 'err'), h('div', { class: 'muted' }, `θ ${fmt(r.thetaDeg, 2)}°`))
        : h('div', { class: 'right' }, h('div', null, `α ${fmt(m.alphaDeg, 1)}°`), m.driftDeg !== undefined ? h('div', { class: 'muted' }, `드리프트 ${fmt(m.driftDeg, 3)}°`) : null));
  });
  const extra: HTMLElement[] = [];
  if (p.role === 'REFERENCE') {
    const tg = await listTargetsOf(p.id);
    const tgEls = await Promise.all(tg.map(async (t) => {
      const last = (await measurementsOf(t.id)).filter((m) => m.result).pop();
      return h('a', { class: 'list-item', href: `#/piece/${t.id}` }, h('b', null, t.pieceNo),
        last?.result ? badge(last.result.pass ? '합격' : last.result.codes.filter((c) => c !== 'UNOBS').map((c) => CODE_LABEL[c]).join('·'), last.result.pass ? 'ok' : 'err') : badge('미측정', 'neutral'));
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
      h('div', { class: 'row between' }, badge(`${ROLE_LABEL[p.role]} PIECE`, p.role === 'REFERENCE' ? 'info' : 'neutral'), h('a', { class: 'btn small', href: `#/piece/${p.id}/edit` }, '번호·메모 편집')),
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
