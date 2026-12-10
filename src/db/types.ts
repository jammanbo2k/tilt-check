import type { V3 } from '../math/vec';
import type { AlignCode } from '../math/frames';
import type { RootInfo, ResultCode, GuideStep } from '../math/compare';

export interface Hull { id: string; hullNo: string; createdAt: number; updatedAt: number }
export interface Block { id: string; hullId: string; blockNo: string; createdAt: number; updatedAt: number }

export type PieceRole = 'REFERENCE' | 'TARGET';

export interface Piece {
  id: string;
  blockId: string;
  pieceNo: string;
  role: PieceRole;
  refPieceId?: string; // TARGET → 기준 PIECE (1:N)
  alignCode: AlignCode;
  normalMemberLengthMm: number; // L
  toleranceAngleDeg?: number;
  toleranceTipMm?: number;
  axesConfirmed: boolean; // 기준과 X/Y 방향 일치 확인 (TARGET)
  root?: RootInfo; // TARGET: 루트선 정보 (§1.5)
  note?: string;
  createdAt: number;
  updatedAt: number;
}

export interface Device {
  id: string;
  label: string;
  axisSign: 1 | -1;
  g0: number; // 정지 시 |a| (단위 차이 흡수)
  userAgent: string;
  createdAt: number;
}

export interface Calibration {
  id: string;
  deviceId: string;
  mountProfile: string;
  ox: number;
  oy: number;
  residualDeg?: number;
  method: '2POS' | '4POS';
  createdAt: number;
}

export type MeasurementKind = 'REF' | 'REF_RECHECK' | 'TGT_INITIAL' | 'TGT_RECHECK' | 'TGT_FINAL';

export interface MeasPoint {
  uRaw: V3;
  uCorr: V3;
  samples: number;
  stdDeg: number;
  semDeg: number;
  durationS: number;
}

export interface StoredResult {
  thetaDeg: number;
  dXdeg: number;
  dYdeg: number;
  tipMm: number;
  alphaRefDeg: number;
  alphaTgtDeg: number;
  sens1degDeg: number;
  rootBoundDeg: number;
  cRootDeg: number;
  cTwistDeg: number;
  sigmaMin: number;
  unobservable?: { dir: [number, number]; kind: 'HINGE' | 'TWIST' | 'MIXED' };
  plateTopMm: number;
  hingeTipMm: number;
  twistShiftMm: number;
  markShiftMm: number;
  gapMm: number;
  sagShiftMm?: number;
  equivPosMm?: number;
  codes: ResultCode[];
  pass: boolean;
  large: boolean;
  steps: GuideStep[];
  notes: string[];
  // 판정에 사용한 허용치 (사후 감사용)
  tolAngleDeg: number;
  tolTipMm: number;
}

export interface Measurement {
  id: string;
  pieceId: string;
  kind: MeasurementKind;
  refMeasurementId?: string;
  points: MeasPoint[];
  uPiece: V3;
  alphaDeg: number;
  spreadDeg?: number;
  deviceId: string;
  calibrationId?: string;
  mountProfile: string;
  alignCode: AlignCode;
  result?: StoredResult;
  driftDeg?: number; // REF_RECHECK: 이전 기준 대비 자세 드리프트
  crossCheck?: { baseDistMm: number; tipDistMm: number; derivedDeg: number };
  qualityFlags: string[];
  checklist: Record<string, boolean>;
  inspector: string;
  supersedes?: string; // 정정 시 이전 측정 id (append-only)
  createdAt: number;
  syncState: 'PENDING' | 'SYNCED' | 'ERROR';
}

export interface Attachment { id: string; measurementId: string; blob: Blob; mime: string; createdAt: number; syncState: 'PENDING' | 'SYNCED' }

export type EntityName = 'hull' | 'block' | 'piece' | 'measurement' | 'calibration' | 'device' | 'attachment';

export interface OutboxItem {
  id: string;
  entity: EntityName;
  entityId: string;
  op: 'upsert';
  payload: any;
  updatedAt: number;
  attempts: number;
  lastError?: string;
  createdAt: number;
}

export interface Settings {
  tolAngleDeg: number;
  tolTipMm: number;
  tolMarkMm: number;
  tolGapMm: number;
  sigmaThr: number;
  alphaWarnDeg: number;
  windowMs: number;
  motionThrDeg: number;
  semThrDeg: number;
  holdMs: number;
  autoCapture: boolean;
  stabilityTimeoutS: number;
  refValidityMin: number;
  calValidityHours: number;
  driftThrDeg: number;
  multiPointCount: number;
  multiPointSpreadDeg: number;
  calResidualThrDeg: number;
  backupRemindDays: number;
  hullRegex: string;
  blockRegex: string;
  pieceRegex: string;
  syncUrl: string;
  syncToken: string;
  inspector: string;
  mountProfile: string;
  mountProfiles: string[];
  lastHullNo: string;
  lastBlockNo: string;
  lastSyncAt: number;
  lastExportAt: number;
  syncCursor: string;
  sound: boolean;
}

export const DEFAULT_SETTINGS: Settings = {
  tolAngleDeg: 0.3,
  tolTipMm: 3,
  tolMarkMm: 2,
  tolGapMm: 2,
  sigmaThr: 0.26,
  alphaWarnDeg: 15,
  windowMs: 2000,
  motionThrDeg: 0.5,
  semThrDeg: 0.02,
  holdMs: 1500,
  autoCapture: true,
  stabilityTimeoutS: 30,
  refValidityMin: 60,
  calValidityHours: 8,
  driftThrDeg: 0.05,
  multiPointCount: 1,
  multiPointSpreadDeg: 0.1,
  calResidualThrDeg: 0.05,
  backupRemindDays: 7,
  hullRegex: '',
  blockRegex: '',
  pieceRegex: '',
  syncUrl: '',
  syncToken: '',
  inspector: '',
  mountProfile: '케이스 없음',
  mountProfiles: ['케이스 없음', '케이스 A', '알루미늄 지그판'],
  lastHullNo: '',
  lastBlockNo: '',
  lastSyncAt: 0,
  lastExportAt: 0,
  syncCursor: '',
  sound: true,
};

export const QUALITY_FLAG_LABEL: Record<string, string> = {
  CAL_MISSING: '보정 없음',
  CAL_EXPIRED: '보정 만료',
  CAL_RESIDUAL: '보정 잔차 큼',
  DEVICE_MISMATCH: '이기종 비교',
  RELAXED_STABILITY: '안정 조건 완화',
  FACE_DISTORTION: '면 변형 의심',
  REF_EXPIRED: '기준 유효시간 초과',
  DRIFT_HIGH: '자세 드리프트 큼',
  LARGE_ANGLE: '대각도(반복 필요)',
  ALPHA_WARN: '급경사면(정렬 민감)',
  UNOBS: '판정 불가 성분',
  SIM: '시뮬레이터 측정',
};

export const CODE_LABEL: Record<string, string> = {
  PASS: '합격',
  MANUAL: '수작업 각도 전환',
  REMARK: '마킹 재확인',
  TRIM: '트리밍 필요',
  UNOBS: '판정 불가 성분',
};

export const KIND_LABEL: Record<MeasurementKind, string> = {
  REF: '기준 측정',
  REF_RECHECK: '기준 재측정',
  TGT_INITIAL: '초기 측정',
  TGT_RECHECK: '재측정',
  TGT_FINAL: '최종 측정',
};
