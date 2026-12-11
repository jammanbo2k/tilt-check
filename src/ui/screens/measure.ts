// 측정 (체크리스트 없음, 측정 즉시 자동 저장), 실시간 맞춤
import { h, toast, fmt, svg, html, keepAwake, stayAwake, markActivity, beep, vibrate } from '../dom';
import { screen, sensorGate, statusChips, badge } from '../layout';
import { app, calStatus, ageText } from '../state';
import { captureWidget } from '../capture';
import { getPiece, piecePath, pathLabel, latestRef, measurementsOf, addMeasurement, getCalibration, listTargetsOf } from '../../db/repo';
import { MeasPoint, MeasurementKind, KIND_LABEL, StoredResult, Piece, Measurement, CODE_LABEL } from '../../db/types';
import { deviceToPiece, pieceToDevice } from '../../math/frames';
import { HeadingSnap, headingDelta, yawAlignedRef, HeadingDelta } from '../../sensor/heading';
import { AnchorSet, anchorsFrom, resolveHeading } from '../../sensor/anchors';
import { averagePoints, evaluate, pieceAngles, alignSensitivityDeg, GuideTerms } from '../../math/compare';
import { referenceGuideSVG, targetGuideSVG } from '../../viz/guides';
import { ALIGN_LABEL } from '../../math/frames';
import { angleBetweenDeg, V3 } from '../../math/vec';
import { applyCalibration } from '../../math/calibration';
import { go, onLeave } from '../router';
import { thetaText } from '../verdict';
import { towerPlacement, placementText } from '../../viz/tower';
import { autoRootLabels, type RootEdge } from '../../math/compare';
import { linkLine } from '../headingStatus';
import { enterPocketMode, schedulePocket } from '../pocket';
export { thetaText };
import { sensors } from '../../sensor/hub';
import { SampleWindow } from '../../sensor/filter';

/** 타워 브라켓 수평판 기준 현장 용어 (+n = 수직판이 선 쪽 = 위) */
export const TOWER_TERMS: GuideTerms = {
  top: '바깥쪽 끝', up: '위로', down: '아래로', upVerb: '올리세요', downVerb: '내리세요',
  hingeLead: '수평판 ', twistLead: '수평판 ',
  hingeTitle: '앞뒤 기울기 · 루트(외판)를 축으로', twistTitle: '좌우 기울기 · 한쪽 끝을 축으로',
  hingeShort: '앞뒤', twistShort: '좌우',
  note: '좌우로 기울이면 루트(① 수평판·② 수직판의 외판 접합부)가 외판에서 뜨거나 파고들 수 있습니다. 루트를 다시 맞춘 뒤 가용접하세요.',
};

