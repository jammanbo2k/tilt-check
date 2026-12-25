// 설정 / 내보내기·백업 / 진단
import { h, toast, field, numInput, numVal, fmt, ask, svg, keepAwake } from '../dom';
import { screen, tabScreen, sensorGate } from '../layout';
import { app, loadState, configureHeading } from '../state';
import { HeadingSnap, headingDelta, headingErrorBoundDeg, wrap180, DEFAULT_HEADING_MODEL, BREAK_REASON_LABEL, DEFAULT_OS_MODEL } from '../../sensor/heading';
import { pocketButton } from '../pocket';
import { towerPlanSVG, towerPlacement, placementText, MEMBER_NAME } from '../../viz/tower';
import { saveSettings, saveDevice, listHulls, listBlocks, invalidateSettings } from '../../db/repo';
import { clearAll } from '../../db/idb';
import { Settings } from '../../db/types';
import { buildRows, buildLog, buildCurrentExport, currentXLSX, currentCSV, toCSV, EXPORT_HEADERS, backupJSON, restoreJSON, importLogFile, download } from '../../export/export';
import { OPTIONAL_COLS, OptionalCol, summaryLine } from '../../export/current';
import { prepareImage } from '../../export/images';
import { runSync, pendingCount } from '../../sync/sync';
import { go, onLeave } from '../router';
import { captureWidget } from '../capture';
import { deviceToPiece } from '../../math/frames';
import { evaluate, rootFrame } from '../../math/compare';
import { angleBetweenDeg, V3 } from '../../math/vec';
import { sensors } from '../../sensor/hub';
import { rootPicto } from '../pictos';
import { ALIGN_CODES, ALIGN_LABEL, AlignCode } from '../../math/frames';
import { RootEdge, autoRootLabels } from '../../math/compare';
import { standardPieceFields } from './piece';

type NumKey = { [K in keyof Settings]-?: Settings[K] extends number ? K : never }[keyof Settings];

