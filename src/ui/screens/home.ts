import { h, toast, field } from '../dom';
import { screen, statusChips, sensorGate, badge } from '../layout';
import { app, loadState, ageText } from '../state';
import { listAllMeasurements, getPiece, piecePath, pathLabel, newDevice, saveDevice, saveSettings } from '../../db/repo';
import { pendingCount, runSync } from '../../sync/sync';
import { sensors } from '../../sensor/hub';
import { CODE_LABEL, KIND_LABEL } from '../../db/types';
import { go, onLeave } from '../router';
import { V3, norm } from '../../math/vec';
import { workBlock, blockCard } from './piece';

export async function homeScreen(): Promise<HTMLElement> {
  if (!app.device) {
    return screen('TILT CHECK', null,
      h('div', { class: 'card hero' },
        h('h2', null, '선각 외판 PIECE 평행도 확인'),
        h('p', null, '처음 사용하는 기기입니다. 센서 방향 확인 → 기기·측정자 등록 → 케이스 돌출부 보정 순서로 초기 설정을 진행합니다.'),
        h('a', { class: 'btn primary big', href: '#/setup' }, '초기 설정 시작'),
        sensors.isSim ? null : h('button', { class: 'btn big', onclick: () => { sensors.setSim(true); location.reload(); } }, '센서 없이 체험 (가상 센서)')));
  }
  const pend = await pendingCount();
  const s = app.settings;
  const lastBackup = Math.max(s.lastSyncAt, s.lastExportAt);
  const remind = (Date.now() - lastBackup) / 864e5 > s.backupRemindDays;
  const recent = (await listAllMeasurements()).sort((a, b) => b.createdAt - a.createdAt).slice(0, 6);
  const recentEls = await Promise.all(recent.map(async (m) => {
    const p = await getPiece(m.pieceId);
    if (!p) return null;
    const pp = await piecePath(p);
    const r = m.result;
    return h('a', { class: 'list-item', href: r ? `#/result/${m.id}` : `#/piece/${p.id}` },
      h('div', null, h('b', null, pathLabel(pp)), h('div', { class: 'muted' }, `${KIND_LABEL[m.kind]} · ${ageText(Date.now() - m.createdAt)}`)),
      r ? badge(r.pass ? '합격' : r.codes.filter((c) => c !== 'UNOBS').map((c) => CODE_LABEL[c]).join('·'), r.pass ? 'ok' : r.codes.includes('MANUAL') ? 'warn' : 'err') : badge('기준', 'info'));
  }));
  const syncBtn = h('button', { class: 'btn small', onclick: async () => {
    syncBtn.disabled = true;
    const r = await runSync(app.device!.id);
    syncBtn.disabled = false;
    if (r.error) toast(r.error, 'err', 4000); else toast(`동기화 완료 · 보냄 ${r.pushed} · 받음 ${r.pulled}`, 'ok');
    go('#/');
  } }, '지금 동기화');
  const wb = await workBlock();
  return screen('TILT CHECK', null,
    statusChips(),
    wb ? blockCard(`${wb.hull.hullNo} / ${wb.block.blockNo}`, '#/') : h('a', { class: 'block-card empty', href: '#/block' }, h('b', null, '작업 블록 정하기'), h('span', { class: 'btn small' }, '설정')),
    remind ? h('div', { class: 'warnbox' }, h('b', null, '백업 권고'), h('p', null, `마지막 동기화/내보내기 후 ${s.backupRemindDays}일이 지났습니다. iPhone은 사용하지 않는 사이트의 저장소를 비울 수 있습니다.`), h('a', { class: 'btn small', href: '#/settings' }, '내보내기·백업으로')) : null,
    h('div', { class: 'grid2' },
      h('a', { class: 'tile ref', href: '#/ref' }, h('span', { class: 'tile-ico' }, '◎'), '기준 측정'),
      h('a', { class: 'tile tgt', href: '#/target' }, h('span', { class: 'tile-ico' }, '⟂'), '대상 측정'),
      h('a', { class: 'tile', href: '#/records' }, h('span', { class: 'tile-ico' }, '☰'), '기록 조회'),
      h('a', { class: 'tile', href: '#/calibrate' }, h('span', { class: 'tile-ico' }, '⟲'), '보정')),
    h('div', { class: 'card' },
      h('div', { class: 'row between' }, h('h3', null, '최근 측정'), h('span', { class: 'muted' }, `동기화 대기 ${pend}건`)),
      recentEls.filter(Boolean).length ? recentEls : h('p', { class: 'muted' }, '아직 측정 기록이 없습니다.'),
      h('div', { class: 'row gap' }, syncBtn, h('a', { class: 'btn small', href: '#/settings' }, '설정'), h('a', { class: 'btn small', href: '#/diag' }, '진단'))));
}

