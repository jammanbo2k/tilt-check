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
import { runSync } from './sync/sync';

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
  if (sensors.isSim) mountSimPanel();
  startRouter();
  if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
    navigator.serviceWorker.register('./sw.js').catch((e) => console.warn('SW 등록 실패', e));
  }
  const trySync = () => { if (app.device && app.settings.syncUrl) runSync(app.device.id).catch(() => {}); };
  window.addEventListener('online', trySync);
  trySync();
}

main().catch((e) => {
  document.getElementById('app')!.textContent = '앱을 시작할 수 없습니다: ' + (e?.message ?? e);
});
