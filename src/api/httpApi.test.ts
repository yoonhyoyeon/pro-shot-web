import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { errorCodeFromStatus, jobStateFromStatus, uploadFile } from './httpApi'

describe('errorCodeFromStatus: HTTP 상태 → 화면 오류 코드', () => {
  it.each([
    [0, 'NETWORK_ERROR'],
    [408, 'TIMEOUT'],
    [504, 'TIMEOUT'],
    [413, 'INVALID_VIDEO'],
    [415, 'INVALID_VIDEO'],
    [422, 'INVALID_VIDEO'],
    [500, 'SERVER_ERROR'],
    [503, 'SERVER_ERROR'],
  ])('%i → %s', (status, code) => {
    expect(errorCodeFromStatus(status)).toBe(code)
  })
})

describe('jobStateFromStatus: 결과 조회 상태 → 이어 받을 수 있는지', () => {
  it.each([
    [200, 'done'],
    [202, 'running'],
    [404, 'missing'],
    [500, null],
  ])('%i → %s', (status, state) => {
    expect(jobStateFromStatus(status)).toBe(state)
  })
})

/** 업로드 진행을 손으로 움직이는 가짜 XMLHttpRequest */
class FakeXhr {
  static last: FakeXhr
  upload: { onprogress?: (e: ProgressEvent) => void; onload?: () => void } = {}
  status = 0
  response: unknown = null
  responseType = ''
  onload?: () => void
  onerror?: () => void
  onabort?: () => void
  aborted = false
  constructor() {
    FakeXhr.last = this
  }
  open() {}
  send() {}
  abort() {
    this.aborted = true
    this.onabort?.()
  }
  progress(loaded: number, total: number) {
    this.upload.onprogress?.({ lengthComputable: true, loaded, total } as ProgressEvent)
  }
  respond(status: number, body: unknown) {
    this.status = status
    this.response = body
    this.onload?.()
  }
}

describe('uploadFile: 업로드 시간 제한', () => {
  const timeouts = { stallMs: 30_000, responseMs: 90_000 }
  beforeEach(() => {
    vi.useFakeTimers()
    vi.stubGlobal('XMLHttpRequest', FakeXhr)
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it('느린 네트워크에서 업로드가 120초를 넘겨도, 계속 진행 중이면 끊지 않는다', async () => {
    const onProgress = vi.fn()
    const promise = uploadFile('/analyses', new FormData(), { onProgress }, timeouts)
    // 12MB를 10초마다 0.5MB씩 240초 동안 보낸다
    for (let t = 1; t <= 24; t++) {
      vi.advanceTimersByTime(10_000)
      FakeXhr.last.progress(t * 500_000, 12_000_000)
    }
    FakeXhr.last.upload.onload?.()
    FakeXhr.last.respond(202, { id: 'job-1' })
    await expect(promise).resolves.toBe('job-1')
    expect(onProgress).toHaveBeenLastCalledWith(100, { loaded: 12_000_000, total: 12_000_000 })
  })

  it('보낸 양이 30초 동안 늘지 않으면 TIMEOUT', async () => {
    const promise = uploadFile('/analyses', new FormData(), {}, timeouts)
    FakeXhr.last.progress(1_000_000, 12_000_000)
    vi.advanceTimersByTime(30_000)
    await expect(promise).rejects.toMatchObject({ code: 'TIMEOUT' })
    expect(FakeXhr.last.aborted).toBe(true)
  })

  it('파일을 다 보낸 뒤에는 서버가 깨어나는 시간까지 기다린다 (30초는 기다리고, 90초가 넘으면 TIMEOUT)', async () => {
    const onSent = vi.fn()
    const promise = uploadFile('/analyses', new FormData(), { onSent }, timeouts)
    FakeXhr.last.progress(3_000_000, 3_000_000)
    FakeXhr.last.upload.onload?.()
    expect(onSent).toHaveBeenCalledOnce()
    vi.advanceTimersByTime(60_000)
    expect(FakeXhr.last.aborted).toBe(false)
    vi.advanceTimersByTime(30_000)
    await expect(promise).rejects.toMatchObject({ code: 'TIMEOUT' })
  })

  it('사용자가 취소하면 TIMEOUT이 아니라 AbortError', async () => {
    const controller = new AbortController()
    const promise = uploadFile('/analyses', new FormData(), { signal: controller.signal }, timeouts)
    controller.abort()
    await expect(promise).rejects.toMatchObject({ name: 'AbortError' })
  })

  it('연결 오류는 NETWORK_ERROR, 서버 오류 응답은 상태 코드로 구분', async () => {
    const offline = uploadFile('/analyses', new FormData(), {}, timeouts)
    FakeXhr.last.onerror?.()
    await expect(offline).rejects.toMatchObject({ code: 'NETWORK_ERROR' })

    const server = uploadFile('/analyses', new FormData(), {}, timeouts)
    FakeXhr.last.respond(503, { error_code: 'ANALYSIS_UNAVAILABLE' })
    await expect(server).rejects.toMatchObject({ code: 'SERVER_ERROR', rawCode: 'ANALYSIS_UNAVAILABLE' })
  })
})
