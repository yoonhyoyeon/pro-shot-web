/** 업로드를 시작하고 이 시간이 지나야 남은 시간을 보여 준다 (처음에는 속도가 들쭉날쭉하다) */
export const ETA_MIN_ELAPSED_MS = 2000

/** 파일을 다 보낸 뒤 서버 응답이 이 시간보다 늦으면 '서버 준비 중' 안내를 띄운다 */
export const SLOW_SERVER_MS = 5000

/**
 * 지금까지의 평균 속도로 남은 업로드 시간(초)을 추정한다. 아직 추정할 수 없으면 null.
 * 순간 속도는 네트워크에 따라 크게 흔들려 시간이 오락가락하므로 시작부터의 평균을 쓴다.
 */
export function estimateRemainingSec({
  loaded,
  total,
  elapsedMs,
}: {
  loaded: number
  total: number
  elapsedMs: number
}): number | null {
  if (elapsedMs < ETA_MIN_ELAPSED_MS || loaded <= 0 || total <= 0) return null
  if (loaded >= total) return 0
  return (total - loaded) / (loaded / elapsedMs) / 1000
}

/** 남은 시간 문구. 55초까지는 5초, 그 위로는 10초 단위로 올림 */
export function formatRemaining(sec: number): string {
  if (sec <= 3) return '곧 끝나요'
  if (sec <= 55) return `약 ${Math.ceil(sec / 5) * 5}초 남았어요`
  const rounded = Math.ceil(sec / 10) * 10
  const m = Math.floor(rounded / 60)
  const s = rounded % 60
  return `약 ${m}분${s ? ` ${s}초` : ''} 남았어요`
}

/** 1.234 MB 처럼 소수 한 자리 */
export const formatMB = (bytes: number) => (bytes / 1024 / 1024).toFixed(1)
