import type { V3 } from '../math/vec';
import type { AlignCode } from '../math/frames';
import type { RootInfo, EvalResult, RootEdge } from '../math/compare';
import type { HeadingSnap, HeadingModel, HeadingDelta, GyroStatus } from '../sensor/heading';
import { DEFAULT_HEADING_MODEL, DEFAULT_OS_MODEL } from '../sensor/heading';

export interface Hull { id: string; hullNo: string; createdAt: number; updatedAt: number }
export interface Block { id: string; hullId: string; blockNo: string; createdAt: number; updatedAt: number }

export type PieceRole = 'REFERENCE' | 'TARGET';

/**
 * 브라켓 타입 (§20). 측정 부재(외판 이면부의 브라켓)는 두 가지:
 *   타워브라켓 T.BKT. (내부 코드 TB), 지주브라켓 S.BKT. (내부 코드 SB)
 * 수평판 치수: 루트(외판) 방향 길이 × 바깥쪽 깊이 × 두께
 */
export type BracketType = 'TB' | 'SB';
export const BRACKET_DIMS: Record<BracketType, { rootLenMm: number; depthMm: number; tMm: number; code: string; name: string; label: string }> = {
  TB: { rootLenMm: 400, depthMm: 430, tMm: 20, code: 'T.BKT.', name: '타워브라켓', label: '타워브라켓 (T.BKT.) 400×430' },
  SB: { rootLenMm: 360, depthMm: 360, tMm: 20, code: 'S.BKT.', name: '지주브라켓', label: '지주브라켓 (S.BKT.) 360×360' },
};

export interface Piece {
  id: string;
  blockId: string;
  pieceNo: string;
  role: PieceRole;
  refPieceId?: string; // TARGET → 기준 PIECE (1:N)
  alignCode: AlignCode;
  normalMemberLengthMm?: number; // L (선택: 끝단 변위 판정)
  toleranceAngleDeg?: number;
  toleranceTipMm?: number;
  axesConfirmed: boolean; // 기준과 X/Y 방향 일치 확인 (TARGET)
  root?: RootInfo; // TARGET: 루트선 정보 (§1.5)
  bracketType?: BracketType; // 첫 결과에서 선택, 다시 잴 때는 기억 (§20)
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
  heading?: HeadingSnap; // 캡처 순간 자이로 방위
}

/** 판정 결과 + 판정에 사용한 허용치 (사후 감사용) */
export type StoredResult = EvalResult & { tolAngleDeg: number; tolTipMm?: number; heading?: HeadingDelta; guideText?: string /* 가져온 기록의 가이드 문구 */; calc?: 2 /* 계산 방식 판 (2 = 두 면의 실제 각도, §26) */; needHeadingCheck?: boolean /* 방향 확인 전이라 합격 보류 (§26) */ };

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
  heading?: HeadingSnap; // 측정 순간 자이로 방위 (§16)
  result?: StoredResult;
  driftDeg?: number; // REF_RECHECK: 이전 기준 대비 자세 드리프트
  crossCheck?: { baseDistMm: number; tipDistMm: number; derivedDeg: number };
  qualityFlags: string[];
  checklist: Record<string, boolean>;
  inspector: string;
  supersedes?: string; // 정정 시 이전 측정 id (append-only)
  createdAt: number;
  syncState: 'PENDING' | 'SYNCED' | 'ERROR';
  recheck?: { thetaDeg: number; thetaHiDeg?: number; reason: 'CALC' | 'GYRO'; at: number }; // 예전 계산의 합격을 새 계산이 확정하지 못함 (원래 결과는 그대로 둠, §26)
  imported?: 'file'; // 내보낸 엑셀·CSV에서 되살린 기록: 원자료 없음, 기준으로 안 씀, 재계산 안 함 (v1.10.2)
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
  piecePrefix: string; // PIECE 번호 앞부분 (기본 'FR'), 뒤에 프레임 번호 + 위치(상·중·하)
  exportOptionalCols?: string[]; // 내보내기 옵션 열 (§23)
  exportPhotos?: boolean; // 엑셀에 근거 사진 넣기 (기본 켬)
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
  standardAlign: AlignCode; // 회사 표준 정렬 (normal 부재에 밀착하는 휴대폰 변)
  standardRootEdge: RootEdge; // 회사 표준 루트변
  osModel: HeadingModel; // 운영체제 합성 자세의 불확실성 모델 (§26)
  osStatus: GyroStatus; // 보정 때 180° 돌림으로 확인 (운영체제 자세)
  osCheckDeg?: number;
  refDouble: boolean; // 가파른 블록의 기준은 두 번 놓아 확인 (v1.12, §27)
  implausibleDeg: number; // 이보다 크면 브라켓이 아니라 측정을 의심 (§26)
  headingModel: HeadingModel; // 자이로 방위 불확실성 모델 (§16)
  autoPocket: boolean; // 기준 측정 직후·대상 합격 3초 뒤 자동 주머니 모드 (§17, §18)
  lastBracketType?: BracketType; // 직전에 고른 브라켓 타입 (선택 화면에 표시)
  gyroUnitScale: number; // rotationRate → rad/s
  gyroSign: 1 | -1;
  gyroUnitLocked: boolean;
  gyroStatus: GyroStatus; // 보정 때 180° 돌림으로 확인
  gyroCheckDeg?: number; // 180° 돌림을 자이로가 읽은 값
  gyroCheckedAt: number;
  settingsVersion: number;
}

