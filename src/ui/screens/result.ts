// 판정 결과·수정 가이드 (각도·방향 중심)
import { h, fmt, toast } from '../dom';
import { screen, emphasize } from '../layout';
import { TOWER_TERMS, evaluateFor } from './measure';
import { verdictOfM, simpleTheta, thetaText } from '../verdict';
import { app, headingVerified } from '../state';
import { getMeasurement, getPiece, piecePath, pathLabel, attachmentsOf, addAttachment, savePiece, saveSettings, updateMeasurementResult, measurementsOf } from '../../db/repo';
import { KIND_LABEL, QUALITY_FLAG_LABEL, BRACKET_DIMS, type BracketType } from '../../db/types';
import { blockFitness } from '../headingStatus';
import { reportBlock } from '../report';
import { guideViewer } from '../../viz/guide';
import { onLeave, go } from '../router';

export async function resultScreen(params: Record<string, string>, _query?: URLSearchParams): Promise<HTMLElement> {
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
  const photoBtn = h('label', { class: 'btn' }, '📷 사진', addPhoto);
  const flagsEl = m.qualityFlags.length
    ? h('div', { class: 'flags' }, m.qualityFlags.map((f) => h('span', { class: 'flag' }, QUALITY_FLAG_LABEL[f] ?? f)))
    : null;
  const when = new Date(m.createdAt).toLocaleString('ko-KR', { month: 'numeric', day: 'numeric', hour: 'numeric', minute: '2-digit' });
  const metaRows = [
    h('tr', null, h('th', null, '측정'), h('td', null, `${KIND_LABEL[m.kind]} · ${when}`)),
    h('tr', null, h('th', null, '측정자'), h('td', null, m.inspector || '-'))];
  const importedNote = m.imported ? h('p', { class: 'hint' }, '엑셀에서 되살린 기록입니다. 값만 남아 있습니다.') : null;
  const gyroHref = (to: string) => `#/calibrate?gyro=1&return=${encodeURIComponent(to)}`;
  /** 한 화면 한 할 일: 큰 판정 + 한 문장 + 버튼 하나 (§27) */
  const hero = (cls: string, ico: string, title: string, sub: string | null) => h('div', { class: `verdict hero ${cls}` },
    h('div', { class: 'v-ico', 'aria-hidden': 'true' }, ico), h('div', null, h('div', { class: 'v-title' }, title), sub ? h('div', { class: 'v-sub' }, sub) : null));

  // ── 기준 ──
  if (!m.result) {
    const fit = blockFitness(m.alphaDeg);
    const needCheck = !m.imported && fit.level !== 'good' && !headingVerified();
    const more = h('details', { class: 'card more' }, h('summary', null, '자세히'), importedNote,
      h('table', { class: 'kv' }, ...metaRows,
        h('tr', null, h('th', null, '면 기울기'), h('td', null, `${fmt(m.alphaDeg, 1)}°`)),
        m.spreadDeg !== undefined ? h('tr', null, h('th', null, '두 번 놓은 차이'), h('td', null, `${fmt(m.spreadDeg, 2)}°`)) : null,
        m.driftDeg !== undefined ? h('tr', null, h('th', null, '앞 기준과 차이'), h('td', null, `${fmt(m.driftDeg, 2)}°`)) : null),
      flagsEl, photos, photoBtn);
    if (needCheck) return screen(`기준 ${pp.block.blockNo}`, back,
      hero('undet', '↻', '방향 확인', '브라켓으로 가기 전에 한 번만'),
      h('p', { class: 'one-line' }, '많이 기울어진 블록입니다. 방금 잰 기준은 그대로 씁니다.'),
      h('a', { class: 'btn primary big', href: gyroHref('#/target') }, '방향 확인 (20초)'), more);
    return screen(`기준 ${pp.block.blockNo}`, back,
      hero(m.imported ? 'undet' : 'pass', m.imported ? '↻' : '✔', m.imported ? '기준 다시 측정' : '기준 완료', m.imported ? '되살린 기준은 새 측정에 쓰지 않습니다' : fit.detail || null),
      more,
      h('div', { class: 'sticky-actions' }, m.imported
        ? h('a', { class: 'btn primary big', href: `#/measure/${p.id}` }, '기준 측정')
        : h('a', { class: 'btn primary big', href: '#/target' }, '브라켓 측정')));
  }

  // ── 브라켓 ──
  const r = m.result;
  const v = verdictOfM(m);
  const hd = r.heading;
  // 브라켓 타입 (§20): 수정할 때만 묻는다 (mm 안내에 필요). 합격은 「자세히」에서 고를 수 있다 (§27)
  const bt = p.bracketType;
  const root = bt ? { ...p.root!, lengthMm: BRACKET_DIMS[bt].rootLenMm, heightMm: BRACKET_DIMS[bt].depthMm } : p.root!;
  const choose = async (t: BracketType) => {
    p.bracketType = t;
    await savePiece(p);
    await saveSettings({ lastBracketType: t });
    const ref = m.refMeasurementId && !m.imported ? await getMeasurement(m.refMeasurementId) : undefined; // 가져온 기록은 재계산하지 않음
    if (ref && !m.recheck) await updateMeasurementResult(m.id, evaluateFor(p, ref, m.uPiece, m.heading, t, r.tolAngleDeg));
    go(`#/result/${m.id}?t=${Date.now()}`);
  };
  const typeBtn = (t: BracketType) => h('button', { class: `type-btn${(bt ?? app.settings.lastBracketType) === t ? ' suggest' : ''}`, onclick: () => void choose(t) },
    h('b', null, BRACKET_DIMS[t].code), h('strong', null, BRACKET_DIMS[t].name));
  const typeRow = () => h('div', { class: 'type-row' }, typeBtn('TB'), typeBtn('SB'));

  // 할 일 하나: 다시 재기 상태마다 이유 한 문장과 버튼 하나
  const again = `#/measure/${p.id}`;
  const refHref = p.refPieceId ? `#/measure/${p.refPieceId}?return=${p.id}` : '#/ref';
  const errBig = (r.errBoundDeg ?? 0) >= 0.5 * r.tolAngleDeg;
  const prev = m.imported ? undefined : (await measurementsOf(p.id)).filter((x) => x.result && x.createdAt < m.createdAt).pop();
  const twiceOdd = !!r.implausible && !!prev?.result?.implausible && prev.refMeasurementId === m.refMeasurementId;
  const task: { why: string; label: string; href: string } | null =
    m.recheck ? { why: '예전 합격을 확인해야 합니다.', label: '다시 측정', href: again }
      : r.implausible ? (twiceOdd
        ? { why: '두 번 모두 값이 이상합니다. 기준부터 다시 측정하세요.', label: '기준 측정', href: refHref }
        : { why: '휴대폰이 바르게 놓이지 않았습니다. 다시 놓고 측정하세요.', label: '다시 측정', href: again })
        : r.needHeadingCheck ? { why: '방향 확인을 하면 판정됩니다. 기준은 그대로 씁니다.', label: '방향 확인 (20초)', href: gyroHref(again) }
          : hd && !hd.known && !r.pass && !m.imported ? (hd.reason === 'GYRO_BAD'
            ? { why: '방향 확인을 하면 판정됩니다. 기준은 그대로 씁니다.', label: '방향 확인 (20초)', href: gyroHref(again) }
            : { why: '화면이 꺼졌거나 앱이 닫혔습니다. 기준부터 다시 측정하세요.', label: '기준 측정', href: refHref })
            : v === 'UNDET' && errBig ? { why: '시간이 지나 정확하지 않습니다. 기준부터 다시 측정하세요.', label: '기준 측정', href: refHref }
              : v === 'UNDET' && !r.steps.length ? { why: `허용 ${r.tolAngleDeg}°에 너무 가깝습니다.`, label: '다시 측정', href: again }
                : null;
  const near = v === 'UNDET' && !task; // 허용치 바로 근처: 조금 더 맞추면 합격
  const heavy = r.codes.includes('REMARK') || r.codes.includes('TRIM');
  const numText = r.implausible || (hd && !hd.known) ? null : m.recheck ? null : `${simpleTheta(r)}  (허용 ${r.tolAngleDeg}°)`;
  const head = near ? hero('undet', '!', '조금 더', numText)
    : hero(v === 'PASS' ? 'pass' : v === 'UNDET' ? 'undet' : task ? 'undet' : 'fail', v === 'PASS' ? '✔' : v === 'UNDET' || task ? '↻' : '✖', v === 'PASS' ? '합격' : v === 'UNDET' || task ? '다시 측정' : '수정', numText);

  // 수정 안내 (불합격 또는 조금 더)
  const canGuide = !r.pass && !task && r.steps.length > 0 && !m.imported;
  const needType = canGuide && !bt;
  const guideCard = h('div', { class: 'card' });
  let viewer: ReturnType<typeof guideViewer> | null = null;
  onLeave(() => viewer?.destroy());
  const showGuide = () => {
    viewer?.destroy();
    viewer = guideViewer({
      cRootDeg: r.cRootDeg, cTwistDeg: r.cTwistDeg, root, normalLengthMm: p.normalMemberLengthMm, alignCode: p.alignCode,
      plateTopMm: r.plateTopMm, twistShiftMm: r.twistShiftMm, tipMm: r.tipMm, gapMm: r.gapMm, codes: r.codes, uPiece: m.uPiece,
      terms: TOWER_TERMS,
    }, { initialStage: r.steps[0]?.kind ?? 'ALL', single: r.steps.length < 2 }); // 첫 안내 단계와 같은 그림부터
    guideCard.replaceChildren(
      ...r.steps.map((st, i) => h('div', { class: 'step' },
        r.steps.length > 1 ? h('span', { class: 'step-no' }, String(i + 1)) : null,
        h('div', { class: 'step-main' }, emphasize(st.text)))),
      viewer.el,
      h('p', { class: 'hint' }, '본용접이 끝났으면 고치지 말고 담당자에게 알리세요.'));
  };
  if (needType) guideCard.append(h('h3', null, '브라켓 타입'), typeRow());
  else if (canGuide && heavy) {
    guideCard.append(h('div', { class: 'stopbox' }, h('div', { class: 'stop-ico' }, '⛔'), h('div', null, h('b', null, '고치지 말고 담당자에게 알리세요'))),
      h('button', { class: 'btn', onclick: showGuide }, '참고 그림 보기'));
  } else if (canGuide) showGuide();

  const info = h('details', { class: 'card more' },
    h('summary', null, '자세히'),
    importedNote,
    h('table', { class: 'kv' }, ...metaRows,
      m.recheck ? h('tr', null, h('th', null, '예전 표시 → 다시 계산'), h('td', null, `${fmt(r.thetaDeg, 2)}° → ${fmt(m.recheck.thetaDeg, 2)}° (최대 ${fmt(m.recheck.thetaHiDeg, 2)}°)`)) : null,
      h('tr', null, h('th', null, '기울기 차이'), h('td', null, thetaText(r))),
      h('tr', null, h('th', null, '앞뒤 / 좌우'), h('td', null, `${fmt(r.cRootDeg, 2)}° / ${fmt(r.cTwistDeg, 2)}°`)),
      m.imported ? h('tr', null, h('th', null, '면 기울기'), h('td', null, `${fmt(r.alphaTgtDeg, 1)}°`))
        : h('tr', null, h('th', null, '면 기울기 (기준 / 브라켓)'), h('td', null, `${fmt(r.alphaRefDeg, 1)}° / ${fmt(r.alphaTgtDeg, 1)}°`)),
      hd ? h('tr', null, h('th', null, '휴대폰 방향'), h('td', null, hd.known ? `${fmt(hd.dPsiDeg, 1)}° ±${fmt(hd.uncDeg, 1)}°` : '끊김')) : null),
    flagsEl,
    p.role === 'TARGET' ? h('div', null, h('div', { class: 'flabel' }, `브라켓 타입${bt ? `: ${BRACKET_DIMS[bt].code}` : ''}`), typeRow()) : null,
    m.imported ? null : reportBlock(m, p, pathLabel(pp)));

  return screen(`${p.pieceNo}  ${pp.block.blockNo}`, back, head,
    task ? h('p', { class: 'one-line' }, task.why) : near ? h('p', { class: 'one-line' }, `허용 ${r.tolAngleDeg}°에 너무 가깝습니다. 조금만 더 맞추세요.`) : null,
    canGuide ? guideCard : null,
    h('div', { class: 'photo-row' }, photos, photoBtn),
    info,
    h('div', { class: 'sticky-actions row gap' },
      task ? h('a', { class: 'btn primary', href: task.href }, task.label) : null,
      canGuide && !heavy && !needType ? h('a', { class: 'btn primary', href: `#/live/${p.id}` }, '실시간 맞춤') : null,
      canGuide ? h('a', { class: 'btn', href: again }, '다시 측정') : null,
      r.pass && !task ? h('a', { class: 'btn primary', href: '#/target' }, '다음 브라켓') : null,
      !r.pass && !task && !canGuide ? h('a', { class: 'btn primary', href: again }, '다시 측정') : null));
}
