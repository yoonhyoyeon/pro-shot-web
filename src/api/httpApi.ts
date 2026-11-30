import type { AnalysisErrorCode, AnalysisEvent } from '../types/analysis'
import { codeFromBody, isUploadRejectCode, normalizeFailureCode } from './errorCodes'
import {
  interpretResult,
  parseServerEvent,
  stepFromProgress,
  toCalibrationStatus,
  type ServerCalibrationStatus,
} from './serverMapping'
import { ApiError, type AnalysisApi, type AnalysisJobState, type CalibrationApi, type UploadOptions } from './types'

/** HTTP 상태 코드 → 화면 오류 코드 (응답 본문에 코드가 없을 때) */
export function errorCodeFromStatus(status: number): AnalysisErrorCode {
  if (status === 0) return 'NETWORK_ERROR'
  if (status === 408 || status === 504) return 'TIMEOUT'
  if (status === 413 || status === 415 || status === 422) return 'INVALID_VIDEO'
  return 'SERVER_ERROR'
}

/**
 * 업로드 거절 응답 → 화면 오류. 분석·보정 공통.
 * 영상 문제 코드면 '영상을 분석할 수 없음', 그 밖의 코드(예: 503 ANALYSIS_UNAVAILABLE)는 상태 코드로 판단한다.
 * 원래 코드는 rawCode로 남겨 화면에 표시한다.
 */
export function uploadError(status: number, body: unknown) {
  const raw = codeFromBody(body)
  const code = raw && isUploadRejectCode(raw) ? 'INVALID_VIDEO' : errorCodeFromStatus(status)
  return new ApiError(code, `upload failed: ${status}`, raw)
}

/**
 * 업로드 시간 제한.
 * 예전에는 요청 전체에 120초 제한을 걸어, 느린 네트워크에서 큰 영상을 올리면 업로드가 잘 진행되는 중에도
 * 120초가 되는 순간 실패했다(Fast 3G에서 약 10MB부터). 이제는 '멈춤'만 실패로 본다.
 * - stallMs: 업로드 중 이 시간 동안 보낸 양이 늘지 않으면 연결이 끊긴 것으로 본다
 * - responseMs: 파일을 다 보낸 뒤 서버 응답(작업 id)을 기다리는 시간. 서버가 쉬다가 깨어나는 시간을 포함한다
 */
export const UPLOAD_TIMEOUTS = { stallMs: 30_000, responseMs: 90_000 }

/** XMLHttpRequest 업로드 (fetch는 업로드 진행률을 알 수 없다). 성공하면 응답의 id */
export function uploadFile(
  target: string,
  form: FormData,
  { onProgress, onSent, signal }: UploadOptions = {},
  timeouts = UPLOAD_TIMEOUTS,
): Promise<string> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest()
    let timer: ReturnType<typeof setTimeout> | undefined
    let timedOut = false
    /** 제한 시간을 다시 건다. 시간이 지나면 요청을 끊고 TIMEOUT으로 처리 */
    const arm = (ms: number) => {
      clearTimeout(timer)
      timer = setTimeout(() => {
        timedOut = true
        xhr.abort()
      }, ms)
    }
    const settle = () => clearTimeout(timer)

    xhr.open('POST', target)
    xhr.responseType = 'json'

    xhr.upload.onprogress = (e) => {
      arm(timeouts.stallMs)
      if (e.lengthComputable) onProgress?.(Math.round((e.loaded / e.total) * 100), { loaded: e.loaded, total: e.total })
    }
    // 파일을 다 보냈다. 이제부터는 서버가 저장하고 id를 줄 때까지 기다린다
    xhr.upload.onload = () => {
      arm(timeouts.responseMs)
      onSent?.()
    }
    xhr.onload = () => {
      settle()
      if (xhr.status < 200 || xhr.status >= 300) return reject(uploadError(xhr.status, xhr.response))
      // 성공: 202 { "id": "uuid" }
      const id = (xhr.response as { id?: unknown } | null)?.id
      if (typeof id === 'string' && id) resolve(id)
      else reject(new ApiError('SERVER_ERROR', '응답에 id 없음'))
    }
    xhr.onerror = () => {
      settle()
      reject(new ApiError('NETWORK_ERROR'))
    }
    xhr.onabort = () => {
      settle()
      reject(timedOut ? new ApiError('TIMEOUT') : new DOMException('aborted', 'AbortError'))
    }
    signal?.addEventListener('abort', () => xhr.abort(), { once: true })

    xhr.send(form)
    arm(timeouts.stallMs)
  })
}

/** GET /analyses/{id}/result 상태 → 작업이 남아 있는지 */
export function jobStateFromStatus(status: number): AnalysisJobState | null {
  if (status === 200) return 'done'
  if (status === 202) return 'running'
  if (status === 404) return 'missing'
  return null
}

/** 이 시간 동안 SSE 이벤트가 하나도 없으면 연결이 끊긴 것으로 판단 (keepalive가 약 0.2초 간격) */
const SSE_IDLE_TIMEOUT_MS = 60_000
/** EventSource 자동 재연결을 몇 번까지 기다릴지 */
const SSE_MAX_RETRIES = 3
/**
 * 서버(Modal)는 5분 동안 요청이 없으면 내려가고, 다음 요청 때 다시 켜진다.
 * 미리 깨우는 요청은 이 간격보다 자주 보내지 않는다
 */
const WARM_UP_INTERVAL_MS = 60_000

