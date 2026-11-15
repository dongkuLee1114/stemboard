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
  /** 재생 속도. 1이면 그대로 (resample 모드에서 피치도 같이 바뀜) */
  rate: number
  /** 타임 스트레치 배율 (stretch 모드). 1이 아니면 피치는 그대로 두고 길이를 늘인 버퍼를 쓴다 */
  scale: number
}

type StemFields = Pick<Stem, 'id' | 'sample_rate' | 'bpm'>

type ClipMode = Pick<Clip, 'stretch_mode'> & { pitch_semitones?: number }

/** 반음 → 주파수 배율 (+12 = 2배) */
export const pitchRatio = (clip: { pitch_semitones?: number }) => 2 ** ((clip.pitch_semitones ?? 0) / 12)

/**
 * 클립의 재생 속도 (= 피치 배율).
 * - resample: 프로젝트 BPM / 스템 BPM (테이프처럼 속도와 피치가 같이 바뀜)
 * - 피치: 반음만큼 더 빠르게/느리게. 길이는 clipStretch가 그만큼 미리 늘여 둬서 그대로 유지된다
 */
export function clipRate(clip: ClipMode, stem: Pick<Stem, 'bpm'>, projectBpm: number) {
  const tempo = clip.stretch_mode === 'resample' && stem.bpm !== null ? projectBpm / stem.bpm : 1
  return tempo * pitchRatio(clip)
}

/**
 * 버퍼를 피치 그대로 몇 배 길이로 늘여 둘지.
 * - stretch 모드: 스템 BPM / 프로젝트 BPM
 * - 피치: 피치 배율만큼 늘여 두고, 그만큼 빠르게 재생 → 길이는 원래대로, 높이만 바뀜
 */
export function clipStretch(clip: ClipMode, stem: Pick<Stem, 'bpm'>, projectBpm: number) {
  const tempo = clip.stretch_mode === 'stretch' && stem.bpm !== null ? stem.bpm / projectBpm : 1
  return tempo * pitchRatio(clip)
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
      const scale = clipStretch(clip, stem, bpm)
      const skipped = (Math.max(0, from - start) * rate) / scale // 클립 중간부터 틀 때 건너뛸 원본 시간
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
        scale,
      })
    }
  }
  return plan
}

// ---------- 믹서 ----------

/** -60 dB 이하는 완전히 0 (무음) */
export const dbToGain = (db: number) => (db <= -60 ? 0 : 10 ** (db / 20))

/**
 * 트랙의 실제 볼륨 배율. 꺼진 트랙은 0.
 * (솔로는 FL처럼 '다른 트랙들을 끄는 동작'이라 여기서는 꺼짐 여부만 보면 된다)
 */
export function trackGain(track: Pick<Track, 'gain_db' | 'muted'>) {
  return track.muted ? 0 : dbToGain(track.gain_db)
}
