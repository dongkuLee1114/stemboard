import { describe, expect, it } from 'vitest'
import type { Effect, EqBand } from '../api'
import {
  COMPRESSOR_LATENCY,
  activeEffects,
  autoMakeupDb,
  bandToBiquad,
  chainLatency,
  compensationDelays,
  compressorOutputGain,
  eqBands,
  MAX_DELAY_SECONDS,
  delayFilters,
  delayMix,
  delaySeconds,
  BUTTERWORTH_Q_DB,
} from './dsp'
import { defaultParams } from './effectSpecs'

const fx = (id: number, position: number, type: Effect['type'] = 'eq', enabled = true): Effect =>
  ({ id, track_id: 1, position, type, enabled, params: defaultParams(type) }) as Effect

describe('activeEffects', () => {
  it('순서대로, 꺼둔 것은 빼고', () => {
    const track = { effects: [fx(3, 2), fx(1, 0), fx(2, 1, 'compressor', false)] }
    expect(activeEffects(track, true).map((e) => e.id)).toEqual([1, 3])
  })

  it('Free 플랜이면 전부 건너뛴다', () => {
    expect(activeEffects({ effects: [fx(1, 0)] }, false)).toEqual([])
  })
})

describe('eqBands', () => {
  const band = (over: Partial<EqBand>): EqBand => ({ on: true, type: 'peak', freq_hz: 1000, gain_db: 0, q: 1, ...over })

  it('8밴드 → 필터 8개, 밴드 순서대로', () => {
    expect(eqBands(defaultParams('eq'), 48000)).toHaveLength(8)
  })

  it('밴드 종류 → 브라우저 필터', () => {
    expect(bandToBiquad(band({ type: 'low_cut', freq_hz: 3000, q: 0.71 }), 48000)).toMatchObject({
      type: 'highpass',
      frequency: 3000,
    })
    expect(bandToBiquad(band({ type: 'high_cut', freq_hz: 100 }), 48000)).toMatchObject({ type: 'lowpass', frequency: 100 })
    expect(bandToBiquad(band({ type: 'low_shelf', gain_db: 4 }), 48000)).toMatchObject({ type: 'lowshelf', gain: 4 })
    expect(bandToBiquad(band({ type: 'high_shelf', gain_db: -2 }), 48000)).toMatchObject({ type: 'highshelf', gain: -2 })
    expect(bandToBiquad(band({ gain_db: -5, q: 3 }), 48000)).toMatchObject({ type: 'peaking', gain: -5, Q: 3 })
    expect(bandToBiquad(band({ type: 'notch', gain_db: 9, q: 8 }), 48000)).toMatchObject({ type: 'notch', gain: 0, Q: 8 })
  })

  it('컷 필터의 Q는 dB로 바꾼다: 0.71 → 버터워스(-3 dB), 1 → 0 dB', () => {
    expect(bandToBiquad(band({ type: 'low_cut', q: Math.SQRT1_2 }), 48000).Q).toBeCloseTo(-3.0103, 4)
    expect(bandToBiquad(band({ type: 'high_cut', q: 1 }), 48000).Q).toBeCloseTo(0, 6)
  })

  it('꺼진 밴드는 게인 0 Peak (소리 그대로)', () => {
    expect(bandToBiquad(band({ on: false, type: 'low_cut', freq_hz: 5000 }), 48000)).toMatchObject({
      type: 'peaking',
      gain: 0,
    })
  })

  it('나이퀴스트를 넘지 않는다', () => {
    expect(bandToBiquad(band({ freq_hz: 20000 }), 22050).frequency).toBeLessThan(11025)
  })
})

