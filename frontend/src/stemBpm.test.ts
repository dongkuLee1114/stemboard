import { describe, expect, it } from 'vitest'
import { guessBpm, parseBpmInput } from './stemBpm'

describe('guessBpm', () => {
  it.each([
    ['Drums 128bpm.wav', 128],
    ['bass_loop_140_BPM.wav', 140],
    ['BPM92.5 - keys.wav', 92.5],
    ['vox-bpm-174.wav', 174],
    ['Pad (85 bpm).wav', 85],
  ])('%s → %s (확실)', (name, bpm) => {
    expect(guessBpm(name)).toEqual({ bpm, sure: true })
  })

  it.each([
    ['drums_128.wav', 128],
    ['02 Bass 120.wav', 120],
  ])('%s → %s (제안만)', (name, bpm) => {
    expect(guessBpm(name)).toEqual({ bpm, sure: false })
  })

  it.each(['01 Kick.wav', 'vocal_take_3.wav', 'mix 2024.wav', 'song_120_140.wav', 'hz48.wav'])('%s → 없음', (name) => {
    expect(guessBpm(name)).toBeNull()
  })
})

describe('parseBpmInput', () => {
  it('숫자는 BPM, 빈칸은 지우기, 이상한 값은 무시', () => {
    expect(parseBpmInput('128')).toBe(128)
    expect(parseBpmInput(' 92.5 ')).toBe(92.5)
    expect(parseBpmInput('')).toBeNull()
    expect(parseBpmInput('abc')).toBeUndefined()
    expect(parseBpmInput('0')).toBeUndefined()
    expect(parseBpmInput('1000')).toBeUndefined()
  })
})
