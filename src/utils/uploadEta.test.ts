import { describe, expect, it } from 'vitest'
import { estimateRemainingSec, formatMB, formatRemaining } from './uploadEta'

describe('estimateRemainingSec: 평균 속도로 남은 업로드 시간 추정', () => {
  it('시작 2초 전에는 속도가 들쭉날쭉해 추정하지 않는다', () => {
    expect(estimateRemainingSec({ loaded: 100_000, total: 1_000_000, elapsedMs: 1500 })).toBeNull()
  })
  it('아직 보낸 양이 없으면 추정하지 않는다', () => {
    expect(estimateRemainingSec({ loaded: 0, total: 1_000_000, elapsedMs: 5000 })).toBeNull()
  })
  it('10초에 1MB를 보냈고 3MB 남았으면 30초', () => {
    expect(estimateRemainingSec({ loaded: 1_000_000, total: 4_000_000, elapsedMs: 10_000 })).toBeCloseTo(30)
  })
  it('다 보냈으면 0', () => {
    expect(estimateRemainingSec({ loaded: 4_000_000, total: 4_000_000, elapsedMs: 10_000 })).toBe(0)
  })
})

describe('formatRemaining: 남은 시간 문구', () => {
  it.each([
    [2, '곧 끝나요'],
    [12, '약 15초 남았어요'],
    [55, '약 55초 남았어요'],
    [59, '약 1분 남았어요'],
    [61, '약 1분 10초 남았어요'],
    [118, '약 2분 남았어요'],
    [125, '약 2분 10초 남았어요'],
  ])('%d초 → %s', (sec, text) => {
    expect(formatRemaining(sec)).toBe(text)
  })
})

it('formatMB: 소수 한 자리 MB', () => {
  expect(formatMB(3_599_754)).toBe('3.4')
})
