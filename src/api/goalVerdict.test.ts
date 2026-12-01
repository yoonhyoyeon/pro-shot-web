import { describe, expect, it } from 'vitest'
import { interpretResult, toGoalVerdict, type ServerAnalysisResult } from './serverMapping'

describe('toGoalVerdict: 화면용 골인 판정 (11/30 goal_verdict)', () => {
  it('영상 근거 골인은 근거와 함께 옮긴다', () => {
    expect(
      toGoalVerdict({ status: 'GOAL', basis: 'VIDEO_NET_AND_BALL_EVIDENCE', evidence_frames: [66, 70] }),
    ).toEqual({ status: 'GOAL', basis: 'VIDEO_NET_AND_BALL_EVIDENCE', evidence_frames: [66, 70] })
  })

  it('판정 보류는 근거 없이', () => {
    expect(toGoalVerdict({ status: 'UNDETERMINED', basis: null, evidence_frames: [] })).toEqual({
      status: 'UNDETERMINED',
      basis: null,
      evidence_frames: [],
    })
  })

  it('근거가 없거나 모르는 근거의 골인은 확정처럼 보이지 않게 판정 보류로 낮춘다', () => {
    expect(toGoalVerdict({ status: 'GOAL', basis: null })?.status).toBe('UNDETERMINED')
    expect(toGoalVerdict({ status: 'OUTSIDE', basis: 'SOMETHING_NEW' })?.status).toBe('UNDETERMINED')
  })

  it('없거나 모르는 판정 값이면 undefined (이전 서버는 계측 결과를 그대로 표시)', () => {
    expect(toGoalVerdict(undefined)).toBeUndefined()
    expect(toGoalVerdict(null)).toBeUndefined()
    expect(toGoalVerdict({ status: 'MAYBE' as never, basis: null })).toBeUndefined()
  })
})

/** 실제 서버 응답(video14, 2026-11-30)에서 판정과 관련된 항목. 궤적은 앞부분만 */
const VIDEO14: ServerAnalysisResult = {
  status: 'ANALYSIS_FAILED',
  failure_reason: 'FIT_FAILED',
  failure_detail: 'REPROJECTION_MISMATCH',
  goal: false,
  goal_status: 'UNDETERMINED',
  goal_verdict: { status: 'GOAL', basis: 'VIDEO_NET_AND_BALL_EVIDENCE', evidence_frames: [66, 70, 75, 79, 82, 84, 85, 87, 88, 90] },
  score: 46,
  score_max: 60,
  score_partial: true,
  score_status: 'EVALUATED',
  speed_kmh: 0,
  trajectory: [0, 1, 2, 3, 4, 5, 6, 7].map((i) => ({ frame: 40 + i * 2, x: 900 + i * 30, y: 800 - i * 40 })),
  fps: 30,
  frame_size: { width: 1920, height: 1080 },
  confidence: 0.98,
  processing_time_sec: 29.5,
  trajectory_image: 'x.jpg',
  comment: '',
}

it('실제 응답: 계측은 보류지만 화면에는 영상 근거 골인을 보여 주고, 점수는 영상 참고 점수로 둔다', () => {
  const outcome = interpretResult(VIDEO14, { videoUrl: 'v', imageUrl: 'i' })
  expect(outcome.type).toBe('result')
  if (outcome.type !== 'result') return
  expect(outcome.result.status).toBe('PARTIAL')
  expect(outcome.result.goal).toBe('UNDETERMINED')
  expect(outcome.result.goal_verdict).toMatchObject({ status: 'GOAL', basis: 'VIDEO_NET_AND_BALL_EVIDENCE' })
  expect(outcome.result.score).toBe(46)
})