export async function settingsScreen(): Promise<HTMLElement> {
  const s = app.settings;
  const nums: [NumKey, string, string?][] = [
    ['tolAngleDeg', '허용 각도 θ (°)'],
    ['refValidityMin', '기준 측정 유효시간 (분)'], ['calValidityHours', '보정 유효기간 (시간)'],
    ['driftThrDeg', '자세 드리프트 경고 (°)'], ['alphaWarnDeg', '급경사 경고 기울기 (°)'],
    ['sigmaThr', '관측성 임계값 σ', 'sin15° = 0.26'],
    ['windowMs', '평균 창 (ms)'], ['motionThrDeg', '움직임 판정 표준편차 (°)'], ['semThrDeg', '평균 표준오차 기준 (°)'],
    ['holdMs', '안정 유지 시간 (ms)'], ['stabilityTimeoutS', '안정 대기 경고 (초)'],
    ['multiPointCount', '기본 측정점 수'], ['multiPointSpreadDeg', '면 변형 의심 점간 편차 (°)'],
    ['calResidualThrDeg', '보정 잔차 경고 (°)'], ['backupRemindDays', '백업 권고 주기 (일)'],
  ];
  const BASIC: NumKey[] = ['tolAngleDeg', 'refValidityMin', 'calValidityHours', 'multiPointCount'];
  const numEls = nums.map(([k, label, hint]) => {
    const i = numInput(s[k] as number);
    i.dataset.key = k;
    return field(label, i, hint);
  });
  const insp = h('input', { value: s.inspector }) as HTMLInputElement;
  const devName = h('input', { value: app.device?.label ?? '' }) as HTMLInputElement;
  const prof = h('select', null, s.mountProfiles.map((p) => h('option', { value: p, selected: p === s.mountProfile }, p))) as HTMLSelectElement;
  const profNew = h('input', { placeholder: '새 프로파일 이름' }) as HTMLInputElement;
  const auto = h('input', { type: 'checkbox', checked: s.autoCapture }) as HTMLInputElement;
  const sound = h('input', { type: 'checkbox', checked: s.sound }) as HTMLInputElement;
  const autoPk = h('input', { type: 'checkbox', checked: s.autoPocket }) as HTMLInputElement;
  const rx = (k: 'hullRegex' | 'blockRegex' | 'pieceRegex') => { const i = h('input', { value: s[k], placeholder: '비우면 자유 입력' }) as HTMLInputElement; i.dataset.key = k; return i; };
  const rxEls = [rx('hullRegex'), rx('blockRegex'), rx('pieceRegex')];
  const prefixEl = h('input', { value: s.piecePrefix ?? 'FR', placeholder: 'FR' }) as HTMLInputElement;
  const url = h('input', { value: s.syncUrl, placeholder: 'https://서버주소  (개발용: mock:)' }) as HTMLInputElement;
  const token = h('input', { value: s.syncToken, type: 'password' }) as HTMLInputElement;

  // 회사 표준 정렬·루트변
  let stdAlign: AlignCode = s.standardAlign;
  let stdEdge: RootEdge = s.standardRootEdge;
  const stdPrev = svg('');
  const stdText = h('p', { class: 'hint' });
  const updStd = () => {
    const lb = autoRootLabels(stdAlign, stdEdge);
    // 브라켓 평면도: 이 표준이면 휴대폰을 어디에 어떤 방향으로 놓는지 (§17)
    stdPrev.innerHTML = towerPlanSVG(stdAlign, stdEdge, lb, { size: 240 });
    const pl = towerPlacement(stdAlign, stdEdge);
    stdText.textContent = `브라켓: ${placementText(pl, lb).short} · ${ALIGN_LABEL[stdAlign]}(빨간 변)을 ${MEMBER_NAME[pl.member]}에 밀착 · 루트 끝 이름: ${lb.labelMinus} / ${lb.labelPlus} (자동)`;
  };
  const alignBtns = ALIGN_CODES.map((c) => h('button', { class: `seg ${c === stdAlign ? 'on' : ''}`, onclick: () => { stdAlign = c; alignBtns.forEach((b, i) => b.classList.toggle('on', ALIGN_CODES[i] === c)); updStd(); } }, ALIGN_LABEL[c].replace('휴대폰 ', '')));
  const EDGES: [RootEdge, string][] = [['Y+', '부재 너머 변'], ['Y-', '휴대폰 쪽 변'], ['X-', '왼쪽 변'], ['X+', '오른쪽 변']];
  const edgeBtns = EDGES.map(([e, lab]) => h('button', { class: `seg ${e === stdEdge ? 'on' : ''}`, onclick: () => { stdEdge = e; edgeBtns.forEach((b, i) => b.classList.toggle('on', EDGES[i][0] === e)); updStd(); } }, lab));
  updStd();

  const save = async () => {
    const patch: Partial<Settings> = { standardAlign: stdAlign, standardRootEdge: stdEdge };
    for (const el of numEls) {
      const i = el.querySelector('input')!;
      const v = numVal(i);
      if (v !== undefined && isFinite(v)) (patch as any)[i.dataset.key!] = v;
    }
    for (const i of rxEls) {
      try { if (i.value) new RegExp(i.value); } catch { return toast(`정규식 오류: ${i.value}`, 'err'); }
      (patch as any)[i.dataset.key!] = i.value;
    }
    const profiles = [...s.mountProfiles];
    if (profNew.value.trim() && !profiles.includes(profNew.value.trim())) profiles.push(profNew.value.trim());
    Object.assign(patch, {
      inspector: insp.value.trim(), mountProfile: profNew.value.trim() || prof.value, mountProfiles: profiles,
      autoCapture: auto.checked, sound: sound.checked, autoPocket: autoPk.checked, syncUrl: url.value.trim(), syncToken: token.value,
      piecePrefix: prefixEl.value.trim(),
    });
    await saveSettings(patch);
    if (app.device && devName.value.trim()) { app.device.label = devName.value.trim(); await saveDevice(app.device); }
    await loadState();
    toast('설정을 저장했습니다.', 'ok');
    go('#/settings');
  };

  // 내보내기
  const hulls = await listHulls();
  const scopeHull = h('select', null, h('option', { value: '' }, '전체 호선'), hulls.map((x) => h('option', { value: x.id }, x.hullNo))) as HTMLSelectElement;
  const scopeBlock = h('select', null, h('option', { value: '' }, '전체 블록')) as HTMLSelectElement;
  scopeHull.addEventListener('change', async () => {
    scopeBlock.replaceChildren(h('option', { value: '' }, '전체 블록'));
    if (scopeHull.value) for (const b of await listBlocks(scopeHull.value)) scopeBlock.append(h('option', { value: b.id }, b.blockNo));
  });
  const from = h('input', { type: 'date' }) as HTMLInputElement;
  const to = h('input', { type: 'date' }) as HTMLInputElement;
  const scope = () => ({
    hullId: scopeHull.value || undefined, blockId: scopeBlock.value || undefined,
    from: from.value ? new Date(from.value + 'T00:00:00').getTime() : undefined,
    to: to.value ? new Date(to.value + 'T23:59:59').getTime() : undefined,
  });
  const stamp = () => new Date().toISOString().slice(0, 16).replace(/[-:T]/g, '');
  // §23: 호선+블록+PIECE마다 현재 유효한 최종 측정 1건만 내보낸다 (원본 기록은 그대로)
  const optBoxes = OPTIONAL_COLS.map((c) => {
    const i = h('input', { type: 'checkbox', checked: (s.exportOptionalCols ?? []).includes(c) }) as HTMLInputElement;
    i.dataset.col = c;
    return h('label', { class: 'check' }, i, h('span', null, c));
  });
  const photoBox = h('input', { type: 'checkbox', checked: s.exportPhotos !== false }) as HTMLInputElement;
  const expLog = h('div', { class: 'export-log' });
  const scopeLabel = () => [
    scopeHull.selectedOptions[0]?.textContent ?? '전체 호선', scopeBlock.selectedOptions[0]?.textContent ?? '전체 블록',
    from.value || to.value ? `${from.value || '처음'} ~ ${to.value || '지금'}` : '전체 기간',
  ].join(' · ');
  let busy = false;
  const exp = async (kind: 'xlsx' | 'csv') => {
    if (busy) return;
    busy = true;
    try {
      const log = await buildLog(scope());
      if (!log.length) return toast('내보낼 측정이 없습니다.', 'warn');
      const optional = optBoxes.map((l) => l.querySelector('input') as HTMLInputElement).filter((i) => i.checked).map((i) => i.dataset.col as OptionalCol);
      expLog.replaceChildren(h('p', { class: 'muted' }, kind === 'xlsx' && photoBox.checked ? '정리하고 사진을 넣는 중…' : '정리하는 중…'));
      const ce = await buildCurrentExport(log, { optional, photos: kind === 'xlsx' && photoBox.checked, prepare: prepareImage });
      const blob = kind === 'xlsx' ? await currentXLSX(ce, scopeLabel()) : currentCSV(ce);
      download(blob, `tilt-check_${stamp()}.${kind}`);
      await saveSettings({ lastExportAt: Date.now(), exportOptionalCols: optional, exportPhotos: photoBox.checked });
      const r = ce.res;
      const parts: Node[] = [h('p', { class: 'export-sum' }, summaryLine(r.stats))];
      if (r.warnings.length) parts.push(h('div', { class: 'warnbox' },
          h('b', null, `경고 ${r.warnings.length}개 키는 내보내지 않았습니다`),
          h('ul', null, r.warnings.map((w) => h('li', null, `${w.hull} / ${w.block} / ${w.piece}: ${w.reason} — 가장 늦은 측정 ${w.maxAt}`))),
          kind === 'xlsx' ? h('p', { class: 'hint' }, '자세한 내용은 엑셀의 「Export 로그」 시트에 있습니다.') : null));
      expLog.replaceChildren(...parts);
      toast(`${r.stats.final}건 내보냄 (원본 ${r.stats.original}건)`, r.warnings.length ? 'warn' : 'ok');
    } finally { busy = false; }
  };
  /** 원본 로그 전체 (점검용, 이력 포함) */
  const expRaw = async () => {
    const rows = await buildRows(scope());
    if (!rows.length) return toast('내보낼 측정이 없습니다.', 'warn');
    download(toCSV(EXPORT_HEADERS, rows), `tilt-check_원본로그_${stamp()}.csv`);
    toast(`원본 ${rows.length}건 내보냄`, 'ok');
  };
  const restoreIn = h('input', { type: 'file', accept: 'application/json,.json' }) as HTMLInputElement;
  restoreIn.addEventListener('change', async () => {
    const f = restoreIn.files?.[0];
    if (!f) return;
    const mode = await ask('백업 복원',
      '「합치기」는 지금 기록과 설정을 그대로 두고 백업의 기록을 더합니다. 같은 호선·블록·PIECE는 하나로 합치고, 이미 있는 측정은 건너뜁니다. 「모두 바꾸기」는 지금 데이터를 지우고 백업으로 바꿉니다.', [
      { label: '합치기 (권장)', value: 'merge', kind: 'primary' }, { label: '모두 바꾸기', value: 'replace', kind: 'danger' }, { label: '취소', value: '' }]);
    if (!mode) return;
    try {
      const r = await restoreJSON(f, mode as any);
      invalidateSettings();
      await loadState();
      toast(mode === 'merge'
        ? `측정 ${r.measurements}건${r.photos ? `·사진 ${r.photos}장` : ''}을 가져왔습니다 (이미 있던 ${r.skipped}개 항목은 건너뜀).`
        : `${r.added}개 항목을 복원했습니다.`, 'ok');
      go('#/');
    } catch (e: any) { toast(String(e.message ?? e), 'err'); }
    restoreIn.value = '';
  });
  // 내보낸 엑셀·CSV에서 기록 되살리기 (§25)
  const importIn = h('input', { type: 'file', accept: '.xlsx,.csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/csv' }) as HTMLInputElement;
  importIn.addEventListener('change', async () => {
    const f = importIn.files?.[0];
    if (!f) return;
    try {
      const r = await importLogFile(f, f.name, standardPieceFields());
      await loadState();
      const bad = r.bad.length ? ` · 읽지 못한 행 ${r.bad.length}개 (${r.bad.slice(0, 3).map((b) => `${b.line}행 ${b.reason}`).join(', ')}${r.bad.length > 3 ? ' …' : ''})` : '';
      toast(r.measurements
        ? `측정 ${r.measurements}건을 되살렸습니다 (PIECE ${r.pieces}개 새로 만듦, 이미 있던 측정 ${r.skipped}건 건너뜀)${bad}`
        : `새로 넣을 측정이 없습니다 (이미 있음 ${r.skipped}건)${bad}`, r.measurements ? 'ok' : 'warn', 8000);
      if (r.measurements) go('#/records');
    } catch (e: any) { toast(String(e.message ?? e), 'err', 8000); }
    importIn.value = '';
  });
  const pend = await pendingCount();
  const syncBtn = h('button', { class: 'btn', onclick: async () => {
    if (!app.device) return;
    await save();
    const r = await runSync(app.device.id);
    if (r.error) toast(r.error, 'err', 5000); else toast(`보냄 ${r.pushed} · 받음 ${r.pulled}`, 'ok');
  } }, '지금 동기화');

  return tabScreen('settings', '설정', {},
    h('div', { class: 'card' }, h('h3', null, '측정자·기기'),
      field('측정자', insp), field('기기 이름', devName),
      field('장착 프로파일', prof, '프로파일을 바꾸면 그 프로파일의 보정값을 씁니다.'), field('프로파일 추가', profNew),
      h('label', { class: 'check' }, auto, h('span', null, '안정되면 자동 캡처')),
      h('label', { class: 'check' }, sound, h('span', null, '소리 알림')),
      h('label', { class: 'check' }, autoPk, h('span', null, '측정 후 자동 주머니 모드 (기준 측정 직후, 브라켓 합격 3초 뒤)')),
      field('PIECE 번호 앞부분', prefixEl, '대상 측정에서는 이 뒤에 프레임 번호를 넣고 위치(없음·상·중·하)를 고릅니다 (기본 FR).')),
    h('div', { class: 'card' }, h('h3', null, '회사 표준 정렬'),
      h('p', { class: 'hint' }, '새로 등록되는 모든 PIECE에 적용됩니다 (이미 측정한 PIECE는 그대로).'),
      h('div', { class: 'flabel' }, 'normal 부재에 밀착하는 휴대폰 변'), h('div', { class: 'segbar wrap' }, alignBtns),
      h('div', { class: 'flabel' }, '루트변 (외판 접촉 변)'), h('div', { class: 'segbar wrap' }, edgeBtns),
      stdPrev, stdText),
    h('div', { class: 'card' }, h('h3', null, '허용치'), h('div', { class: 'grid2f' }, numEls.filter((_, i) => BASIC.includes(nums[i][0])))),
    h('details', { class: 'card more' }, h('summary', null, '고급 측정 조건 (보통 바꿀 필요 없음)'), h('div', { class: 'grid2f' }, numEls.filter((_, i) => !BASIC.includes(nums[i][0])))),
    h('details', { class: 'card more' }, h('summary', null, '번호 형식 검사 (정규식)'), field('호선', rxEls[0]), field('블록', rxEls[1]), field('PIECE', rxEls[2])),
    h('div', { class: 'card' }, h('h3', null, '동기화'),
      field('서버 주소', url, '규격: docs/sync-api.yaml'), field('토큰', token),
      h('p', { class: 'muted' }, `대기 ${pend}건 · 마지막 동기화 ${s.lastSyncAt ? new Date(s.lastSyncAt).toLocaleString() : '없음'}`), syncBtn),
    h('button', { class: 'btn primary big', style: { marginBottom: '12px' }, onclick: save }, '설정 저장'),
    h('div', { class: 'card' }, h('h3', null, '내보내기'),
      h('p', { class: 'hint' }, '호선+블록+PIECE마다 현재 유효한 최종 측정 1건만 내보냅니다. 이전 측정은 측정 횟수·최초 측정 일시로만 남고, 원본 기록은 앱에 그대로 있습니다.'),
      h('div', { class: 'grid2f' }, scopeHull, scopeBlock, field('시작일', from), field('종료일', to)),
      h('label', { class: 'check' }, photoBox, h('span', null, '엑셀에 근거 사진 넣기 (해당 브라켓 행)')),
      h('details', { class: 'more-inline' }, h('summary', null, '추가 열 (옵션)'), h('div', { class: 'opt-cols' }, optBoxes)),
      h('div', { class: 'row gap' }, h('button', { class: 'btn primary', onclick: () => exp('xlsx') }, '엑셀(XLSX)'), h('button', { class: 'btn', onclick: () => exp('csv') }, 'CSV')),
      expLog,
      h('details', { class: 'more-inline' }, h('summary', null, '원본 로그 (전체 이력, 점검용)'),
        h('p', { class: 'hint' }, '측정 1건 = 1행, 이력을 모두 포함합니다.'),
        h('button', { class: 'btn small', onclick: expRaw }, '원본 로그 CSV'))),
    h('div', { class: 'card' }, h('h3', null, '백업·복원'),
      h('button', { class: 'btn', onclick: async () => { download(await backupJSON(), `tilt-check_backup_${stamp()}.json`); await saveSettings({ lastExportAt: Date.now() }); } }, '전체 백업 (JSON)'),
      field('백업 파일 복원', restoreIn),
      field('내보낸 엑셀·CSV에서 기록 되살리기', importIn, '이 앱에서 내보낸 엑셀(원본 로그·측정 결과)이나 CSV를 고르세요. 값만 되살아나며, 되살린 기준으로는 새 측정을 하지 않습니다. 같은 파일을 다시 넣어도 늘지 않습니다.')),
    h('div', { class: 'card' }, h('h3', null, '진단'), h('a', { class: 'btn', href: '#/diag' }, '진단 메뉴 열기')),
    h('div', { class: 'card danger-zone' }, h('h3', null, '데이터 초기화'),
      h('button', { class: 'btn danger', onclick: async () => {
        const v = await ask('모든 데이터 삭제', '이 기기의 모든 측정·PIECE·보정·설정을 지웁니다. 먼저 백업하세요.', [{ label: '삭제', value: 'y', kind: 'danger' }, { label: '취소', value: '' }]);
        if (v !== 'y') return;
        await clearAll();
        location.reload();
      } }, '모든 데이터 삭제')));
}