export const DEFAULT_SETTINGS: Settings = {
  tolAngleDeg: 3, // v1.8: 판정 허용 각도 3°
  tolTipMm: 3,
  tolMarkMm: 2,
  tolGapMm: 2,
  sigmaThr: 0.26,
  alphaWarnDeg: 15,
  windowMs: 2000,
  motionThrDeg: 1, // v1.8: 흔들림 기준 1° (30초 뒤 완화는 3배)
  semThrDeg: 0.05, // v1.8: 평균 오차 기준 0.05°
  holdMs: 700, // 안정 유지 시간 (v1.6: 모든 휴대폰 700 ms)
  autoCapture: true,
  stabilityTimeoutS: 30,
  refValidityMin: 60,
  calValidityHours: 168, // v1.12: 8시간 → 7일 (케이스를 바꾸거나 떨어뜨리면 다시)
  driftThrDeg: 1, // v1.11: 0.05° → 1° (휴대폰을 다시 놓는 차이만으로 늘 넘던 기준)
  multiPointCount: 1,
  multiPointSpreadDeg: 0.1,
  calResidualThrDeg: 0.05,
  backupRemindDays: 1, // v1.12: 하루 한 번
  hullRegex: '',
  blockRegex: '',
  pieceRegex: '',
  piecePrefix: 'FR',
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
  standardAlign: 'LEFT', // v1.10: 회사 표준 — 휴대폰 왼쪽 변을 ② 수직판(normal 부재)에 밀착
  standardRootEdge: 'X+', // 루트변 = 휴대폰 오른쪽 변
  osModel: { ...DEFAULT_OS_MODEL },
  osStatus: 'UNCHECKED',
  implausibleDeg: 10,
  refDouble: true,
  headingModel: { ...DEFAULT_HEADING_MODEL },
  autoPocket: true,
  gyroUnitScale: Math.PI / 180,
  gyroSign: 1,
  gyroUnitLocked: false,
  gyroStatus: 'UNCHECKED',
  gyroCheckedAt: 0,
  settingsVersion: 8,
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
  HEADING_LOST: '방향 끊김',
  IMPORTED: '엑셀에서 가져옴 (원자료 없음)',
  // v1.7(롤백됨)에서 만든 기록 표시용
  HEADING_PIECE: '방향: 이 PIECE 이전 측정 기준',
  HEADING_MISMATCH: '휴대폰 위치 확인 필요',
  GYRO_UNCHECKED: '자이로 미확인',
  RECHECK: '재확인 필요 (급경사 계산 보완)',
  REF_SINGLE: '기준 한 번만 놓음',
  RETRY_PASS: '짧은 간격 재측정으로 합격',
  HEADING_DIFF: '방향 두 값이 다름',
};

export const CODE_LABEL: Record<string, string> = {
  PASS: '합격',
  MANUAL: '수작업 각도 전환',
  REMARK: '마킹 재확인',
  TRIM: '트리밍 필요',
  UNOBS: '판정 불가 성분',
  ADJUST: '수정 필요',
  UNDET: '판정 불가',
  CHECK: '측정 확인 필요',
};

export const KIND_LABEL: Record<MeasurementKind, string> = {
  REF: '기준 측정',
  REF_RECHECK: '기준 재측정',
  TGT_INITIAL: '초기 측정',
  TGT_RECHECK: '재측정',
  TGT_FINAL: '최종 측정',
};
