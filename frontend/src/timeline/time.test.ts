import { describe, expect, it } from 'vitest'
import {
  PPQ,
  clipDurationSeconds,
  clipLengthTicks,
  formatBarBeat,
  gridTicks,
  playbackRate,
  secondsToTicks,
  snap,
  ticksPerBar,
  ticksPerBeat,
  ticksToSeconds,
  type Tempo,
} from './time'

const FOUR_FOUR: Tempo = { bpm: 120, timeSigNum: 4, timeSigDen: 4 }
const SIX_EIGHT: Tempo = { bpm: 120, timeSigNum: 6, timeSigDen: 8 }

describe('단위 변환', () => {
  it('120 BPM에서 1박은 0.5초', () => {
    expect(ticksToSeconds(PPQ, 120)).toBe(0.5)
  })

  it('틱 → 초 → 틱 왕복이 원래 값으로 돌아온다', () => {
    for (const bpm of [60, 87.5, 128, 174]) {
      expect(secondsToTicks(ticksToSeconds(12345, bpm), bpm)).toBeCloseTo(12345, 6)
    }
  })

  it('박자표에 따라 한 박/한 마디 길이가 달라진다', () => {
    expect(ticksPerBeat(FOUR_FOUR)).toBe(960)
    expect(ticksPerBar(FOUR_FOUR)).toBe(3840)
    expect(ticksPerBeat(SIX_EIGHT)).toBe(480)
    expect(ticksPerBar(SIX_EIGHT)).toBe(2880)
  })
})

describe('클립 길이와 스트레치 모드', () => {
  // 128 BPM으로 만든 1마디 루프 (4박 = 1.875초) at 44.1kHz
  const loopStem = { sample_rate: 44100, bpm: 128 }
  const oneBarFrames = 1.875 * 44100

  it('none: 프로젝트 BPM이 바뀌어도 재생 시간은 그대로', () => {
    const clip = { length_frames: oneBarFrames, stretch_mode: 'none' as const }
    expect(clipDurationSeconds(clip, loopStem, 128)).toBeCloseTo(1.875)
    expect(clipDurationSeconds(clip, loopStem, 140)).toBeCloseTo(1.875)
  })

  it('none: 같은 길이라도 BPM이 빨라지면 더 많은 박을 차지한다', () => {
    const clip = { length_frames: oneBarFrames, stretch_mode: 'none' as const }
    expect(clipLengthTicks(clip, loopStem, 128)).toBeCloseTo(4 * PPQ)
    expect(clipLengthTicks(clip, loopStem, 140)).toBeGreaterThan(4 * PPQ)
  })

  it.each(['resample', 'stretch'] as const)('%s: BPM이 바뀌어도 항상 1마디를 유지한다', (mode) => {
    const clip = { length_frames: oneBarFrames, stretch_mode: mode }
    for (const bpm of [90, 128, 140, 174]) {
      expect(clipLengthTicks(clip, loopStem, bpm)).toBeCloseTo(4 * PPQ, 6)
    }
  })

  it('resample: 빠르게 하면 재생 속도가 올라간다 (피치도 같이)', () => {
    expect(playbackRate({ stretch_mode: 'resample' }, loopStem, 140)).toBeCloseTo(140 / 128)
    expect(playbackRate({ stretch_mode: 'stretch' }, loopStem, 140)).toBe(1) // stretch는 속도 대신 길이 처리
    expect(playbackRate({ stretch_mode: 'none' }, loopStem, 140)).toBe(1)
  })

  it('스템 BPM이 없으면 모드와 상관없이 none처럼 동작한다', () => {
    const noBpm = { sample_rate: 44100, bpm: null }
    const clip = { length_frames: 44100, stretch_mode: 'stretch' as const }
    expect(clipDurationSeconds(clip, noBpm, 140)).toBe(1)
  })
})

describe('그리드와 스냅', () => {
  it('그리드 칸 크기', () => {
    expect(gridTicks('bar', FOUR_FOUR)).toBe(3840)
    expect(gridTicks('beat', FOUR_FOUR)).toBe(960)
    expect(gridTicks('1/4', FOUR_FOUR)).toBe(240)
    expect(gridTicks('none', FOUR_FOUR)).toBe(1)
  })

  it('가장 가까운 칸으로 맞추고, 정확히 중간이면 뒤로 간다', () => {
    expect(snap(1000, 960)).toBe(960)
    expect(snap(1500, 960)).toBe(1920)
    expect(snap(480, 960)).toBe(960)
  })

  it('음수는 0으로 막는다 (타임라인 앞으로 끌어낸 경우)', () => {
    expect(snap(-500, 960)).toBe(0)
  })

  it('"마디.박" 표시', () => {
    expect(formatBarBeat(0, FOUR_FOUR)).toBe('1.1')
    expect(formatBarBeat(3840 * 16 + 960 * 2, FOUR_FOUR)).toBe('17.3')
    expect(formatBarBeat(2880 + 480, SIX_EIGHT)).toBe('2.2')
  })
})