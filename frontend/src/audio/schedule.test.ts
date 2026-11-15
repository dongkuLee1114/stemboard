import { describe, expect, it } from 'vitest'
import type { Clip, Track } from '../api'
import { PPQ } from '../timeline/time'
import { dbToGain, planPlayback, trackGain } from './schedule'

const BAR = 4 * PPQ
// 120 BPM: 1박 = 0.5초, 1마디 = 2초
const BPM = 120

const stems = new Map([
  [1, { id: 1, sample_rate: 48000, bpm: null }], // 2초짜리 원샷
  [2, { id: 2, sample_rate: 44100, bpm: 60 }], // 60 BPM 루프
])

function clip(id: number, stemId: number, start: number, extra: Partial<Clip> = {}): Clip {
  return {
    id,
    track_id: 1,
    pitch_semitones: 0,
    stem_id: stemId,
    start_tick: start,
    offset_frames: 0,
    length_frames: stemId === 1 ? 96000 : 88200, // 둘 다 원본 2초
    stretch_mode: 'none',
    ...extra,
  }
}

const tracksOf = (...clips: Clip[]) => [{ id: 1, clips } as unknown as Track]

describe('재생 계획', () => {
  it('처음부터 재생: 클립 시작 시각이 그대로 when이 된다', () => {
    const plan = planPlayback(tracksOf(clip(1, 1, 0), clip(2, 1, BAR * 2)), stems, BPM, 0)
    expect(plan.map((p) => p.when)).toEqual([0, 4])
    expect(plan[0]).toMatchObject({ offset: 0, duration: 2, rate: 1 })
  })

  it('중간부터 재생: 뒤에 있는 클립은 그만큼 당겨진다', () => {
    const plan = planPlayback(tracksOf(clip(1, 1, BAR * 2)), stems, BPM, BAR) // 2초 지점부터
    expect(plan[0].when).toBe(2)
  })

  it('클립 한가운데부터 재생: 원본도 그만큼 건너뛴다', () => {
    const plan = planPlayback(tracksOf(clip(1, 1, 0)), stems, BPM, PPQ) // 0.5초 지점
    expect(plan[0]).toMatchObject({ when: 0, offset: 0.5, duration: 1.5 })
  })

  it('이미 끝난 클립은 빠진다 (끝나는 정확한 지점 포함)', () => {
    expect(planPlayback(tracksOf(clip(1, 1, 0)), stems, BPM, BAR)).toEqual([]) // 2초짜리가 2초에서
  })

  it('잘린 클립(offset)은 원본의 그 지점부터', () => {
    const plan = planPlayback(tracksOf(clip(1, 1, 0, { offset_frames: 24000, length_frames: 48000 })), stems, BPM, 0)
    expect(plan[0]).toMatchObject({ offset: 0.5, duration: 1 })
  })

  it('resample: 60 BPM 루프를 120 BPM에서 2배속으로', () => {
    const plan = planPlayback(tracksOf(clip(1, 2, 0, { stretch_mode: 'resample' })), stems, BPM, 0)
    expect(plan[0]).toMatchObject({ rate: 2, duration: 2 }) // 원본 2초를 2배속 → 실제 1초
  })

  it('resample 클립 중간부터: 건너뛰는 원본 시간도 속도만큼', () => {
    // 실제 1초짜리 클립의 0.5초 지점 = 원본 1초 지점
    const plan = planPlayback(tracksOf(clip(1, 2, 0, { stretch_mode: 'resample' })), stems, BPM, PPQ)
    expect(plan[0]).toMatchObject({ when: 0, offset: 1, duration: 1, rate: 2 })
  })

  it('stretch: 속도는 그대로(피치 유지), 원본 2초를 0.5배 길이로 → 실제 1초', () => {
    const [p] = planPlayback(tracksOf(clip(1, 2, 0, { stretch_mode: 'stretch' })), stems, BPM, 0)
    expect(p).toMatchObject({ rate: 1, scale: 0.5, offset: 0, duration: 2 })
  })

  it('stretch 클립 중간부터: 타임라인 0.5초 = 원본 1초 지점', () => {
    const [p] = planPlayback(tracksOf(clip(1, 2, 0, { stretch_mode: 'stretch' })), stems, BPM, PPQ)
    expect(p).toMatchObject({ when: 0, offset: 1, duration: 1, rate: 1, scale: 0.5 })
  })

  it('피치 +12: 버퍼를 2배로 늘이고 2배속 → 길이 그대로, 한 옥타브 위', () => {
    const [p] = planPlayback(tracksOf(clip(1, 1, 0, { pitch_semitones: 12 })), stems, BPM, 0)
    expect(p).toMatchObject({ rate: 2, scale: 2, offset: 0, duration: 2 })
    expect((p.duration * p.scale) / p.rate).toBe(2) // 타임라인에서 2초 그대로
  })

  it('피치 −12 + resample: 템포 배율과 피치 배율이 곱해진다', () => {
    const [p] = planPlayback(tracksOf(clip(1, 2, 0, { stretch_mode: 'resample', pitch_semitones: -12 })), stems, BPM, 0)
    expect(p.rate).toBeCloseTo(2 * 0.5) // 템포 2배 × 피치 반
    expect(p.scale).toBeCloseTo(0.5)
  })

  it('피치 +7 + stretch: 버퍼 배율 = 템포(0.5) × 피치(1.498)', () => {
    const [p] = planPlayback(tracksOf(clip(1, 2, 0, { stretch_mode: 'stretch', pitch_semitones: 7 })), stems, BPM, 0)
    expect(p.rate).toBeCloseTo(2 ** (7 / 12))
    expect(p.scale).toBeCloseTo(0.5 * 2 ** (7 / 12))
  })

  it('원본 남은 길이 / 속도 = 타임라인에서 남은 시간 (항상 일치, 피치와 상관없이)', () => {
    for (const [mode, pitch] of [
      ['none', 0],
      ['resample', 0],
      ['stretch', 0],
      ['none', 5],
      ['resample', -3],
      ['stretch', 12],
    ] as const) {
      for (const from of [0, 100, 777, PPQ, 1500]) {
        const [p] = planPlayback(tracksOf(clip(1, 2, 0, { stretch_mode: mode, pitch_semitones: pitch })), stems, BPM, from)
        const clipEnd = mode === 'none' ? 2 : 1 // 초
        const playheadSec = (from / PPQ) * 0.5
        expect((p.duration * p.scale) / p.rate).toBeCloseTo(clipEnd - playheadSec, 9)
      }
    }
  })

  it('스템 정보가 없는 클립은 건너뛴다', () => {
    expect(planPlayback(tracksOf(clip(1, 99, 0)), stems, BPM, 0)).toEqual([])
  })
})

describe('믹서', () => {
  it('dB → 배율', () => {
    expect(dbToGain(0)).toBe(1)
    expect(dbToGain(-6)).toBeCloseTo(0.501, 3)
    expect(dbToGain(6)).toBeCloseTo(1.995, 3)
    expect(dbToGain(-60)).toBe(0)
  })

  const t = (o: Partial<Track>) => ({ gain_db: 0, muted: false, ...o })

  it('꺼진 트랙은 0, 켜진 트랙은 볼륨대로', () => {
    expect(trackGain(t({ muted: true }))).toBe(0)
    expect(trackGain(t({ gain_db: -6 }))).toBeCloseTo(0.501, 3)
  })
})
