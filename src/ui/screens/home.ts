import { h, toast, field, svg, html } from '../dom';
import { screen, tabScreen, statusChips, sensorGate, ICON } from '../layout';
import { app, loadState, ageText } from '../state';
import { listAllMeasurements, getPiece, newDevice, saveDevice, saveSettings, measurementsOf, latestRef, listPieces } from '../../db/repo';
import { pendingCount, runSync } from '../../sync/sync';
import { sensors } from '../../sensor/hub';
import { Measurement, Piece } from '../../db/types';
import { go, onLeave } from '../router';
import { V3, norm } from '../../math/vec';
import { workBlock, blockReference } from './piece';
import { coverGuideHTML } from '../../viz/guides';
import { linkLine } from '../headingStatus';
import { pocketButton } from '../pocket';
import { fmt } from '../dom';
import { pendingRechecks } from '../recheck';
import { verdictOfM, verdictText, VERDICT_LABEL, VERDICT_ICO, VERDICT_CLS, thetaText } from '../verdict';

/** 홈: 작업 블록 판 → 기준 상태 → 할 일 하나 → 오늘 결과 */
export async function homeScreen(): Promise<HTMLElement> {
  if (!app.device) {
    return screen('TILT CHECK', null,
      h('div', { class: 'card' },
        h('h2', null, '휴대폰을 계측기로 준비합니다'),
        h('p', { class: 'muted' }, '케이스 확인 → 센서 방향 확인 → 측정자 등록 → 보정 순서로 2분 정도 걸립니다.'),
        h('a', { class: 'btn primary big', href: '#/setup' }, '초기 설정 시작'),
        sensors.isSim ? null : h('button', { class: 'btn big', onclick: () => { sensors.setSim(true); location.reload(); } }, '센서 없이 둘러보기 (가상 센서)')));
  }
  const s = app.settings;
  const wb = await workBlock();
  const plate = wb
    ? h('section', { class: 'plate-hero' },
      h('div', { class: 'ph-label' }, '작업 블록'),
      h('div', { class: 'ph-row' },
        h('div', { class: 'ph-no' }, h('span', { class: 'ph-hull' }, wb.hull.hullNo), h('span', { class: 'ph-block' }, wb.block.blockNo)),
        h('a', { class: 'btn small', href: '#/block' }, '블록 변경')))
    : h('section', { class: 'plate-hero empty' },
      h('div', { class: 'ph-label' }, '작업 블록'),
      h('div', { class: 'ph-row' }, h('span', { class: 'ph-block' }, '아직 정하지 않았습니다'), h('a', { class: 'btn small', href: '#/block' }, '정하기')));

  const body: (HTMLElement | null)[] = [];
  // 마지막 백업 이후 측정 중 가장 오래된 것이 N일을 넘으면 권고
  const lastBackup = Math.max(s.lastSyncAt, s.lastExportAt);
  const unsaved = (await listAllMeasurements()).filter((m) => m.createdAt > lastBackup);
  const oldest = unsaved.reduce((a, m) => Math.min(a, m.createdAt), Infinity);
  if (unsaved.length && (Date.now() - oldest) / 864e5 > s.backupRemindDays)
    body.push(h('div', { class: 'warnbox' }, h('b', null, '측정 기록을 백업하세요'), h('p', null, `백업하지 않은 측정 ${unsaved.length}건이 ${s.backupRemindDays}일 넘게 휴대폰에만 있습니다. iPhone은 오래 쓰지 않은 사이트의 저장소를 지울 수 있습니다.`), h('a', { class: 'btn small', href: '#/settings' }, '내보내기·백업')));

  // 예전 계산의 합격 중 다시 확인할 것 (§26). 그 뒤에 다시 쟀으면 빼고 센다
  const recheck = await pendingRechecks();
  if (recheck.length) body.push(h('div', { class: 'warnbox strong' }, h('b', null, `합격 ${recheck.length}건을 다시 확인하세요`),
    h('p', null, '예전 버전이 가파른 블록에서 합격으로 기록했지만, 고친 계산으로는 확정할 수 없는 측정입니다.'),
    h('div', { class: 'row gap' }, recheck.slice(0, 6).map((r) => h('a', { class: 'btn small', href: `#/result/${r.m.id}` }, r.label)),
      recheck.length > 6 ? h('a', { class: 'btn small', href: '#/records?res=RECHECK' }, `모두 보기`) : null)));

  if (wb) {
    const ref = await blockReference(wb.block.id);
    const rm = ref ? await latestRef(ref.id) : undefined;
    const ageMin = rm ? (Date.now() - rm.createdAt) / 60000 : Infinity;
    const valid = rm && ageMin <= s.refValidityMin;
    const left = Math.max(0, Math.round(s.refValidityMin - ageMin));
    body.push(h('div', { class: 'card' },
      h('div', { class: `ref-status ${!rm ? 'none' : valid ? '' : 'old'}` },
        h('span', { class: 'ref-dot' }),
        h('div', null,
          h('b', null, !rm ? '기준 측정 전' : valid ? `기준 유효, ${left}분 남음` : '기준 유효시간 지남'),
          h('span', null, !rm ? '이 블록의 기준을 먼저 재야 대상을 잴 수 있습니다' : `${ageText(Date.now() - rm.createdAt)} 측정 · 면 기울기 ${fmt(rm.alphaDeg, 1)}°`)),
        rm ? h('a', { class: 'btn small', href: '#/ref' }, valid ? '다시 재기' : '기준 재측정') : null,
        rm ? h('div', { class: 'ref-meter' }, h('i', { style: { width: `${valid ? Math.max(3, (left / s.refValidityMin) * 100) : 100}%` } })) : null),
      valid ? linkLine(rm!, () => pocketButton(rm)) : null));
    if (valid) {
      body.push(h('a', { class: 'cta', href: '#/target' }, svg(ICON.measure).firstElementChild as Element,
        h('div', null, '대상 PIECE 측정', h('small', null, 'PIECE 번호만 입력하면 됩니다'))));
    } else {
      body.push(h('a', { class: 'cta', href: '#/ref' }, svg(ICON.ref).firstElementChild as Element,
        h('div', null, rm ? '기준 재측정' : '기준 측정', h('small', null, 'STIFFENER 윗면에 휴대폰을 올려놓습니다'))));
    }
    // 오늘 이 블록 결과
    const pieces = await listPieces(wb.block.id);
    const tgt = pieces.filter((p) => p.role === 'TARGET');
    const today = new Date().toDateString();
    const latest: { p: Piece; m: Measurement }[] = [];
    for (const p of tgt) {
      const m = (await measurementsOf(p.id)).filter((x) => x.result).pop();
      if (m) latest.push({ p, m });
    }
    latest.sort((a, b) => b.m.createdAt - a.m.createdAt);
    const todays = latest.filter((x) => new Date(x.m.createdAt).toDateString() === today);
    if (latest.length) {
      body.push(h('div', { class: 'tally' },
        h('div', { class: 'p' }, h('b', null, String(todays.filter((x) => verdictOfM(x.m) === 'PASS').length)), h('span', null, '오늘 합격')),
        h('div', { class: 'f' }, h('b', null, String(todays.filter((x) => verdictOfM(x.m) === 'FAIL').length)), h('span', null, '오늘 수정 필요')),
        h('div', null, h('b', null, String(todays.filter((x) => verdictOfM(x.m) === 'UNDET').length)), h('span', null, '오늘 다시 잴 것'))));
      body.push(h('div', { class: 'section-title' }, '최근 결과'),
        h('div', { class: 'card' }, latest.slice(0, 6).map(({ p, m }) => resRow(p, m))));
    }
  } else {
    body.push(h('a', { class: 'cta', href: '#/block' }, svg(ICON.ref).firstElementChild as Element, h('div', null, '작업 블록 정하기', h('small', null, '호선과 블록 번호를 한 번만 입력합니다'))));
  }

  const pend = await pendingCount();
  body.push(statusChips(),
    h('div', { class: 'row gap' },
      h('a', { class: 'btn small', href: '#/guide' }, svg(ICON.help).firstElementChild as Element, '사용 안내'),
      h('a', { class: 'btn small', href: '#/calibrate' }, '보정'),
      h('a', { class: 'btn small', href: '#/diag' }, '진단'),
      s.syncUrl ? h('button', { class: 'btn small', onclick: async (e: Event) => {
        (e.currentTarget as HTMLButtonElement).disabled = true;
        const r = await runSync(app.device!.id);
        if (r.error) toast(r.error, 'err', 4000); else toast(`동기화했습니다. 보냄 ${r.pushed}, 받음 ${r.pulled}`, 'ok');
        go('#/');
      } }, `동기화 ${pend ? `(${pend})` : ''}`) : null));
  return tabScreen('home', 'TILT CHECK', { top: plate }, ...body);
}

