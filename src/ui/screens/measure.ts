// 측정 (체크리스트 없음, 측정 즉시 자동 저장), 실시간 맞춤
import { h, toast, fmt, svg, html, keepAwake, beep, vibrate, verdictTone } from '../dom';
import { screen, sensorGate, statusChips, badge } from '../layout';
import { app, calStatus, ageText, headingVerified } from '../state';
import { captureWidget, platedSnapshot } from '../capture';
import { getPiece, piecePath, latestRef, measurementsOf, addMeasurement, getCalibration } from '../../db/repo';
import { MeasPoint, MeasurementKind, KIND_LABEL, StoredResult, Piece, Measurement, CODE_LABEL, BRACKET_DIMS, type BracketType } from '../../db/types';
import { deviceToPiece, pieceToDevice } from '../../math/frames';
import { HeadingSnap, Placement, mergePlacements, headingDelta, yawAlignedRef, refNormalInTarget, headingErrorBoundDeg, HeadingDelta } from '../../sensor/heading';
import { averagePoints, evaluate, pieceAngles, GuideTerms, mmText } from '../../math/compare';
import { referenceGuideSVG, targetGuideSVG } from '../../viz/guides';
import { ALIGN_LABEL } from '../../math/frames';
import { angleBetweenDeg, V3 } from '../../math/vec';
import { applyCalibration } from '../../math/calibration';
import { go, onLeave } from '../router';
import { thetaText, simpleTheta, verdictOf } from '../verdict';
import { towerPlacement, placementText } from '../../viz/tower';
import { autoRootLabels, type RootEdge } from '../../math/compare';
import { linkLine } from '../headingStatus';
import { enterPocketMode, schedulePocket, markPocketSoon } from '../pocket';
export { thetaText };
import { sensors } from '../../sensor/hub';
import { SampleWindow } from '../../sensor/filter';

/** 브라켓 수평판 기준 현장 용어 (+n = 수직판이 선 쪽 = 위) */
export const TOWER_TERMS: GuideTerms = {
  top: '바깥쪽 끝', up: '위로', down: '아래로', upVerb: '올리세요', downVerb: '내리세요',
  hingeLead: '수평판 ', twistLead: '수평판 ',
  hingeTitle: '앞뒤 기울기 · 루트(외판)를 축으로', twistTitle: '좌우 기울기 · 한쪽 끝을 축으로',
  hingeShort: '앞뒤', twistShort: '좌우',
  note: '좌우로 기울이면 루트(① 수평판·② 수직판의 외판 접합부)가 외판에서 뜨거나 파고들 수 있습니다. 루트를 다시 맞춘 뒤 가용접하세요.',
};

/** 부재 안내 도면 + 한 줄 지시 */
/** 부재 배치 안내 그림 + 문구. 대상(브라켓)은 정렬 변·루트변으로 휴대폰 위치를 계산 (§17) */
export function memberGuide(role: 'REFERENCE' | 'TARGET', align: Piece['alignCode'], compact = false, rootEdge: RootEdge = app.settings.standardRootEdge): HTMLElement {
  const edge = ALIGN_LABEL[align].replace('휴대폰 ', '');
  const touch = h('span', { class: 'touch' }, compact ? '빨간 변' : `빨간 변(${edge})`);
  let cap: (HTMLElement | string)[];
  if (role === 'REFERENCE') cap = [h('b', null, 'STIFFENER 윗면에 놓으세요'), h('span', null, touch, '을 FRAME에 붙이세요.')];
  else {
    const t = placementText(towerPlacement(align, rootEdge), autoRootLabels(align, rootEdge));
    cap = [h('b', null, t.title), h('span', null, touch, compact ? t.join : t.join + ` 휴대폰 머리는 ${t.headTxt}입니다.`)];
  }
  return h('div', { class: `guide-card${compact ? ' compact' : ''}` },
    h('div', { class: 'guide-art' }, html(role === 'REFERENCE' ? referenceGuideSVG(align) : targetGuideSVG(align, rootEdge))),
    h('div', { class: 'guide-cap' }, ...cap));
}

/**
 * 기준과 대상 비교 (§16 방향 이어받기).
 * 두 측정이 같은 자이로 추적 구간이면 기준값을 대상과 같은 방위로 돌려 비교하고,
 * 아니면 기울기 크기만으로 범위 판정한다.
 */