// ───────────── 진단 ─────────────
export function diagScreen(): HTMLElement {
  const body = h('div');
  const menu = () => body.replaceChildren(
    h('div', { class: 'card' }, h('h3', null, '반복성 진단'), h('p', null, '같은 면에서 휴대폰을 들었다 놓기를 반복해 판독값의 흩어짐을 봅니다. 돌출부 흔들림도 여기서 드러납니다.'), h('button', { class: 'btn primary', onclick: repeat }, '시작')),
    h('div', { class: 'card' }, h('h3', null, '현장 부호 검증 (1 mm 심)'), h('p', null, '평판에 1 mm 심을 끼워 앱의 수정 방향 안내가 맞는지 확인합니다. 설치 직후와 기기 교체 시 꼭 해 보세요.'), h('button', { class: 'btn primary', onclick: signCheck }, '시작')),
    h('div', { class: 'card' }, h('h3', null, '자이로 · 방향 이어받기'),
      h('p', null, '기준을 잰 뒤 대상까지 휴대폰이 돈 각도를 자이로로 이어받습니다. 실제 이동 경로로 한 바퀴 돌고 같은 자리에 다시 놓아 이 휴대폰의 누적 오차를 확인하세요.'),
      gyroSummary(),
      h('div', { class: 'row gap' },
        h('button', { class: 'btn primary', onclick: closure }, '되돌아오기 시험'),
        h('button', { class: 'btn', onclick: async () => { await saveSettings({ headingModel: { ...DEFAULT_HEADING_MODEL }, osModel: { ...DEFAULT_OS_MODEL } }); configureHeading(); toast('오차 모델을 기본값으로 되돌렸습니다.', 'ok'); menu(); } }, '오차 모델 기본값'))),
    h('div', { class: 'card' }, h('h3', null, '센서 정보'), sensorGate(() => sensorInfo())),
    h('div', { class: 'card' }, h('h3', null, '가상 센서 (교육·시연용)'),
      h('p', { class: 'muted' }, sensors.isSim ? '지금 가상 센서로 동작 중입니다. 측정 기록에 「시뮬레이터 측정」이 표시됩니다.' : '실제 센서로 동작 중입니다.'),
      h('button', { class: 'btn', onclick: () => { sensors.setSim(!sensors.isSim); location.href = location.pathname + '#/'; location.reload(); } }, sensors.isSim ? '실제 센서로 전환' : '가상 센서로 전환')));

  let cw: ReturnType<typeof captureWidget> | null = null;
  onLeave(() => cw?.destroy());

  const repeat = () => {
    const vals: V3[] = [];
    const list = h('ol', { class: 'reps' });
    const stat = h('p', { class: 'big-num small' }, '—');
    const run = () => {
      cw?.destroy();
      cw = captureWidget({ buttonLabel: '캡처', onCapture: (pt) => {
        vals.push(pt.uCorr);
        const d = angleBetweenDeg(vals[0], pt.uCorr);
        list.append(h('li', null, `첫 값 대비 ${fmt(d, 3)}°`));
        if (vals.length > 1) {
          const ds = vals.map((v) => angleBetweenDeg(vals[0], v));
          const mean = ds.reduce((a, b) => a + b, 0) / ds.length;
          const sd = Math.sqrt(ds.reduce((a, b) => a + (b - mean) ** 2, 0) / (ds.length - 1));
          stat.textContent = `${vals.length}회 · 표준편차 ${fmt(sd, 3)}° · 최대 ${fmt(Math.max(...ds), 3)}°`;
        }
        setTimeout(() => { holder.replaceChildren(h('p', null, '휴대폰을 들었다가 같은 자리·같은 방향으로 다시 놓으세요.'), (run(), cw!.el)); }, 1200);
      } });
    };
    const holder = h('div');
    run();
    holder.append(cw!.el);
    body.replaceChildren(sensorGate(() => h('div', { class: 'card' }, h('h3', null, '반복성 진단'), stat, holder, list, h('button', { class: 'btn', onclick: menu }, '끝내기')) as HTMLElement));
  };

  const signCheck = () => {
    const width = numInput(200, { min: 20 });
    const shim = numInput(1, { min: 0.1, step: 0.1 });
    let refU: V3 | null = null;
    const root = { edge: 'Y-' as const, lengthMm: 300, heightMm: 200, gammaDeg: 90, tolMarkMm: 99, tolGapMm: 99, labelPlus: '오른쪽', labelMinus: '왼쪽' };
    const step1 = () => {
      cw?.destroy();
      cw = captureWidget({ align: 'TOP', buttonLabel: '기준 캡처', onCapture: (pt) => { refU = deviceToPiece(pt.uCorr, 'TOP'); setTimeout(step2, 800); } });
      body.replaceChildren(h('div', { class: 'card' },
        h('h3', null, '1. 평판 위 기준 측정'),
        svg(rootPicto('Y-', { align: 'TOP', labelPlus: '오른쪽', labelMinus: '왼쪽', size: 200 })),
        h('p', null, '평판(지그판 등)을 바닥에 놓고, 그 위에 휴대폰을 화면 위로·윗변이 먼 쪽을 향하게 놓습니다. 그림의 파란 변(가까운 변)이 루트 역할, 위쪽 막대 방향이 먼 변입니다.'),
        field('평판 폭: 가까운 변 → 먼 변 (mm)', width), field('심 두께 (mm)', shim), cw.el));
    };
    const step2 = () => {
      void keepAwake(true);
      cw?.destroy();
      cw = captureWidget({ align: 'TOP', buttonLabel: '심 삽입 후 캡처', onCapture: (pt) => {
        const u = deviceToPiece(pt.uCorr, 'TOP');
        const H = numVal(width) ?? 200, t = numVal(shim) ?? 1;
        const e = evaluate({ uRef: refU!, uTgt: u, tolAngleDeg: 0.0001, sigmaThr: 0.26, root: { edge: root.edge, labelPlus: root.labelPlus, labelMinus: root.labelMinus } });
        const hs = e.steps.find((x) => x.kind === 'HINGE');
        const expDeg = Math.atan2(t, H) * 180 / Math.PI;
        const dirOk = e.cRootDeg < 0;
        const magOk = Math.abs(Math.abs(e.cRootDeg) - expDeg) <= Math.max(0.05, expDeg * 0.3);
        body.replaceChildren(h('div', { class: 'card' },
          h('h3', null, '결과'),
          h('p', null, '앱 안내: ', h('b', null, hs?.text ?? '(수정 없음)')),
          h('p', null, `기대: 「판 상단을 normal 부재 돌출 반대쪽으로 약 ${expDeg.toFixed(2)}°」 (심 ${t} mm / 폭 ${H} mm)`),
          h('div', { class: `verdict ${dirOk && magOk ? 'pass' : 'fail'}` }, h('div', { class: 'v-ico' }, dirOk && magOk ? '✔' : '✖'),
            h('div', { class: 'v-title' }, dirOk ? (magOk ? '방향·크기 일치' : '방향 일치, 크기 차이 — 평판 폭·심 두께 확인') : '방향 불일치 — 축 부호 설정 확인 필요')),
          h('button', { class: 'btn', onclick: menu }, '진단 메뉴로')));
      } });
      body.replaceChildren(h('div', { class: 'card' }, h('h3', null, '2. 먼 변 밑에 심 끼우기'), h('p', null, '휴대폰 위치는 그대로 두고, 평판의 먼 변(위쪽 막대 쪽) 밑에 심을 끼우세요.'), cw.el));
    };
    body.replaceChildren(sensorGate(() => { step1(); }));
  };

  function gyroSummary(): HTMLElement {
    const st = app.settings;
    const unit = Math.abs(st.gyroUnitScale - 1) < 1e-9 ? 'rad/s' : 'deg/s';
    const checked = st.gyroCheckedAt ? `${new Date(st.gyroCheckedAt).toLocaleDateString()} 보정 때 ${fmt(st.gyroCheckDeg ?? 0, 1)}°로 읽음` : '아직 확인 안 함 (보정 때 자동 확인)';
    const label = { OK: '정상', BAD: '이상 — 방향 이어받기 사용 안 함', UNCHECKED: '미확인', NONE: '없음' }[st.gyroStatus];
    const osLabel = { OK: '정상', BAD: '이상 — 앱 계산으로 대신함', UNCHECKED: '미확인', NONE: '없음' }[st.osStatus];
    return h('table', { class: 'kv' },
      h('tr', null, h('th', null, '휴대폰 자세 센서'), h('td', { class: st.osStatus === 'BAD' ? 'err-text' : '' }, `${sensors.running ? (sensors.heading.os.active ? '사용 중 · ' : '값 없음 · ') : ''}${osLabel}${st.osCheckDeg !== undefined ? ` (180° → ${fmt(st.osCheckDeg, 1)}°)` : ''}`)),
      h('tr', null, h('th', null, '앱 계산'), h('td', { class: st.gyroStatus === 'BAD' ? 'err-text' : '' }, label)),
      h('tr', null, h('th', null, '확인'), h('td', null, checked)),
      h('tr', null, h('th', null, '단위·부호'), h('td', null, `${unit} · ${st.gyroSign > 0 ? '정방향' : '반전'}${st.gyroUnitLocked ? '' : ' (자동 판별 중)'}`)),
      h('tr', null, h('th', null, '예상 오차 배율'), h('td', null, `자세 센서 ×${fmt(st.osModel.factor, 1)} · 앱 계산 ×${fmt(st.headingModel.factor, 1)}`)));
  }

  /** 되돌아오기 시험: 같은 자리에 다시 놓았을 때 자이로 방위가 얼마나 어긋나는지 */
  const closure = () => {
    let a: HeadingSnap | undefined;
    const live = h('pre', { class: 'mono' }, '');
    const liveT = setInterval(() => {
      const hd = sensors.heading;
      const sn = hd.snapshot();
      const d = a && a.chain === sn.chain ? wrap180(sn.yawDeg - a.yawDeg) : NaN;
      live.textContent = `추적 ${sn.chain ? '중' : '끊김'} · ${hd.still ? '정지' : '움직임'}${isNaN(d) ? '' : ` · 처음 대비 방위 ${fmt(d, 1)}°`}\n경과 ${a ? fmt((sn.t - a.t) / 60000, 1) : '0'}분 · 누적 회전 ${a ? fmt(Math.abs(sn.turnDeg - a.turnDeg), 0) : '0'}°`;
    }, 500);
    onLeave(() => { clearInterval(liveT); void keepAwake(false); });
    const step1 = () => {
      cw?.destroy();
      cw = captureWidget({ buttonLabel: '출발 위치 캡처', onCapture: (pt) => { a = pt.heading; setTimeout(step2, 800); } });
      body.replaceChildren(sensorGate(() => h('div', { class: 'card' },
        h('h3', null, '1. 출발 위치'),
        h('p', null, '평평한 곳에 휴대폰을 놓고 둘레를 분필로 표시하세요. 휴대폰 한 변을 부재 모서리에 붙이면 더 정확합니다.'),
        cw!.el) as HTMLElement));
    };
    const step2 = () => {
      cw?.destroy();
      cw = captureWidget({ buttonLabel: '돌아와서 캡처', autoCapture: false, onCapture: (pt) => setTimeout(() => result(pt.heading), 500) });
      body.replaceChildren(h('div', { class: 'card' },
        h('h3', null, '2. 실제 이동 경로로 다녀오기'),
        h('p', null, '평소처럼 대상까지 가는 길(사다리 포함)을 다녀오세요. 주머니에 넣어도 됩니다. 화면은 끄지 마세요.'),
        h('p', null, '돌아와서 처음 표시한 자리에 ', h('b', null, '같은 방향'), '으로 놓고 캡처를 누르세요.'),
        live, pocketButton(), cw.el));
    };
    const result = async (b?: HeadingSnap) => {
      cw?.destroy();
      const st = app.settings;
      const hd = headingDelta(a, b, st.headingModel, st.osModel);
      if (!a || !b || !hd.known) {
        body.replaceChildren(h('div', { class: 'card' }, h('h3', null, '결과'),
          h('div', { class: 'warnbox' }, h('b', null, '도중에 방향 추적이 끊겼습니다'), h('p', null, '화면이 꺼졌거나 앱을 벗어났습니다. 화면을 켠 채로 다시 시험하세요.')),
          h('button', { class: 'btn', onclick: menu }, '진단 메뉴로')));
        return;
      }
      const isOs = hd.src === 'os';
      const m = isOs ? st.osModel : st.headingModel;
      const err = Math.abs(hd.dPsiDeg);
      const mins = (b.t - a.t) / 60000;
      const rawPart = Math.max(1e-3, (hd.uncDeg - m.baseDeg) / m.factor);
      const need = (2 * err) / rawPart; // 실제 어긋남의 2배를 예상 오차로
      const newFactor = Math.min(5, Math.max(1, need)); // 시험 한 번으로 기본보다 낙관적으로 낮추지 않는다
      // 이 어긋남이면 판정 오차가 허용치의 절반을 넘지 않는 블록 기울기
      let maxA = 90;
      while (maxA > 0 && headingErrorBoundDeg(maxA, err) > st.tolAngleDeg / 2) maxA--;
      const short = mins < 1; // 몇 초짜리 시험으로 쓸 수 있다고 말하지 않는다
      const v = short ? 'undet' : maxA >= 65 ? 'pass' : maxA >= 15 ? 'undet' : 'fail';
      body.replaceChildren(h('div', { class: 'card' }, h('h3', null, '결과'),
        h('div', { class: `verdict ${v}` }, h('div', { class: 'v-ico' }, v === 'pass' ? '✔' : v === 'undet' ? '!' : '✖'),
          h('div', null, h('div', { class: 'v-title' }, short ? '시험이 짧습니다' : maxA >= 88 ? '모든 자세에서 사용 가능' : `기울기 ${maxA}°까지 사용 가능`),
            h('div', { class: 'v-sub' }, short ? '1분 넘게, 실제로 브라켓까지 다녀오는 길로 다시 하세요.' : v === 'pass' ? '가파른 블록도 잴 수 있는 수준입니다.' : '이보다 가파른 블록은 이 휴대폰으로 판정하지 마세요.'))),
        h('table', { class: 'kv' },
          h('tr', null, h('th', null, '방향 어긋남'), h('td', null, h('b', null, `${fmt(err, 2)}°`), ' (놓은 오차 포함)')),
          h('tr', null, h('th', null, '앱이 예상한 오차'), h('td', null, `±${fmt(hd.uncDeg, 2)}°`)),
          h('tr', null, h('th', null, '경과'), h('td', null, `${fmt(mins, 1)}분`)),
          h('tr', null, h('th', null, '방법'), h('td', null, isOs ? '휴대폰 자세 센서' : '앱 계산')),
          h('tr', null, h('th', null, '블록 기울기별 판정 오차'), h('td', null, [15, 30, 45, 65].map((al) => `${al}°→±${fmt(headingErrorBoundDeg(al, err), 1)}°`).join(' · ')))),
        need > 5 && !short
          ? h('div', { class: 'warnbox strong' }, h('b', null, '맞추기로 해결되지 않습니다'), h('p', null, '어긋남이 앱이 잡을 수 있는 범위보다 큽니다. 휴대폰 변을 모서리에 붙여 정확히 같은 자리에 놓고 다시 시험하세요. 그래도 같으면 다른 휴대폰을 쓰세요.'))
          : newFactor > m.factor + 0.01 ? h('p', { class: 'muted' }, `이 결과로 맞추면 예상 오차를 ×${fmt(m.factor, 1)}에서 ×${fmt(newFactor, 1)}로 넓혀 잡습니다.`) : null,
        h('div', { class: 'row gap' },
          !short && need <= 5 && newFactor > m.factor + 0.01 ? h('button', { class: 'btn primary', onclick: async () => { await saveSettings(isOs ? { osModel: { ...m, factor: newFactor } } : { headingModel: { ...m, factor: newFactor } }); configureHeading(); toast('이 휴대폰에 맞췄습니다.', 'ok'); menu(); } }, '이 휴대폰에 맞추기') : null,
          h('button', { class: 'btn', onclick: step1 }, '다시 시험'),
          h('button', { class: 'btn', onclick: menu }, '진단 메뉴로'))));
    };
    step1();
  };

  const sensorInfo = (): HTMLElement => {
    const out = h('pre', { class: 'mono' }, '…');
    let n = 0, t0 = performance.now();
    const unsub = sensors.subscribe((a) => {
      n++;
      const t = performance.now();
      if (t - t0 > 500) {
        out.textContent = `소스: ${sensors.isSim ? '시뮬레이터' : 'DeviceMotion'}\n샘플률: ${(n / ((t - t0) / 1000)).toFixed(0)} Hz\n축 부호: ${sensors.axisSign}\ng0: ${app.device?.g0.toFixed(3) ?? '-'}\nax ${a[0].toFixed(3)}  ay ${a[1].toFixed(3)}  az ${a[2].toFixed(3)}\n보정: ${app.cal ? `ox ${app.cal.ox.toFixed(3)}°, oy ${app.cal.oy.toFixed(3)}°` : '없음'}\n루트 좌표 검사: r(Y-)=${rootFrame('Y-').r.map((x) => x.toFixed(0)).join(',')}\n자이로: ${sensors.lastGyro ? sensors.lastGyro.map((x) => x.toFixed(2)).join('  ') : '없음'} · 바이어스 ${sensors.heading.bias.map((x) => (x * 57.2958).toFixed(3)).join(' ')}°/s · ${sensors.heading.still ? '정지' : '움직임'} · 끊김 ${sensors.heading.breaks}회${sensors.heading.breakReason ? ` (마지막: ${BREAK_REASON_LABEL[sensors.heading.breakReason]})` : ''}`;
        n = 0; t0 = t;
      }
    });
    onLeave(unsub);
    return out;
  };

  menu();
  return screen('진단', '#/', body);
}
