// 기준/대상 측정, 실시간 맞춤
import { h, toast, fmt, svg, field, numInput, numVal, keepAwake, beep, vibrate } from '../dom';
import { screen, sensorGate, statusChips, badge } from '../layout';
import { app, calStatus, ageText } from '../state';
import { captureWidget } from '../capture';
import {
  getPiece, piecePath, pathLabel, latestRef, measurementsOf, addMeasurement, addAttachment, getCalibration,
} from '../../db/repo';
import { MeasPoint, MeasurementKind, KIND_LABEL, StoredResult, Piece, Measurement, CODE_LABEL } from '../../db/types';
import { deviceToPiece } from '../../math/frames';
import { averagePoints, evaluate, pieceAngles, alignSensitivityDeg, crossCheckDeg } from '../../math/compare';
import { angleBetweenDeg, V3 } from '../../math/vec';
import { applyCalibration } from '../../math/calibration';
import { alignPicto } from '../pictos';
import { go, onLeave } from '../router';
import { sensors } from '../../sensor/hub';
import { SampleWindow } from '../../sensor/filter';

const CHECK_COMMON: [string, string][] = [
  ['clean', '측정면 접촉부의 스패터·슬래그·이물을 제거했다'],
  ['contact', '휴대폰의 정해진 변이 normal 부재 측면에 밀착되었다'],
];
const CHECK_TGT: [string, string][] = [
  ['marking', '루트선이 취부 마킹선 위치와 일치한다 (위치 확인을 각도보다 먼저)'],
  ['rootFit', '루트 양 끝이 외판에 밀착되어 있다 (들뜸 없음)'],
];

function tolerances(p: Piece) {
  return { tolA: p.toleranceAngleDeg ?? app.settings.tolAngleDeg, tolT: p.toleranceTipMm ?? app.settings.tolTipMm };
}

export function evaluateFor(p: Piece, ref: Measurement, uPiece: V3): StoredResult {
  const { tolA, tolT } = tolerances(p);
  const e = evaluate({
    uRef: ref.uPiece, uTgt: uPiece, normalLengthMm: p.normalMemberLengthMm, tolAngleDeg: tolA, tolTipMm: tolT,
    root: p.root!, sigmaThr: app.settings.sigmaThr,
  });
  return { ...e, tolAngleDeg: tolA, tolTipMm: tolT };
}

