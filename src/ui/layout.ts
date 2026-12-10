import { h, toast } from './dom';
import { sensors } from '../sensor/hub';
import { app, calStatus, ageText } from './state';

export function screen(title: string, back: string | null, ...children: any[]): HTMLElement {
  return h('div', { class: 'screen' },
    h('header', { class: 'topbar' },
      back !== null ? h('a', { class: 'back', href: back, 'aria-label': '뒤로' }, '‹') : h('span', { class: 'back ph' }),
      h('h1', null, title),
      sensors.isSim ? h('span', { class: 'sim-badge' }, 'SIM') : h('span', { class: 'back ph' })),
    h('main', { class: 'content' }, ...children));
}

/** 센서가 아직 시작되지 않았으면 시작 버튼을 보여 주고, 시작되면 onReady 호출 */
export function sensorGate(onReady: () => HTMLElement | void): HTMLElement {
  const host = h('div', { class: 'gate' });
  const show = () => {
    const el = onReady();
    if (el) host.replaceChildren(el);
  };
  if (sensors.running) { queueMicrotask(show); return host; }
  const btn = h('button', { class: 'btn primary big' , onclick: async () => {
    btn.disabled = true;
    try {
      await sensors.start();
      const ok = await sensors.waitForSamples(2000);
      if (!ok) throw new Error('센서 값이 들어오지 않습니다. 브라우저의 동작·방향 권한과 HTTPS 접속을 확인하세요.');
      show();
    } catch (e: any) {
      toast(String(e?.message ?? e), 'err', 5000);
      btn.disabled = false;
    }
  } }, '센서 시작');
  host.append(h('div', { class: 'card center' }, h('p', null, '측정하려면 센서를 켜야 합니다.'), h('p', { class: 'hint' }, 'iPhone은 이 버튼을 눌러야 동작·방향 권한 창이 뜹니다.'), btn));
  return host;
}

export function statusChips(): HTMLElement {
  const cs = calStatus();
  const calChip = cs.state === 'ok'
    ? h('span', { class: 'chip ok' }, `보정 유효 · ${ageText(Date.now() - app.cal!.createdAt)}`)
    : cs.state === 'expired'
      ? h('a', { class: 'chip warn', href: '#/calibrate' }, '보정 만료 — 재보정')
      : h('a', { class: 'chip err', href: '#/calibrate' }, '보정 없음 — 보정하기');
  return h('div', { class: 'chips' },
    h('span', { class: 'chip' }, `프로파일: ${app.settings.mountProfile}`),
    calChip,
    app.settings.inspector ? h('span', { class: 'chip' }, `측정자: ${app.settings.inspector}`) : null);
}

export function badge(text: string, kind: string) {
  return h('span', { class: `badge ${kind}` }, text);
}
