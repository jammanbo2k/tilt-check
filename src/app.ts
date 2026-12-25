// TILT CHECK 진입점
import { route, startRouter } from './ui/router';
import { loadState, app } from './ui/state';
import { homeScreen, setupScreen } from './ui/screens/home';
import { calibrateScreen } from './ui/screens/calibrate';
import { blockScreen, refEntry, targetEntry, pieceFormScreen, pieceDetailScreen } from './ui/screens/piece';
import { measureScreen, liveScreen } from './ui/screens/measure';
import { resultScreen } from './ui/screens/result';
import { recordsScreen } from './ui/screens/records';
import { settingsScreen, diagScreen } from './ui/screens/settings';
import { mountSimPanel } from './ui/simPanel';
import { guideScreen } from './ui/screens/guide';
import { sensors } from './sensor/hub';
import { requestPersistence } from './db/repo';
import { runSync, autoConfigSync } from './sync/sync';
import { getSettings } from './db/repo';
import { recheckOldResults } from './ui/recheck';

route('/', homeScreen);
route('/setup', setupScreen);
route('/calibrate', calibrateScreen);
route('/block', blockScreen);
route('/ref', refEntry);
route('/target', targetEntry);
route('/piece/:id/edit', pieceFormScreen);
route('/piece/:id', pieceDetailScreen);
route('/measure/:id', measureScreen);
route('/live/:id', liveScreen);
route('/result/:id', resultScreen);
route('/records', recordsScreen);
route('/settings', settingsScreen);
route('/diag', diagScreen);
route('/guide', guideScreen);

async function main() {
  await loadState();
  requestPersistence();
  await recheckOldResults().catch((e) => console.warn('이전 합격 확인 실패', e));
  if (sensors.isSim) mountSimPanel();
  startRouter();
  if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
    navigator.serviceWorker.register('./sw.js').catch((e) => console.warn('SW 등록 실패', e));
  }
  // 사내 서버에서 열리면 동기화 주소를 자동으로 같은 주소로 (§21). github.io 등에서는 아무것도 안 함
  if (await autoConfigSync()) app.settings = await getSettings();
  const trySync = () => {
    if (app.device && app.settings.syncUrl && navigator.onLine) runSync(app.device.id).catch(() => {});
  };
  let soon = 0;
  const syncSoon = () => { clearTimeout(soon); soon = window.setTimeout(trySync, 4000); };
  window.addEventListener('online', trySync);
  window.addEventListener('tc-outbox', syncSoon); // 측정·PIECE 저장 직후 (몇 초 모아서)
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') syncSoon(); });
  setInterval(() => { if (document.visibilityState === 'visible') trySync(); }, 120_000);
  trySync();
}

main().catch((e) => {
  document.getElementById('app')!.textContent = '앱을 시작할 수 없습니다: ' + (e?.message ?? e);
});
