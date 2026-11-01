import type { Clip, Stem, Track } from '../api'
import { clipDurationSeconds, ticksToSeconds } from '../timeline/time'

/**
 * 재생 계획: "어느 클립을, 재생 시작 후 몇 초에, 원본의 어디부터 얼마만큼, 어떤 속도로" 틀지.
 * Web Audio와 상관없는 순수 계산이라 테스트로 정확성을 확인한다.
 * 실시간 재생과 나중의 오프라인 렌더(익스포트)가 같은 계획을 쓴다.
 */
export interface ScheduledClip {
  clipId: number
  trackId: number
  stemId: number
  /** 재생 시작 시점으로부터 몇 초 뒤에 시작하는지 */
  when: number
  /** 원본(스템)에서 몇 초 지점부터 */
  offset: number
  /** 원본 기준 몇 초 분량을 (재생 속도가 다르면 실제 재생 시간은 duration / rate) */
  duration: number
  /** 재생 속도. 1이면 그대로 */
  rate: number
}

type StemFields = Pick<Stem, 'id' | 'sample_rate' | 'bpm'>

/**
 * 클립의 재생 속도.
 * - none: 1
 * - resample: 프로젝트 BPM / 스템 BPM (속도와 피치가 같이 바뀜)
 * - stretch: 피치 유지 타임스트레치는 아직 없어서, 지금은 resample과 같은 속도로 튼다
 *   (길이는 맞고 피치만 같이 바뀜). 타임스트레치 단계에서 교체할 자리.
 */
export function clipRate(clip: Pick<Clip, 'stretch_mode'>, stem: Pick<Stem, 'bpm'>, projectBpm: number) {
  if (clip.stretch_mode === 'none' || stem.bpm === null) return 1
  return projectBpm / stem.bpm
}

const MIN_DURATION = 1e-6

export function planPlayback(
  tracks: Track[],
  stems: Map<number, StemFields>,
  bpm: number,
  fromTick: number,
): ScheduledClip[] {
  const from = ticksToSeconds(fromTick, bpm)
  const plan: ScheduledClip[] = []

  for (const track of tracks) {
    for (const clip of track.clips) {
      const stem = stems.get(clip.stem_id)
      if (!stem) continue

      const start = ticksToSeconds(clip.start_tick, bpm)
      const end = start + clipDurationSeconds(clip, stem, bpm)
      if (end <= from) continue // 이미 지나간 클립

      const rate = clipRate(clip, stem, bpm)
      const skipped = Math.max(0, from - start) * rate // 클립 중간부터 틀 때 건너뛸 원본 시간
      const duration = clip.length_frames / stem.sample_rate - skipped
      if (duration <= MIN_DURATION) continue

      plan.push({
        clipId: clip.id,
        trackId: track.id,
        stemId: stem.id,
        when: Math.max(0, start - from),
        offset: clip.offset_frames / stem.sample_rate + skipped,
        duration,
        rate,
      })
    }
  }
  return plan
}

// ---------- 믹서 ----------

/** -60 dB 이하는 완전히 0 (무음) */
export const dbToGain = (db: number) => (db <= -60 ? 0 : 10 ** (db / 20))

/**
 * 트랙의 실제 볼륨 배율.
 * 뮤트면 0, 솔로된 트랙이 하나라도 있으면 솔로 아닌 트랙은 0.
 */
export function trackGain(track: Pick<Track, 'gain_db' | 'muted' | 'solo'>, anySolo: boolean) {
  if (track.muted) return 0
  if (anySolo && !track.solo) return 0
  return dbToGain(track.gain_db)
}

export const hasSolo = (tracks: Pick<Track, 'solo'>[]) => tracks.some((t) => t.solo)
