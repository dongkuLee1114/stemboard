import type { Peaks } from '../api'

/**
 * 클립 폭이 width px일 때, col번째 세로줄이 원본의 어느 샘플 구간을 그리는지.
 * 클립은 원본의 [offset, offset + length) 구간을 width에 고르게 펼쳐 그린다.
 * (resample/stretch로 늘어나도 폭이 이미 그만큼 늘어 있으니 같은 계산으로 맞는다)
 */
export function columnFrames(offsetFrames: number, lengthFrames: number, width: number, col: number) {
  const perCol = lengthFrames / width
  return [offsetFrames + col * perCol, offsetFrames + (col + 1) * perCol] as const
}

/** 샘플 구간 [start, end)의 최솟값·최댓값 (-1 ~ 1). 피크가 없는 구간이면 null */
export function rangeMinMax(peaks: Peaks, start: number, end: number): [number, number] | null {
  const count = peaks.data.length / 2
  const first = Math.max(0, Math.floor(start / peaks.samplesPerPeak))
  // 한 줄이 피크 하나보다 좁아도(확대 시) 최소 피크 하나는 본다
  const last = Math.min(count, Math.max(first + 1, Math.ceil(end / peaks.samplesPerPeak)))
  if (first >= last) return null

  let min = 127
  let max = -127
  for (let i = first; i < last; i++) {
    min = Math.min(min, peaks.data[i * 2])
    max = Math.max(max, peaks.data[i * 2 + 1])
  }
  return [min / 127, max / 127]
}
