import { describe, expect, it } from 'vitest'
import {
  COMPRESSOR_PARAMS,
  DELAY_NOTES,
  DELAY_PARAMS,
  DELAY_TIME_MS,
  EQ_FREQ,
  EQ_GAIN,
  EQ_Q,
  MASTER_GAIN,
  RM_ATTACK,
  RM_DRIVE,
  RM_LPF,
  RM_RELEASE,
  RM_MIX,
  defaultParams,
  formatParam,
  nudge,
  fromPosition,
  quantize,
  toPosition,
  usesGain,
  usesQ,
  type ParamSpec,
} from './effectSpecs'

const comp = (key: string) => COMPRESSOR_PARAMS.find((p) => p.key === key)!
const ALL: ParamSpec[] = [...COMPRESSOR_PARAMS, EQ_FREQ, EQ_GAIN, EQ_Q, MASTER_GAIN, RM_MIX, RM_DRIVE, RM_LPF, RM_ATTACK, RM_RELEASE]

describe('effect specs', () => {
  it('EQ 기본값이 백엔드와 같다: 8밴드, 게인 0, 컷은 꺼짐', () => {
    const { bands } = defaultParams('eq')
    expect(bands.map((b) => [b.type, b.freq_hz, b.on, b.q])).toEqual([
      ['low_cut', 30, false, 0.71],
      ['low_shelf', 80, true, 0.71],
      ['peak', 200, true, 1],
      ['peak', 500, true, 1],
      ['peak', 1500, true, 1],
      ['peak', 4000, true, 1],
      ['high_shelf', 10000, true, 0.71],
      ['high_cut', 18000, false, 0.71],
    ])
    expect(bands.every((b) => b.gain_db === 0)).toBe(true)
  })

  it('기본값을 부를 때마다 새 객체 (서로 영향 없음)', () => {
    const a = defaultParams('eq')
    a.bands[0].freq_hz = 500
    expect(defaultParams('eq').bands[0].freq_hz).toBe(30)
  })

  it('컴프 기본값이 백엔드와 같다', () => {
    expect(defaultParams('compressor')).toEqual({
      threshold_db: -24,
      ratio: 4,
      attack_ms: 3,
      release_ms: 250,
      knee_db: 6,
      makeup_db: 0,
    })
  })

  it('EQ 범위가 백엔드와 같다 (20 Hz ~ 20 kHz, ±18 dB, Q 0.1 ~ 18)', () => {
    expect([EQ_FREQ.min, EQ_FREQ.max]).toEqual([20, 20000])
    expect([EQ_GAIN.min, EQ_GAIN.max]).toEqual([-18, 18])
    expect([EQ_Q.min, EQ_Q.max]).toEqual([0.1, 18])
  })

  it('밴드 종류별로 쓰는 값', () => {
    expect(usesGain('peak') && usesGain('low_shelf') && usesGain('high_shelf')).toBe(true)
    expect(usesGain('low_cut') || usesGain('high_cut') || usesGain('notch')).toBe(false)
    expect(usesQ('low_shelf') || usesQ('high_shelf')).toBe(false)
    expect(usesQ('peak') && usesQ('notch') && usesQ('low_cut')).toBe(true)
  })

  it('모든 기본값은 범위 안이고 step에 맞는다', () => {
    for (const p of ALL) {
      expect(p.default).toBeGreaterThanOrEqual(p.min)
      expect(p.default).toBeLessThanOrEqual(p.max)
      expect(quantize(p, p.default)).toBe(p.default)
    }
  })

  it('위치 ↔ 값 왕복 (모든 곡선)', () => {
    for (const p of ALL) {
      expect(fromPosition(p, 0)).toBe(p.min)
      expect(fromPosition(p, 1)).toBe(p.max)
      for (const pos of [0.1, 0.33, 0.5, 0.9]) {
        const v = fromPosition(p, pos)
        expect(Math.abs(toPosition(p, v) - pos)).toBeLessThan(0.01)
      }
    }
  })

  it('주파수는 로그: 가운데가 기하평균', () => {
    expect(fromPosition(EQ_FREQ, 0.5)).toBe(632) // sqrt(20*20000)
    expect(toPosition(EQ_FREQ, 20)).toBe(0)
  })

  it('노브 한 칸: 0 근처 휜 구간에서도 반드시 움직인다 (Attack·Release)', () => {
    for (const p of ALL) {
      const up = nudge(p, p.min, 0.01)
      expect(up).toBeGreaterThan(p.min)
      expect(nudge(p, up, -0.01)).toBeLessThan(up)
      expect(nudge(p, p.max, 0.01)).toBe(p.max) // 끝에서는 그대로
      expect(nudge(p, p.min, -0.01)).toBe(p.min)
    }
    expect(nudge(RM_RELEASE, 0, 0.01)).toBe(1)
  })

  it('범위 밖 위치·값은 끝에 붙는다', () => {
    const p = comp('ratio')
    expect(fromPosition(p, -1)).toBe(1)
    expect(fromPosition(p, 2)).toBe(20)
    expect(toPosition(p, 100)).toBe(1)
  })

  it('소수 오차 없이 step에 맞춘다', () => {
    expect(quantize(EQ_GAIN, 0.1 + 0.2)).toBe(0.3)
    expect(quantize(EQ_GAIN, -18.04)).toBe(-18)
    expect(quantize(EQ_FREQ, 12345.6)).toBe(12346)
    expect(quantize(EQ_Q, 0.7071)).toBe(0.71)
  })

  it('마스터·링 모듈 표시', () => {
    expect(formatParam(MASTER_GAIN, -60)).toBe('-∞ dB')
    expect(formatParam(MASTER_GAIN, -6)).toBe('-6.0 dB')
    expect(formatParam(MASTER_GAIN, 3)).toBe('3.0 dB')
    expect(formatParam(RM_MIX, 0.5)).toBe('50%')
    expect(formatParam(RM_LPF, 20000)).toBe('Off')
    expect(formatParam(RM_LPF, 300)).toBe('300 Hz')
  })

  it('마스터·링 모듈 범위가 백엔드와 같다', () => {
    expect([MASTER_GAIN.min, MASTER_GAIN.max, MASTER_GAIN.default]).toEqual([-60, 6, 0])
    expect([RM_MIX.min, RM_MIX.max, RM_MIX.default]).toEqual([0, 1, 1])
    expect([RM_DRIVE.min, RM_DRIVE.max, RM_DRIVE.default]).toEqual([0, 24, 0])
    expect([RM_LPF.min, RM_LPF.max, RM_LPF.default]).toEqual([20, 20000, 20000])
    expect([RM_ATTACK.min, RM_ATTACK.max, RM_ATTACK.default]).toEqual([0, 100, 0])
    expect([RM_RELEASE.min, RM_RELEASE.max, RM_RELEASE.default]).toEqual([0, 1000, 0])
  })

  it('표시 형식', () => {
    expect(formatParam(EQ_FREQ, 1000)).toBe('1.00 kHz')
    expect(formatParam(EQ_FREQ, 20000)).toBe('20.0 kHz')
    expect(formatParam(EQ_FREQ, 80)).toBe('80 Hz')
    expect(formatParam(EQ_GAIN, 3)).toBe('+3.0 dB')
    expect(formatParam(EQ_GAIN, -3)).toBe('-3.0 dB')
    expect(formatParam(EQ_Q, 0.71)).toBe('0.71')
    expect(formatParam(EQ_Q, 12)).toBe('12.0')
    expect(formatParam(comp('threshold_db'), -24)).toBe('-24.0 dB')
    expect(formatParam(comp('attack_ms'), 3)).toBe('3.0 ms')
    expect(formatParam(comp('release_ms'), 250)).toBe('250 ms')
    expect(formatParam(comp('ratio'), 4)).toBe('4.0:1')
  })
})

