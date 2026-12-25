// 「결과가 이상해요」: 문의에 필요한 측정 정보를 한 번에 복사·공유 (§26). 이름·사진은 넣지 않는다
import { h, toast, fmt } from './dom';
import { app } from './state';
import { sensors } from '../sensor/hub';
import { BREAK_REASON_LABEL } from '../sensor/heading';
import { CODE_LABEL, KIND_LABEL, QUALITY_FLAG_LABEL, type Measurement, type Piece } from '../db/types';

export const APP_VERSION = '1.12.0';

export function reportText(m: Measurement, p: Piece, path: string): string {
  const r = m.result;
  const s = app.settings;
  const H = sensors.heading;
  return [
    `[TILT CHECK ${APP_VERSION}] 측정 문의`,
    `위치: ${path}`,
    `측정: ${KIND_LABEL[m.kind]} ${new Date(m.createdAt).toLocaleString('ko-KR')} (${m.id})`,
    r ? `결과: ${r.codes.map((c) => CODE_LABEL[c] ?? c).join(', ')} · θ ${fmt(r.thetaDeg, 2)}° ±${fmt(r.errBoundDeg, 2)}° / 허용 ${r.tolAngleDeg}°` : '',
    r ? `기울기: 기준 ${fmt(r.alphaRefDeg, 1)}° 대상 ${fmt(r.alphaTgtDeg, 1)}° · 수정각 ${fmt(r.cRootDeg, 2)}° / ${fmt(r.cTwistDeg, 2)}°` : `기울기: ${fmt(m.alphaDeg, 1)}°`,
    r?.heading ? `방향: ${r.heading.known ? `${fmt(r.heading.dPsiDeg, 1)}° ±${fmt(r.heading.uncDeg, 1)}° (${r.heading.src === 'os' ? '운영체제' : '앱'})${r.heading.mismatch ? ' 두 값 다름' : ''}` : `끊김 (${r.heading.reason ?? ''})`}` : '',
    `플래그: ${m.qualityFlags.map((f) => QUALITY_FLAG_LABEL[f] ?? f).join(', ') || '없음'}`,
    `방향 확인: 운영체제 ${s.osStatus}${s.osCheckDeg !== undefined ? ` ${fmt(s.osCheckDeg, 1)}°` : ''} · 앱 ${s.gyroStatus}${s.gyroCheckDeg !== undefined ? ` ${fmt(s.gyroCheckDeg, 1)}°` : ''} · 배율 ×${fmt(s.osModel.factor, 1)}/×${fmt(s.headingModel.factor, 1)}`,
    `추적 끊김: ${H.breaks}회${H.breakReason ? ` (${BREAK_REASON_LABEL[H.breakReason]})` : ''} · 케이스 ${m.mountProfile} · PIECE 타입 ${p.bracketType ?? '-'}`,
    `기기: ${navigator.userAgent}`,
  ].filter(Boolean).join('\n');
}

/** 「자세히」 안의 문의 버튼 */
export function reportBlock(m: Measurement, p: Piece, path: string): HTMLElement {
  return h('button', { class: 'btn report-btn', onclick: async () => {
    const text = reportText(m, p, path);
    try {
      if (navigator.share) { await navigator.share({ title: 'TILT CHECK 측정 문의', text }); return; }
      await navigator.clipboard.writeText(text);
      toast('복사했습니다. 메신저에 붙여 넣으세요.', 'ok');
    } catch (e: any) { if (e?.name !== 'AbortError') toast('화면을 캡처해 담당자에게 보내세요.', 'warn'); }
  } }, '결과가 이상해요 · 담당자에게 보내기');
}