/** 초기 설정: 센서 → 축 부호·중력 크기 감지 → 기기/측정자/프로파일 */
export function setupScreen(): HTMLElement {
  const body = h('div');
  const s = app.settings;
  const step2 = () => {
    sensors.axisSign = 1; // 감지 동안은 원시값
    const mags: number[] = [];
    const zs: number[] = [];
    let done = false;
    const prog = h('div', { class: 'stab-bar' }, h('div', { class: 'stab-fill' }));
    const info = h('p', { class: 'muted' }, '수집 중…');
    const unsub = sensors.subscribe((a) => {
      if (done) return;
      mags.push(norm(a as V3));
      zs.push(a[2]);
      (prog.firstChild as HTMLElement).style.width = `${Math.min(100, mags.length / 1.5)}%`;
      if (mags.length >= 150) {
        done = true;
        unsub();
        const m = mags.reduce((x, y) => x + y, 0) / mags.length;
        const z = zs.reduce((x, y) => x + y, 0) / zs.length;
        const sd = Math.sqrt(mags.reduce((acc, x) => acc + (x - m) ** 2, 0) / mags.length);
        if (Math.abs(z) < 0.8 * m || sd > 0.05 * m) {
          info.textContent = '휴대폰이 평평하게 놓이지 않았거나 움직였습니다. 다시 시도하세요.';
          retry.style.display = '';
          return;
        }
        step3(z > 0 ? 1 : -1, m);
      }
    });
    onLeave(unsub);
    const retry = h('button', { class: 'btn', style: { display: 'none' }, onclick: () => { body.replaceChildren(step2()); } }, '다시 시도');
    return h('div', { class: 'card' },
      h('h3', null, '2. 센서 축 방향 확인'),
      h('p', null, '휴대폰을 **화면이 위로** 향하게 책상 같은 평평한 곳에 놓고 손을 떼세요.'.replace(/\*\*/g, '')),
      prog, info, retry);
  };
  const step3 = (sign: 1 | -1, g0: number) => {
    const name = h('input', { value: app.device?.label ?? '내 휴대폰' }) as HTMLInputElement;
    const insp = h('input', { value: s.inspector, placeholder: '예: 홍길동' }) as HTMLInputElement;
    const prof = h('select', null, s.mountProfiles.map((p) => h('option', { value: p, selected: p === s.mountProfile }, p))) as HTMLSelectElement;
    body.replaceChildren(h('div', { class: 'card' },
      h('h3', null, '3. 기기·측정자 등록'),
      h('p', { class: 'muted' }, `감지 결과: 축 부호 ${sign > 0 ? '정방향' : '반전(iOS형)'}, 정지 시 크기 ${g0.toFixed(3)}`),
      field('기기 이름', name), field('측정자', insp), field('장착 프로파일', prof, '케이스·지그를 바꾸면 프로파일별로 따로 보정합니다.'),
      h('button', { class: 'btn primary big', onclick: async () => {
        if (!insp.value.trim()) { toast('측정자 이름을 입력하세요.', 'warn'); return; }
        if (app.device) { app.device.label = name.value.trim() || '내 휴대폰'; app.device.axisSign = sign; app.device.g0 = g0; await saveDevice(app.device); }
        else await newDevice({ label: name.value.trim() || '내 휴대폰', axisSign: sign, g0 });
        await saveSettings({ inspector: insp.value.trim(), mountProfile: prof.value });
        await loadState();
        toast('등록 완료. 이제 케이스 돌출부 보정을 진행합니다.', 'ok');
        go('#/calibrate');
      } }, '저장하고 보정으로')));
  };
  body.append(h('div', { class: 'card' }, h('h3', null, '1. 센서 시작'), sensorGate(() => { body.replaceChildren(step2()); })));
  return screen('초기 설정', '#/', body);
}
