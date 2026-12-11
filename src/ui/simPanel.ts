// ?sim=1 개발용 가상 센서 패널
import { h } from './dom';
import { simState } from '../sensor/source';

export function mountSimPanel() {
  const rows: HTMLElement[] = [];
  const slider = (key: keyof typeof simState, label: string, min: number, max: number, step: number) => {
    const val = h('span', { class: 'sv' }, String(simState[key]));
    const i = h('input', { type: 'range', min, max, step, value: simState[key] as number, oninput: () => { (simState as any)[key] = Number(i.value); val.textContent = Number(i.value).toFixed(step < 0.1 ? 2 : 1); } }) as HTMLInputElement;
    (i as any)._key = key;
    rows.push(h('label', { class: 'simrow' }, h('span', null, label), i, val));
    return i;
  };
  slider('faceAX', '면 X축 기울기°', -88, 88, 0.5);
  slider('faceAY', '면 Y축 기울기°', -88, 88, 0.5);
  slider('fineAX', '미세 X°', -3, 3, 0.01);
  slider('fineAY', '미세 Y°', -3, 3, 0.01);
  slider('caseOx', '케이스 ox°', -3, 3, 0.05);
  slider('caseOy', '케이스 oy°', -3, 3, 0.05);
  slider('noiseDeg', '잡음°', 0, 1, 0.01);
  slider('pieceYawDeg', '대상 방향°', -180, 180, 1);
  const sync = () => panel.querySelectorAll('input[type=range]').forEach((el: any) => {
    el.value = String((simState as any)[el._key]);
    el.dispatchEvent(new Event('input'));
  });
  const preset = (ax: number, ay: number) => { simState.faceAX = ax; simState.faceAY = ay; simState.fineAX = 0; simState.fineAY = 0; sync(); };
  const yawBtns = [0, 90, 180, 270].map((d) => h('button', { class: 'simbtn', onclick: () => { simState.yawDeg = d; yawBtns.forEach((b, i) => b.classList.toggle('on', i * 90 === d)); } }, `${d}°`));
  yawBtns[0].classList.add('on');
  const inv = h('input', { type: 'checkbox', onchange: () => { simState.invertSign = inv.checked; } }) as HTMLInputElement;
  const body = h('div', { class: 'simbody' },
    ...rows,
    h('div', { class: 'simrow' }, h('span', null, '휴대폰 회전'), ...yawBtns),
    h('div', { class: 'simrow' },
      h('button', { class: 'simbtn', onclick: () => preset(0, 0) }, '수평'),
      h('button', { class: 'simbtn', onclick: () => preset(40, 10) }, '경사40°'),
      h('button', { class: 'simbtn', onclick: () => preset(85, 0) }, '거의 수직'),
      h('button', { class: 'simbtn', onclick: () => { simState.vibrateUntil = performance.now() + 4000; } }, '진동 4초'),
      h('button', { class: 'simbtn', onclick: () => { simState.wobbleUntil = performance.now() + 8000; } }, '들고 이동 8초')),
    h('label', { class: 'simrow' }, inv, h('span', null, 'iOS형 부호 반전')));
  const panel = h('div', { id: 'simpanel', class: 'collapsed' },
    h('button', { class: 'simtoggle', onclick: () => panel.classList.toggle('collapsed') }, '🧪 가상 센서'),
    body);
  document.body.appendChild(panel);
  /** 들고 이동: 흔들며 ms 동안 옮기고, 도착 방향을 pieceYaw로 */
  const carry = (ms: number, pieceYaw: number) => { simState.wobbleUntil = performance.now() + ms; simState.pieceYawDeg = pieceYaw; sync(); };
  /** 화면 꺼짐 모사: ms 동안 센서 샘플 없음 */
  const pause = (ms: number) => { simState.pauseUntil = performance.now() + ms; };
  (window as any).__sim = { state: simState, sync, preset, carry, pause };
}