export async function measureScreen(params: Record<string, string>, q: URLSearchParams): Promise<HTMLElement> {
  if (!app.device) { setTimeout(() => go('#/setup')); return screen('측정', '#/', h('p', null, '초기 설정으로 이동합니다…')); }
  const p = await getPiece(params.id);
  if (!p) throw new Error('PIECE를 찾을 수 없습니다.');
  const pp = await piecePath(p);
  const s = app.settings;
  const ms = await measurementsOf(p.id);
  const isRef = p.role === 'REFERENCE';
  let kind: MeasurementKind = (q.get('kind') as MeasurementKind) || (isRef
    ? (ms.some((m) => m.kind === 'REF' || m.kind === 'REF_RECHECK') ? 'REF_RECHECK' : 'REF')
    : (ms.some((m) => m.kind.startsWith('TGT')) ? 'TGT_RECHECK' : 'TGT_INITIAL'));
  if (isRef && !kind.startsWith('REF')) kind = 'REF';
  const back = `#/piece/${p.id}`;
  const flags: string[] = [];
  if (sensors.isSim) flags.push('SIM');
  const cs = calStatus();
  if (cs.state === 'missing') flags.push('CAL_MISSING');
  if (cs.state === 'expired') flags.push('CAL_EXPIRED');
  if (app.cal?.residualDeg !== undefined && app.cal.residualDeg > s.calResidualThrDeg) flags.push('CAL_RESIDUAL');

  const pre: HTMLElement[] = [];
  let ref: Measurement | undefined;
  let refPiece: Piece | undefined;
  if (!isRef) {
    if (!p.root || !p.refPieceId) throw new Error('대상 PIECE에 기준 PIECE·루트선 정보가 없습니다. 편집에서 입력하세요.');
    refPiece = await getPiece(p.refPieceId);
    if (!refPiece) throw new Error('기준 PIECE를 찾을 수 없습니다.');
    ref = await latestRef(refPiece.id);
    const refLabel = pathLabel(await piecePath(refPiece));
    if (!ref) {
      return screen(`측정 · ${pathLabel(pp)}`, back, h('div', { class: 'warnbox' },
        h('b', null, '기준 측정이 없습니다.'), h('p', null, `기준 PIECE ${refLabel}를 먼저 측정하세요.`),
        h('a', { class: 'btn primary', href: `#/measure/${refPiece.id}?return=${p.id}` }, '기준 측정하러 가기')));
    }
    const ageMin = (Date.now() - ref.createdAt) / 60000;
    if (ageMin > s.refValidityMin) {
      if (q.get('allowExpired') !== '1') {
        return screen(`측정 · ${pathLabel(pp)}`, back, h('div', { class: 'warnbox' },
          h('b', null, `기준 측정 유효시간(${s.refValidityMin}분)이 지났습니다.`),
          h('p', null, `마지막 기준 측정: ${ageText(Date.now() - ref.createdAt)}. 블록 자세 변화(스툴 침하·일사 열변형·선체 경사)를 반영하려면 기준을 다시 재야 합니다.`),
          h('div', { class: 'row gap' },
            h('a', { class: 'btn primary', href: `#/measure/${refPiece.id}?return=${p.id}` }, '기준 재측정'),
            h('a', { class: 'btn warn', href: `#/measure/${p.id}?kind=${kind}&allowExpired=1` }, '그대로 진행 (기록에 표시)'))));
      }
      flags.push('REF_EXPIRED');
    }
    if (ref.deviceId !== app.device.id) {
      const refCal = ref.calibrationId ? await getCalibration(ref.calibrationId) : undefined;
      if (!refCal || !app.cal) {
        return screen(`측정 · ${pathLabel(pp)}`, back, h('div', { class: 'warnbox' },
          h('b', null, '다른 기기로 측정한 기준입니다.'),
          h('p', null, '이기종 비교는 두 기기 모두 유효한 보정이 있어야 판정할 수 있습니다. 이 기기로 보정하거나, 기준을 이 기기로 다시 측정하세요.'),
          h('div', { class: 'row gap' }, h('a', { class: 'btn', href: '#/calibrate' }, '보정하기'), h('a', { class: 'btn primary', href: `#/measure/${refPiece.id}?return=${p.id}` }, '이 기기로 기준 재측정'))));
      }
      flags.push('DEVICE_MISMATCH');
    }
    if (ref.alphaDeg > s.alphaWarnDeg) flags.push('ALPHA_WARN');
    pre.push(h('div', { class: 'card' },
      h('h3', null, '기준'),
      h('table', { class: 'kv' },
        h('tr', null, h('th', null, '기준 PIECE'), h('td', null, refLabel)),
        h('tr', null, h('th', null, '기준 측정'), h('td', null, `${ageText(Date.now() - ref.createdAt)} · 남은 유효 ${Math.max(0, Math.round(s.refValidityMin - ageMin))}분`)),
        h('tr', null, h('th', null, '기준면 기울기 α'), h('td', null, `${fmt(ref.alphaDeg, 1)}°`))),
      ref.alphaDeg > s.alphaWarnDeg ? h('div', { class: 'warnbox strong' },
        h('b', null, `급경사면 (α ${fmt(ref.alphaDeg, 1)}°)`),
        h('p', null, `마킹선이 1° 틀어지면 판정 오차 ≈ ${fmt(alignSensitivityDeg(ref.alphaDeg), 2)}°. 마킹선 일치를 특히 꼼꼼히 확인하세요.`)) : null,
      flags.includes('DEVICE_MISMATCH') ? h('div', { class: 'warnbox' }, h('p', null, '기준과 다른 기기입니다. 각 기기 보정값으로 비교합니다 (이기종 비교로 기록).')) : null));
  }

  // 체크리스트
  const checks = [...CHECK_COMMON, ...(isRef ? [] : CHECK_TGT)];
  const checkState: Record<string, boolean> = {};
  const startBtn = h('button', { class: 'btn primary big', disabled: true }, '측정 시작');
  const checkEls = checks.map(([k, label]) => {
    const cb = h('input', { type: 'checkbox', onchange: () => { checkState[k] = cb.checked; startBtn.disabled = !checks.every(([kk]) => checkState[kk]); } }) as HTMLInputElement;
    return h('label', { class: 'check big' }, cb, h('span', null, label));
  });
  const nSel = h('select', null, [1, 2, 3].map((n) => h('option', { value: n, selected: n === s.multiPointCount }, `${n}점`))) as HTMLSelectElement;

  const body = h('div');
  const intro = h('div', null,
    statusChips(),
    ...pre,
    h('div', { class: 'card' },
      h('h3', null, `${KIND_LABEL[kind]} — 휴대폰 놓는 법`),
      svg(alignPicto(p.alignCode, 240)),
      h('p', { class: 'hint' }, '휴대폰 화면이 위를 향하게 측정면에 눕히고, 빨간 변을 normal 부재 측면에 밀착하세요.')),
    h('div', { class: 'card' }, h('h3', null, '측정 전 확인'), checkEls,
      field('측정점 수 (면 변형 검사)', nSel, '2~3점이면 같은 정렬 규칙으로 다른 위치에서 반복합니다.'),
      startBtn));
  body.append(intro);
  startBtn.addEventListener('click', () => body.replaceChildren(sensorGate(() => runCapture())));

  const points: MeasPoint[] = [];
  let relaxedAny = false;
  let cw: ReturnType<typeof captureWidget> | null = null;
  onLeave(() => { cw?.destroy(); keepAwake(false); });

  const runCapture = (): HTMLElement => {
    keepAwake(true).then((ok) => { if (!ok) toast('화면 꺼짐 방지를 지원하지 않는 브라우저입니다. 측정 중 화면을 가끔 터치하세요.', 'warn', 4000); });
    const total = Number(nSel.value);
    const wrap = h('div');
    const next = () => {
      cw?.destroy();
      const i = points.length;
      cw = captureWidget({
        align: p.alignCode,
        onCapture: (pt, relaxed) => {
          points.push(pt);
          relaxedAny ||= relaxed;
          if (points.length < total) setTimeout(next, 900);
          else setTimeout(review, 500);
        },
      });
      wrap.replaceChildren(h('div', { class: 'card' },
        h('h3', null, total > 1 ? `측정점 ${i + 1} / ${total}` : '측정 중'),
        i > 0 ? h('p', { class: 'warn-text' }, '같은 정렬 규칙(빨간 변 밀착)으로 normal 부재를 따라 다른 위치에 놓으세요.') : null,
        svg(alignPicto(p.alignCode, 160)),
        cw.el));
    };
    next();
    return wrap;
  };

  const review = () => {
    cw?.destroy();
    const { mean, spreadDeg } = averagePoints(points.map((x) => x.uCorr));
    const uPiece = deviceToPiece(mean, p.alignCode);
    const pa = pieceAngles(uPiece);
    const f = [...flags];
    if (relaxedAny) f.push('RELAXED_STABILITY');
    if (points.length > 1 && spreadDeg > s.multiPointSpreadDeg) f.push('FACE_DISTORTION');
    let result: StoredResult | undefined;
    if (!isRef && ref) {
      result = evaluateFor(p, ref, uPiece);
      if (result.large) f.push('LARGE_ANGLE');
      if (result.unobservable) f.push('UNOBS');
    }
    const base = numInput(undefined, { placeholder: 'mm' });
    const tip = numInput(undefined, { placeholder: 'mm' });
    const photo = h('input', { type: 'file', accept: 'image/*', capture: 'environment' }) as HTMLInputElement;
    const saveBtn = h('button', { class: 'btn primary big' }, '저장');
    saveBtn.addEventListener('click', async () => {
      saveBtn.disabled = true;
      try {
        let driftDeg: number | undefined;
        if (isRef) {
          const prev = await latestRef(p.id);
          if (prev) {
            driftDeg = angleBetweenDeg(prev.uPiece, uPiece);
            if (driftDeg > s.driftThrDeg) f.push('DRIFT_HIGH');
          }
        }
        const b = numVal(base), t = numVal(tip);
        const m = await addMeasurement({
          pieceId: p.id, kind, refMeasurementId: ref?.id, points, uPiece, alphaDeg: pa.alpha,
          spreadDeg: points.length > 1 ? spreadDeg : undefined,
          deviceId: app.device!.id, calibrationId: app.cal?.id, mountProfile: s.mountProfile, alignCode: p.alignCode,
          result, driftDeg,
          crossCheck: b !== undefined && t !== undefined ? { baseDistMm: b, tipDistMm: t, derivedDeg: crossCheckDeg(b, t, p.normalMemberLengthMm) } : undefined,
          qualityFlags: f, checklist: { ...checkState }, inspector: s.inspector,
        });
        if (photo.files?.[0]) await addAttachment(m.id, photo.files[0]);
        if (isRef) {
          if (driftDeg !== undefined && driftDeg > s.driftThrDeg) toast(`자세 드리프트 ${fmt(driftDeg, 3)}° — 블록 자세가 바뀌었습니다. 이후 판정은 새 기준으로 합니다.`, 'warn', 6000);
          else toast('기준 측정을 저장했습니다.', 'ok');
          const ret = q.get('return');
          go(ret ? `#/measure/${ret}` : `#/result/${m.id}`);
        } else go(`#/result/${m.id}`);
      } catch (e: any) {
        toast(String(e?.message ?? e), 'err');
        saveBtn.disabled = false;
      }
    });
    body.replaceChildren(...[h('div', { class: 'card' },
      h('h3', null, '측정 결과 확인'),
      h('table', { class: 'kv' },
        h('tr', null, h('th', null, '면 기울기 α'), h('td', null, `${fmt(pa.alpha, 2)}°`)),
        h('tr', null, h('th', null, '샘플 / 평균 표준오차'), h('td', null, points.map((x) => `${x.samples} / ${fmt(x.semDeg, 3)}°`).join(', '))),
        points.length > 1 ? h('tr', null, h('th', null, '점간 최대 편차'), h('td', { class: spreadDeg > s.multiPointSpreadDeg ? 'err-text' : '' }, `${fmt(spreadDeg, 3)}°${spreadDeg > s.multiPointSpreadDeg ? ' — 면 변형 의심' : ''}`)) : null,
        result ? h('tr', null, h('th', null, '판정 미리보기'), h('td', null, badge(result.pass ? '합격' : '불합격', result.pass ? 'ok' : 'err'), ` θ ${fmt(result.thetaDeg, 2)}°`)) : null),
      f.length ? h('div', { class: 'flags' }, f.map((x) => h('span', { class: 'flag' }, x))) : null),
      !isRef ? h('div', { class: 'card' },
        h('h3', null, '교차검증 (선택)'),
        h('p', { class: 'hint' }, '기준과 대상 normal 부재 사이 거리를 줄자로 재어 입력하면, 두 부재를 잇는 방향의 평행 오차를 함께 기록합니다.'),
        h('div', { class: 'grid2f' }, field('밑동 거리 (mm)', base), field('끝단 거리 (mm)', tip))) : null,
      h('div', { class: 'card' }, field('사진 첨부 (선택)', photo)),
      h('div', { class: 'sticky-actions row gap' },
        h('button', { class: 'btn', onclick: () => { points.length = 0; relaxedAny = false; body.replaceChildren(sensorGate(() => runCapture())); } }, '다시 측정'),
        saveBtn)].filter((x) => !!x) as HTMLElement[]);
  };

  return screen(`${KIND_LABEL[kind]} · ${pathLabel(pp)}`, back, body);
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
  onLeave(() => { unsub?.(); keepAwake(false); });

  const start = () => {
    keepAwake(true);
    unsub = sensors.subscribe((a, t) => {
      win.push(a, t);
      if (t - last < 200) return;
      last = t;
      const st = win.stats();
      if (!st.mean || st.n < 10) return;
      const u = deviceToPiece(applyCalibration(st.mean, app.cal), p.alignCode);
      const r = evaluateFor(p, ref, u);
      const moving = st.stdDeg > s.motionThrDeg;
      sub.textContent = `θ ${fmt(r.thetaDeg, 2)}° (허용 ${r.tolAngleDeg}°) · 끝단 ${fmt(r.tipMm, 1)} mm (허용 ${r.tolTipMm} mm)${moving ? ' · 움직이는 중' : ''}`;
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
      const hinge = r.steps.find((x) => x.kind === 'HINGE');
      const twist = r.steps.find((x) => x.kind === 'TWIST');
      const active = hinge && Math.abs(r.cRootDeg) > r.tolAngleDeg * 0.5 ? hinge : twist ?? hinge;
      panel.className = `live-panel ${r.codes.includes('MANUAL') ? 'adj' : 'bad'}`;
      if (active) {
        big.textContent = `${fmt(active.mainMm, 1)} mm`;
        dir.textContent = active.text;
      }
      stepsEl.replaceChildren(...r.steps.map((x) => h('div', { class: `live-step ${x === active ? 'on' : ''}` }, h('b', null, x.kind === 'HINGE' ? '판 기울이기' : '루트 끝 옮기기'), ` ${fmt(x.mainMm, 1)} mm`)));
      codes.replaceChildren(...r.codes.filter((c) => c !== 'MANUAL').map((c) => badge(CODE_LABEL[c], c === 'UNOBS' ? 'warn' : 'err')),
        ...(r.codes.includes('REMARK') || r.codes.includes('TRIM') ? [h('div', { class: 'warn-text' }, '수작업 각도 전환 범위를 넘습니다 — 담당자 확인')] : []));
    });
    return h('div', null, panel,
      h('div', { class: 'row gap' },
        h('a', { class: 'btn primary', href: `#/measure/${p.id}?kind=TGT_RECHECK` }, '가용접 후 재측정 기록'),
        h('a', { class: 'btn', href: `#/piece/${p.id}` }, '닫기')));
  };
  return screen(`실시간 맞춤 · ${pathLabel(pp)}`, `#/piece/${p.id}`,
    h('p', { class: 'hint' }, '휴대폰을 대상 PIECE의 정렬 코너에 둔 채로 각도를 맞추세요. 숫자가 0에 가까워지면 녹색으로 바뀝니다.'),
    svg(alignPicto(p.alignCode, 150)),
    sensorGate(start));
}