export function evaluateFor(p: Piece, ref: Measurement, uPiece: V3, snap?: HeadingSnap, bracketType: BracketType | undefined = p.bracketType, tolOverrideDeg?: number): StoredResult {
  const tolA = tolOverrideDeg ?? p.toleranceAngleDeg ?? app.settings.tolAngleDeg;
  const tolT = p.normalMemberLengthMm ? p.toleranceTipMm ?? app.settings.tolTipMm : undefined;
  const hd: HeadingDelta = headingDelta(ref.heading, snap, app.settings.headingModel, app.settings.osModel);
  let uRef = ref.uPiece;
  let refNormal: V3 | undefined;
  if (hd.known) {
    const uRefDev = pieceToDevice(ref.uPiece, ref.alignCode);
    const uTgtDev = pieceToDevice(uPiece, p.alignCode);
    uRef = deviceToPiece(yawAlignedRef(uRefDev, uTgtDev, hd.dPsiDeg), p.alignCode);
    refNormal = deviceToPiece(refNormalInTarget(uRefDev, uTgtDev, hd.dPsiDeg), p.alignCode);
  }
  const e = evaluate({
    uRef, uTgt: uPiece, tolAngleDeg: tolA, root: p.root!, sigmaThr: app.settings.sigmaThr,
    normalLengthMm: p.normalMemberLengthMm, tolTipMm: tolT, terms: TOWER_TERMS,
    heading: { known: hd.known, uncDeg: hd.uncDeg },
    refNormal, implausibleDeg: app.settings.implausibleDeg,
    // 타입을 골랐으면 수정 안내를 모서리 이동량 1 mm 단위로 (§20)
    guideMm: bracketType ? { depthMm: BRACKET_DIMS[bracketType].depthMm, rootLenMm: BRACKET_DIMS[bracketType].rootLenMm, stepMm: 1 } : undefined,
    largeAngleDeg: Math.max(3, 2 * tolA),
  });
  // 가파른 블록에서 방향을 확인하지 않은 휴대폰은 합격을 확정하지 않는다 (§26)
  if (e.pass && hd.known && e.alphaRefDeg > app.settings.alphaWarnDeg && !sourceVerified(hd)) {
    e.pass = false; e.undetermined = true;
    e.codes = e.codes.map((c) => (c === 'PASS' ? 'UNDET' : c));
    e.notes.unshift('이 휴대폰은 방향 확인을 마치지 않아, 가파른 블록에서는 합격을 확정할 수 없습니다. 「방향 확인」(약 20초)을 먼저 하세요.');
    return { ...e, tolAngleDeg: tolA, tolTipMm: tolT, heading: hd, calc: 2, needHeadingCheck: true };
  }
  return { ...e, tolAngleDeg: tolA, tolTipMm: tolT, heading: hd, calc: 2 };
}
/**
 * 이 비교에 쓴 방법(운영체제 자세 / 앱 적분)이 보정 때 확인됐는지.
 * 두 방법이 같은 값을 냈으면 한쪽만 확인돼도 된다 (v1.10에서 보정한 휴대폰이 업데이트 직후 다시 확인하지 않게)
 */
export const sourceVerified = (hd: HeadingDelta) => {
  const { osStatus, gyroStatus } = app.settings;
  return (hd.src === 'os' ? osStatus : gyroStatus) === 'OK' || (!!hd.agree && headingVerified());
};

/**
 * 기준 두 번의 면 각도 차이. 휴대폰 방향까지 맞춰 비교하고, 방향을 모르면 기울기 크기만 비교한다 (§26).
 * uncDeg: 방향 오차가 만드는 몫 (이보다 작은 차이는 블록이 움직였다고 볼 수 없음)
 */
export function refDrift(prev: Measurement, uPiece: V3, align: Piece['alignCode'], snap?: HeadingSnap): { deg: number; uncDeg: number } {
  const hd = headingDelta(prev.heading, snap, app.settings.headingModel, app.settings.osModel);
  const alphaDiff = Math.abs(pieceAngles(uPiece).alpha - pieceAngles(prev.uPiece).alpha);
  if (!hd.known) return { deg: alphaDiff, uncDeg: 0 };
  const n = refNormalInTarget(pieceToDevice(prev.uPiece, prev.alignCode), pieceToDevice(uPiece, align), hd.dPsiDeg);
  return { deg: angleBetweenDeg(n, [0, 0, 1]), uncDeg: headingErrorBoundDeg(pieceAngles(prev.uPiece).alpha, hd.uncDeg) };
}