describe('compressor', () => {
  it('브라우저 자동 메이크업: 크롬에서 잰 값과 같다', () => {
    // 크롬에서 -40 dB 사인파(스레숄드보다 충분히 작음)를 넣고 잰 출력 증가량
    expect(autoMakeupDb(-24, 6, 4)).toBeCloseTo(9.65, 1)
  })

  it('비율 1:1이면 자동 메이크업 없음', () => {
    expect(autoMakeupDb(-24, 0, 1)).toBeCloseTo(0, 3)
    expect(autoMakeupDb(0, 0, 1)).toBeCloseTo(0, 3)
  })

  it('세게 누를수록 자동 메이크업이 커진다', () => {
    expect(autoMakeupDb(-40, 6, 8)).toBeGreaterThan(autoMakeupDb(-24, 6, 4))
  })

  it('출력 볼륨 = 메이크업 노브 - 자동 메이크업', () => {
    const p = defaultParams('compressor')
    expect(20 * Math.log10(compressorOutputGain(p))).toBeCloseTo(-autoMakeupDb(-24, 6, 4), 6)
    expect(20 * Math.log10(compressorOutputGain({ ...p, makeup_db: 6 }))).toBeCloseTo(
      6 - autoMakeupDb(-24, 6, 4),
      6,
    )
  })
})

describe('지연 보정', () => {
  it('컴프만 소리를 늦춘다', () => {
    expect(chainLatency([])).toBe(0)
    expect(chainLatency([{ type: 'eq' }])).toBe(0)
    expect(chainLatency([{ type: 'compressor' }, { type: 'eq' }, { type: 'compressor' }])).toBeCloseTo(
      2 * COMPRESSOR_LATENCY,
    )
  })

  it('가장 늦은 트랙에 맞춘다', () => {
    const { total, delays } = compensationDelays(
      new Map([
        [1, 0],
        [2, 0.006],
        [3, 0.012],
      ]),
    )
    expect(total).toBeCloseTo(0.012)
    expect(delays.get(1)).toBeCloseTo(0.012)
    expect(delays.get(2)).toBeCloseTo(0.006)
    expect(delays.get(3)).toBe(0)
  })

  it('트랙이 없으면 0', () => {
    expect(compensationDelays(new Map()).total).toBe(0)
  })
})

describe('delay', () => {
  it('박자 → 초 (4분음표 = 60/BPM)', () => {
    expect(delaySeconds({ time: '1/4', time_ms: 0 }, 120)).toBeCloseTo(0.5)
    expect(delaySeconds({ time: '1/8D', time_ms: 0 }, 120)).toBeCloseTo(0.375)
    expect(delaySeconds({ time: '1/8T', time_ms: 0 }, 120)).toBeCloseTo(1 / 6)
    expect(delaySeconds({ time: '1/16', time_ms: 0 }, 128)).toBeCloseTo(0.1171875)
    expect(delaySeconds({ time: '1/1', time_ms: 0 }, 60)).toBeCloseTo(4)
  })

  it('free면 ms 값을 그대로', () => {
    expect(delaySeconds({ time: 'free', time_ms: 250 }, 120)).toBeCloseTo(0.25)
  })

  it('버퍼보다 길면 최대 길이로, 너무 짧으면 10ms로', () => {
    expect(delaySeconds({ time: '1/1', time_ms: 0 }, 30)).toBe(MAX_DELAY_SECONDS)
    expect(delaySeconds({ time: '1/32', time_ms: 0 }, 999)).toBeCloseTo(0.01)
  })

  it('믹스는 등전력 (0% = 원음만, 100% = 메아리만, 50% = 둘 다 −3 dB)', () => {
    expect(delayMix(0)).toEqual({ dry: 1, wet: 0 })
    const full = delayMix(100)
    expect(full.dry).toBeCloseTo(0)
    expect(full.wet).toBeCloseTo(1)
    const half = delayMix(50)
    expect(half.dry).toBeCloseTo(Math.SQRT1_2)
    expect(half.dry ** 2 + half.wet ** 2).toBeCloseTo(1)
  })

  it('Off면 필터가 소리를 전혀 바꾸지 않는다 (루프 안에서 깎임이 쌓이지 않게)', () => {
    const [low, high] = delayFilters({ low_cut_hz: 20, high_cut_hz: 20000 })
    expect(low).toMatchObject({ type: 'peaking', gain: 0 })
    expect(high).toMatchObject({ type: 'peaking', gain: 0 })
    const [hp, lp] = delayFilters({ low_cut_hz: 150, high_cut_hz: 6000 })
    expect(hp).toMatchObject({ type: 'highpass', frequency: 150, Q: BUTTERWORTH_Q_DB })
    expect(lp).toMatchObject({ type: 'lowpass', frequency: 6000, Q: BUTTERWORTH_Q_DB })
  })
})
