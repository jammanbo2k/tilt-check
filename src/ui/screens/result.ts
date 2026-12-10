// 판정 결과·수정 가이드 (각도·방향 중심)
import { h, fmt, toast } from '../dom';
import { screen, badge, emphasize } from '../layout';
import { TOWER_TERMS } from './measure';
import { app, ageText } from '../state';
import { getMeasurement, getPiece, piecePath, pathLabel, attachmentsOf, addAttachment } from '../../db/repo';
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
  const verdict = h('div', { class: `verdict ${r.pass ? 'pass' : 'fail'}` },
    h('div', { class: 'v-ico' }, r.pass ? '✔' : '✖'),
    h('div', null,
      h('div', { class: 'v-title' }, r.pass ? '합격' : '수정 필요', flags.length ? h('span', { class: 'cond' }, '조건부') : null),
      h('div', { class: 'v-sub' }, `θ ${fmt(r.thetaDeg, 2)}° / 허용 ${r.tolAngleDeg}°`),
      h('div', { class: 'v-codes' }, r.codes.filter((c) => c === 'UNOBS' || c === 'REMARK' || c === 'TRIM').map((c) => badge(CODE_LABEL[c], c === 'UNOBS' ? 'warn' : 'err')))));

  const guideCard = h('div', { class: 'card' });
  let viewer: ReturnType<typeof guideViewer> | null = null;
  onLeave(() => viewer?.destroy());
  const showGuide = () => {
    viewer?.destroy();
    viewer = guideViewer({
      cRootDeg: r.cRootDeg, cTwistDeg: r.cTwistDeg, root, normalLengthMm: p.normalMemberLengthMm, alignCode: p.alignCode,
      plateTopMm: r.plateTopMm, twistShiftMm: r.twistShiftMm, tipMm: r.tipMm, gapMm: r.gapMm, codes: r.codes, uPiece: m.uPiece,
      terms: TOWER_TERMS,
    });
    guideCard.replaceChildren(
      h('h3', null, r.steps.length > 1 ? '이 순서로 맞추세요' : '이렇게 맞추세요'),
      ...r.steps.map((st, i) => h('div', { class: 'step' },
        h('span', { class: 'step-no' }, String(i + 1)),
        h('div', null,
          h('div', { class: 'step-title' }, st.kind === 'HINGE' ? '판 기울이기 · 루트선을 축으로' : '루트 끝 옮기기 · 한쪽 끝을 축으로'),
          h('div', { class: 'step-main' }, emphasize(st.text)),
          st.details.length > 1 ? h('ul', null, st.details.slice(1).map((d) => h('li', null, d))) : null))),
      ...(r.steps.length === 0 ? [h('p', { class: 'muted' }, '수정량이 아주 작습니다. 휴대폰을 다시 놓고 측정해 보세요.')] : []),
      viewer.el);
  };
  if (!r.pass) {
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
      h('tr', null, h('th', null, '마킹선 1° 이탈 시 판정 오차'), h('td', null, `≈ ${fmt(r.sens1degDeg, 3)}°`)),
      h('tr', null, h('th', null, '관측성 σmin'), h('td', null, `${fmt(r.sigmaMin, 2)}${r.unobservable ? ' (판정 불가 성분 있음)' : ''}`)),
      r.tipMm !== undefined ? h('tr', null, h('th', null, 'normal 부재 끝단'), h('td', null, `${fmt(r.tipMm, 1)} mm`)) : null),
    r.notes.length ? h('ul', { class: 'notes' }, r.notes.map((n) => h('li', null, n))) : null,
    flagsEl);

  return screen(`${p.pieceNo}  ${pp.block.blockNo}`, back, meta, verdict,
    r.pass ? null : guideCard,
    info,
    h('div', { class: 'card' }, photos, photoBtn),
    h('div', { class: 'sticky-actions row gap' },
      !r.pass && !heavy ? h('a', { class: 'btn', href: `#/live/${p.id}` }, '실시간 맞춤') : null,
      !r.pass ? h('a', { class: 'btn', href: `#/measure/${p.id}` }, '다시 측정') : null,
      h('a', { class: 'btn primary', href: '#/target' }, '다음 PIECE')));
}
