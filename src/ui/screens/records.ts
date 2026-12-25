// 기록 조회: 트리 탐색 + 통합 검색
import { h, fmt } from '../dom';
import { tabScreen, badge } from '../layout';
import { verdictOfM, verdictText, VERDICT_BADGE, thetaText } from '../verdict';
import { getAll } from '../../db/idb';
import { Hull, Block, Piece, Measurement, CODE_LABEL, QUALITY_FLAG_LABEL } from '../../db/types';

export async function recordsScreen(_p: any, q: URLSearchParams): Promise<HTMLElement> {
  const [hulls, blocks, pieces, meas] = await Promise.all([
    getAll<Hull>('hulls'), getAll<Block>('blocks'), getAll<Piece>('pieces'), getAll<Measurement>('measurements'),
  ]);
  const latestBy = new Map<string, Measurement>();
  const countBy = new Map<string, number>();
  for (const m of meas.sort((a, b) => a.createdAt - b.createdAt)) { latestBy.set(m.pieceId, m); countBy.set(m.pieceId, (countBy.get(m.pieceId) ?? 0) + 1); }
  const B = new Map(blocks.map((b) => [b.id, b]));
  const H = new Map(hulls.map((x) => [x.id, x]));

  const qI = h('input', { type: 'search', placeholder: '호선·블록·PIECE 번호 일부', value: q.get('q') ?? '' }) as HTMLInputElement;
  const resSel = h('select', null,
    [['', '판정 전체'], ['PASS', '합격'], ['FAIL', '불합격'], ['UNDET', '판정 불가·확인'], ['RECHECK', '재확인 필요'], ['MANUAL', '수작업'], ['REMARK', '마킹 재확인'], ['TRIM', '트리밍'], ['NONE', '미판정'], ['FLAG', '품질 플래그 있음']]
      .map(([v, l]) => h('option', { value: v, selected: v === (q.get('res') ?? '') }, l))) as HTMLSelectElement;
  const perSel = h('select', null, [['0', '기간 전체'], ['1', '오늘'], ['7', '7일'], ['30', '30일']].map(([v, l]) => h('option', { value: v }, l))) as HTMLSelectElement;
  const insp = h('input', { type: 'search', placeholder: '측정자' }) as HTMLInputElement;
  const out = h('div');

  const pieceRow = (p: Piece) => {
    const m = latestBy.get(p.id);
    const r = m?.result;
    return h('a', { class: 'list-item', href: `#/piece/${p.id}` },
      h('div', null,
        h('b', null, p.pieceNo), ' ', badge(p.role === 'REFERENCE' ? '기준' : '대상', p.role === 'REFERENCE' ? 'info' : 'neutral'),
        h('div', { class: 'muted' }, m ? `${new Date(m.createdAt).toLocaleString()} · ${countBy.get(p.id)}건` : '측정 없음'),
        m?.qualityFlags.length ? h('div', { class: 'flags' }, m.qualityFlags.map((f) => h('span', { class: 'flag' }, QUALITY_FLAG_LABEL[f] ?? f))) : null),
      r ? h('div', { class: 'right' }, badge(verdictOfM(m!) === 'FAIL' ? r.codes.filter((c) => c !== 'UNOBS').map((c) => CODE_LABEL[c]).join('·') : verdictText(m!), verdictOfM(m!) === 'FAIL' && r.codes.includes('MANUAL') ? 'warn' : VERDICT_BADGE[verdictOfM(m!)]), h('div', { class: 'muted' }, `θ ${thetaText(r)}`))
        : m ? h('div', { class: 'right muted' }, `α ${fmt(m.alphaDeg, 1)}°`) : null);
  };

  function matches(p: Piece): boolean {
    const b = B.get(p.blockId), hh = b ? H.get(b.hullId) : undefined;
    const text = `${hh?.hullNo ?? ''} ${b?.blockNo ?? ''} ${p.pieceNo}`.toUpperCase();
    if (qI.value.trim() && !text.includes(qI.value.trim().toUpperCase())) return false;
    const m = latestBy.get(p.id);
    const days = Number(perSel.value);
    if (days && (!m || m.createdAt < Date.now() - days * 864e5)) return false;
    if (insp.value.trim() && !meas.some((x) => x.pieceId === p.id && x.inspector.includes(insp.value.trim()))) return false;
    const r = m?.result;
    switch (resSel.value) {
      case 'PASS': return !!r && verdictOfM(m!) === 'PASS';
      case 'FAIL': return !!r && verdictOfM(m!) === 'FAIL';
      case 'UNDET': return !!r && verdictOfM(m!) === 'UNDET';
      case 'RECHECK': return !!m?.recheck;
      case 'MANUAL': case 'REMARK': case 'TRIM': return !!r && r.codes.includes(resSel.value as any);
      case 'NONE': return !r;
      case 'FLAG': return !!m?.qualityFlags.some((f) => f !== 'IMPORTED' && f !== 'SIM');
    }
    return true;
  }

  function draw() {
    const filtering = qI.value.trim() || resSel.value || perSel.value !== '0' || insp.value.trim();
    if (filtering) {
      const ps = pieces.filter(matches);
      out.replaceChildren(h('div', { class: 'card' }, h('h3', null, `검색 결과 ${ps.length}건`),
        ...ps.map((p) => { const b = B.get(p.blockId)!; const hh = H.get(b.hullId)!; return h('div', null, h('div', { class: 'muted small' }, `${hh.hullNo} / ${b.blockNo}`), pieceRow(p)); })));
      return;
    }
    if (!hulls.length) { out.replaceChildren(h('div', { class: 'card' }, h('p', { class: 'muted' }, '등록된 PIECE가 없습니다.'))); return; }
    out.replaceChildren(...hulls.sort((a, b) => a.hullNo.localeCompare(b.hullNo)).map((hh) => {
      const bs = blocks.filter((b) => b.hullId === hh.id).sort((a, b) => a.blockNo.localeCompare(b.blockNo));
      return h('details', { class: 'tree card', open: hulls.length === 1 },
        h('summary', null, h('b', null, `호선 ${hh.hullNo}`), h('span', { class: 'muted' }, ` · 블록 ${bs.length}`)),
        ...bs.map((b) => {
          const ps = pieces.filter((p) => p.blockId === b.id).sort((x, y) => (x.role === y.role ? x.pieceNo.localeCompare(y.pieceNo) : x.role === 'REFERENCE' ? -1 : 1));
          const fails = ps.filter((p) => latestBy.get(p.id)?.result && !latestBy.get(p.id)!.result!.pass).length;
          return h('details', { class: 'tree-block' },
            h('summary', null, `블록 ${b.blockNo}`, h('span', { class: 'muted' }, ` · PIECE ${ps.length}`), fails ? badge(`불합격 ${fails}`, 'err') : null),
            ...ps.map(pieceRow));
        }));
    }));
  }
  [qI, insp].forEach((i) => i.addEventListener('input', draw));
  [resSel, perSel].forEach((i) => i.addEventListener('change', draw));
  draw();
  return tabScreen('records', '기록', {},
    h('div', { class: 'card filters' }, qI, h('div', { class: 'grid3f' }, resSel, perSel, insp)),
    out);
}
