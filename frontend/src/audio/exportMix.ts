import type { Stem, Track } from '../api'
import { clipDurationSeconds, ticksToSeconds } from '../timeline/time'
import { activeEffects } from './dsp'
import { AudioEngine, type MixOptions } from './engine'
import { trackGain } from './schedule'

/**
 * 내보내기: 지금 들리는 그대로(볼륨·팬·뮤트·솔로·이펙트·링 모듈·마스터)를 오프라인으로 빠르게 렌더한다.
 * 재생 엔진과 같은 그래프·같은 재생 계획을 쓰므로, 들은 소리와 파일이 같다.
 */

/** 딜레이·리버브가 있으면 곡 끝 뒤로 울림이 남는다. 그만큼 더 렌더하고 무음이 된 곳에서 자른다 */
export const TAIL_WITH_EFFECTS_SEC = 12
export const TAIL_PLAIN_SEC = 0.3
/** 이보다 작으면 무음으로 본다 (−100 dBFS, 24비트의 최소 단위 근처) */
export const SILENCE = 1e-5

/** 들리는 트랙(꺼지지 않은)의 마지막 클립이 끝나는 시각 (초) */
export function songEndSeconds(tracks: Track[], stems: Pick<Stem, 'id' | 'sample_rate' | 'bpm'>[], bpm: number): number {
  const byId = new Map(stems.map((s) => [s.id, s]))
  let end = 0
  for (const track of tracks) {
    if (trackGain(track) === 0) continue
    for (const clip of track.clips) {
      const stem = byId.get(clip.stem_id)
      if (stem) end = Math.max(end, ticksToSeconds(clip.start_tick, bpm) + clipDurationSeconds(clip, stem, bpm))
    }
  }
  return end
}

/** 곡 끝 뒤로 얼마나 더 렌더할지 */
export function tailSeconds(tracks: Track[], proFeatures: boolean): number {
  const ringing = tracks.some(
    (t) => trackGain(t) > 0 && activeEffects(t, proFeatures).some((e) => e.type === 'delay' || e.type === 'reverb'),
  )
  return ringing ? TAIL_WITH_EFFECTS_SEC : TAIL_PLAIN_SEC
}

/**
 * 끝의 무음을 잘라낸 길이 (프레임). 곡 끝(minFrames)까지는 항상 남기고,
 * 그 뒤는 마지막으로 소리가 있는 곳 + 짧은 여유(pad)까지
 */
export function trimmedLength(channels: Float32Array[], minFrames: number, pad: number): number {
  const length = channels[0]?.length ?? 0
  let last = -1
  for (const data of channels) {
    for (let i = length - 1; i > last; i--) {
      if (Math.abs(data[i]) > SILENCE) {
        last = i
        break
      }
    }
  }
  return Math.min(length, Math.max(minFrames, last + 1 + pad))
}

/** 가장 큰 샘플 크기 (1 = 0 dBFS). 1을 넘으면 정수 WAV에서는 잘린다 */
export function peakOf(channels: Float32Array[]): number {
  let peak = 0
  for (const data of channels)
    for (let i = 0; i < data.length; i++) {
      const v = Math.abs(data[i])
      if (v > peak) peak = v
    }
  return peak
}

export interface RenderResult {
  channels: Float32Array<ArrayBuffer>[]
  sampleRate: number
  seconds: number
  peak: number
}

/**
 * 곡 전체를 렌더한다. onProgress(0~1)로 진행률을 알린다.
 * source: 재생 엔진 (샘플레이트가 같으면 이미 받아서 풀어 둔 스템을 그대로 쓴다)
 */
export async function renderMix(
  source: AudioEngine,
  project: { tracks: Track[]; stems: Stem[]; bpm: number },
  mix: MixOptions,
  sampleRate: number,
  onProgress?: (fraction: number) => void,
): Promise<RenderResult> {
  const { tracks, stems, bpm } = project
  const end = songEndSeconds(tracks, stems, bpm)
  if (end <= 0) throw new Error('내보낼 소리가 없어요 (켜진 트랙에 클립이 없음)')

  // 컴프의 미리 보기 지연은 1초를 넘지 않는다. 넉넉히 더 렌더하고 앞에서 정확히 잘라낸다
  const maxLatency = 1
  const total = end + tailSeconds(tracks, mix.proFeatures) + maxLatency
  const ctx = new OfflineAudioContext({ numberOfChannels: 2, length: Math.ceil(total * sampleRate), sampleRate })
  const engine = new AudioEngine(() => ctx as unknown as AudioContext, source)
  const latency = await engine.scheduleAll(tracks, stems, bpm, mix)

  // 진행률: 렌더를 5%마다 잠깐 멈춰서 알린다
  if (onProgress) {
    const steps = 20
    for (let k = 1; k < steps; k++) {
      const at = (total * k) / steps
      ctx.suspend(at).then(
        () => {
          onProgress(k / steps)
          void ctx.resume()
        },
        () => {}, // 렌더 단위(128샘플)에 겹쳐 등록이 안 되면 그 단계만 건너뜀
      )
    }
  }
  const rendered = await ctx.startRendering()
  onProgress?.(1)

  const skip = Math.round(latency * sampleRate)
  const full = Array.from({ length: rendered.numberOfChannels }, (_, c) => rendered.getChannelData(c).subarray(skip))
  const length = trimmedLength(full, Math.ceil(end * sampleRate), Math.round(0.05 * sampleRate))
  const channels = full.map((data) => data.slice(0, length))
  return { channels, sampleRate, seconds: length / sampleRate, peak: peakOf(channels) }
}

/** 파일 이름에 못 쓰는 글자를 바꾼다 */
export function exportFileName(projectName: string, bpm: number): string {
  const base =
    Array.from(projectName, (ch) => (ch.charCodeAt(0) < 32 ? '_' : ch))
      .join('')
      .replace(/[\\/:*?"<>|]+/g, '_')
      .trim() || 'Stemboard'
  return `${base} (${Number(bpm.toFixed(2))} BPM).wav`
}