export function createHttpApi(baseUrl: string): AnalysisApi & CalibrationApi {
  const url = (path: string) => `${baseUrl.replace(/\/$/, '')}${path}`
  /** 분석 id → 사용자가 올린 영상의 브라우저 URL. 결과 화면에서 서버 영상을 다시 받지 않도록 */
  const localVideos = new Map<string, string>()
  let lastWarmUp = -Infinity

  const upload = (path: string, form: FormData, options?: UploadOptions) => uploadFile(url(path), form, options)

  return {
    async createAnalysis(video, { calibrationId, ...options } = {}) {
      if (!video.file) throw new ApiError('INVALID_VIDEO', '업로드할 파일이 없습니다')
      const form = new FormData()
      form.append('file', video.file)
      // 백엔드가 9주차에 보정값을 실제 분석에 연결했다. 화면 비율이 다르면 서버에서도 적용하지 않는다
      if (calibrationId) form.append('calibration_id', calibrationId)
      const analysisId = await upload('/analyses', form, options)
      if (video.kind === 'video') localVideos.set(analysisId, video.previewUrl)
      return { analysisId }
    },

    async checkAnalysis(analysisId) {
      let res: Response
      try {
        res = await fetch(url(`/analyses/${analysisId}/result`), { cache: 'no-store' })
      } catch {
        throw new ApiError('NETWORK_ERROR')
      }
      const state = jobStateFromStatus(res.status)
      if (!state) throw new ApiError(errorCodeFromStatus(res.status), `analysis status: ${res.status}`)
      return state
    },

    warmUp() {
      const now = performance.now()
      if (now - lastWarmUp < WARM_UP_INTERVAL_MS) return
      lastWarmUp = now
      // 서버에 상태 확인용 주소가 없어 가장 가벼운 조회(저장된 보정 목록, 약 15B)를 쓴다. 실패해도 무시
      fetch(url('/camera-profiles'), { cache: 'no-store' }).catch(() => {})
    },

    async createCalibration(video, options) {
      if (!video.file) throw new ApiError('INVALID_VIDEO', '업로드할 파일이 없습니다')
      const form = new FormData()
      form.append('file', video.file)
      return { calibrationId: await upload('/calibrations', form, options) }
    },

    async getCalibration(calibrationId, signal) {
      let res: Response
      try {
        res = await fetch(url(`/calibrations/${calibrationId}`), { signal })
      } catch (e) {
        if (signal?.aborted) throw e
        throw new ApiError('NETWORK_ERROR')
      }
      const body: unknown = await res.json().catch(() => null)
      // 202 진행 중, 200 성공·실패 모두 본문의 status로 구분. 404 CALIBRATION_NOT_FOUND 등은 오류
      if (!res.ok || !body) {
        throw new ApiError(errorCodeFromStatus(res.status), `calibration status: ${res.status}`, codeFromBody(body))
      }
      return toCalibrationStatus(body as ServerCalibrationStatus, calibrationId)
    },

    subscribe(analysisId, onEvent) {
      const source = new EventSource(url(`/analyses/${analysisId}/events`))
      let closed = false
      let retries = 0
      let idleTimer = 0

      const close = () => {
        closed = true
        window.clearTimeout(idleTimer)
        source.close()
      }
      const emit = (event: AnalysisEvent) => {
        if (!closed) onEvent(event)
      }
      const fail = (code: AnalysisErrorCode, rawCode?: string) => {
        emit({ type: 'error', code, rawCode: rawCode !== code ? rawCode : undefined })
        close()
      }
      const resetIdle = () => {
        retries = 0
        window.clearTimeout(idleTimer)
        idleTimer = window.setTimeout(() => fail('TIMEOUT'), SSE_IDLE_TIMEOUT_MS)
      }

      source.addEventListener('open', resetIdle)
      // 연결 요청에 서버가 아예 답하지 않는 경우에도 끝없이 기다리지 않도록, 연결되기 전부터 시간을 잰다
      resetIdle()

      // 백엔드는 event: 이름 없이 data: {"type": ...} 로 보내므로 모두 message 이벤트로 들어온다
      source.onmessage = (e: MessageEvent<string>) => {
        const event = parseServerEvent(e.data)
        if (!event) return
        resetIdle()

        switch (event.type) {
          case 'progress':
            emit({ type: 'progress', progress: event.value, step: stepFromProgress(event.value) })
            break

          case 'complete': {
            const raw = event.data
            // 공 미탐지·속도 보류처럼 분석이 끝까지 돌고 실패한 경우도 complete로 온다.
            // 속도만 보류되고 궤적이 충분하면 부분 결과로, 그 밖에는 실패 화면으로 보낸다
            const outcome = interpretResult(raw, {
              videoUrl: localVideos.get(analysisId) ?? url(`/analyses/${analysisId}/video`),
              imageUrl: url(`/results/${encodeURIComponent(raw.trajectory_image)}`),
            })
            if (outcome.type === 'failure') {
              // 화면 문구는 세부 코드(failure_detail)가 있으면 그것으로 고른다
              fail(normalizeFailureCode(outcome.reason), outcome.detail ?? outcome.reason)
              break
            }
            emit({ type: 'complete', result: outcome.result })
            close()
            break
          }

          case 'failed':
            // 모델 로드 실패처럼 분석을 시작조차 못 한 경우. 코드 없이 message만 온다
            console.warn('[analysis failed]', event.message)
            fail('SERVER_ERROR')
            break
        }
      }

      // 연결 오류: EventSource가 자동 재연결하므로 몇 번은 기다린다. 없는 id(404)면 바로 CLOSED가 된다
      source.onerror = () => {
        if (closed) return
        retries += 1
        if (source.readyState === EventSource.CLOSED || retries > SSE_MAX_RETRIES) fail('NETWORK_ERROR')
      }

      return close
    },
  }
}
