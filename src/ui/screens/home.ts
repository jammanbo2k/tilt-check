import { h, toast, field, svg, html } from '../dom';
import { screen, tabScreen, sensorGate, ICON } from '../layout';
import { app, loadState, ageText, calStatus } from '../state';
import { listAllMeasurements, getPiece, newDevice, saveDevice, saveSettings, measurementsOf, latestRef, listPieces } from '../../db/repo';
import { pendingCount, runSync } from '../../sync/sync';
import { sensors } from '../../sensor/hub';
import { Measurement, Piece } from '../../db/types';
import { go, onLeave } from '../router';
import { V3, norm } from '../../math/vec';
import { workBlock, blockReference } from './piece';
import { coverGuideHTML } from '../../viz/guides';
import { linkState } from '../headingStatus';
import { backupJSON, backupName, download } from '../../export/export';
import { pocketButton } from '../pocket';
import { fmt } from '../dom';
import { pendingRechecks } from '../recheck';
import { verdictOfM, verdictText, VERDICT_LABEL, VERDICT_ICO, VERDICT_CLS, simpleTheta } from '../verdict';

/** 홈: 작업 블록 판 → 기준 상태 → 할 일 하나 → 오늘 결과 */
export async function homeScreen(): Promise<HTMLElement> {
  if (!app.device) {
    return screen('TILT CHECK', null,
      h('div', { class: 'card' },
        h('h2', null, '처음 한 번 준비합니다'),
        h('p', null, '약 2분 걸립니다.'),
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
  // 보정: 필요할 때만 보인다
  const cs = calStatus();
  if (cs.state !== 'ok') body.push(h('div', { class: 'warnbox strong ask-row' }, h('b', null, cs.state === 'missing' ? '보정이 필요합니다' : '보정한 지 오래됐습니다'), h('a', { class: 'btn', href: '#/calibrate' }, '보정 (30초)')));
  // 예전 계산의 합격 중 다시 확인할 것 (§26). 그 뒤에 다시 쟀으면 빼고 센다
  const recheck = await pendingRechecks();
  if (recheck.length) body.push(h('div', { class: 'warnbox strong' }, h('b', null, `↻ 다시 측정할 브라켓 ${recheck.length}개`),
    h('div', { class: 'row gap' }, recheck.slice(0, 6).map((r) => h('a', { class: 'btn', href: `#/result/${r.m.id}` }, r.label)),
      recheck.length > 6 ? h('a', { class: 'btn', href: '#/records?res=RECHECK' }, `모두 보기`) : null)));

  if (wb) {
    const ref = await blockReference(wb.block.id);
    const rm = ref ? await latestRef(ref.id) : undefined;
    body.push(todoCard(rm));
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
      body.push(h('div', { class: 'section-title' }, '오늘'), h('div', { class: 'tally' },
        h('div', { class: 'p' }, h('b', null, String(todays.filter((x) => verdictOfM(x.m) === 'PASS').length)), h('span', null, '✔ 합격')),
        h('div', { class: 'f' }, h('b', null, String(todays.filter((x) => verdictOfM(x.m) === 'FAIL').length)), h('span', null, '✖ 수정')),
        h('div', null, h('b', null, String(todays.filter((x) => verdictOfM(x.m) === 'UNDET').length)), h('span', null, '↻ 다시'))));
      body.push(h('div', { class: 'section-title' }, '최근'),
        h('div', { class: 'card' }, latest.slice(0, 5).map(({ p, m }) => resRow(p, m))));
    }
  } else {
    body.push(h('a', { class: 'cta', href: '#/block' }, svg(ICON.ref).firstElementChild as Element, h('div', null, '블록 정하기')));
  }

  // 하루 한 번 기록 저장 (사내 서버로 보내는 휴대폰은 해당 없음). 크롬 데이터를 지워도 남는 「다운로드」 폴더에 둔다 (§27)
  const lastBackup = Math.max(s.lastSyncAt, s.lastExportAt);
  const unsaved = (await listAllMeasurements()).filter((m) => m.createdAt > lastBackup);
  const oldest = unsaved.reduce((a, m) => Math.min(a, m.createdAt), Infinity);
  const oldDay = unsaved.length > 0 && new Date(oldest).toDateString() !== new Date().toDateString() && Date.now() - oldest > (s.backupRemindDays - 1) * 864e5;
  if (oldDay) {
    const card = h('div', { class: 'card ask-row' }, h('b', null, `기록 ${unsaved.length}건을 저장하세요`), h('button', { class: 'btn', onclick: async () => {
      download(await backupJSON(), backupName());
      await saveSettings({ lastExportAt: Date.now() });
      card.remove();
      toast('「다운로드」 폴더에 저장했습니다.', 'ok');
    } }, '저장'));
    body.push(card);
  }
  const pend = s.syncUrl ? await pendingCount() : 0;
  body.push(h('div', { class: 'row gap' },
    h('a', { class: 'btn', href: '#/guide' }, svg(ICON.help).firstElementChild as Element, '사용 안내'),
    s.syncUrl && pend ? h('button', { class: 'btn', onclick: async (e: Event) => {
      (e.currentTarget as HTMLButtonElement).disabled = true;
      const r = await runSync(app.device!.id);
      if (r.error) toast(r.error, 'err', 4000); else toast('서버로 보냈습니다.', 'ok');
      go('#/');
    } }, `보내기 (${pend})`) : null));
  return tabScreen('home', 'TILT CHECK', { top: plate }, ...body);
}

/** 지금 할 일 하나: 기준 재기 또는 브라켓 재기 (방향 상태에 따라 1초마다 바뀜, §27) */
function todoCard(rm: Measurement | undefined): HTMLElement {
  const host = h('div', { class: 'todo' });
  const cta = (n: string, label: string, href: string, icon: string, why?: string) => [
    why ? h('div', { class: 'todo-why' }, why) : null,
    h('a', { class: 'cta', href }, svg(icon).firstElementChild as Element, h('div', null, `${n} ${label}`))];
  let last = '';
  const draw = () => {
    const expired = rm && (Date.now() - rm.createdAt) / 60000 > app.settings.refValidityMin;
    const ls = rm && !expired ? linkState(rm.heading, rm.alphaDeg) : undefined;
    const key = !rm ? 'none' : expired ? 'old' : `${ls!.level}|${ls!.detail}`;
    if (key === last) return;
    last = key;
    host.className = `todo ${!rm || expired ? 'none' : ls!.level}`;
    const kids: (HTMLElement | null)[] = !rm ? cta('①', '기준 측정', '#/ref', ICON.ref)
      : expired ? cta('①', '기준 다시 측정', '#/ref', ICON.ref, `${app.settings.refValidityMin}분이 지났습니다`)
        : ls!.level === 'lost' ? (ls!.check
          ? cta('↻', '방향 확인', '#/calibrate?gyro=1', ICON.ref, ls!.detail)
          : cta('①', '기준 다시 측정', '#/ref', ICON.ref, ls!.detail))
          : [h('div', { class: 'todo-why' }, ls!.level === 'warn' ? '지금 바로 측정하세요' : '✔ 기준 완료'), ...cta('②', '브라켓 측정', '#/target', ICON.measure).slice(1),
            h('div', { class: 'row gap todo-sub' }, pocketButton(rm), h('a', { class: 'btn small', href: '#/ref' }, '기준 다시'))];
    host.replaceChildren(...(kids.filter(Boolean) as HTMLElement[]));
  };
  draw();
  const t = setInterval(draw, 1000);
  onLeave(() => clearInterval(t));
  return host;
}

export function resRow(p: Piece, m: Measurement): HTMLElement {
  const r = m.result!;
  const v = verdictOfM(m);
  return h('a', { class: 'res-row', href: `#/result/${m.id}` },
    h('span', { class: `res-ico ${VERDICT_CLS[v]}`, 'aria-label': VERDICT_LABEL[v] }, VERDICT_ICO[v]),
    h('div', null, h('b', null, p.pieceNo), h('span', { class: 'when' }, ageText(Date.now() - m.createdAt))),
    h('div', { class: 'val' }, h('b', null, verdictText(m)), v === 'UNDET' ? null : h('small', null, simpleTheta(r))));
}

/** 초기 설정: 케이스 확인 → 센서 → 축 부호·중력 크기 감지 → 기기/측정자/프로파일 */
export function setupScreen(): HTMLElement {
  const body = h('div');
  const s = app.settings;
  const stepHead = (n: number, title: string) => h('div', { class: 'row gap', style: { marginBottom: '8px' } }, h('span', { class: 'step-no' }, String(n)), h('h3', { style: { margin: 0 } }, title));
  const step1 = () => body.replaceChildren(
    h('div', { class: 'card' },
      stepHead(1, '휴대폰 케이스 확인'),
      h('p', null, '이런 케이스는 빼세요.'),
      html(coverGuideHTML()),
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
      h('p', null, '평평한 곳에 화면이 위로 오게 놓고 손을 떼세요.'),
      prog, info, retry);
  };
  const step4 = (sign: 1 | -1, g0: number) => {
    const name = h('input', { value: app.device?.label ?? '내 휴대폰' }) as HTMLInputElement;
    const insp = h('input', { value: s.inspector, placeholder: '이름' }) as HTMLInputElement;
    const prof = h('select', null, s.mountProfiles.map((p) => h('option', { value: p, selected: p === s.mountProfile }, p))) as HTMLSelectElement;
    body.replaceChildren(h('div', { class: 'card' },
      stepHead(4, '측정자 등록'),
      field('측정자', insp), field('케이스', prof),
      h('button', { class: 'btn primary big', onclick: async () => {
        if (!insp.value.trim()) { toast('측정자 이름을 입력하세요.', 'warn'); insp.focus(); return; }
        if (app.device) { app.device.label = name.value.trim() || '내 휴대폰'; app.device.axisSign = sign; app.device.g0 = g0; await saveDevice(app.device); }
        else await newDevice({ label: name.value.trim() || '내 휴대폰', axisSign: sign, g0 });
        await saveSettings({ inspector: insp.value.trim(), mountProfile: prof.value });
        await loadState();
        go('#/calibrate');
      } }, '저장하고 보정하기')));
  };
  step1();
  return screen('초기 설정', '#/', body);
}

export { getPiece };