export const HEADING_REASON: Record<string, string> = {
  NO_SNAP: '예전 버전으로 잰 기준입니다',
  NO_GYRO: '이 휴대폰은 방향 센서가 없습니다',
  GYRO_BAD: '방향 확인이 필요합니다',
  LOST: '화면이 꺼졌거나 앱이 닫혔습니다',
};

export async function measureScreen(params: Record<string, string>, q: URLSearchParams): Promise<HTMLElement> {
  if (!app.device) { setTimeout(() => go('#/setup')); return screen('측정', '#/', h('p', null, '초기 설정으로 이동합니다…')); }
  const p = await getPiece(params.id);
  if (!p) throw new Error('PIECE를 찾을 수 없습니다.');
  const pp = await piecePath(p);
  const s = app.settings;
  const ms = await measurementsOf(p.id);
  const isRef = p.role === 'REFERENCE';
  const kind: MeasurementKind = isRef
    ? (ms.length ? 'REF_RECHECK' : 'REF')
    : (ms.some((m) => m.kind.startsWith('TGT')) ? 'TGT_RECHECK' : 'TGT_INITIAL');
  const back = isRef ? '#/' : '#/target';
  const title = isRef ? `기준 ${pp.block.blockNo}` : `${p.pieceNo}  ${pp.block.blockNo}`;
  const flags: string[] = [];
  if (sensors.isSim) flags.push('SIM');
  const cs = calStatus();
  if (cs.state === 'missing') flags.push('CAL_MISSING');
  if (cs.state === 'expired') flags.push('CAL_EXPIRED');
  if (app.cal?.residualDeg !== undefined && app.cal.residualDeg > s.calResidualThrDeg) flags.push('CAL_RESIDUAL');

  let ref: Measurement | undefined;
  const notes: HTMLElement[] = [];
  if (!isRef) {
    if (!p.root || !p.refPieceId) throw new Error('대상 PIECE에 기준 PIECE 정보가 없습니다.');
    const refPiece = await getPiece(p.refPieceId);
    if (!refPiece) throw new Error('기준 PIECE를 찾을 수 없습니다.');
    ref = await latestRef(refPiece.id);
    const reRef = `#/measure/${refPiece.id}?return=${p.id}`;
    if (!ref) {
      return screen(title, back, h('div', { class: 'warnbox' },
        h('b', null, '기준을 먼저 측정하세요'), h('a', { class: 'btn primary big', href: reRef }, '기준 측정')));
    }
    const ageMin = (Date.now() - ref.createdAt) / 60000;
    if (ageMin > s.refValidityMin) {
      if (q.get('allowExpired') !== '1') {
        return screen(title, back, h('div', { class: 'warnbox' },
          h('b', null, `기준을 잰 지 ${s.refValidityMin}분이 지났습니다`),
          h('a', { class: 'btn primary big', href: reRef }, '기준 다시 측정'),
          h('a', { class: 'btn big', href: `#/measure/${p.id}?allowExpired=1` }, '그대로 측정')));
      }
      flags.push('REF_EXPIRED');
    }
    if (ref.deviceId !== app.device.id) {
      const refCal = ref.calibrationId ? await getCalibration(ref.calibrationId) : undefined;
      if (!refCal || !app.cal) {
        return screen(title, back, h('div', { class: 'warnbox' },
          h('b', null, '다른 휴대폰으로 잰 기준입니다'),
          h('a', { class: 'btn primary big', href: reRef }, '이 휴대폰으로 기준 측정')));
      }
      flags.push('DEVICE_MISMATCH');
    }
    // 기준 이후 방향 연결 상태 (끊겼으면 재기 전에 알림)
    notes.push(linkLine(ref, undefined, true));
    if (ref.alphaDeg > s.alphaWarnDeg) {
      flags.push('ALPHA_WARN');
    }
  }

  const total = Math.max(1, Math.min(3, s.multiPointCount));
  const points: MeasPoint[] = [];
  let relaxedAny = false;
  let cw: ReturnType<typeof captureWidget> | null = null;
  let saving = false;
  onLeave(() => { cw?.destroy(); keepAwake(false); });
  const wrap = h('div');
  // 가파른 블록의 기준: 두 번 놓아 확인하고 평균을 쓴다. 서로 1.5° 넘게 다르면 한 번 더 (§27)
  let merged: (Placement & { diffDeg: number }) | null = null;
  const REF_AGREE_DEG = 1.5;
  const needSecond = () => isRef && s.refDouble && total === 1 && points.length > 0 && pieceAngles(deviceToPiece(points[0].uCorr, p.alignCode)).alpha > s.alphaWarnDeg;
  const tryMerge = () => {
    let best: (Placement & { diffDeg: number }) | null = null;
    for (let i = 0; i < points.length; i++) for (let j = i + 1; j < points.length; j++) {
      const a = { u: points[i].uCorr, snap: points[i].heading }, b = { u: points[j].uCorr, snap: points[j].heading };
      const m = mergePlacements(a, b, headingDelta(a.snap, b.snap, s.headingModel, s.osModel));
      if (!best || m.diffDeg < best.diffDeg) best = m;
    }
    return best && best.diffDeg <= REF_AGREE_DEG ? best : null;
  };

  const save = async () => {
    if (saving) return;
    saving = true;
    cw?.destroy();
    wrap.replaceChildren(h('div', { class: 'center' }, h('p', null, '저장하는 중')));
    try {
      const { mean, spreadDeg: spread0 } = averagePoints(points.map((x) => x.uCorr));
      const spreadDeg = merged ? merged.diffDeg : spread0;
      const uPiece = deviceToPiece(merged ? merged.u : mean, p.alignCode);
      const pa = pieceAngles(uPiece);
      const f = [...flags];
      if (relaxedAny) f.push('RELAXED_STABILITY');
      if (!merged && points.length > 1 && spreadDeg > s.multiPointSpreadDeg) f.push('FACE_DISTORTION');
      if (!merged && needSecond()) f.push('REF_SINGLE');
      let result: StoredResult | undefined;
      let driftDeg: number | undefined;
      let drifted = false;
      const snap = merged?.snap ?? points[0].heading;
      if (snap && snap.gyro === 'UNCHECKED' && !headingVerified()) f.push('GYRO_UNCHECKED');
      if (ref) {
        result = evaluateFor(p, ref, uPiece, snap);
        if (result.large) f.push('LARGE_ANGLE');
        if (result.unobservable) f.push('UNOBS');
        if (result.heading && !result.heading.known) f.push('HEADING_LOST');
        if (result.heading?.mismatch) f.push('HEADING_DIFF');
        // 고칠 시간 없이 다시 재서 합격이 된 경우를 남긴다 (될 때까지 재는 것 방지)
        const last = ms.filter((x) => x.result).pop();
        if (result.pass && last && !last.result!.pass && Date.now() - last.createdAt < 60_000 && q.get('auto') !== '1') f.push('RETRY_PASS');
      } else {
        const prev = await latestRef(p.id);
        if (prev) {
          const dr = refDrift(prev, uPiece, p.alignCode, snap);
          driftDeg = dr.deg;
          drifted = dr.deg - dr.uncDeg > s.driftThrDeg;
          if (drifted) f.push('DRIFT_HIGH');
        }
      }
      const m = await addMeasurement({
        pieceId: p.id, kind, refMeasurementId: ref?.id, points, uPiece, alphaDeg: pa.alpha,
        spreadDeg: points.length > 1 ? spreadDeg : undefined,
        deviceId: app.device!.id, calibrationId: app.cal?.id, mountProfile: s.mountProfile, alignCode: p.alignCode,
        heading: snap, result, driftDeg, qualityFlags: f, checklist: {}, inspector: s.inspector,
      });
      if (isRef) {
        const ret = q.get('return');
        // 가파른 블록인데 방향 확인이 안 된 휴대폰: 브라켓까지 가기 전에 여기서 해결한다 (§26)
        if (m.alphaDeg > s.alphaWarnDeg && !headingVerified()) { go(`#/result/${m.id}`); return; }
        if (drifted) toast('앞 기준과 다릅니다. 새 기준으로 판정합니다.', 'warn', 4000);
        if (s.autoPocket) markPocketSoon();
        go(ret ? (ret.startsWith('live:') ? `#/live/${ret.slice(5)}` : `#/measure/${ret}`) : '#/target');
        // 기준을 잰 뒤에는 바로 주머니 모드 (대상까지 들고 이동, §17)
        if (s.autoPocket) setTimeout(() => void enterPocketMode('ref'), 250);
      } else {
        const hash = `#/result/${m.id}`;
        verdictTone(result?.pass ? 'pass' : result && verdictOf(result) === 'FAIL' ? 'fail' : 'again', s.sound);
        go(hash);
        // 합격일 때만 3초 보여 준 뒤 주머니 모드 (다음 PIECE로 이동). 수정 필요·판정 불가면
        // 휴대폰이 아직 브라켓 위에 있을 때 수정 가이드를 바로 보고 맞춰야 하므로 화면을 그대로 둔다 (§18)
        // 합격이면 타입을 묻지 않고 넘어간다 (타입은 수정량 mm에만 쓰임, §27)
        if (s.autoPocket && result?.pass) setTimeout(() => schedulePocket(4000, hash), 150);
      }
    } catch (e: any) {
      toast(String(e?.message ?? e), 'err');
      saving = false;
    }
  };

  const next = () => {
    cw?.destroy();
    const i = points.length;
    cw = captureWidget({
      align: p.alignCode,
      // 대상은 브라켓에 놓고 「측정」을 눌러야 잰다 (손에 든 채 잡히지 않게). 실시간 맞춤에서 「가용접 후 다시 측정」은 바로
      manualStart: !isRef && q.get('auto') !== '1',
      needLift: isRef && points.length > 0 && total === 1,
      onSkip: () => { cw?.destroy(); setTimeout(save, 100); },
      onCapture: (pt, relaxed) => {
        points.push(pt);
        relaxedAny ||= relaxed;
        if (needSecond()) {
          merged = tryMerge();
          if (merged) { setTimeout(save, 300); return; }
          if (points.length >= 3) { points.length = 0; toast('놓을 때마다 값이 다릅니다. 흔들리지 않는 자리에 놓으세요.', 'warn', 6000); }
          setTimeout(next, 700);
          return;
        }
        if (points.length < total) setTimeout(next, 900);
        else setTimeout(save, 300);
      },
    });
    wrap.replaceChildren(h('div', null,
      total > 1 ? h('h3', null, `측정점 ${i + 1} / ${total}`) : null,
      total > 1 && i > 0 ? h('p', { class: 'warn-text' }, '같은 방법으로 다른 위치에 놓으세요.') : null,
      total === 1 && isRef && i > 0 ? h('div', { class: 'again-head' }, h('span', { 'aria-hidden': 'true' }, '↻'), h('b', null, i === 1 ? '한 번 더' : '마지막 한 번 더')) : null,
      cw.el));
  };
  const start = () => {
    keepAwake(true).then((ok) => { if (!ok) toast('화면이 꺼지지 않게 가끔 누르세요.', 'warn', 3500); });
    next();
    return wrap;
  };

  return screen(title, back,
    cs.state !== 'ok' ? statusChips() : null,
    ...notes,
    memberGuide(isRef ? 'REFERENCE' : 'TARGET', p.alignCode, true, p.root?.edge),
    h('div', { class: 'card' }, sensorGate(start)));
}

