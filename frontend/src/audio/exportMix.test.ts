import { describe, expect, it } from 'vitest'
import type { Clip, Effect, Track } from '../api'
import { PPQ } from '../timeline/time'
import { exportFileName, peakOf, songEndSeconds, tailSeconds, TAIL_PLAIN_SEC, TAIL_WITH_EFFECTS_SEC, trimmedLength } from './exportMix'

const stems = [
  { id: 1, sample_rate: 48000, bpm: null }, // 2초 원샷
  { id: 2, sample_rate: 44100, bpm: 60 }, // 60 BPM 루프 (2초)
]
const clip = (stem_id: number, start_tick: number, o: Partial<Clip> = {}): Clip => ({
  id: Math.random(),
  track_id: 1,
  pitch_semitones: 0,
  stem_id,
  start_tick,
  offset_frames: 0,
  length_frames: stem_id === 1 ? 96000 : 88200,
  stretch_mode: 'none',
  ...o,
})
const track = (clips: Clip[], o: Partial<Track> = {}) => ({ id: 1, gain_db: 0, muted: false, effects: [], clips, ...o }) as unknown as Track

describe('songEndSeconds', () => {
  it('마지막 클립의 끝 (120 BPM: 1박 = 0.5초)', () => {
    expect(songEndSeconds([track([clip(1, 0), clip(1, PPQ * 4)])], stems, 120)).toBeCloseTo(4)
  })
  it('스트레치 클립은 늘어난 길이로', () => {
    // 60 BPM 루프 2초를 120 BPM에 맞추면 1초
    expect(songEndSeconds([track([clip(2, 0, { stretch_mode: 'stretch' })])], stems, 120)).toBeCloseTo(1)
  })
  it('꺼진 트랙은 세지 않는다', () => {
    const tracks = [track([clip(1, 0)]), track([clip(1, PPQ * 40)], { muted: true })]
    expect(songEndSeconds(tracks, stems, 120)).toBeCloseTo(2)
    expect(songEndSeconds([], stems, 120)).toBe(0)
  })
})

describe('tailSeconds', () => {
  const fx = (type: Effect['type'], enabled = true) => ({ id: 1, type, enabled, position: 0, params: {} }) as unknown as Effect
  it('딜레이·리버브가 켜져 있으면 울림만큼 길게 (Free 플랜이면 이펙트가 없으니 짧게)', () => {
    expect(tailSeconds([track([], { effects: [fx('reverb')] })], true)).toBe(TAIL_WITH_EFFECTS_SEC)
    expect(tailSeconds([track([], { effects: [fx('delay')] })], true)).toBe(TAIL_WITH_EFFECTS_SEC)
    expect(tailSeconds([track([], { effects: [fx('reverb')] })], false)).toBe(TAIL_PLAIN_SEC)
    expect(tailSeconds([track([], { effects: [fx('reverb', false)] })], true)).toBe(TAIL_PLAIN_SEC)
    expect(tailSeconds([track([], { effects: [fx('eq')] })], true)).toBe(TAIL_PLAIN_SEC)
  })
})

describe('trimmedLength', () => {
  it('곡 끝 뒤의 무음은 자르고, 울림은 남긴다', () => {
    const a = new Float32Array(1000)
    const b = new Float32Array(1000)
    a[100] = 0.5
    b[700] = 0.001 // 오른쪽 채널에만 남은 울림
    expect(trimmedLength([a, b], 200, 10)).toBe(711)
  })
  it('곡 끝(min)까지는 무음이어도 남긴다', () => {
    expect(trimmedLength([new Float32Array(1000)], 500, 10)).toBe(500)
  })
  it('렌더 길이를 넘지 않는다', () => {
    const a = new Float32Array(100).fill(0.1)
    expect(trimmedLength([a], 50, 10)).toBe(100)
  })
})

describe('기타', () => {
  it('피크', () => {
    expect(peakOf([Float32Array.from([0.1, -0.8]), Float32Array.from([0.5])])).toBeCloseTo(0.8)
  })
  it('파일 이름', () => {
    expect(exportFileName('My Song: v2/final', 128)).toBe('My Song_ v2_final (128 BPM).wav')
    expect(exportFileName('  ', 92.555)).toBe('Stemboard (92.56 BPM).wav')
  })
})
