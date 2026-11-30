import { Suspense, lazy, useCallback, useEffect, useMemo, useState } from 'react'
import { Header } from './components/layout/Header'
import { API_MODE, analysisApi } from './api'
import { isFailureCode } from './api/errorCodes'
import { useAnalysis } from './hooks/useAnalysis'
import { SAMPLE_FRAME } from './mocks/mockAnalysis'
import { AnalysisPage } from './pages/AnalysisPage'
import { AnalysisFailedPage, NetworkErrorPage } from './pages/ErrorPages'
import { UploadPage } from './pages/UploadPage'
import type { SelectedVideo, VideoMetadata } from './types/analysis'
import type { CalibrationResult } from './types/calibration'
import { calibrationIdFor, loadCalibration, saveCalibration } from './utils/calibration'

/*
 * 첫 화면(업로드)에 필요 없는 화면은 따로 나눠 받는다 (12주차, 첫 화면 JS 감소).
 * 결과 화면은 분석이 시작되면 미리 받아 두고, 받아 둔 뒤에는 Suspense 없이 바로 그린다.
 * (React 19는 Suspense로 기다린 내용을 최소 300ms 뒤에 보여 주므로, lazy로만 두면 결과가 0.3초 늦게 뜬다)
 */
let LoadedResultPage: typeof import('./pages/ResultPage').ResultPage | null = null
const loadResultPage = () => import('./pages/ResultPage').then((m) => (LoadedResultPage = m.ResultPage))
const LazyResultPage = lazy(() => loadResultPage().then((page) => ({ default: page })))
const GuidePage = lazy(() => import('./pages/GuidePage').then((m) => ({ default: m.GuidePage })))
const CalibrationPage = lazy(() => import('./pages/CalibrationPage').then((m) => ({ default: m.CalibrationPage })))

type Screen = 'upload' | 'selected' | 'analyzing' | 'result' | 'failed' | 'network-error' | 'guide' | 'calibration'

/** 분석 흐름 밖에서 따로 여는 화면 */
type View = 'main' | 'guide' | 'calibration'

/** 프로토타입 이동 시 실제 파일 대신 쓰는 샘플 영상 정보 */
const SAMPLE_VIDEO: SelectedVideo = {
  name: 'sample_shooting.mp4',
  size: 18_400_000,
  type: 'video/mp4',
  previewUrl: SAMPLE_FRAME.url,
  kind: 'image',
  metadata: { duration: 4.2, width: 1920, height: 1080 },
}

function toSelectedVideo(file: File, metadata: VideoMetadata): SelectedVideo {
  return {
    file,
    name: file.name,
    size: file.size,
    type: file.type,
    previewUrl: URL.createObjectURL(file),
    kind: 'video',
    metadata,
  }
}

