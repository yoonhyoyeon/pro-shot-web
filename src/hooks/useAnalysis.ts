import { useCallback, useEffect, useRef, useState } from 'react'
import { ApiError, analysisApi, isAbortError } from '../api'
import type { AnalysisErrorCode, AnalysisEvent, AnalysisResult, AnalysisStepId, SelectedVideo } from '../types/analysis'

export type AnalysisState =
  | {
      phase: 'uploading'
      progress: number
      /** 업로드 시작 시각 (performance.now) */
      startedAt: number
      loaded?: number
      total?: number
      /** 파일을 다 보내고 서버 응답을 기다리기 시작한 시각 */
      sentAt?: number
    }
  | { phase: 'idle' }
  | { phase: 'running'; progress: number; step: AnalysisStepId }
  | { phase: 'done'; result: AnalysisResult }
  /**
   * rawCode: 서버가 보낸 원래 코드 (화면 코드와 다를 때)
   * resumable: 분석 중에 연결만 끊겨서, 다시 시도하면 영상을 다시 올리지 않고 같은 작업을 이어 받을 수 있음
   */
  | { phase: 'error'; code: AnalysisErrorCode; rawCode?: string; resumable?: boolean }

type StartOptions = { calibrationId?: string }

/** 분석 도중 이 오류로 끊기면 서버의 작업은 계속 진행 중일 수 있다 */
const CONNECTION_LOST: AnalysisErrorCode[] = ['NETWORK_ERROR', 'TIMEOUT']

/**
 * 업로드 → 분석 생성 → SSE 진행 이벤트 수신 → 결과/오류 처리 흐름을 관리한다.
 * 실제 통신은 analysisApi(Mock 또는 HTTP)에 맡긴다.
 */
export function useAnalysis() {
  const [state, setState] = useState<AnalysisState>({ phase: 'idle' })
  const abortRef = useRef<AbortController | null>(null)
  const unsubscribeRef = useRef<(() => void) | null>(null)
  /** 연결이 끊겨 이어 받을 수 있는 분석 작업 id */
  const resumeIdRef = useRef<string | null>(null)
  /** 마지막으로 받은 진행 상태. 다시 연결할 때 0%로 돌아가 보이지 않게 */
  const lastProgressRef = useRef<{ progress: number; step: AnalysisStepId }>({ progress: 0, step: 'validate' })

  const stop = useCallback(() => {
    abortRef.current?.abort()
    abortRef.current = null
    unsubscribeRef.current?.()
    unsubscribeRef.current = null
  }, [])

  const subscribe = useCallback((analysisId: string) => {
    const { progress, step } = lastProgressRef.current
    setState({ phase: 'running', progress, step })
    unsubscribeRef.current = analysisApi.subscribe(analysisId, (event: AnalysisEvent) => {
      if (event.type === 'progress') {
        lastProgressRef.current = { progress: event.progress, step: event.step }
        setState({ phase: 'running', progress: event.progress, step: event.step })
        return
      }
      if (event.type === 'complete') {
        resumeIdRef.current = null
        setState({ phase: 'done', result: event.result })
        return
      }
      const resumable = CONNECTION_LOST.includes(event.code)
      resumeIdRef.current = resumable ? analysisId : null
      setState({ phase: 'error', code: event.code, rawCode: event.rawCode, resumable })
    })
  }, [])

  const start = useCallback(
    async (video: SelectedVideo, { calibrationId }: StartOptions = {}) => {
      stop()
      resumeIdRef.current = null
      lastProgressRef.current = { progress: 0, step: 'validate' }
      const controller = new AbortController()
      abortRef.current = controller
      const startedAt = performance.now()
      let sentAt: number | undefined
      setState({ phase: 'uploading', progress: 0, startedAt })

      try {
        const { analysisId } = await analysisApi.createAnalysis(video, {
          calibrationId,
          signal: controller.signal,
          onProgress: (progress, bytes) => setState({ phase: 'uploading', progress, startedAt, sentAt, ...bytes }),
          onSent: () => {
            sentAt = performance.now()
            setState((s) => (s.phase === 'uploading' ? { ...s, progress: 100, sentAt } : s))
          },
        })
        if (controller.signal.aborted) return
        subscribe(analysisId)
      } catch (e) {
        if (isAbortError(e)) return
        if (e instanceof ApiError) setState({ phase: 'error', code: e.code as AnalysisErrorCode, rawCode: e.rawCode })
        else setState({ phase: 'error', code: 'NETWORK_ERROR' })
      }
    },
    [stop, subscribe],
  )

  /**
   * 다시 시도. 분석 중에 연결만 끊겼다면 서버에 작업이 남아 있는지 확인하고 같은 작업을 이어 받는다
   * (느린 네트워크에서 영상을 다시 올리는 시간을 줄이고, 서버가 같은 영상을 두 번 분석하지 않게).
   * 서버가 다시 시작되어 작업이 사라졌으면 처음부터 다시 올린다.
   */
  const retry = useCallback(
    async (video: SelectedVideo, options: StartOptions = {}) => {
      const analysisId = resumeIdRef.current
      if (!analysisId) return start(video, options)

      stop()
      // 확인하는 사이에 사용자가 취소하면 이어 가지 않는다 (stop이 abort)
      const controller = new AbortController()
      abortRef.current = controller
      const { progress, step } = lastProgressRef.current
      setState({ phase: 'running', progress, step })
      let job
      try {
        job = await analysisApi.checkAnalysis(analysisId)
      } catch (e) {
        if (controller.signal.aborted) return
        const code = e instanceof ApiError ? (e.code as AnalysisErrorCode) : 'NETWORK_ERROR'
        setState({ phase: 'error', code, resumable: CONNECTION_LOST.includes(code) })
        return
      }
      if (controller.signal.aborted) return
      if (job === 'missing') return start(video, options)
      // 끝난 작업이면 구독하자마자 결과가 온다
      subscribe(analysisId)
    },
    [start, stop, subscribe],
  )

  /** 업로드 없이 이미 있는 분석 작업에 붙는다. 끝난 작업이면 결과가 바로 온다 */
  const watch = useCallback(
    (analysisId: string) => {
      stop()
      lastProgressRef.current = { progress: 0, step: 'validate' }
      subscribe(analysisId)
    },
    [stop, subscribe],
  )

  /** 진행 중인 업로드·분석을 중단하고 상태를 바꾼다 */
  const set = useCallback(
    (next: AnalysisState) => {
      stop()
      resumeIdRef.current = null
      setState(next)
    },
    [stop],
  )

  useEffect(() => stop, [stop])

  return { state, start, retry, watch, set }
}
