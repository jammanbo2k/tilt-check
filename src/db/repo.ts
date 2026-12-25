// 저장소: 마스터·측정·보정·설정 + 동기화 outbox 적재
import { pieceKey } from './pieceName';
import { put, get, getAll, byIndex, oneByIndex, uuid } from './idb';
import {
  Hull, Block, Piece, Device, Calibration, Measurement, Attachment, OutboxItem, Settings,
  DEFAULT_SETTINGS, EntityName,
} from './types';

export const normNo = (s: string) => s.trim().toUpperCase().replace(/\s+/g, ' ');
/** PIECE 번호: 대소문자는 입력한 그대로 ('Fr.45'), 공백만 정리 (v1.10) */
export const normPieceNo = (s: string) => s.trim().replace(/\s+/g, ' ');

// ── 설정 ──
let settingsCache: Settings | null = null;
export async function getSettings(): Promise<Settings> {
  if (settingsCache) return settingsCache;
  const row = await get<{ key: string; value: Settings }>('kv', 'settings');
  settingsCache = { ...DEFAULT_SETTINGS, ...(row?.value ?? {}) };
  // v1.2 이전 저장값 이전: 브라켓 형상 확정으로 표준 루트변을 '부재 너머 변'으로
  if (row && (row.value.settingsVersion ?? 1) < 2) {
    settingsCache.standardRootEdge = 'Y+';
    settingsCache.settingsVersion = 2;
    await put('kv', { key: 'settings', value: { ...settingsCache } });
  }
  // v1.4: 자이로 방위 모델 (새 키는 기본값으로 채워짐)
  settingsCache.headingModel = { ...DEFAULT_SETTINGS.headingModel, ...(settingsCache.headingModel ?? {}) };
  if (row && (row.value.settingsVersion ?? 1) < 3) {
    settingsCache.settingsVersion = 3;
    await put('kv', { key: 'settings', value: { ...settingsCache } });
  }
  // v1.6: 안정 유지 시간을 모든 휴대폰에서 700 ms로
  if (row && (row.value.settingsVersion ?? 1) < 4) {
    settingsCache.holdMs = 700;
    settingsCache.settingsVersion = 4;
    await put('kv', { key: 'settings', value: { ...settingsCache } });
  }
  // v1.6.1: 자이로 축을 잘못 읽던 때 자동 판별·저장된 단위·부호·상태를 버리고 다시 확인
  // v1.8: 판정 허용 3°, 흔들림 1°, 평균 오차 0.05° — 모든 휴대폰
  if (row && (row.value.settingsVersion ?? 1) < 6) {
    Object.assign(settingsCache, { tolAngleDeg: 3, motionThrDeg: 1, semThrDeg: 0.05 });
  }
  if (row && (row.value.settingsVersion ?? 1) < 5) {
    Object.assign(settingsCache, { gyroUnitScale: Math.PI / 180, gyroSign: 1, gyroUnitLocked: false, gyroStatus: 'UNCHECKED', gyroCheckDeg: undefined, gyroCheckedAt: 0, settingsVersion: 5 });
    await put('kv', { key: 'settings', value: { ...settingsCache } });
  }
  if (row && (row.value.settingsVersion ?? 1) < 6) {
    settingsCache.settingsVersion = 6;
    await put('kv', { key: 'settings', value: { ...settingsCache } });
  }
  // v1.10: 회사 표준(왼쪽 변 → normal 부재, 루트 오른쪽 변)을 기본값으로. 예전 기본값(윗변·Y+) 그대로인 휴대폰만 바꾼다
  if (row && (row.value.settingsVersion ?? 1) < 7) {
    if (settingsCache.standardAlign === 'TOP' && settingsCache.standardRootEdge === 'Y+') {
      settingsCache.standardAlign = 'LEFT';
      settingsCache.standardRootEdge = 'X+';
    }
    settingsCache.settingsVersion = 7;
    await put('kv', { key: 'settings', value: { ...settingsCache } });
  }
  // v1.11: 드리프트 기준 1°, 운영체제 자세 모델
  settingsCache.osModel = { ...DEFAULT_SETTINGS.osModel, ...(settingsCache.osModel ?? {}) };
  if (row && (row.value.settingsVersion ?? 1) < 8) {
    if (settingsCache.driftThrDeg === 0.05) settingsCache.driftThrDeg = 1;
    // v1.12: 예전 기본값 그대로인 휴대폰만 (보정 7일, 백업 하루 한 번)
    if (settingsCache.calValidityHours === 8) settingsCache.calValidityHours = 168;
    if (settingsCache.backupRemindDays === 7) settingsCache.backupRemindDays = 1;
    settingsCache.settingsVersion = 8;
    await put('kv', { key: 'settings', value: { ...settingsCache } });
  }
  return settingsCache;
}
/** 백업 복원 후 캐시 무효화 */
export function invalidateSettings() { settingsCache = null; }
export async function saveSettings(patch: Partial<Settings>): Promise<Settings> {
  // 같은 객체를 갱신해 app.settings 참조가 항상 최신값을 보게 한다
  const s = Object.assign(await getSettings(), patch);
  await put('kv', { key: 'settings', value: { ...s } });
  return s;
}