export default function App() {
  const [video, setVideo] = useState<SelectedVideo | null>(null)
  // ?calibration-id= 로 들어오면 보정 화면부터 (개발용, CalibrationPage 참고)
  const [view, setView] = useState<View>(() =>
    new URLSearchParams(window.location.search).has('calibration-id') ? 'calibration' : 'main',
  )
  const [calibration, setCalibration] = useState<CalibrationResult | null>(loadCalibration)
  const { state, retry: retryAnalysis, watch, set } = useAnalysis()

  // 서버(Modal)는 5분 동안 요청이 없으면 내려가 다음 요청 때 다시 켜진다. 사용자가 영상을 고르는 동안 미리 깨운다
  useEffect(() => analysisApi.warmUp(), [])

  // 개발용: 실제 서버 연결 시 ?analysis=sample-valid 처럼 분석 id를 주면 업로드 없이 그 작업의 진행·결과를 받는다
  // (백엔드 예시 작업 id는 docs/백엔드_연동_가이드.md 1-1장)
  useEffect(() => {
    const analysisId = new URLSearchParams(window.location.search).get('analysis')
    if (API_MODE === 'http' && analysisId) watch(analysisId)
  }, [watch])

  const updateCalibration = useCallback((next: CalibrationResult | null) => {
    setCalibration(next)
    saveCalibration(next)
  }, [])
  const clearCalibration = useCallback(() => updateCalibration(null), [updateCalibration])

  // 선택한 영상이 바뀌면 이전 미리보기 URL 해제
  useEffect(() => {
    const url = video?.file ? video.previewUrl : null
    return () => {
      if (url) URL.revokeObjectURL(url)
    }
  }, [video])

  const screen: Screen = view !== 'main'
    ? view
    : state.phase === 'uploading' || state.phase === 'running'
      ? 'analyzing'
      : state.phase === 'done'
        ? 'result'
        : state.phase === 'error'
          ? isFailureCode(state.code)
            ? 'failed'
            : 'network-error'
          : video
            ? 'selected'
            : 'upload'

  useEffect(() => {
    window.scrollTo({ top: 0 })
    if (screen === 'analyzing') void loadResultPage()
  }, [screen])

  const goHome = useCallback(() => {
    set({ phase: 'idle' })
    setVideo(null)
    setView('main')
  }, [set])

  /** 촬영 가이드·카메라 보정 화면. 업로드·선택 상태는 유지하고 진행 중인 분석은 중단 */
  const openView = useCallback(
    (next: Exclude<View, 'main'>) => {
      if (state.phase !== 'idle') set({ phase: 'idle' })
      setView(next)
    },
    [state.phase, set],
  )
  const goGuide = useCallback(() => openView('guide'), [openView])
  const goCalibration = useCallback(() => openView('calibration'), [openView])
  /** 보정을 마치고 업로드 화면으로. 이미 고른 영상이 있으면 그대로 둔다 */
  const backToUpload = useCallback(() => setView('main'), [])

  /** 저장된 보정이 이 영상에 맞으면 함께 보낸다. 분석 중 연결만 끊겼으면 같은 작업을 이어 받는다 */
  const retry = () => {
    const v = video ?? SAMPLE_VIDEO
    void retryAnalysis(v, { calibrationId: calibrationIdFor(calibration, v) })
  }

  // 결과 화면에 들어설 때 한 번 고른다. 결과를 보는 도중 컴포넌트가 바뀌어 다시 그려지지 않도록
  const showingResult = view === 'main' && state.phase === 'done'
  const ResultView = useMemo(() => (showingResult && LoadedResultPage) || LazyResultPage, [showingResult])

  return (
    <div className="flex min-h-dvh flex-col">
      <Header onLogoClick={goHome} onGuideClick={goGuide} onCalibrationClick={goCalibration} />

      <main className="mx-auto w-full max-w-[1240px] flex-1 px-4 pt-10 pb-16 sm:px-6">
        <Suspense fallback={null}>
          {screen === 'guide' && <GuidePage onStartUpload={backToUpload} />}
          {screen === 'calibration' && (
            <CalibrationPage
              saved={calibration}
              onSaved={updateCalibration}
              onClear={clearCalibration}
              onGoUpload={backToUpload}
            />
          )}
          {(screen === 'upload' || screen === 'selected') && (
            <UploadPage
              video={video}
              onFileSelect={(file, metadata) => {
                analysisApi.warmUp()
                setVideo(toSelectedVideo(file, metadata))
              }}
              onStart={retry}
              onReset={() => setVideo(null)}
              onOpenGuide={goGuide}
              calibration={calibration}
              onOpenCalibration={goCalibration}
            />
          )}
          {view === 'main' && (state.phase === 'uploading' || state.phase === 'running') && (
            <AnalysisPage
              video={video ?? SAMPLE_VIDEO}
              state={state}
              onCancel={() => set({ phase: 'idle' })}
            />
          )}
          {showingResult && <ResultView result={state.result} onRestart={goHome} onGuideClick={goGuide} />}
          {view === 'main' &&
            state.phase === 'error' &&
            (isFailureCode(state.code) ? (
              <AnalysisFailedPage code={state.code} rawCode={state.rawCode} onRetry={retry} onBack={goHome} />
            ) : (
              <NetworkErrorPage
                code={state.code}
                rawCode={state.rawCode}
                resumable={state.resumable}
                onRetry={retry}
                onBack={goHome}
              />
            ))}
        </Suspense>
      </main>
    </div>
  )
}
