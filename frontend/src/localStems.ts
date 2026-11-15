// 이 브라우저에서 방금 올린 스템: 원본 파일과 파형을 기억해 둔다.
// 올린 사람은 서버(R2)에서 같은 파일을 다시 받지 않고 바로 재생·파형 표시 → 배치가 즉시 된다.
// (페이지를 새로 열면 사라지고, 그때부터는 R2에서 받아 브라우저 캐시에 둔다)

import type { Peaks } from './api'

const files = new Map<number, Blob>()
const peaks = new Map<number, Peaks>()

export function rememberUpload(stemId: number, file: Blob, stemPeaks?: Peaks) {
  files.set(stemId, file)
  if (stemPeaks) peaks.set(stemId, stemPeaks)
}

export const localFile = (stemId: number): Blob | undefined => files.get(stemId)
export const localPeaks = (stemId: number): Peaks | undefined => peaks.get(stemId)

export function forgetLocal(stemIds: Iterable<number>) {
  for (const id of stemIds) {
    files.delete(id)
    peaks.delete(id)
  }
}
