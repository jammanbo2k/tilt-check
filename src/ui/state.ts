// 앱 전역 상태: 기기, 설정, 현재 보정
import { Device, Calibration, Settings } from '../db/types';
import { getDevice, getSettings, latestCalibration, saveSettings } from '../db/repo';
import { sensors } from '../sensor/hub';

export const app: { device: Device | null; settings: Settings; cal: Calibration | null } = {
  device: null,
  settings: null as any,
  cal: null,
};

/** 자이로 방향 추적기에 저장된 설정 적용 (§16) */
export function configureHeading() {
  const s = app.settings;
  const hd = sensors.heading;
  hd.model = { ...s.headingModel };
  hd.setUnit({ scale: s.gyroUnitScale, sign: s.gyroSign }, s.gyroUnitLocked);
  if (s.gyroStatus === 'OK' || s.gyroStatus === 'BAD' || s.gyroStatus === 'UNCHECKED') hd.status = s.gyroStatus;
  hd.os.model = { ...s.osModel };
  hd.os.status = s.osStatus;
  hd.onUnitDetected = (g) => {
    if (g.scale !== app.settings.gyroUnitScale || g.sign !== app.settings.gyroSign || !app.settings.gyroUnitLocked)
      void saveSettings({ gyroUnitScale: g.scale, gyroSign: g.sign, gyroUnitLocked: true });
  };
}

export async function loadState() {
  app.settings = await getSettings();
  configureHeading();
  app.device = (await getDevice()) ?? null;
  if (app.device) {
    sensors.g0 = app.device.g0;
    sensors.setAxisSign(app.device.axisSign);
    app.cal = (await latestCalibration(app.device.id, app.settings.mountProfile)) ?? null;
  } else app.cal = null;
}

/** 방향을 이어받을 수 있다고 확인됐는지 (보정 때 180° 돌림). 운영체제 자세나 앱 적분 중 하나면 된다 */
export const headingVerified = () => app.settings.osStatus === 'OK' || app.settings.gyroStatus === 'OK';

export function calStatus(): { state: 'ok' | 'expired' | 'missing'; ageH: number } {
  if (!app.cal) return { state: 'missing', ageH: Infinity };
  const ageH = (Date.now() - app.cal.createdAt) / 3.6e6;
  const sameDay = new Date(app.cal.createdAt).toDateString() === new Date().toDateString();
  if (ageH > app.settings.calValidityHours || !sameDay) return { state: 'expired', ageH };
  return { state: 'ok', ageH };
}

export function ageText(ms: number): string {
  const m = Math.floor(ms / 60000);
  if (m < 1) return '방금';
  if (m < 60) return `${m}분 전`;
  const hh = Math.floor(m / 60);
  if (hh < 24) return `${hh}시간 ${m % 60}분 전`;
  return `${Math.floor(hh / 24)}일 전`;
}
