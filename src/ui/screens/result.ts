// 판정 결과·수정 가이드
import { h, fmt, toast } from '../dom';
import { screen, badge } from '../layout';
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
  const back = `#/piece/${p.id}`;
  const atts = await attachmentsOf(m.id);
  const photos = h('div', { class: 'photos' }, atts.map((a) => {
    const url = URL.createObjectURL(a.blob);
    onLeave(() => URL.revokeObjectURL(url));
    return h('img', { src: url, alt: '첨부 사진' });
  }));
  const addPhoto = h('input', { type: 'file', accept: 'image/*', capture: 'environment', onchange: async () => {
    if (addPhoto.files?.[0]) { await addAttachment(m.id, addPhoto.files[0]); toast('사진을 추가했습니다.', 'ok'); go(`#/result/${m.id}?t=${Date.now()}`); }
  } }) as HTMLInputElement;
  const flagsEl = m.qualityFlags.length
    ? h('div', { class: 'card' }, h('h3', null, '품질 플래그'), h('div', { class: 'flags' }, m.qualityFlags.map((f) => h('span', { class: 'flag' }, QUALITY_FLAG_LABEL[f] ?? f))))
    : null;
  const meta = h('p', { class: 'muted' }, `${KIND_LABEL[m.kind]} · ${new Date(m.createdAt).toLocaleString()} · ${m.inspector} · ${m.mountProfile}`);

  if (!m.result) {
    // 기준 측정
    return screen(pathLabel(pp), back, meta,
      h('div', { class: 'card' },
        h('h2', null, '기준 측정 저장됨'),
        h('table', { class: 'kv' },
          h('tr', null, h('th', null, '면 기울기 α'), h('td', null, `${fmt(m.alphaDeg, 2)}°`)),
          h('tr', null, h('th', null, '마킹선 1° 이탈 시 판정 오차'), h('td', null, `≈ ${fmt(alignSensitivityDeg(m.alphaDeg), 3)}°`)),
          m.driftDeg !== undefined ? h('tr', null, h('th', null, '이전 기준 대비 자세 드리프트'), h('td', { class: m.qualityFlags.includes('DRIFT_HIGH') ? 'err-text' : '' }, `${fmt(m.driftDeg, 3)}°`)) : null,
          m.spreadDeg !== undefined ? h('tr', null, h('th', null, '다점 편차'), h('td', null, `${fmt(m.spreadDeg, 3)}°`)) : null,
          h('tr', null, h('th', null, '유효시간'), h('td', null, `${app.settings.refValidityMin}분 (측정 ${ageText(Date.now() - m.createdAt)})`))),
        m.alphaDeg > app.settings.alphaWarnDeg ? h('div', { class: 'warnbox strong' }, h('p', null, `급경사면입니다. 대상 측정 시 마킹선 일치를 특히 꼼꼼히 확인하세요.`)) : null),
      flagsEl,
      h('div', { class: 'card' }, h('h3', null, '사진'), photos, addPhoto),
      h('div', { class: 'sticky-actions row gap' },
        h('a', { class: 'btn primary', href: '#/find?role=TARGET' }, '대상 PIECE 측정'),
        h('a', { class: 'btn', href: back }, 'PIECE 상세')));
  }

  const r = m.result;
  const root = p.root!;
  const heavy = r.codes.includes('REMARK') || r.codes.includes('TRIM');
  const conditional = m.qualityFlags.some((f) => f !== 'SIM');
  const verdict = h('div', { class: `verdict ${r.pass ? 'pass' : 'fail'}` },
    h('div', { class: 'v-ico' }, r.pass ? '✔' : '✖'),
    h('div', null,
      h('div', { class: 'v-title' }, r.pass ? '합격' : '불합격', conditional ? h('span', { class: 'cond' }, '조건부') : null),
      h('div', { class: 'v-codes' }, r.codes.filter((c) => c !== 'PASS').map((c) => badge(CODE_LABEL[c], c === 'MANUAL' ? 'warn' : c === 'UNOBS' ? 'warn' : 'err')))));
  const nums = h('div', { class: 'nums' },
    h('div', { class: `num ${r.thetaDeg <= r.tolAngleDeg ? 'ok' : 'bad'}` }, h('small', null, '법선 간 각도 θ'), h('b', null, `${fmt(r.thetaDeg, 2)}°`), h('small', null, `허용 ${r.tolAngleDeg}°`)),
    h('div', { class: `num ${r.tipMm <= r.tolTipMm ? 'ok' : 'bad'}` }, h('small', null, 'normal 부재 끝단'), h('b', null, `${fmt(r.tipMm, 1)} mm`), h('small', null, `허용 ${r.tolTipMm} mm (L ${p.normalMemberLengthMm})`)));

  const guideCard = h('div', { class: 'card' });
  let viewer: ReturnType<typeof guideViewer> | null = null;
  onLeave(() => viewer?.destroy());
  const showGuide = () => {
    viewer?.destroy();
    viewer = guideViewer({
      cRootDeg: r.cRootDeg, cTwistDeg: r.cTwistDeg, root, normalLengthMm: p.normalMemberLengthMm, alignCode: p.alignCode,
      plateTopMm: r.plateTopMm, twistShiftMm: r.twistShiftMm, tipMm: r.tipMm, gapMm: r.gapMm, codes: r.codes, uPiece: m.uPiece,
    });
    guideCard.replaceChildren(
      h('h3', null, heavy ? '참고용 수정 가이드' : '수정 가이드'),
      ...r.steps.map((st) => h('div', { class: 'step' },
        h('div', { class: 'step-title' }, st.title),
        h('div', { class: 'step-main' }, st.text),
        h('ul', null, st.details.map((d) => h('li', null, d))))),
      viewer.el);
  };
  if (!r.pass) {
    if (heavy) {
      guideCard.append(h('div', { class: 'stopbox' },
        h('div', { class: 'stop-ico' }, '⛔'),
        h('div', null, h('b', null, '수작업 수정 금지 — 담당자 확인'),
          h('p', null, r.codes.includes('TRIM') ? `예상 루트 갭/간섭 ${fmt(r.gapMm, 1)} mm로 트리밍(루트 재가공)이 필요합니다.` : '평행을 맞추려면 루트가 마킹선을 벗어나야 합니다. 마킹·PIECE 형상·기준 측정을 먼저 확인하세요.'))),
        h('button', { class: 'btn', onclick: showGuide }, '참고용 가이드 펼치기'));
    } else showGuide();
  }

  const info = h('div', { class: 'card' },
    h('h3', null, '상세 수치'),
    h('table', { class: 'kv' },
      h('tr', null, h('th', null, '경첩 수정 / 비틀기 수정'), h('td', null, `${fmt(r.cRootDeg, 3)}° / ${fmt(r.cTwistDeg, 3)}°`)),
      h('tr', null, h('th', null, '판 상단 이동 / 루트 끝 이동'), h('td', null, `${fmt(r.plateTopMm, 1)} / ${fmt(r.twistShiftMm, 1)} mm`)),
      h('tr', null, h('th', null, '마킹 이탈 / 예상 갭'), h('td', null, `${fmt(r.markShiftMm, 1)} / ${fmt(r.gapMm, 1)} mm (허용 ${root.tolMarkMm} / ${root.tolGapMm})`)),
      h('tr', null, h('th', null, 'ΔX / ΔY'), h('td', null, `${fmt(r.dXdeg, 3)}° / ${fmt(r.dYdeg, 3)}°`)),
      h('tr', null, h('th', null, '면 기울기 α (기준 / 대상)'), h('td', null, `${fmt(r.alphaRefDeg, 1)}° / ${fmt(r.alphaTgtDeg, 1)}°`)),
      h('tr', null, h('th', null, '마킹선 1° 이탈 시 판정 오차'), h('td', null, `≈ ${fmt(r.sens1degDeg, 3)}°`)),
      h('tr', null, h('th', null, '루트 밀착 시 면내 회전 오차 상한'), h('td', null, `≈ ${fmt(r.rootBoundDeg, 3)}°`)),
      h('tr', null, h('th', null, '관측성 σmin'), h('td', null, `${fmt(r.sigmaMin, 2)}${r.unobservable ? ' (판정 불가 성분 있음)' : ''}`)),
      r.equivPosMm !== undefined ? h('tr', null, h('th', null, '등가 위치 오차'), h('td', null, `${fmt(r.equivPosMm, 1)} mm`)) : null,
      m.crossCheck ? h('tr', null, h('th', null, '교차검증 (거리)'), h('td', null, `밑동 ${m.crossCheck.baseDistMm} / 끝단 ${m.crossCheck.tipDistMm} mm → ${fmt(m.crossCheck.derivedDeg, 3)}°`)) : null),
    r.notes.length ? h('ul', { class: 'notes' }, r.notes.map((n) => h('li', null, n))) : null);

  return screen(pathLabel(pp), back, meta, verdict, nums,
    r.pass ? null : guideCard,
    info, flagsEl,
    h('div', { class: 'card' }, h('h3', null, '사진'), photos, addPhoto),
    h('div', { class: 'sticky-actions row gap' },
      !r.pass && !heavy ? h('a', { class: 'btn primary', href: `#/live/${p.id}` }, '실시간 맞춤') : null,
      h('a', { class: 'btn', href: `#/measure/${p.id}?kind=TGT_RECHECK` }, '재측정'),
      h('a', { class: `btn ${r.pass ? 'primary' : ''}`, href: `#/measure/${p.id}?kind=TGT_FINAL` }, '최종 측정')));
}
