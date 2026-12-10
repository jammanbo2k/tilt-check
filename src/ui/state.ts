// 앱 전역 상태: 기기, 설정, 현재 보정
import { Device, Calibration, Settings } from '../db/types';
import { getDevice, getSettings, latestCalibration } from '../db/repo';
import { sensors } from '../sensor/hub';

export const app: { device: Device | null; settings: Settings; cal: Calibration | null } = {
  device: null,
  settings: null as any,
  cal: null,
};

export async function loadState() {
  app.settings = await getSettings();
  app.device = (await getDevice()) ?? null;
  if (app.device) {
    sensors.axisSign = app.device.axisSign;
    app.cal = (await latestCalibration(app.device.id, app.settings.mountProfile)) ?? null;
  } else app.cal = null;
}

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
