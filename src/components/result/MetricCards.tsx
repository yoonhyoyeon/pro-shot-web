import infoIcon from '../../assets/icons/info.svg'
import type { GoalBasis, GoalStatus, GoalVerdict } from '../../types/analysis'
import { FAILURE_DETAIL_COPY, SPEED_HOLD_FALLBACK } from '../../utils/failureCopy'
import { formatScoreMax } from '../../utils/scoreNote'
import { Card, Eyebrow } from '../common/Card'
import { StatusBadge } from '../common/StatusBadge'

/** 수치 대신 '보류'·'미평가' 같은 상태를 표시할 때. 한글이 좁은 모바일 카드에 들어가도록 숫자보다 작게 */
function HeldValue({ children }: { children: string }) {
  return (
    <span className="font-display text-fg-subtle text-[30px] leading-[48px] sm:text-[40px] sm:leading-[60px]">
      {children}
    </span>
  )
}

/** speedKmh가 null이면 속도 보류 */
export function SpeedCard({ speedKmh }: { speedKmh: number | null }) {
  if (speedKmh === null) {
    return (
      <Card className="p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <Eyebrow>추정 슈팅 속도</Eyebrow>
          <StatusBadge>ON HOLD</StatusBadge>
        </div>
        <p className="pt-3">
          <HeldValue>보류</HeldValue>
        </p>
        <p className="text-fg-subtle pt-2 text-xs leading-4 break-keep">공은 추적했지만 속도는 계산하지 못했어요</p>
      </Card>
    )
  }
  return (
    // Card와 같은 모양이지만 overflow를 자르지 않는다 (좁은 모바일 카드에서 설명 툴팁이 잘리지 않도록)
    <div className="bg-card shadow-ring rounded-2xl p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Eyebrow>추정 슈팅 속도</Eyebrow>
        <StatusBadge tone="warn">ESTIMATED</StatusBadge>
      </div>
      <p className="flex items-end gap-2 pt-3">
        <span className="font-display text-fg text-[48px] leading-[48px] tabular-nums sm:text-[68px] sm:leading-[68px]">
          {speedKmh.toFixed(1)}
        </span>
        <span className="text-fg-muted pb-1.5 text-lg leading-7 font-medium">km/h</span>
      </p>
      <p className="text-fg-subtle flex items-center gap-1.5 pt-2 text-xs leading-4 break-keep">
        공을 찬 직후 구간의 평균값
        <span
          tabIndex={0}
          className="group relative inline-flex rounded-full"
          aria-label="속도 추정 방식 안내"
        >
          <img src={infoIcon} alt="" width={13} height={13} />
          <span
            role="tooltip"
            className="bg-surface text-fg-muted shadow-ring-strong pointer-events-none absolute bottom-full left-1/2 z-10 mb-2 w-56 -translate-x-1/2 rounded-lg p-3 text-xs leading-[18px] opacity-0 transition group-hover:opacity-100 group-focus:opacity-100"
          >
            공의 크기(지름 약 22cm)로 카메라와의 거리를 추정하고, 공을 찬 직후 날아가는 구간의 평균 속도를 계산합니다.
            최고 속도나 공을 차는 순간의 속도가 아닌, 단일 카메라 영상 기반 추정값입니다.
          </span>
        </span>
      </p>
    </div>
  )
}

const GOAL_LABEL: Record<GoalStatus, { text: string; color: string }> = {
  GOAL: { text: '골인', color: 'text-accent' },
  OUTSIDE: { text: '노골', color: 'text-danger' },
  // 영상만으로 골라인 통과를 확정할 수 없는 경우. 노골로 보이지 않도록 중립 색
  UNDETERMINED: { text: '판정 보류', color: 'text-fg-muted' },
}

/**
 * 판정 근거 문구. 영상 근거는 실측이 아니므로 확정 판정처럼 읽히지 않게 따로 표시한다 (백엔드 연동 가이드)
 */
const BASIS_COPY: Record<GoalBasis, { badge: string; note: string }> = {
  MEASURED_PLANE_ESTIMATE: { badge: '실측 판정', note: '골대 실측 정보로 골라인 통과를 계산했어요' },
  VIDEO_NET_AND_BALL_EVIDENCE: {
    badge: '영상 근거',
    note: '골망이 흔들리고 공이 골대 안에서 보였어요 · 실측이 아닌 영상 근거예요',
  },
  USER_REVIEW: { badge: '사용자 확인', note: '사용자가 확인한 결과예요' },
}

