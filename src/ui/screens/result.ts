// 판정 결과·수정 가이드 (각도·방향 중심)
import { h, fmt, toast } from '../dom';
import { screen, badge, emphasize } from '../layout';
import { TOWER_TERMS, HEADING_REASON, evaluateFor } from './measure';
import { schedulePocket } from '../pocket';
import { verdictOf, VERDICT_LABEL, thetaText } from '../verdict';
import { app, ageText, headingVerified } from '../state';
import { getMeasurement, getPiece, piecePath, pathLabel, attachmentsOf, addAttachment, savePiece, saveSettings, updateMeasurementResult } from '../../db/repo';
import { CODE_LABEL, KIND_LABEL, QUALITY_FLAG_LABEL, BRACKET_DIMS, type BracketType } from '../../db/types';
import { blockFitness } from '../headingStatus';
import { reportCard } from '../report';
import { guideViewer } from '../../viz/guide';
import { onLeave, go } from '../router';

export async function resultScreen(params: Record<string, string>, query?: URLSearchParams): Promise<HTMLElement> {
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
  // 급경사는 판정 오차에 이미 들어 있으므로 「조건부」로 세지 않는다 (§26)
  const flags = m.qualityFlags.filter((f) => !['SIM', 'IMPORTED', 'ALPHA_WARN'].includes(f));
  const flagsEl = m.qualityFlags.length
    ? h('div', { class: 'flags' }, m.qualityFlags.map((f) => h('span', { class: 'flag' }, QUALITY_FLAG_LABEL[f] ?? f)))
    : null;
  const when = new Date(m.createdAt).toLocaleString('ko-KR', { month: 'numeric', day: 'numeric', hour: 'numeric', minute: '2-digit' });
  const meta = h('p', { class: 'muted' }, `${KIND_LABEL[m.kind]}, ${when}, ${m.inspector}`);
  // 엑셀·CSV에서 되살린 기록: 값만 있고 센서 원자료가 없다 (§25)
  const importedBox = m.imported
    ? h('div', { class: 'warnbox' }, h('b', null, '내보낸 파일에서 되살린 기록입니다'),
      h('p', null, m.result
        ? '파일에 남은 값만 있어 수정 안내(그림·실시간 맞춤)는 없습니다. 다시 측정하면 새 기록이 생깁니다.'
        : '센서 원자료가 없어 새 측정의 기준으로 쓰지 않습니다. 이 블록에서 대상을 재려면 기준을 다시 측정하세요.'))
    : null;

  if (!m.result) {
    const fit = blockFitness(m.alphaDeg);
    const needCheck = !m.imported && fit.level !== 'good' && !headingVerified();
    const fitBox = m.imported ? null : h('div', { class: `fitbox ${needCheck ? 'hard' : fit.level}` },
      h('b', null, needCheck ? '브라켓으로 가기 전에 방향 확인이 필요합니다' : fit.title),
      h('p', null, needCheck ? `${fit.detail.split('. ')[0]}. 이 휴대폰은 방향 확인을 마치지 않아 지금 재면 합격을 확정할 수 없습니다. 방금 잰 기준은 그대로 씁니다.` : fit.detail),
      needCheck ? h('a', { class: 'btn primary big', href: `#/calibrate?gyro=1&return=${encodeURIComponent('#/target')}` }, '방향 확인 (약 20초)') : null);
    return screen(`기준 · ${pp.block.blockNo}`, back, meta, importedBox, fitBox,
      h('div', { class: 'card' },
        h('h2', null, m.imported ? '기준 측정 (되살린 기록)' : '기준 측정 저장됨'),
        h('table', { class: 'kv' },
          h('tr', null, h('th', null, '면 기울기 α'), h('td', null, `${fmt(m.alphaDeg, 2)}°`)),
          m.driftDeg !== undefined ? h('tr', null, h('th', null, '이전 기준 대비 자세 변화'), h('td', { class: m.qualityFlags.includes('DRIFT_HIGH') ? 'err-text' : '' }, `${fmt(m.driftDeg, 3)}°`)) : null,
          m.imported ? null : h('tr', null, h('th', null, '유효시간'), h('td', null, `${app.settings.refValidityMin}분 (측정 ${ageText(Date.now() - m.createdAt)})`))),
        flagsEl),
      h('div', { class: 'card' }, photos, photoBtn),
      h('div', { class: 'sticky-actions' }, m.imported
        ? h('a', { class: 'btn primary big', href: `#/measure/${p.id}` }, '기준 다시 측정')
        : h('a', { class: `btn ${needCheck ? '' : 'primary'} big`, href: '#/target' }, needCheck ? '그대로 측정 (합격 보류)' : '대상 PIECE 측정')));
  }

  const r = m.result;
  // 브라켓 타입 (§20, 타워브라켓 T.BKT. / 지주브라켓 S.BKT.): PIECE마다 처음 한 번 고르고, 다시 잴 때는 기억. 고르면 수정 안내를 mm로 다시 계산
  const bt = p.bracketType;
  const root = bt ? { ...p.root!, lengthMm: BRACKET_DIMS[bt].rootLenMm, heightMm: BRACKET_DIMS[bt].depthMm } : p.root!;
  const choose = async (t: BracketType) => {
    p.bracketType = t;
    await savePiece(p);
    await saveSettings({ lastBracketType: t });
    const ref = m.refMeasurementId && !m.imported ? await getMeasurement(m.refMeasurementId) : undefined; // 가져온 기록은 재계산하지 않음
    if (ref) await updateMeasurementResult(m.id, evaluateFor(p, ref, m.uPiece, m.heading, t, r.tolAngleDeg));
    go(`#/result/${m.id}${r.pass && app.settings.autoPocket ? '?pk=1' : ''}`);
  };
  const typeBtn = (t: BracketType) => {
    const d = BRACKET_DIMS[t];
    const last = app.settings.lastBracketType === t;
    return h('button', { class: `type-btn${last ? ' suggest' : ''}`, onclick: () => void choose(t) },
      h('b', null, d.code), h('strong', null, d.name), h('span', null, `수평판 ${d.rootLenMm}×${d.depthMm}×${d.tMm}t`), last ? h('small', null, '직전 선택') : null);
  };
  const typePicker = () => h('div', { class: 'card type-card' },
    h('h3', null, '브라켓 타입을 고르세요'),
    h('p', { class: 'hint' }, r.pass
      ? '기록에 남깁니다. 이 PIECE를 다시 잴 때는 묻지 않습니다.'
      : '고르면 수정 안내가 모서리 이동량(mm)으로 나옵니다. 이 PIECE를 다시 잴 때는 묻지 않습니다.'),
    h('div', { class: 'type-row' }, typeBtn('TB'), typeBtn('SB')));
  const needType = p.role === 'TARGET' && !bt && !r.implausible && !r.needHeadingCheck && !m.recheck; // 다시 잴 결과에는 묻지 않는다
  const typeArea = h('div', null);
  if (needType) typeArea.append(typePicker());
  else if (bt) typeArea.append(h('div', { class: 'type-chip' }, h('span', null, BRACKET_DIMS[bt].label),
    h('button', { class: 'btn small', onclick: () => typeArea.replaceChildren(typePicker()) }, '바꾸기')));
  // 타입을 고른 직후, 합격이면 3초 뒤 주머니 모드
  if (query?.get('pk') === '1' && r.pass) schedulePocket(3000, location.hash);
  const heavy = r.codes.includes('REMARK') || r.codes.includes('TRIM');
  const v = verdictOf(r);
  const hd = r.heading;
  const verdict = h('div', { class: `verdict ${m.recheck ? 'undet' : v === 'PASS' ? 'pass' : v === 'UNDET' ? 'undet' : 'fail'}` },
    h('div', { class: 'v-ico' }, m.recheck ? '?' : v === 'PASS' ? '✔' : v === 'UNDET' ? '?' : '✖'),
    h('div', null,
      h('div', { class: 'v-title' }, r.implausible ? '측정 확인' : m.recheck ? '재확인 필요' : VERDICT_LABEL[v], flags.length && v !== 'UNDET' && !m.recheck ? h('span', { class: 'cond' }, '조건부') : null),
      h('div', { class: 'v-sub' }, m.recheck ? `다시 계산 ${fmt(m.recheck.thetaDeg, 2)}° (최대 ${fmt(m.recheck.thetaHiDeg, 2)}°) / 허용 ${r.tolAngleDeg}°` : `θ ${thetaText(r)} / 허용 ${r.tolAngleDeg}°`),
      h('div', { class: 'v-codes' }, r.codes.filter((c) => c === 'UNOBS' || c === 'REMARK' || c === 'TRIM').map((c) => badge(CODE_LABEL[c], c === 'UNOBS' ? 'warn' : 'err')))));

  // 방향(자이로) 상태 — 판정 불가일 때 이유와 할 일
  const refHref = p.refPieceId ? `#/measure/${p.refPieceId}?return=${p.id}` : '#/ref';
  // 방향을 모르면 불합격이어도 수정 방향을 줄 수 없다 → 이유와 할 일을 바로 보여 준다 (§18)
  const lost = !r.pass && !r.implausible && !!hd && !hd.known && !m.imported;
  const headingCard = m.recheck
    ? h('div', { class: 'warnbox strong' },
      h('b', null, '이 합격은 다시 확인해야 합니다'),
      h('p', null, m.recheck.reason === 'GYRO'
        ? `예전 버전이 합격으로 기록했지만, 방향 확인 전의 휴대폰으로 가파른 블록에서 잰 값입니다 (다시 계산하면 ${fmt(m.recheck.thetaDeg, 2)}°). 다시 재면 새 기록이 생깁니다.`
        : `예전 버전은 가파른 블록에서 어긋남을 작게 계산했습니다. 예전 표시는 ${fmt(r.thetaDeg, 2)}°, 다시 계산하면 ${fmt(m.recheck.thetaDeg, 2)}°(최대 ${fmt(m.recheck.thetaHiDeg, 2)}°)라 합격을 확정할 수 없습니다.`),
      h('a', { class: 'btn primary', href: `#/measure/${p.id}` }, '이 PIECE 다시 측정'))
    : r.implausible
    ? h('div', { class: 'warnbox strong' },
      h('b', null, '휴대폰을 다시 놓고 재세요'),
      h('p', null, r.notes[0] ?? ''),
      h('p', null, '다시 재도 같으면 휴대폰의 방향이 틀어진 것입니다. 그때만 기준을 다시 재세요.'),
      h('div', { class: 'row gap' }, h('a', { class: 'btn primary', href: `#/measure/${p.id}` }, '이 PIECE 다시 측정'), h('a', { class: 'btn', href: refHref }, '기준 다시 재기')))
    : r.needHeadingCheck
    ? h('div', { class: 'warnbox strong' },
      h('b', null, '방향 확인을 하면 합격을 확정할 수 있습니다'),
      h('p', null, '가파른 블록이라 휴대폰 방향이 맞는지 확인해야 합니다. 기준은 다시 재지 않아도 됩니다.'),
      h('a', { class: 'btn primary', href: `#/calibrate?gyro=1&return=${encodeURIComponent(`#/measure/${p.id}`)}` }, '방향 확인 (약 20초)'))
    : lost
    ? h('div', { class: 'warnbox strong' },
      h('b', null, v === 'UNDET' ? '방향 추적이 끊겨 판정할 수 없습니다' : '수정이 필요하지만, 방향 추적이 끊겨 수정 방향을 안내할 수 없습니다'),
      h('p', null, `${HEADING_REASON[hd!.reason ?? 'LOST'] ?? ''}. 기울기 크기만으로 보면 θ는 ${thetaText(r)} 사이입니다.${hd!.reason === 'GYRO_BAD' ? ' 방향 확인을 마치면 기준은 그대로 쓸 수 있습니다.' : ' 기준을 다시 재고 앱을 켠 채 돌아오면 수정 안내가 나옵니다.'}`),
      hd!.reason === 'GYRO_BAD'
        ? h('a', { class: 'btn primary', href: `#/calibrate?gyro=1&return=${encodeURIComponent(`#/measure/${p.id}`)}` }, '방향 확인 (약 20초)')
        : h('a', { class: 'btn primary', href: refHref }, '기준 다시 재고 이 PIECE 측정'))
    : v === 'UNDET'
      ? h('div', { class: 'warnbox strong' },
        h('b', null, '판정 오차 때문에 확정할 수 없습니다'),
        h('p', null, r.notes[0] ?? ''),
        (r.errBoundDeg ?? 0) >= 0.5 * r.tolAngleDeg ? h('a', { class: 'btn primary', href: refHref }, '기준 다시 재기') : null)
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
  const canGuide = !r.pass && !r.implausible && !r.needHeadingCheck && r.steps.length > 0 && hd?.known !== false && !needType && !m.imported;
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
      m.imported ? h('tr', null, h('th', null, '면 기울기 α (대상)'), h('td', null, `${fmt(r.alphaTgtDeg, 1)}°`))
        : h('tr', null, h('th', null, '면 기울기 α (기준 / 대상)'), h('td', null, `${fmt(r.alphaRefDeg, 1)}° / ${fmt(r.alphaTgtDeg, 1)}°`)),
      hd ? h('tr', null, h('th', null, '휴대폰 방향 (자이로)'), h('td', null, hd.known ? `기준 대비 ${fmt(hd.dPsiDeg, 1)}° · 오차 ±${fmt(hd.uncDeg, 1)}°` : '끊김')) : null,
      r.errBoundDeg !== undefined ? h('tr', null, h('th', null, '방향 때문에 생기는 판정 오차'), h('td', null, `±${fmt(r.errBoundDeg, 3)}°`)) : null,
      m.imported ? null : h('tr', null, h('th', null, '관측성 σmin'), h('td', null, `${fmt(r.sigmaMin, 2)}${r.unobservable ? ' (판정 불가 성분 있음)' : ''}`)),
      r.tipMm !== undefined ? h('tr', null, h('th', null, 'normal 부재 끝단'), h('td', null, `${fmt(r.tipMm, 1)} mm`)) : null),
    r.notes.length ? h('ul', { class: 'notes' }, r.notes.map((n) => h('li', null, n))) : null,
    flagsEl);

  return screen(`${p.pieceNo}  ${pp.block.blockNo}`, back, meta, importedBox, verdict,
    typeArea,
    headingCard,
    canGuide ? guideCard : null,
    info,
    h('div', { class: 'card' }, photos, photoBtn),
    m.imported ? null : reportCard(m, p, pathLabel(pp)),
    h('div', { class: 'sticky-actions row gap' },
      canGuide && !heavy ? h('a', { class: 'btn primary', href: `#/live/${p.id}` }, '실시간 맞춤') : null,
      !r.pass || m.recheck ? h('a', { class: 'btn', href: `#/measure/${p.id}` }, '다시 측정') : null,
      h('a', { class: `btn ${r.pass ? 'primary' : ''}`, href: '#/target' }, '다음 PIECE')));
}
