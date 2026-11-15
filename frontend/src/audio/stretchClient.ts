import { timeStretch } from './stretch'

/**
 * AudioBuffer를 피치 그대로 scale배 길이로 (계산은 별도 스레드에서).
 * 워커를 못 쓰는 환경(테스트 등)이면 그냥 여기서 계산한다.
 */
export async function stretchBuffer(ctx: BaseAudioContext, buffer: AudioBuffer, scale: number): Promise<AudioBuffer> {
  const input = Array.from({ length: buffer.numberOfChannels }, (_, c) => buffer.getChannelData(c).slice())
  const channels = await stretchChannels(input, scale, buffer.sampleRate)
  const out = ctx.createBuffer(channels.length, channels[0].length || 1, buffer.sampleRate)
  channels.forEach((data, c) => out.copyToChannel(data, c))
  return out
}

type Pending = { resolve: (channels: Float32Array<ArrayBuffer>[]) => void; reject: (err: Error) => void }

let worker: Worker | null | undefined
const pending = new Map<number, Pending>()
let nextId = 1

function getWorker(): Worker | null {
  if (worker !== undefined) return worker
  try {
    worker = new Worker(new URL('./stretch.worker.ts', import.meta.url), { type: 'module' })
    worker.onmessage = (e: MessageEvent<{ id: number; channels?: Float32Array<ArrayBuffer>[]; error?: string }>) => {
      const job = pending.get(e.data.id)
      if (!job) return
      pending.delete(e.data.id)
      if (e.data.channels) job.resolve(e.data.channels)
      else job.reject(new Error(`타임 스트레치 실패: ${e.data.error}`))
    }
    worker.onerror = (e) => {
      // 워커가 죽으면 기다리던 작업은 실패로 끝내고, 다음부터는 여기서 직접 계산
      for (const job of pending.values()) job.reject(new Error(`타임 스트레치 실패: ${e.message}`))
      pending.clear()
      worker = null
    }
  } catch {
    worker = null
  }
  return worker
}

export function stretchChannels(channels: Float32Array[], scale: number, sampleRate: number): Promise<Float32Array<ArrayBuffer>[]> {
  const w = getWorker()
  if (!w) return Promise.resolve().then(() => timeStretch(channels, scale, sampleRate))
  const id = nextId++
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject })
    w.postMessage({ id, channels, scale, sampleRate }, channels.map((c) => c.buffer))
  })
}