// ── outbox ──
/** 동기화 대기열에 넣기 (백업 합치기로 가져온 기록도 사내 DB로 올라가게) */
export const queueForSync = (entity: EntityName, entityId: string, payload: any, updatedAt: number) => enqueue(entity, entityId, payload, updatedAt);
async function enqueue(entity: EntityName, entityId: string, payload: any, updatedAt: number) {
  const item: OutboxItem = {
    id: uuid(), entity, entityId, op: 'upsert', payload, updatedAt, attempts: 0, createdAt: Date.now(),
  };
  await put('outbox', item);
  // 앱이 몇 초 뒤 동기화하도록 알림 (테스트 환경 등 window가 없으면 무시)
  try { (globalThis as any).dispatchEvent?.(new Event('tc-outbox')); } catch { /* 무시 */ }
}

// ── 기기 ──
export async function getDevice(): Promise<Device | undefined> {
  const row = await get<{ key: string; value: string }>('kv', 'deviceId');
  if (!row) return undefined;
  return get<Device>('devices', row.value);
}
export async function saveDevice(d: Device) {
  await put('devices', d);
  await put('kv', { key: 'deviceId', value: d.id });
  await enqueue('device', d.id, d, Date.now());
}
export async function newDevice(partial: Partial<Device>): Promise<Device> {
  const d: Device = {
    id: uuid(), label: partial.label ?? '내 휴대폰', axisSign: partial.axisSign ?? 1, g0: partial.g0 ?? 9.80665,
    userAgent: navigator.userAgent, createdAt: Date.now(),
  };
  await saveDevice(d);
  return d;
}

// ── 보정 ──
export async function saveCalibration(c: Omit<Calibration, 'id' | 'createdAt'>): Promise<Calibration> {
  const cal: Calibration = { ...c, id: uuid(), createdAt: Date.now() };
  await put('calibrations', cal);
  await enqueue('calibration', cal.id, cal, cal.createdAt);
  return cal;
}
export async function latestCalibration(deviceId: string, profile: string): Promise<Calibration | undefined> {
  const all = await byIndex<Calibration>('calibrations', 'deviceId', deviceId);
  return all.filter((c) => c.mountProfile === profile).sort((a, b) => b.createdAt - a.createdAt)[0];
}
export async function getCalibration(id: string) {
  return get<Calibration>('calibrations', id);
}

// ── 호선/블록/PIECE ──
export async function findOrCreateHull(hullNo: string): Promise<Hull> {
  const no = normNo(hullNo);
  const ex = await oneByIndex<Hull>('hulls', 'hullNo', no);
  if (ex) return ex;
  const h: Hull = { id: uuid(), hullNo: no, createdAt: Date.now(), updatedAt: Date.now() };
  await put('hulls', h);
  await enqueue('hull', h.id, h, h.updatedAt);
  return h;
}
export async function findOrCreateBlock(hullId: string, blockNo: string): Promise<Block> {
  const no = normNo(blockNo);
  const ex = await oneByIndex<Block>('blocks', 'hullBlock', [hullId, no]);
  if (ex) return ex;
  const b: Block = { id: uuid(), hullId, blockNo: no, createdAt: Date.now(), updatedAt: Date.now() };
  await put('blocks', b);
  await enqueue('block', b.id, b, b.updatedAt);
  return b;
}
export async function findPiece(blockId: string, pieceNo: string): Promise<Piece | undefined> {
  const exact = await oneByIndex<Piece>('pieces', 'blockPiece', [blockId, normPieceNo(pieceNo)]);
  if (exact) return exact;
  // 표기만 다른 같은 브라켓 (예전 대문자 저장 'FR108하', 'Fr.108하' 등). 위치(상·중·하)는 구분한다
  const k = pieceKey(pieceNo);
  return (await byIndex<Piece>('pieces', 'blockId', blockId)).find((p) => pieceKey(p.pieceNo) === k);
}
export async function savePiece(p: Piece): Promise<Piece> {
  p.pieceNo = normPieceNo(p.pieceNo);
  const dup = await findPiece(p.blockId, p.pieceNo);
  if (dup && dup.id !== p.id) throw new Error('같은 호선·블록에 이미 등록된 PIECE 번호입니다.');
  p.updatedAt = Date.now();
  await put('pieces', p);
  await enqueue('piece', p.id, p, p.updatedAt);
  return p;
}
export const getPiece = (id: string) => get<Piece>('pieces', id);
export const getBlock = (id: string) => get<Block>('blocks', id);
export const getHull = (id: string) => get<Hull>('hulls', id);
export const listHulls = () => getAll<Hull>('hulls');
export const listBlocks = (hullId: string) => byIndex<Block>('blocks', 'hullId', hullId);
export const listPieces = (blockId: string) => byIndex<Piece>('pieces', 'blockId', blockId);
export const listAllPieces = () => getAll<Piece>('pieces');
export const listTargetsOf = (refPieceId: string) => byIndex<Piece>('pieces', 'refPieceId', refPieceId);
export async function listReferencePieces(): Promise<Piece[]> {
  return byIndex<Piece>('pieces', 'role', 'REFERENCE');
}

