import { useEffect, useState } from 'react'
import infoIcon from '../assets/icons/info.svg'
import { AnalysisProgress } from '../components/analysis/AnalysisProgress'
import { StepIndicator } from '../components/analysis/StepIndicator'
import { Button } from '../components/common/Button'
import type { AnalysisState } from '../hooks/useAnalysis'
import { ANALYSIS_STEPS } from '../mocks/mockAnalysis'
import type { SelectedVideo } from '../types/analysis'
import { SLOW_SERVER_MS, estimateRemainingSec, formatMB, formatRemaining } from '../utils/uploadEta'

interface AnalysisPageProps {
  video: SelectedVideo
  state: Extract<AnalysisState, { phase: 'uploading' | 'running' }>
  onCancel: () => void
}

/** 파일을 다 보낸 뒤 서버 응답을 SLOW_SERVER_MS 넘게 기다리고 있는지 (서버가 쉬다가 깨어나는 중) */
function useSlowServer(sentAt: number | undefined) {
  /** 늦다고 판단한 업로드의 sentAt. 새 업로드가 시작되면 자연히 맞지 않게 된다 */
  const [slowFor, setSlowFor] = useState<number>()
  useEffect(() => {
    if (sentAt === undefined) return
    const timer = window.setTimeout(() => setSlowFor(sentAt), Math.max(0, sentAt + SLOW_SERVER_MS - performance.now()))
    return () => window.clearTimeout(timer)
  }, [sentAt])
  return sentAt !== undefined && slowFor === sentAt
}

function uploadDetail(state: Extract<AnalysisState, { phase: 'uploading' }>) {
  const { loaded, total, startedAt } = state
  if (loaded === undefined || !total) return null
  const remaining = estimateRemainingSec({ loaded, total, elapsedMs: performance.now() - startedAt })
  return `${formatMB(loaded)} / ${formatMB(total)} MB${remaining === null ? '' : ` · ${formatRemaining(remaining)}`}`
}

export function AnalysisPage({ video, state, onCancel }: AnalysisPageProps) {
  const uploading = state.phase === 'uploading'
  const sentAt = uploading ? state.sentAt : undefined
  const waitingServer = sentAt !== undefined
  const slowServer = useSlowServer(sentAt)

  const message = uploading
    ? waitingServer
      ? '서버가 영상을 받는 중'
      : '영상 업로드 중'
    : (ANALYSIS_STEPS.find((s) => s.id === state.step)?.message ?? '')
  const detail = uploading && !waitingServer ? uploadDetail(state) : null

  return (
    <div className="animate-fade-in mx-auto flex min-h-[calc(100dvh-52px-80px)] max-w-[768px] flex-col justify-center">
      <div className="shadow-ring-strong relative aspect-video overflow-hidden rounded-2xl bg-black">
        {video.kind === 'video' ? (
          <video src={video.previewUrl} muted autoPlay loop playsInline className="size-full object-cover opacity-30" />
        ) : (
          <img src={video.previewUrl} alt="" className="size-full object-cover opacity-30" />
        )}
        <div className="bg-bg/60 absolute inset-0" />
        <AnalysisProgress
          progress={state.progress}
          message={message}
          detail={detail}
          label={uploading ? 'UPLOADING' : 'PROCESSING'}
        />
      </div>

      <div className="pt-6">
        {/* 업로드 중에는 아직 어떤 단계도 시작되지 않은 상태로 표시 */}
        <StepIndicator steps={ANALYSIS_STEPS} currentStep={uploading ? null : state.step} />
      </div>

      {slowServer ? (
        <div
          role="status"
          className="bg-surface shadow-ring mx-auto mt-5 flex max-w-[520px] gap-3 rounded-xl px-4 py-3.5 text-left"
        >
          <img src={infoIcon} alt="" width={16} height={16} className="mt-0.5 shrink-0 self-start" />
          <div>
            <p className="text-fg text-sm leading-5 font-medium">분석 서버를 준비하고 있어요</p>
            <p className="text-fg-muted pt-1 text-xs leading-[19.5px] break-keep">
              한동안 사용이 없으면 서버가 쉬고 있어서, 처음 분석은 시작까지 시간이 조금 더 걸려요. 영상은 이미 다
              보냈으니 화면을 닫지 말고 기다려주세요.
            </p>
          </div>
        </div>
      ) : (
        <p className="text-fg-subtle pt-4 text-center text-xs leading-4">
          {uploading
            ? '업로드가 끝나면 AI 분석이 바로 시작됩니다.'
            : '영상 길이와 환경에 따라 분석 시간이 달라질 수 있습니다.'}
        </p>
      )}
      <div className="flex justify-center pt-5">
        <Button variant="secondary" onClick={onCancel} className="px-4 py-2 text-xs">
          분석 취소
        </Button>
      </div>
    </div>
  )
}
