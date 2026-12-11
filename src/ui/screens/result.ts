// 판정 결과·수정 가이드 (각도·방향 중심)
import { h, fmt, toast } from '../dom';
import { screen, badge, emphasize } from '../layout';
import { TOWER_TERMS, HEADING_REASON } from './measure';
import { verdictOf, VERDICT_LABEL, thetaText } from '../verdict';
import { app, ageText } from '../state';
import { getMeasurement, getPiece, piecePath, pathLabel, attachmentsOf, addAttachment, listTargetsOf, measurementsOf } from '../../db/repo';
import { HEADING_SOURCE_LABEL } from '../../sensor/anchors';
import { CODE_LABEL, KIND_LABEL, QUALITY_FLAG_LABEL } from '../../db/types';
import { alignSensitivityDeg } from '../../math/compare';
import { guideViewer } from '../../viz/guide';
import { onLeave, go } from '../router';

export async function resultScreen(params: Record<string, string>): Promise<HTMLElement> {
  const m = await getMeasurement(params.id);
  if (!m) throw new Error('측정 기록을 찾을 수 없습니다.');
  const p = await getPiece(m.pieceId);
  if (!p) throw new Error('PIECE를 찾을 수 없습니다.');
  const pp = await piecePath(p);
  const back = p.role === 'TARGET' ? '#/target' : `#/piece/${p.id}`;
  const atts = await attachmentsOf(m.id);
  const photos = h('div', { class: 'photos' }, atts.map((a) => {
    const url = URL.createObjectURL(a.blob);
    onLeave(() => URL.revokeObjectURL(url));
    return h('img', { src: url, alt: '첨부 사진' });
  }));
  const addPhoto = h('input', { type: 'file', accept: 'image/*', capture: 'environment', class: 'hidden-file', onchange: async () => {
    if (addPhoto.files?.[0]) { await addAttachment(m.id, addPhoto.files[0]); toast('사진을 추가했습니다.', 'ok'); go(`#/result/${m.id}?t=${Date.now()}`); }
  } }) as HTMLInputElement;
  const photoBtn = h('label', { class: 'btn small' }, '📷 사진 추가', addPhoto);
  const flags = m.qualityFlags.filter((f) => f !== 'SIM');
  const flagsEl = m.qualityFlags.length
    ? h('div', { class: 'flags' }, m.qualityFlags.map((f) => h('span', { class: 'flag' }, QUALITY_FLAG_LABEL[f] ?? f)))
    : null;
  const when = new Date(m.createdAt).toLocaleString('ko-KR', { month: 'numeric', day: 'numeric', hour: 'numeric', minute: '2-digit' });
  const meta = h('p', { class: 'muted' }, `${KIND_LABEL[m.kind]}, ${when}, ${m.inspector}`);

  if (!m.result) {
    return screen(`기준 · ${pp.block.blockNo}`, back, meta,
      h('div', { class: 'card' },
        h('h2', null, '기준 측정 저장됨'),
        h('table', { class: 'kv' },
          h('tr', null, h('th', null, '면 기울기 α'), h('td', null, `${fmt(m.alphaDeg, 2)}°`)),
          h('tr', null, h('th', null, '마킹선 1° 이탈 시 판정 오차'), h('td', null, `≈ ${fmt(alignSensitivityDeg(m.alphaDeg), 3)}°`)),
          m.driftDeg !== undefined ? h('tr', null, h('th', null, '이전 기준 대비 자세 변화'), h('td', { class: m.qualityFlags.includes('DRIFT_HIGH') ? 'err-text' : '' }, `${fmt(m.driftDeg, 3)}°`)) : null,
          h('tr', null, h('th', null, '유효시간'), h('td', null, `${app.settings.refValidityMin}분 (측정 ${ageText(Date.now() - m.createdAt)})`))),
        flagsEl),
      h('div', { class: 'card' }, photos, photoBtn),
      h('div', { class: 'sticky-actions' }, h('a', { class: 'btn primary big', href: '#/target' }, '대상 PIECE 측정')));
  }

  const r = m.result;
  const root = p.root!;
  const heavy = r.codes.includes('REMARK') || r.codes.includes('TRIM');
  const v = verdictOf(r);
  const hd = r.heading;
  const verdict = h('div', { class: `verdict ${v === 'PASS' ? 'pass' : v === 'UNDET' ? 'undet' : 'fail'}` },
    h('div', { class: 'v-ico' }, v === 'PASS' ? '✔' : v === 'UNDET' ? '?' : '✖'),
    h('div', null,
      h('div', { class: 'v-title' }, VERDICT_LABEL[v], flags.length && v !== 'UNDET' ? h('span', { class: 'cond' }, '조건부') : null),
      h('div', { class: 'v-sub' }, `θ ${thetaText(r)} / 허용 ${r.tolAngleDeg}°`),
      h('div', { class: 'v-codes' }, r.codes.filter((c) => c === 'UNOBS' || c === 'REMARK' || c === 'TRIM').map((c) => badge(CODE_LABEL[c], c === 'UNOBS' ? 'warn' : 'err')))));

  // 방향(자이로) 상태 — 판정 불가일 때 이유와 할 일
  const refHref = p.refPieceId ? `#/measure/${p.refPieceId}?return=${p.id}` : '#/ref';
  // 방향을 모르면 불합격이어도 수정 방향을 줄 수 없다 → 이유와 할 일을 바로 보여 준다 (§18)
  const lost = !r.pass && !!hd && !hd.known;
  // 방향 다시 잡기 후보: 방향을 아는 측정이 있는 같은 블록의 다른 PIECE (기준까지 가지 않아도 됨, §19)
  const reAnchor: HTMLElement[] = [];
  if (lost && p.refPieceId) {
    const others = (await listTargetsOf(p.refPieceId)).filter((t) => t.id !== p.id);
    const cands: { piece: typeof p; at: number }[] = [];
    for (const t of others) {
      const ms = (await measurementsOf(t.id)).filter((x) => x.heading && x.result?.heading?.known);
      if (ms.length) cands.push({ piece: t, at: ms[ms.length - 1].createdAt });
    }
    cands.sort((a, b) => b.at - a.at);
    for (const c of cands.slice(0, 3))
      reAnchor.push(h('a', { class: 'btn', href: `#/measure/${c.piece.id}?return=${p.id}` }, `${c.piece.pieceNo}에서 방향 다시 잡기`));
  }
  const headingCard = lost
    ? h('div', { class: 'warnbox strong' },
      h('b', null, v === 'UNDET' ? '방향 추적이 끊겨 판정할 수 없습니다' : '수정이 필요하지만, 방향 추적이 끊겨 수정 방향을 안내할 수 없습니다'),
      h('p', null, `${HEADING_REASON[hd!.reason ?? 'LOST'] ?? ''}. 기울기 크기만으로 보면 θ는 ${thetaText(r)} 사이입니다.`),
      h('p', null, reAnchor.length
        ? '이미 잰 가까운 PIECE에 휴대폰을 표준 위치로 다시 올려놓으면 방향이 다시 잡힙니다. 기준까지 가지 않아도 됩니다.'
        : '기준을 다시 재고 앱을 켠 채 돌아오면 수정 안내가 나옵니다.'),
      h('div', { class: 'row gap wrap' }, ...reAnchor, h('a', { class: `btn ${reAnchor.length ? '' : 'primary'}`, href: refHref }, '기준 다시 재고 이 PIECE 측정')))
    : v === 'UNDET'
      ? h('div', { class: 'warnbox strong' },
        h('b', null, '판정 오차 때문에 확정할 수 없습니다'),
        h('p', null, r.notes[0] ?? ''),
        (r.errBoundDeg ?? 0) >= 0.5 * r.tolAngleDeg ? h('a', { class: 'btn primary', href: refHref }, '기준 다시 재기') : null)
      : null;
  const mismatchCard = hd?.mismatchDeg !== undefined
    ? h('div', { class: 'warnbox' }, h('b', null, '휴대폰 위치를 확인하세요'),
      h('p', null, `자이로로 이어받은 방향과 이 PIECE 이전 측정의 방향이 ${fmt(hd.mismatchDeg, 1)}° 다릅니다. 휴대폰을 표준 위치(정해진 변을 부재에 밀착)에 놓았는지 확인하고 다시 측정하세요.`))
    : null;
  const guideCard = h('div', { class: 'card' });
  let viewer: ReturnType<typeof guideViewer> | null = null;
  onLeave(() => viewer?.destroy());
  const showGuide = () => {
    viewer?.destroy();
    viewer = guideViewer({
      cRootDeg: r.cRootDeg, cTwistDeg: r.cTwistDeg, root, normalLengthMm: p.normalMemberLengthMm, alignCode: p.alignCode,
      plateTopMm: r.plateTopMm, twistShiftMm: r.twistShiftMm, tipMm: r.tipMm, gapMm: r.gapMm, codes: r.codes, uPiece: m.uPiece,
      terms: TOWER_TERMS,
    }, { initialStage: r.steps[0]?.kind ?? 'ALL' }); // 첫 안내 단계와 같은 그림부터
    guideCard.replaceChildren(
      h('h3', null, r.steps.length > 1 ? '이 순서로 맞추세요' : '이렇게 맞추세요'),
      ...r.steps.map((st, i) => h('div', { class: 'step' },
        h('span', { class: 'step-no' }, String(i + 1)),
        h('div', null,
          h('div', { class: 'step-title' }, st.title),
          h('div', { class: 'step-main' }, emphasize(st.text)),
          st.details.length > 1 ? h('ul', null, st.details.slice(1).map((d) => h('li', null, d))) : null))),
      ...(r.steps.length === 0 ? [h('p', { class: 'muted' }, '수정량이 아주 작습니다. 휴대폰을 다시 놓고 측정해 보세요.')] : []),
      h('p', { class: 'hint live-hint' }, '휴대폰을 수평판에 올려 둔 채 「실시간 맞춤」을 누르고 맞추세요. 허용 범위에 들어오면 화면이 초록으로 바뀝니다.'),
      viewer.el);
  };
  const canGuide = !r.pass && r.steps.length > 0 && hd?.known !== false;
  if (canGuide) {
    if (heavy) {
      guideCard.append(h('div', { class: 'stopbox' }, h('div', { class: 'stop-ico' }, '⛔'),
        h('div', null, h('b', null, '수작업 수정 금지 — 담당자 확인'), h('p', null, r.notes.find((n) => n.includes('마킹') || n.includes('트리밍')) ?? ''))),
        h('button', { class: 'btn', onclick: showGuide }, '참고용 가이드 펼치기'));
    } else showGuide();
  }

  const info = h('details', { class: 'card more' },
    h('summary', null, '상세 수치'),
    h('table', { class: 'kv' },
      h('tr', null, h('th', null, '판 기울이기 / 루트 끝 돌리기'), h('td', null, `${fmt(r.cRootDeg, 3)}° / ${fmt(r.cTwistDeg, 3)}°`)),
      h('tr', null, h('th', null, 'ΔX / ΔY'), h('td', null, `${fmt(r.dXdeg, 3)}° / ${fmt(r.dYdeg, 3)}°`)),
      h('tr', null, h('th', null, '면 기울기 α (기준 / 대상)'), h('td', null, `${fmt(r.alphaRefDeg, 1)}° / ${fmt(r.alphaTgtDeg, 1)}°`)),
      hd ? h('tr', null, h('th', null, '휴대폰 방향'), h('td', null, hd.known ? `기준 대비 ${fmt(hd.dPsiDeg, 1)}° · 오차 ±${fmt(hd.uncDeg, 1)}° · ${HEADING_SOURCE_LABEL[hd.source ?? 'CHAIN']}` : '끊김')) : null,
      r.errBoundDeg !== undefined ? h('tr', null, h('th', null, '방향 때문에 생기는 판정 오차'), h('td', null, `±${fmt(r.errBoundDeg, 3)}°`)) : null,
      h('tr', null, h('th', null, '마킹선 1° 이탈 시 판정 오차'), h('td', null, `≈ ${fmt(r.sens1degDeg, 3)}°`)),
      h('tr', null, h('th', null, '관측성 σmin'), h('td', null, `${fmt(r.sigmaMin, 2)}${r.unobservable ? ' (판정 불가 성분 있음)' : ''}`)),
      r.tipMm !== undefined ? h('tr', null, h('th', null, 'normal 부재 끝단'), h('td', null, `${fmt(r.tipMm, 1)} mm`)) : null),
    r.notes.length ? h('ul', { class: 'notes' }, r.notes.map((n) => h('li', null, n))) : null,
    flagsEl);

  return screen(`${p.pieceNo}  ${pp.block.blockNo}`, back, meta, verdict,
    headingCard,
    mismatchCard,
    canGuide ? guideCard : null,
    info,
    h('div', { class: 'card' }, photos, photoBtn),
    h('div', { class: 'sticky-actions row gap' },
      canGuide && !heavy ? h('a', { class: 'btn primary', href: `#/live/${p.id}` }, '실시간 맞춤') : null,
      !r.pass ? h('a', { class: 'btn', href: `#/measure/${p.id}` }, '다시 측정') : null,
      h('a', { class: `btn ${r.pass ? 'primary' : ''}`, href: '#/target' }, '다음 PIECE')));
}