export interface PiecePath { hull: Hull; block: Block; piece: Piece }
export async function piecePath(p: Piece): Promise<PiecePath> {
  const block = (await getBlock(p.blockId))!;
  const hull = (await getHull(block.hullId))!;
  return { hull, block, piece: p };
}
export const pathLabel = (pp: PiecePath) => `${pp.hull.hullNo} / ${pp.block.blockNo} / ${pp.piece.pieceNo}`;

// ── 측정 (append-only) ──
export async function addMeasurement(m: Omit<Measurement, 'id' | 'createdAt' | 'syncState'>): Promise<Measurement> {
  const meas: Measurement = { ...m, id: uuid(), createdAt: Date.now(), syncState: 'PENDING' };
  await put('measurements', meas);
  await enqueue('measurement', meas.id, meas, meas.createdAt);
  return meas;
}
export const getMeasurement = (id: string) => get<Measurement>('measurements', id);
/** 측정 결과만 바꿔 저장 (타입 선택 후 mm 안내로 다시 계산할 때) */
export async function updateMeasurementResult(id: string, result: Measurement['result']): Promise<Measurement | undefined> {
  const m = await getMeasurement(id);
  if (!m) return undefined;
  m.result = result;
  m.syncState = 'PENDING';
  await put('measurements', m);
  await enqueue('measurement', m.id, m, Date.now());
  return m;
}
export async function measurementsOf(pieceId: string): Promise<Measurement[]> {
  const all = await byIndex<Measurement>('measurements', 'pieceId', pieceId);
  return all.sort((a, b) => a.createdAt - b.createdAt);
}
export const listAllMeasurements = () => getAll<Measurement>('measurements');

/** 대상 PIECE와 그 측정을 다른 블록으로. 그 블록에 같은 PIECE가 있으면 측정만 합친다. 판정은 그대로 (§26) */
export async function movePieceToBlock(p: Piece, blockId: string): Promise<string> {
  const ref = (await listPieces(blockId)).find((x) => x.role === 'REFERENCE');
  const same = await findPiece(blockId, p.pieceNo);
  if (!same) {
    const np = await savePiece({ ...p, blockId, refPieceId: ref?.id });
    return np.id;
  }
  for (const m of await measurementsOf(p.id)) {
    const nm: Measurement = { ...m, pieceId: same.id, syncState: 'PENDING' };
    await put('measurements', nm);
    await enqueue('measurement', nm.id, nm, Date.now());
  }
  return same.id;
}

/** 예전 계산의 합격을 다시 확인해야 한다는 표시 (결과는 바꾸지 않음, §26) */
export async function markRecheck(id: string, recheck: NonNullable<Measurement['recheck']>): Promise<void> {
  const m = await getMeasurement(id);
  if (!m || m.recheck) return;
  m.recheck = recheck;
  if (!m.qualityFlags.includes('RECHECK')) m.qualityFlags = [...m.qualityFlags, 'RECHECK'];
  m.syncState = 'PENDING';
  await put('measurements', m);
  await enqueue('measurement', m.id, m, Date.now());
}

/** 가장 최근의 기준 측정 (REF / REF_RECHECK) */
export async function latestRef(refPieceId: string): Promise<Measurement | undefined> {
  const ms = await measurementsOf(refPieceId);
  // 엑셀·CSV에서 되살린 기준은 원자료가 없어 새 측정의 기준으로 쓰지 않는다
  return ms.filter((m) => (m.kind === 'REF' || m.kind === 'REF_RECHECK') && !m.imported).pop();
}
export async function setMeasurementSyncState(id: string, state: Measurement['syncState']) {
  const m = await getMeasurement(id);
  if (m) {
    m.syncState = state;
    await put('measurements', m);
  }
}

// ── 첨부 ──
export async function addAttachment(measurementId: string, blob: Blob): Promise<Attachment> {
  const a: Attachment = { id: uuid(), measurementId, blob, mime: blob.type || 'image/jpeg', createdAt: Date.now(), syncState: 'PENDING' };
  await put('attachments', a);
  await enqueue('attachment', a.id, { id: a.id, measurementId, mime: a.mime, createdAt: a.createdAt }, a.createdAt);
  return a;
}
export const attachmentsOf = (measurementId: string) => byIndex<Attachment>('attachments', 'measurementId', measurementId);

// ── 저장소 보존 요청 ──
export async function requestPersistence(): Promise<boolean> {
  try {
    if (navigator.storage?.persist) return await navigator.storage.persist();
  } catch { /* noop */ }
  return false;
}