describe('delay specs', () => {
  it('딜레이 기본값이 백엔드 DelayParams와 같다', () => {
    expect(defaultParams('delay')).toEqual({
      time: '1/8D',
      time_ms: 375,
      feedback_pct: 40,
      ping_pong: false,
      low_cut_hz: 100,
      high_cut_hz: 8000,
      mix_pct: 30,
    })
  })

  it('백엔드가 받는 박자 값과 같은 목록 (+ free)', () => {
    expect(DELAY_NOTES.map((n) => n.value).sort()).toEqual(
      ['1/1', '1/2', '1/2D', '1/2T', '1/4', '1/4D', '1/4T', '1/8', '1/8D', '1/8T', '1/16', '1/16D', '1/16T', '1/32'].sort(),
    )
  })

  it('점음표 = ×1.5, 셋잇단 = ×2/3', () => {
    const beats = (v: string) => DELAY_NOTES.find((n) => n.value === v)!.beats
    for (const base of ['1/2', '1/4', '1/8', '1/16']) {
      if (DELAY_NOTES.some((n) => n.value === `${base}D`)) expect(beats(`${base}D`)).toBeCloseTo(beats(base) * 1.5)
      if (DELAY_NOTES.some((n) => n.value === `${base}T`)) expect(beats(`${base}T`)).toBeCloseTo((beats(base) * 2) / 3)
    }
  })

  it('퍼센트 표시', () => {
    const feedback = DELAY_PARAMS.find((p) => p.key === 'feedback_pct')!
    expect(formatParam(feedback, 40)).toBe('40%')
    expect(formatParam(DELAY_PARAMS.find((p) => p.key === 'low_cut_hz')!, 20)).toBe('Off')
    expect(formatParam(DELAY_PARAMS.find((p) => p.key === 'high_cut_hz')!, 20000)).toBe('Off')
    expect(formatParam(DELAY_TIME_MS, 375)).toBe('375 ms')
  })

  it('딜레이 노브 범위가 백엔드와 같다', () => {
    const range = Object.fromEntries([...DELAY_PARAMS, DELAY_TIME_MS].map((p) => [p.key, [p.min, p.max]]))
    expect(range).toEqual({
      time_ms: [10, 2000],
      feedback_pct: [0, 95],
      low_cut_hz: [20, 2000],
      high_cut_hz: [1000, 20000],
      mix_pct: [0, 100],
    })
  })
})