/** 실시간 맞춤 모드 */
export async function liveScreen(params: Record<string, string>): Promise<HTMLElement> {
  const p = await getPiece(params.id);
  if (!p || p.role !== 'TARGET' || !p.refPieceId || !p.root) throw new Error('대상 PIECE만 실시간 맞춤을 할 수 있습니다.');
  const ref = await latestRef(p.refPieceId);
  if (!ref) throw new Error('기준 측정이 없습니다.');
  const s = app.settings;
  const win = new SampleWindow(1000, app.device?.g0 ?? 9.80665, 0.03);
  const big = h('div', { class: 'live-big' }, '—');
  const dir = h('div', { class: 'live-dir' }, '센서 대기 중');
  const sub = h('div', { class: 'live-sub' });
  const codes = h('div', { class: 'live-codes' });
  const stepsEl = h('div', { class: 'live-steps' });
  const panel = h('div', { class: 'live-panel' }, dir, big, stepsEl, sub, codes);
  let inSince: number | null = null;
  let announced = false;
  let last = 0;
  let unsub: (() => void) | null = null;
  onLeave(() => { unsub?.(); keepAwake(false); });
  const amount = (x: { mainMm?: number; mainDeg: number }) => (x.mainMm !== undefined ? mmText(x.mainMm, 1) : `${fmt(x.mainDeg, 2)}°`);

  const start = () => {
    keepAwake(true);
    unsub = sensors.subscribe((a, t) => {
      win.push(a, t);
      if (t - last < 200) return;
      last = t;
      const st = win.stats();
      if (!st.mean || st.n < 10) return;
      const u = deviceToPiece(applyCalibration(st.mean, app.cal), p.alignCode);
      const r = evaluateFor(p, ref, u, platedSnapshot(st.mean));
      const moving = st.stdDeg > s.motionThrDeg;
      sub.textContent = moving ? '움직이는 중' : `지금 ${simpleTheta(r)} · 허용 ${r.tolAngleDeg}°`;
      if (r.heading && !r.heading.known) {
        panel.className = 'live-panel undet';
        inSince = null;
        announced = false;
        big.textContent = '↻';
        dir.textContent = '기준을 다시 측정하세요';
        stepsEl.replaceChildren(h('div', { class: 'live-step' }, HEADING_REASON[r.heading.reason ?? 'LOST'] ?? ''));
        codes.replaceChildren(h('a', { class: 'btn small', href: `#/measure/${p.refPieceId}?return=live:${p.id}` }, '기준 측정'));
        return;
      }
      if (r.pass) {
        panel.className = 'live-panel ok';
        inSince ??= t;
        const held = t - inSince;
        big.textContent = '✔';
        stepsEl.replaceChildren();
        codes.replaceChildren();
        if (held >= s.holdMs) {
          dir.textContent = '✔ 이 상태로 가용접하세요';
          if (!announced) { announced = true; beep('ok', s.sound); vibrate([100, 60, 100, 60, 200]); }
        } else dir.textContent = `그대로 유지… ${Math.ceil((s.holdMs - held) / 100) / 10}초`;
        return;
      }
      inSince = null;
      announced = false;
      if (r.implausible) {
        panel.className = 'live-panel undet';
        big.textContent = '↻';
        dir.textContent = '휴대폰을 ① 수평판에 바르게 놓으세요';
        stepsEl.replaceChildren(); codes.replaceChildren();
        return;
      }
      if (r.undetermined && !r.steps.length) {
        panel.className = 'live-panel undet';
        big.textContent = `${fmt(Math.max(0, r.tolAngleDeg - (r.errBoundDeg ?? 0)), 2)}° 이하로`;
        dir.textContent = '조금 더 맞추면 합격이 확정됩니다';
        stepsEl.replaceChildren();
        codes.replaceChildren();
        return;
      }
      const hinge = r.steps.find((x) => x.kind === 'HINGE');
      const twist = r.steps.find((x) => x.kind === 'TWIST');
      const active = hinge && Math.abs(r.cRootDeg) > r.tolAngleDeg * 0.5 ? hinge : twist ?? hinge;
      panel.className = 'live-panel adj';
      if (active) { big.textContent = amount(active); dir.textContent = active.text; }
      stepsEl.replaceChildren(...(r.steps.length < 2 ? [] : r.steps).map((x) => h('div', { class: `live-step ${x === active ? 'on' : ''}` }, h('b', null, x.short), ` ${amount(x)}`)));
      codes.replaceChildren(...r.codes.filter((c) => c === 'UNOBS').map((c) => badge(CODE_LABEL[c], 'warn')));
    });
    return h('div', null, panel,
      h('div', { class: 'row gap' },
        h('a', { class: 'btn primary', href: `#/measure/${p.id}?auto=1` }, '가용접 후 다시 측정'),
        h('a', { class: 'btn', href: '#/target' }, '닫기')));
  };
  return screen(`실시간 맞춤  ${p.pieceNo}`, `#/piece/${p.id}`,
    h('p', { class: 'live-tip' }, '휴대폰을 올려 둔 채 초록색이 될 때까지 맞추세요.'),
    sensorGate(start));
}
