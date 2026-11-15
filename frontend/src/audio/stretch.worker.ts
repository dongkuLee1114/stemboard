// 타임 스트레치를 화면과 다른 스레드에서 계산한다 (긴 스템이면 몇 초 걸려서, 그동안 화면이 멈추지 않게)
import { timeStretch } from './stretch'

interface Request {
  id: number
  channels: Float32Array[]
  scale: number
  sampleRate: number
}

const scope = self as unknown as {
  onmessage: ((e: MessageEvent<Request>) => void) | null
  postMessage(message: unknown, transfer?: Transferable[]): void
}

scope.onmessage = (e) => {
  const { id, channels, scale, sampleRate } = e.data
  try {
    const out = timeStretch(channels, scale, sampleRate)
    scope.postMessage({ id, channels: out }, out.map((c) => c.buffer))
  } catch (err) {
    scope.postMessage({ id, error: err instanceof Error ? err.message : String(err) })
  }
}