/** 부재 안내 도면 + 한 줄 지시 */
/** 부재 배치 안내 그림 + 문구. 대상(타워 브라켓)은 정렬 변·루트변으로 휴대폰 위치를 계산 (§17) */
export function memberGuide(role: 'REFERENCE' | 'TARGET', align: Piece['alignCode'], compact = false, rootEdge: RootEdge = app.settings.standardRootEdge): HTMLElement {
  const edge = ALIGN_LABEL[align].replace('휴대폰 ', '');
  const touch = h('span', { class: 'touch' }, `${edge}(빨간 변)`);
  let cap: (HTMLElement | string)[];
  if (role === 'REFERENCE') cap = [h('b', null, 'STIFFENER 윗면에 올려놓으세요'), h('span', null, 'FRAME에 붙은 STIFFENER 중 DECK 주판과 평행한 면입니다. ', touch, '을 FRAME에 붙이고 손을 떼세요.')];
  else {
    const t = placementText(towerPlacement(align, rootEdge), autoRootLabels(align, rootEdge));
    cap = [h('b', null, t.title), h('span', null, t.before, touch, t.after)];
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
export function evaluateFor(p: Piece, ref: Measurement, uPiece: V3, snap?: HeadingSnap, anchors?: AnchorSet): StoredResult {
  const tolA = p.toleranceAngleDeg ?? app.settings.tolAngleDeg;
  const tolT = p.normalMemberLengthMm ? p.toleranceTipMm ?? app.settings.tolTipMm : undefined;
  // 방향: 앵커(기준·방향을 아는 측정·이 PIECE 이전 측정) 중 가장 정확한 것 (§19)
  const hd: HeadingDelta = anchors ? resolveHeading(anchors, snap, app.settings.headingModel) : { ...headingDelta(ref.heading, snap, app.settings.headingModel), source: 'CHAIN' };
  let uRef = ref.uPiece;
  if (hd.known) {
    const uRefDev = pieceToDevice(ref.uPiece, ref.alignCode);
    const uTgtDev = pieceToDevice(uPiece, p.alignCode);
    uRef = deviceToPiece(yawAlignedRef(uRefDev, uTgtDev, hd.dPsiDeg), p.alignCode);
  }
  const e = evaluate({
    uRef, uTgt: uPiece, tolAngleDeg: tolA, root: p.root!, sigmaThr: app.settings.sigmaThr,
    normalLengthMm: p.normalMemberLengthMm, tolTipMm: tolT, terms: TOWER_TERMS,
    heading: { known: hd.known, uncDeg: hd.uncDeg },
  });
  return { ...e, tolAngleDeg: tolA, tolTipMm: tolT, heading: hd };
}

/** 이 PIECE 비교에 쓸 방향 앵커 (같은 기준 PIECE의 기준 측정 + 대상 측정) */
export async function headingAnchors(p: Piece, ref: Measurement): Promise<AnchorSet> {
  const refMs = p.refPieceId ? (await measurementsOf(p.refPieceId)).filter((m) => m.kind === 'REF' || m.kind === 'REF_RECHECK') : [ref];
  const targets = p.refPieceId ? await listTargetsOf(p.refPieceId) : [p];
  const tms = (await Promise.all(targets.map((t) => measurementsOf(t.id)))).flat().filter((m) => m.kind !== 'REF' && m.kind !== 'REF_RECHECK');
  return anchorsFrom(ref, p.id, refMs, tms);
}

export const HEADING_REASON: Record<string, string> = {
  NO_SNAP: '이전 버전으로 잰 기준이라 방향 기록이 없습니다',
  NO_GYRO: '이 휴대폰(브라우저)에서 자이로 값을 받을 수 없습니다',
  GYRO_BAD: '자이로 확인에 실패했습니다 (진단 참고)',
  LOST: '기준을 잰 뒤 화면이 꺼졌거나 앱이 닫혀 방향 추적이 끊겼습니다',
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
  const title = isRef ? `기준 측정 ${pp.block.blockNo}` : `${p.pieceNo}  ${pp.block.blockNo}`;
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
        h('b', null, '이 블록의 기준 측정이 없습니다.'), h('a', { class: 'btn primary big', href: reRef }, '기준 측정')));
    }
    const ageMin = (Date.now() - ref.createdAt) / 60000;
    if (ageMin > s.refValidityMin) {
      if (q.get('allowExpired') !== '1') {
        return screen(title, back, h('div', { class: 'warnbox' },
          h('b', null, `기준 측정 유효시간(${s.refValidityMin}분)이 지났습니다 — ${ageText(Date.now() - ref.createdAt)} 측정.`),
          h('p', null, '블록 자세가 바뀌었을 수 있으니 기준을 다시 재세요. 기준을 재면 이 PIECE 측정으로 바로 돌아옵니다.'),
          h('a', { class: 'btn primary big', href: reRef }, '기준 재측정'),
          h('a', { class: 'btn big', href: `#/measure/${p.id}?allowExpired=1` }, '그대로 진행 (기록에 표시)')));
      }
      flags.push('REF_EXPIRED');
    }
    if (ref.deviceId !== app.device.id) {
      const refCal = ref.calibrationId ? await getCalibration(ref.calibrationId) : undefined;
      if (!refCal || !app.cal) {
        return screen(title, back, h('div', { class: 'warnbox' },
          h('b', null, '다른 휴대폰으로 잰 기준입니다.'),
          h('p', null, '두 휴대폰 모두 보정이 있어야 비교할 수 있습니다. 이 휴대폰으로 기준을 다시 재는 것이 가장 간단합니다.'),
          h('a', { class: 'btn primary big', href: reRef }, '이 휴대폰으로 기준 재측정'),
          h('a', { class: 'btn big', href: '#/calibrate' }, '이 휴대폰 보정하기')));
      }
      flags.push('DEVICE_MISMATCH');
    }
    // 기준 이후 방향 연결 상태 (끊겼으면 재기 전에 알림)
    notes.push(linkLine(ref, undefined, isRef ? undefined : await headingAnchors(p, ref)));
    if (ref.alphaDeg > s.alphaWarnDeg) {
      flags.push('ALPHA_WARN');
      notes.push(h('div', { class: 'warnbox strong' }, h('b', null, `급경사면 (α ${fmt(ref.alphaDeg, 0)}°)`),
        h('p', null, `루트가 마킹선에 정확히 놓였는지 확인하세요. 1° 틀어지면 판정 오차 ≈ ${fmt(alignSensitivityDeg(ref.alphaDeg), 2)}°`)));
    }
  }

  const total = Math.max(1, Math.min(3, s.multiPointCount));
  const points: MeasPoint[] = [];
  let relaxedAny = false;
  let cw: ReturnType<typeof captureWidget> | null = null;
  let saving = false;
  onLeave(() => { cw?.destroy(); });
  const wrap = h('div');

  const save = async () => {
    if (saving) return;
    saving = true;
    cw?.destroy();
    wrap.replaceChildren(h('div', { class: 'center' }, h('p', null, '저장하는 중')));
    try {
      const { mean, spreadDeg } = averagePoints(points.map((x) => x.uCorr));
      const uPiece = deviceToPiece(mean, p.alignCode);
      const pa = pieceAngles(uPiece);
      const f = [...flags];
      if (relaxedAny) f.push('RELAXED_STABILITY');
      if (points.length > 1 && spreadDeg > s.multiPointSpreadDeg) f.push('FACE_DISTORTION');
      let result: StoredResult | undefined;
      let driftDeg: number | undefined;
      const snap = points[0].heading;
      if (snap && snap.gyro === 'UNCHECKED') f.push('GYRO_UNCHECKED');
      if (ref) {
        result = evaluateFor(p, ref, uPiece, snap, await headingAnchors(p, ref));
        if (result.large) f.push('LARGE_ANGLE');
        if (result.unobservable) f.push('UNOBS');
        if (result.heading && !result.heading.known) f.push('HEADING_LOST');
        if (result.heading?.source === 'PIECE') f.push('HEADING_PIECE');
        if (result.heading?.mismatchDeg !== undefined) f.push('HEADING_MISMATCH');
      } else {
        const prev = await latestRef(p.id);
        if (prev) {
          driftDeg = angleBetweenDeg(prev.uPiece, uPiece);
          if (driftDeg > s.driftThrDeg) f.push('DRIFT_HIGH');
        }
      }
      const m = await addMeasurement({
        pieceId: p.id, kind, refMeasurementId: ref?.id, points, uPiece, alphaDeg: pa.alpha,
        spreadDeg: points.length > 1 ? spreadDeg : undefined,
        deviceId: app.device!.id, calibrationId: app.cal?.id, mountProfile: s.mountProfile, alignCode: p.alignCode,
        heading: snap, result, driftDeg, qualityFlags: f, checklist: {}, inspector: s.inspector,
      });
      if (isRef) {
        if (driftDeg !== undefined && driftDeg > s.driftThrDeg) toast(`블록 자세가 ${fmt(driftDeg, 3)}° 바뀌었습니다. 이후 판정은 새 기준으로 합니다.`, 'warn', 6000);
        else toast('기준을 저장했습니다.', 'ok');
        const ret = q.get('return');
        go(ret ? (ret.startsWith('live:') ? `#/live/${ret.slice(5)}` : `#/measure/${ret}`) : '#/target');
        // 기준을 잰 뒤에는 바로 주머니 모드 (대상까지 들고 이동, §17)
        if (s.autoPocket) setTimeout(() => void enterPocketMode(), 250);
      } else if (q.get('return')) {
        // 방향 다시 잡기: 이미 잰 PIECE를 다시 재서 방향을 잡은 뒤 원래 PIECE로 (§19)
        toast(`${p.pieceNo}에서 방향을 다시 잡았습니다 (θ ${fmt(result?.thetaDeg, 2)}°). 앱을 켠 채 돌아가세요.`, 'ok', 4000);
        go(`#/measure/${q.get('return')}`);
        if (s.autoPocket) setTimeout(() => void enterPocketMode(), 250);
      } else {
        const hash = `#/result/${m.id}`;
        go(hash);
        // 합격일 때만 3초 보여 준 뒤 주머니 모드 (다음 PIECE로 이동). 수정 필요·판정 불가면
        // 휴대폰이 아직 브라켓 위에 있을 때 수정 가이드를 바로 보고 맞춰야 하므로 화면을 그대로 둔다 (§18)
        if (s.autoPocket && result?.pass) setTimeout(() => { toast('합격 · 3초 뒤 주머니 모드 (화면을 누르면 그대로)', 'info', 2800); schedulePocket(3000, hash); }, 150);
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
      onCapture: (pt, relaxed) => {
        points.push(pt);
        relaxedAny ||= relaxed;
        if (points.length < total) setTimeout(next, 900);
        else setTimeout(save, 300);
      },
    });
    wrap.replaceChildren(h('div', null,
      total > 1 ? h('h3', null, `측정점 ${i + 1} / ${total}`) : null,
      i > 0 ? h('p', { class: 'warn-text' }, '같은 방법으로 normal 부재를 따라 다른 위치에 놓으세요.') : null,
      cw.el));
  };
  const start = () => {
    stayAwake();
    keepAwake(true).then((ok) => { if (!ok) toast('화면이 꺼지면 방향이 끊깁니다. 가끔 화면을 터치하세요.', 'warn', 3500); });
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
  const pp = await piecePath(p);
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
  onLeave(() => { unsub?.(); });
  const amount = (x: { mainMm?: number; mainDeg: number }) => (x.mainMm !== undefined ? `${fmt(x.mainMm, 1)} mm` : `${fmt(x.mainDeg, 2)}°`);

  const anchors = await headingAnchors(p, ref);
  const start = () => {
    stayAwake();
    unsub = sensors.subscribe((a, t) => {
      win.push(a, t);
      if (t - last < 200) return;
      last = t;
      markActivity();
      const st = win.stats();
      if (!st.mean || st.n < 10) return;
      const u = deviceToPiece(applyCalibration(st.mean, app.cal), p.alignCode);
      const r = evaluateFor(p, ref, u, sensors.heading.snapshot());
      const moving = st.stdDeg > s.motionThrDeg;
      sub.textContent = `θ ${thetaText(r)} (허용 ${r.tolAngleDeg}°)${moving ? ' · 움직이는 중' : ''}`;
      if (r.heading && !r.heading.known) {
        panel.className = 'live-panel undet';
        inSince = null;
        announced = false;
        big.textContent = '판정 불가';
        dir.textContent = '방향 추적이 끊겼습니다';
        stepsEl.replaceChildren(h('div', { class: 'live-step' }, HEADING_REASON[r.heading.reason ?? 'LOST'] ?? ''));
        codes.replaceChildren(h('a', { class: 'btn small', href: `#/measure/${p.refPieceId}?return=live:${p.id}` }, '기준 다시 재기'));
        return;
      }
      if (r.pass) {
        panel.className = 'live-panel ok';
        inSince ??= t;
        const held = t - inSince;
        big.textContent = '허용 범위 안';
        stepsEl.replaceChildren();
        codes.replaceChildren();
        if (held >= s.holdMs) {
          dir.textContent = '✔ 이 상태로 가용접하세요';
          if (!announced) { announced = true; beep('ok', s.sound); vibrate([100, 60, 100, 60, 200]); }
        } else dir.textContent = `유지하세요… ${Math.ceil((s.holdMs - held) / 100) / 10}초`;
        return;
      }
      inSince = null;
      announced = false;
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
      stepsEl.replaceChildren(...r.steps.map((x) => h('div', { class: `live-step ${x === active ? 'on' : ''}` }, h('b', null, x.short), ` ${amount(x)}`)));
      codes.replaceChildren(...r.codes.filter((c) => c === 'UNOBS').map((c) => badge(CODE_LABEL[c], 'warn')));
    });
    return h('div', null, panel,
      h('div', { class: 'row gap' },
        h('a', { class: 'btn primary', href: `#/measure/${p.id}` }, '가용접 후 다시 측정'),
        h('a', { class: 'btn', href: '#/target' }, '닫기')));
  };
  return screen(`실시간 맞춤  ${p.pieceNo}`, `#/piece/${p.id}`,
    h('p', { class: 'hint' }, `휴대폰을 수평판에 올려 둔 채로 맞추세요. 허용 범위에 들어오면 화면이 초록색으로 바뀝니다. (${pathLabel(pp)})`),
    sensorGate(start));
}
