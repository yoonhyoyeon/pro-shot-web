import type { AnalysisErrorCode, AnalysisEvent, SelectedVideo } from '../types/analysis'
import type { CalibrationErrorCode, CalibrationStatus } from '../types/calibration'

/** 업로드한 양 (byte). 남은 시간 계산에 쓴다 */
export interface UploadBytes {
  loaded: number
  total: number
}

export interface UploadOptions {
  /** 업로드 진행률 0~100 */
  onProgress?: (percent: number, bytes?: UploadBytes) => void
  /** 파일을 모두 보내고 서버 응답을 기다리기 시작할 때 */
  onSent?: () => void
  signal?: AbortSignal
}

/**
 * 연결이 끊긴 분석 작업이 서버에 남아 있는지.
 * running: 분석 중 · done: 결과가 나와 있음 · missing: 서버에 없음(서버가 다시 시작되어 작업이 사라짐)
 */
export type AnalysisJobState = 'running' | 'done' | 'missing'

export interface AnalysisUploadOptions extends UploadOptions {
  /** 적용할 카메라 보정. 없으면 백엔드 기본값으로 분석 */
  calibrationId?: string
}

/**
 * 프론트엔드가 백엔드에 기대하는 동작.
 * Mock 구현과 실제 HTTP 구현이 같은 인터페이스를 따르므로 화면 코드는 어느 쪽인지 모른다.
 */
export interface AnalysisApi {
  /** POST /analyses — 영상 업로드 후 분석 작업 생성 */
  createAnalysis(video: SelectedVideo, options?: AnalysisUploadOptions): Promise<{ analysisId: string }>
  /** GET /analyses/{id}/events (SSE) — 진행 이벤트 구독. 반환값은 구독 해제 함수 */
  subscribe(analysisId: string, onEvent: (event: AnalysisEvent) => void): () => void
  /** GET /analyses/{id}/result — 연결이 끊긴 뒤 다시 시도할 때, 영상을 다시 올리지 않고 이어 받을 수 있는지 확인 */
  checkAnalysis(analysisId: string): Promise<AnalysisJobState>
  /** 쉬고 있는 서버를 미리 깨운다. 사용자가 영상을 고르는 동안 서버가 준비되도록 */
  warmUp(): void
}

/** 카메라 보정. 분석보다 짧고 단계 구분이 없어 SSE 대신 상태 조회(폴링)를 쓴다 */
export interface CalibrationApi {
  /** POST /calibrations — 체스보드 영상 업로드 후 보정 작업 생성 */
  createCalibration(video: SelectedVideo, options?: UploadOptions): Promise<{ calibrationId: string }>
  /** GET /calibrations/{id} — 보정 작업 상태 */
  getCalibration(calibrationId: string, signal?: AbortSignal): Promise<CalibrationStatus>
}

/** API 호출 실패를 화면에서 구분할 수 있도록 오류 코드를 담는다 */
export class ApiError<C extends string = AnalysisErrorCode | CalibrationErrorCode> extends Error {
  code: C
  /** 서버가 보낸 원래 코드 (있을 때만) */
  rawCode?: string
  constructor(code: C, message?: string, rawCode?: string) {
    super(message ?? code)
    this.name = 'ApiError'
    this.code = code
    this.rawCode = rawCode
  }
}

export const isAbortError = (e: unknown) => e instanceof DOMException && e.name === 'AbortError'