export function resRow(p: Piece, m: Measurement): HTMLElement {
  const r = m.result!;
  const v = verdictOfM(m);
  return h('a', { class: 'res-row', href: `#/result/${m.id}` },
    h('span', { class: `res-ico ${VERDICT_CLS[v]}`, 'aria-label': VERDICT_LABEL[v] }, VERDICT_ICO[v]),
    h('div', null, h('b', null, p.pieceNo), h('span', { class: 'when' }, ageText(Date.now() - m.createdAt))),
    h('div', { class: 'val' }, thetaText(r), h('small', null, verdictText(m))));
}

/** 초기 설정: 케이스 확인 → 센서 → 축 부호·중력 크기 감지 → 기기/측정자/프로파일 */
export function setupScreen(): HTMLElement {
  const body = h('div');
  const s = app.settings;
  const stepHead = (n: number, title: string) => h('div', { class: 'row gap', style: { marginBottom: '8px' } }, h('span', { class: 'step-no' }, String(n)), h('h3', { style: { margin: 0 } }, title));
  const step1 = () => body.replaceChildren(
    h('div', { class: 'card' },
      stepHead(1, '휴대폰 케이스 확인'),
      h('p', { class: 'muted' }, '뒷면이 바닥에 3점 이상 닿아야 정확히 잴 수 있습니다. 아래 케이스는 측정 중 흔들리거나 미끄러집니다.'),
      html(coverGuideHTML()),
      h('p', { class: 'hint' }, '카메라 돌출부는 보정으로 잡습니다. 그래도 흔들리면 얇은 평판(지그)에 고정해 쓰세요.'),
      h('button', { class: 'btn primary big', onclick: step2 }, '평평한 케이스이거나 케이스를 뺐습니다')));
  const step2 = () => body.replaceChildren(h('div', { class: 'card' }, stepHead(2, '센서 켜기'), sensorGate(() => { body.replaceChildren(step3()); })));
  const step3 = () => {
    sensors.setAxisSign(1); // 감지 동안은 원시값
    const mags: number[] = [];
    const zs: number[] = [];
    let done = false;
    const prog = h('div', { class: 'ref-meter' }, h('i', { style: { width: '0%' } }));
    const info = h('p', { class: 'muted' }, '값을 모으는 중');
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
          info.textContent = '휴대폰이 평평하게 놓이지 않았거나 움직였습니다. 다시 놓고 시도하세요.';
          retry.style.display = '';
          return;
        }
        step4(z > 0 ? 1 : -1, m);
      }
    });
    onLeave(unsub);
    const retry = h('button', { class: 'btn big', style: { display: 'none' }, onclick: () => { body.replaceChildren(step3()); } }, '다시 시도');
    return h('div', { class: 'card' },
      stepHead(3, '센서 방향 확인'),
      h('p', null, '화면이 위를 보게 책상 같은 평평한 곳에 놓고 손을 떼세요.'),
      prog, info, retry);
  };
  const step4 = (sign: 1 | -1, g0: number) => {
    const name = h('input', { value: app.device?.label ?? '내 휴대폰' }) as HTMLInputElement;
    const insp = h('input', { value: s.inspector, placeholder: '이름' }) as HTMLInputElement;
    const prof = h('select', null, s.mountProfiles.map((p) => h('option', { value: p, selected: p === s.mountProfile }, p))) as HTMLSelectElement;
    body.replaceChildren(h('div', { class: 'card' },
      stepHead(4, '측정자 등록'),
      field('측정자', insp), field('기기 이름', name), field('케이스 상태', prof, '케이스를 바꾸면 그 상태로 다시 보정합니다.'),
      h('p', { class: 'hint' }, `센서 축 ${sign > 0 ? '정방향' : '반전(iPhone형)'} 감지, 정지 크기 ${g0.toFixed(2)}`),
      h('button', { class: 'btn primary big', onclick: async () => {
        if (!insp.value.trim()) { toast('측정자 이름을 입력하세요.', 'warn'); insp.focus(); return; }
        if (app.device) { app.device.label = name.value.trim() || '내 휴대폰'; app.device.axisSign = sign; app.device.g0 = g0; await saveDevice(app.device); }
        else await newDevice({ label: name.value.trim() || '내 휴대폰', axisSign: sign, g0 });
        await saveSettings({ inspector: insp.value.trim(), mountProfile: prof.value });
        await loadState();
        toast('등록했습니다. 이어서 보정합니다.', 'ok');
        go('#/calibrate');
      } }, '저장하고 보정하기')));
  };
  step1();
  return screen('초기 설정', '#/', body);
}

export { getPiece };
