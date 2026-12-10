// PIECE 찾기 / 등록·편집 / 상세
import { h, toast, field, numInput, numVal, svg, fmt } from '../dom';
import { screen, badge } from '../layout';
import { app, ageText } from '../state';
import {
  listHulls, listBlocks, listPieces, findOrCreateHull, findOrCreateBlock, findPiece, savePiece, getPiece,
  piecePath, pathLabel, listReferencePieces, listTargetsOf, measurementsOf, saveSettings, normNo, getHull, getBlock, latestRef,
} from '../../db/repo';
import { Piece, PieceRole, CODE_LABEL, KIND_LABEL, QUALITY_FLAG_LABEL } from '../../db/types';
import { uuid } from '../../db/idb';
import { AlignCode, ALIGN_CODES, ALIGN_LABEL } from '../../math/frames';
import { RootEdge, alignSensitivityDeg } from '../../math/compare';
import { alignPicto, rootPicto } from '../pictos';
import { go } from '../router';

const ROLE_LABEL: Record<PieceRole, string> = { REFERENCE: '기준', TARGET: '대상' };

function regexOk(pattern: string, v: string): boolean {
  if (!pattern) return true;
  try { return new RegExp(pattern).test(v); } catch { return true; }
}

/** 호선/블록/PIECE 번호로 찾기 → 있으면 측정, 없으면 등록 */
export async function findScreen(_p: any, q: URLSearchParams): Promise<HTMLElement> {
  const role = (q.get('role') as PieceRole) || 'TARGET';
  const s = app.settings;
  const hull = h('input', { value: s.lastHullNo, placeholder: '예: 8123', autocapitalize: 'characters' }) as HTMLInputElement;
  const block = h('input', { value: s.lastBlockNo, placeholder: '예: B12P', autocapitalize: 'characters' }) as HTMLInputElement;
  const piece = h('input', { placeholder: '예: P-031', autocapitalize: 'characters' }) as HTMLInputElement;
  const list = h('div', { class: 'list' });
  const hulls = await listHulls();
  const dl = h('datalist', { id: 'hull-list' }, hulls.map((x) => h('option', { value: x.hullNo })));
  hull.setAttribute('list', 'hull-list');

  async function refreshList() {
    list.replaceChildren();
    const hn = normNo(hull.value), bn = normNo(block.value);
    if (!hn || !bn) return;
    const hh = hulls.find((x) => x.hullNo === hn);
    if (!hh) return;
    const bl = (await listBlocks(hh.id)).find((b) => b.blockNo === bn);
    if (!bl) return;
    const ps = (await listPieces(bl.id)).sort((a, b) => a.pieceNo.localeCompare(b.pieceNo));
    const filt = ps.filter((p) => !piece.value.trim() || p.pieceNo.includes(normNo(piece.value)));
    list.append(h('div', { class: 'muted' }, `이 블록의 PIECE ${ps.length}개`),
      ...filt.map((p) => h('a', { class: 'list-item', href: `#/piece/${p.id}` }, h('b', null, p.pieceNo), badge(ROLE_LABEL[p.role], p.role === 'REFERENCE' ? 'info' : 'neutral'))));
  }
  [hull, block, piece].forEach((i) => i.addEventListener('input', refreshList));
  refreshList();

  const next = async () => {
    const hn = normNo(hull.value), bn = normNo(block.value), pn = normNo(piece.value);
    if (!hn || !bn || !pn) { toast('호선·블록·PIECE 번호를 모두 입력하세요.', 'warn'); return; }
    if (!regexOk(s.hullRegex, hn) || !regexOk(s.blockRegex, bn) || !regexOk(s.pieceRegex, pn)) { toast('번호 형식이 설정의 규칙과 다릅니다.', 'warn'); return; }
    await saveSettings({ lastHullNo: hn, lastBlockNo: bn });
    const hh = hulls.find((x) => x.hullNo === hn);
    if (hh) {
      const bl = (await listBlocks(hh.id)).find((b) => b.blockNo === bn);
      if (bl) {
        const ex = await findPiece(bl.id, pn);
        if (ex) { go(`#/measure/${ex.id}`); return; }
      }
    }
    go(`#/piece-new?role=${role}&hull=${encodeURIComponent(hn)}&block=${encodeURIComponent(bn)}&piece=${encodeURIComponent(pn)}`);
  };

  return screen(role === 'REFERENCE' ? '기준 PIECE 측정' : '대상 PIECE 측정', '#/',
    h('div', { class: 'card' }, dl,
      field('호선 (Hull No.)', hull), field('블록 (Block No.)', block), field('PIECE No.', piece),
      h('button', { class: 'btn primary big', onclick: next }, '다음'),
      h('p', { class: 'hint' }, '등록된 PIECE면 바로 측정, 처음이면 등록 화면으로 넘어갑니다.')),
    h('div', { class: 'card' }, list));
}