/**
 * 슈팅의 핵심 결과라 속도·점수와 비슷한 크기로 표시.
 * 서버가 화면용 판정(goal_verdict)을 보내면 그것을 근거와 함께 보여 주고, 없으면 계측 결과(goal)를 보여 준다
 */
export function GoalResult({ goal, verdict }: { goal: GoalStatus; verdict?: GoalVerdict }) {
  const status = verdict?.status ?? goal
  const label = GOAL_LABEL[status]
  const basis = verdict?.basis ? BASIS_COPY[verdict.basis] : null
  return (
    <p className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
      <span className="text-fg-muted text-sm leading-5">골인 여부</span>
      <span className={`font-display text-[36px] leading-10 tracking-[1px] ${label.color}`}>{label.text}</span>
      {basis && (
        <span className="flex flex-wrap items-center gap-x-2 gap-y-1 self-center">
          <StatusBadge tone={verdict?.basis === 'MEASURED_PLANE_ESTIMATE' ? 'accent' : 'warn'}>{basis.badge}</StatusBadge>
          <span className="text-fg-subtle text-xs leading-4 break-keep">{basis.note}</span>
        </span>
      )}
      {status === 'UNDETERMINED' && (
        <span className="text-fg-subtle text-xs leading-4 break-keep">영상만으로는 골라인 통과를 확정하기 어려워요</span>
      )}
    </p>
  )
}

interface ScoreCardProps {
  /** null이면 미평가 */
  score: number | null
  /** 만점. 측정하지 못한 항목이 빠지면 100보다 작다 */
  max: number
  /** 일부 근거로만 채점했는지 */
  partial: boolean
  /** 점수 이름 · 설명 (utils/scoreNote) */
  label: string
  note: string
}

export function ScoreCard({ score, max, partial, label, note }: ScoreCardProps) {
  const clamped = score === null || max <= 0 ? 0 : Math.max(0, Math.min(max, score))
  const percent = max > 0 ? (clamped / max) * 100 : 0
  return (
    <Card className="p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Eyebrow>{label}</Eyebrow>
        {score !== null && partial && <StatusBadge>PARTIAL</StatusBadge>}
      </div>
      {score === null ? (
        <p className="pt-3">
          <HeldValue>미평가</HeldValue>
        </p>
      ) : (
        <p className="flex items-end gap-2 pt-3">
          <span className="font-display text-fg text-[44px] leading-[44px] tabular-nums sm:text-[60px] sm:leading-[60px]">
            {score}
          </span>
          <span className="text-fg-muted pb-1.5 text-lg leading-7 font-medium">/ {formatScoreMax(max)}</span>
        </p>
      )}
      <div
        {...(score === null
          ? { 'aria-hidden': true }
          : { role: 'meter', 'aria-label': label, 'aria-valuemin': 0, 'aria-valuemax': max, 'aria-valuenow': clamped })}
        className="mt-3 h-1 overflow-hidden rounded-full bg-white/8"
      >
        <div
          className="from-accent to-track h-full origin-left rounded-full bg-gradient-to-r transition-[width] duration-700"
          style={{ width: `${percent}%` }}
        />
      </div>
      <p className="text-fg-subtle pt-2 text-xs leading-4 break-keep">{note}</p>
    </Card>
  )
}

/** 부분 결과에서 속도를 보류한 이유 (피드백 카드 자리에 표시). 다시 촬영하는 방법은 결과 위 RetakePrompt에 */
export function HoldReasonCard({ reason }: { reason: string }) {
  const copy = FAILURE_DETAIL_COPY[reason] ?? SPEED_HOLD_FALLBACK
  return (
    <Card className="col-span-2 flex-1 p-5 shadow-[0_0_0_1px_rgb(201_138_46/0.2)]">
      <Eyebrow>속도를 보류한 이유</Eyebrow>
      <p className="text-fg pt-3 text-sm leading-5 font-medium">{copy.title}</p>
      <p className="text-fg-muted pt-1 text-sm leading-[22.75px]">{copy.description}</p>
      <p className="text-fg-faint pt-3 font-mono text-[10px] leading-[15px] tracking-[1px]">{reason}</p>
    </Card>
  )
}

export function FeedbackCard({ feedback }: { feedback: string }) {
  return (
    <Card className="col-span-2 flex-1 p-5">
      <Eyebrow>SHOT FEEDBACK</Eyebrow>
      <p className="text-fg pt-3 text-sm leading-[22.75px]">{feedback}</p>
    </Card>
  )
}