/** 등록·편집 */
export async function pieceFormScreen(params: Record<string, string>, q: URLSearchParams): Promise<HTMLElement> {
  const s = app.settings;
  const editing = params.id ? await getPiece(params.id) : undefined;
  let hullNo = q.get('hull') ?? '', blockNo = q.get('block') ?? '', pieceNo = q.get('piece') ?? '';
  if (editing) {
    const pp = await piecePath(editing);
    hullNo = pp.hull.hullNo; blockNo = pp.block.blockNo; pieceNo = editing.pieceNo;
  }
  let role: PieceRole = editing?.role ?? ((q.get('role') as PieceRole) || 'TARGET');
  let align: AlignCode = editing?.alignCode ?? 'TOP';
  const r0 = editing?.root;
  let edge: RootEdge = r0?.edge ?? 'Y-';

  const hullI = h('input', { value: hullNo }) as HTMLInputElement;
  const blockI = h('input', { value: blockNo }) as HTMLInputElement;
  const pieceI = h('input', { value: pieceNo }) as HTMLInputElement;
  const L = numInput(editing?.normalMemberLengthMm, { min: 1, placeholder: 'mm', required: true });
  const tolA = numInput(editing?.toleranceAngleDeg, { placeholder: `기본 ${s.tolAngleDeg}` });
  const tolT = numInput(editing?.toleranceTipMm, { placeholder: `기본 ${s.tolTipMm}` });
  const note = h('input', { value: editing?.note ?? '' }) as HTMLInputElement;

  // 정렬 코드
  const alignPrev = svg(alignPicto(align, 200));
  const alignBtns = ALIGN_CODES.map((c) => h('button', { class: `seg ${c === align ? 'on' : ''}`, onclick: () => { align = c; alignBtns.forEach((b, i) => b.classList.toggle('on', ALIGN_CODES[i] === c)); alignPrev.innerHTML = alignPicto(c, 200); updRoot(); } }, ALIGN_LABEL[c]));

  // 대상 전용
  const refs = (await listReferencePieces());
  const refPaths = await Promise.all(refs.map(async (r) => ({ r, label: pathLabel(await piecePath(r)) })));
  refPaths.sort((a, b) => (a.label.startsWith(`${normNo(hullNo)} / ${normNo(blockNo)}`) ? -1 : 0) - (b.label.startsWith(`${normNo(hullNo)} / ${normNo(blockNo)}`) ? -1 : 0));
  const refSel = h('select', null, h('option', { value: '' }, '— 기준 PIECE 선택 —'),
    refPaths.map(({ r, label }) => h('option', { value: r.id, selected: editing?.refPieceId === r.id }, label))) as HTMLSelectElement;
  const axesOk = h('input', { type: 'checkbox', checked: editing?.axesConfirmed ?? false }) as HTMLInputElement;
  const rootLen = numInput(r0?.lengthMm, { min: 1, placeholder: 'mm' });
  const plateH = numInput(r0?.heightMm, { min: 1, placeholder: 'mm' });
  const gamma = numInput(r0?.gammaDeg ?? 90, { min: 1, max: 179 });
  const radius = numInput(r0?.radiusMm, { placeholder: '선택 · mm' });
  const sag = numInput(r0?.sagittaMm, { placeholder: '선택 · mm' });
  const tolMark = numInput(r0?.tolMarkMm ?? s.tolMarkMm, { min: 0 });
  const tolGap = numInput(r0?.tolGapMm ?? s.tolGapMm, { min: 0 });
  const labelP = h('input', { value: r0?.labelPlus ?? '선수쪽' }) as HTMLInputElement;
  const labelM = h('input', { value: r0?.labelMinus ?? '선미쪽' }) as HTMLInputElement;
  const customAng = numInput(r0?.customHAngleDeg ?? 90);
  const rootPrev = svg('');
  const EDGES: [RootEdge, string][] = [['Y-', '아래 변'], ['Y+', '위 변(normal 부재 쪽)'], ['X-', '왼쪽 변'], ['X+', '오른쪽 변'], ['CUSTOM', '각도 입력']];
  const edgeBtns = EDGES.map(([e, lab]) => h('button', { class: `seg ${e === edge ? 'on' : ''}`, onclick: () => { edge = e; edgeBtns.forEach((b, i) => b.classList.toggle('on', EDGES[i][0] === e)); updRoot(); } }, lab));
  const customRow = field('판 상단 방향 각도 (+X에서 반시계, °)', customAng);
  function updRoot() {
    rootPrev.innerHTML = rootPicto(edge, { align, labelPlus: labelP.value, labelMinus: labelM.value, customHAngleDeg: numVal(customAng) });
    customRow.style.display = edge === 'CUSTOM' ? '' : 'none';
  }
  [labelP, labelM, customAng].forEach((i) => i.addEventListener('input', updRoot));
  updRoot();

  const tgtSection = h('div', null,
    h('div', { class: 'card' },
      h('h3', null, '기준 PIECE'),
      refPaths.length ? refSel : h('p', { class: 'warn-text' }, '등록된 기준 PIECE가 없습니다. 기준 PIECE를 먼저 등록·측정하세요.'),
      h('label', { class: 'check' }, axesOk, h('span', null, '이 대상의 정렬 코너 방향(X/Y축)이 기준 PIECE와 실제 공간에서 같은 방향임을 도면으로 확인했습니다'))),
    h('div', { class: 'card' },
      h('h3', null, '루트선 (외판 접촉 변)'),
      h('p', { class: 'hint' }, '휴대폰이 놓이는 측정면을 위에서 본 그림입니다. 위쪽 막대가 normal 부재 밑동입니다.'),
      h('div', { class: 'segbar wrap' }, edgeBtns), customRow, rootPrev,
      h('div', { class: 'grid2f' },
        field('빨간 점 끝 이름', labelP, '현장 용어 (예: 선수쪽, 상부)'), field('파란 점 끝 이름', labelM),
        field('루트 길이 L_root (mm)', rootLen), field('판 높이 H (mm)', plateH, '루트에서 판 상단까지'),
        field('루트-외판 취부각 γ (°)', gamma, '도면값, 직각이면 90'),
        field('외판 곡률반경 R⊥ (mm)', radius, '루트 직각 방향, 선택'),
        field('루트 새그 e (mm)', sag, '선택'),
        field('허용 마킹 이탈 (mm)', tolMark), field('허용 루트 갭 (mm)', tolGap))));

  const roleBtns = (['REFERENCE', 'TARGET'] as PieceRole[]).map((r) => h('button', { class: `seg ${r === role ? 'on' : ''}`, disabled: !!editing, onclick: () => { role = r; roleBtns.forEach((b, i) => b.classList.toggle('on', (['REFERENCE', 'TARGET'] as PieceRole[])[i] === r)); tgtSection.style.display = r === 'TARGET' ? '' : 'none'; } }, `${ROLE_LABEL[r]} PIECE`));
  tgtSection.style.display = role === 'TARGET' ? '' : 'none';

  const save = async () => {
    const hn = normNo(hullI.value), bn = normNo(blockI.value), pn = normNo(pieceI.value);
    if (!hn || !bn || !pn) return toast('번호를 모두 입력하세요.', 'warn');
    const Lv = numVal(L);
    if (!Lv || Lv <= 0) return toast('normal 부재 길이 L을 입력하세요.', 'warn');
    const piece: Piece = editing ? { ...editing } : {
      id: uuid(), blockId: '', pieceNo: pn, role, alignCode: align, normalMemberLengthMm: Lv, axesConfirmed: false, createdAt: Date.now(), updatedAt: Date.now(),
    };
    const hull = await findOrCreateHull(hn);
    const block = await findOrCreateBlock(hull.id, bn);
    piece.blockId = block.id;
    piece.pieceNo = pn;
    piece.role = role;
    piece.alignCode = align;
    piece.normalMemberLengthMm = Lv;
    piece.toleranceAngleDeg = numVal(tolA);
    piece.toleranceTipMm = numVal(tolT);
    piece.note = note.value.trim() || undefined;
    if (role === 'TARGET') {
      if (!refSel.value) return toast('기준 PIECE를 선택하세요.', 'warn');
      if (!axesOk.checked) return toast('정렬 방향 일치 확인에 체크하세요.', 'warn');
      const lr = numVal(rootLen), hh = numVal(plateH), gm = numVal(gamma);
      if (!lr || !hh || !gm) return toast('루트 길이·판 높이·취부각을 입력하세요.', 'warn');
      piece.refPieceId = refSel.value;
      piece.axesConfirmed = true;
      piece.root = {
        edge, customHAngleDeg: edge === 'CUSTOM' ? numVal(customAng) ?? 90 : undefined,
        lengthMm: lr, heightMm: hh, gammaDeg: gm, radiusMm: numVal(radius), sagittaMm: numVal(sag),
        tolMarkMm: numVal(tolMark) ?? s.tolMarkMm, tolGapMm: numVal(tolGap) ?? s.tolGapMm,
        labelPlus: labelP.value.trim() || '+ 끝', labelMinus: labelM.value.trim() || '− 끝',
      };
    }
    try {
      await savePiece(piece);
      await saveSettings({ lastHullNo: hn, lastBlockNo: bn });
      toast('저장했습니다.', 'ok');
      go(editing ? `#/piece/${piece.id}` : `#/measure/${piece.id}`);
    } catch (e: any) { toast(String(e.message ?? e), 'err'); }
  };

  return screen(editing ? 'PIECE 편집' : 'PIECE 등록', editing ? `#/piece/${editing.id}` : '#/',
    h('div', { class: 'card' },
      h('div', { class: 'segbar' }, roleBtns),
      h('div', { class: 'grid3f' }, field('호선', hullI), field('블록', blockI), field('PIECE', pieceI)),
      field('normal 부재 길이 L (mm)', L, '끝단 변위 환산에 사용'),
      h('div', { class: 'grid2f' }, field('허용 각도 (°)', tolA, '비우면 기본값'), field('허용 끝단 변위 (mm)', tolT, '비우면 기본값')),
      field('메모', note)),
    h('div', { class: 'card' },
      h('h3', null, '휴대폰 정렬 방법'),
      h('p', { class: 'hint' }, 'normal 부재 측면에 밀착할 휴대폰의 변을 고르세요. 이 PIECE는 항상 이 방법으로 측정합니다.'),
      h('div', { class: 'segbar wrap' }, alignBtns), alignPrev),
    tgtSection,
    h('div', { class: 'sticky-actions' }, h('button', { class: 'btn primary big', onclick: save }, editing ? '저장' : '저장하고 측정')));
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
      const tp = await piecePath(t);
      return h('a', { class: 'list-item', href: `#/piece/${t.id}` }, h('b', null, pathLabel(tp)),
        last?.result ? badge(last.result.pass ? '합격' : last.result.codes.filter((c) => c !== 'UNOBS').map((c) => CODE_LABEL[c]).join('·'), last.result.pass ? 'ok' : 'err') : badge('미측정', 'neutral'));
    }));
    const lr = await latestRef(p.id);
    extra.push(h('div', { class: 'card' },
      h('h3', null, '최근 기준 측정'),
      lr ? h('table', { class: 'kv' },
        h('tr', null, h('th', null, '측정'), h('td', null, `${ageText(Date.now() - lr.createdAt)} (유효 ${app.settings.refValidityMin}분)`)),
        h('tr', null, h('th', null, '면 기울기 α'), h('td', null, `${fmt(lr.alphaDeg, 2)}°`)),
        h('tr', null, h('th', null, '마킹선 1° 이탈 시 오차'), h('td', null, `≈ ${fmt(alignSensitivityDeg(lr.alphaDeg), 3)}°`))) : h('p', { class: 'muted' }, '아직 기준 측정이 없습니다.')),
      h('div', { class: 'card' }, h('h3', null, `연결된 대상 PIECE (${tg.length})`), tgEls.length ? tgEls : h('p', { class: 'muted' }, '없음')));
  } else {
    const ref = p.refPieceId ? await getPiece(p.refPieceId) : undefined;
    extra.push(h('div', { class: 'card' },
      h('h3', null, '기준 PIECE'),
      ref ? h('a', { class: 'list-item', href: `#/piece/${ref.id}` }, h('b', null, pathLabel(await piecePath(ref)))) : h('p', null, '—'),
      p.root ? svg(rootPicto(p.root.edge, { align: p.alignCode, labelPlus: p.root.labelPlus, labelMinus: p.root.labelMinus, customHAngleDeg: p.root.customHAngleDeg, size: 220 })) : null,
      p.root ? h('table', { class: 'kv' },
        h('tr', null, h('th', null, '루트 길이 / 판 높이'), h('td', null, `${p.root.lengthMm} / ${p.root.heightMm} mm`)),
        h('tr', null, h('th', null, '취부각 γ'), h('td', null, `${p.root.gammaDeg}°`)),
        h('tr', null, h('th', null, '허용 마킹 / 갭'), h('td', null, `${p.root.tolMarkMm} / ${p.root.tolGapMm} mm`)),
        p.root.radiusMm ? h('tr', null, h('th', null, '외판 곡률반경'), h('td', null, `${p.root.radiusMm} mm`)) : null) : null));
  }
  const hasTgt = ms.some((m) => m.kind.startsWith('TGT'));
  return screen(pathLabel(pp), '#/records',
    h('div', { class: 'card' },
      h('div', { class: 'row between' }, badge(`${ROLE_LABEL[p.role]} PIECE`, p.role === 'REFERENCE' ? 'info' : 'neutral'), h('a', { class: 'btn small', href: `#/piece/${p.id}/edit` }, '편집')),
      h('table', { class: 'kv' },
        h('tr', null, h('th', null, '정렬'), h('td', null, `${ALIGN_LABEL[p.alignCode]}을 normal 부재에 밀착`)),
        h('tr', null, h('th', null, 'normal 부재 길이'), h('td', null, `${p.normalMemberLengthMm} mm`)),
        h('tr', null, h('th', null, '허용치'), h('td', null, `${p.toleranceAngleDeg ?? app.settings.tolAngleDeg}° / ${p.toleranceTipMm ?? app.settings.tolTipMm} mm`)),
        p.note ? h('tr', null, h('th', null, '메모'), h('td', null, p.note)) : null),
      svg(alignPicto(p.alignCode, 180))),
    ...extra,
    h('div', { class: 'card' }, h('h3', null, `측정 이력 (${ms.length})`), items.length ? items : h('p', { class: 'muted' }, '없음')),
    h('div', { class: 'sticky-actions' },
      p.role === 'REFERENCE'
        ? h('a', { class: 'btn primary big', href: `#/measure/${p.id}` }, ms.length ? '기준 재측정' : '기준 측정')
        : h('div', { class: 'row gap' },
          h('a', { class: 'btn primary', href: `#/measure/${p.id}` }, hasTgt ? '재측정' : '측정'),
          hasTgt ? h('a', { class: 'btn', href: `#/measure/${p.id}?kind=TGT_FINAL` }, '최종 측정') : null,
          hasTgt ? h('a', { class: 'btn', href: `#/live/${p.id}` }, '실시간 맞춤') : null)));
}

export { getHull, getBlock };
