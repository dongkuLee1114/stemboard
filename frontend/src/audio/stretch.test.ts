import { describe, expect, it } from 'vitest'
import { timeStretch } from './stretch'

const SR = 48000

const sine = (hz: number, seconds: number, amp = 0.5, sr = SR) =>
  Float32Array.from({ length: Math.round(seconds * sr) }, (_, i) => amp * Math.sin((2 * Math.PI * hz * i) / sr))

/** 구간 안에서 위로 0을 지나는 횟수로 주파수를 잰다 */
function frequency(x: Float32Array, from: number, to: number, sr = SR) {
  let first = -1
  let last = -1
  let count = 0
  for (let i = from + 1; i < to; i++) {
    if (x[i - 1] < 0 && x[i] >= 0) {
      const at = i - 1 + -x[i - 1] / (x[i] - x[i - 1]) // 선형 보간으로 정확한 위치
      if (first < 0) first = at
      else count++
      last = at
    }
  }
  return (count / (last - first)) * sr
}

const rms = (x: Float32Array, from = 0, to = x.length) => {
  let s = 0
  for (let i = from; i < to; i++) s += x[i] * x[i]
  return Math.sqrt(s / (to - from))
}

/** 이웃 샘플 사이의 가장 큰 차이 (끊기는 곳이 있으면 커진다) */
const maxJump = (x: Float32Array, from: number, to: number) => {
  let m = 0
  for (let i = from + 1; i < to; i++) m = Math.max(m, Math.abs(x[i] - x[i - 1]))
  return m
}

describe('timeStretch', () => {
  it.each([1.25, 0.8, 1.0667, 0.5, 2])('scale %s: 길이는 정확히 ×scale, 피치(440Hz)는 그대로', (scale) => {
    const input = sine(440, 2)
    const [out] = timeStretch([input], scale, SR)
    expect(out.length).toBe(Math.round(input.length * scale))
    const mid = [Math.round(out.length * 0.2), Math.round(out.length * 0.8)] as const
    expect(frequency(out, ...mid)).toBeCloseTo(440, 0) // ±0.5Hz
    // 크기도 그대로, 이어 붙인 자리에서 튀지 않는다 (440Hz 사인의 최대 기울기 = 2π·440/48000·0.5 ≈ 0.029)
    expect(rms(out, ...mid)).toBeCloseTo(rms(input), 2)
    expect(maxJump(out, ...mid)).toBeLessThan(0.035)
  })

  it('화음(220+330+550Hz)도 각 음의 높이가 유지된다', () => {
    const tones = [220, 330, 550]
    const input = new Float32Array(SR * 2)
    for (const hz of tones) {
      const s = sine(hz, 2, 0.2)
      for (let i = 0; i < input.length; i++) input[i] += s[i]
    }
    const [out] = timeStretch([input], 1.2, SR)
    // 각 주파수 성분의 크기 (DFT 한 칸) — 원본과 비슷해야 하고, 다른 높이(×1.2)로 옮겨가면 안 된다
    const mag = (x: Float32Array, hz: number) => {
      const from = Math.round(x.length * 0.25)
      const n = SR // 1초
      let re = 0
      let im = 0
      for (let i = 0; i < n; i++) {
        re += x[from + i] * Math.cos((2 * Math.PI * hz * i) / SR)
        im -= x[from + i] * Math.sin((2 * Math.PI * hz * i) / SR)
      }
      return Math.hypot(re, im) / (n / 2)
    }
    for (const hz of tones) {
      expect(mag(out, hz)).toBeGreaterThan(0.15) // 원래 0.2
      expect(mag(out, hz * 1.2)).toBeLessThan(0.02) // 피치가 바뀌었다면 여기에 있었을 것
    }
  })

  it('스테레오: 두 채널을 같은 위치로 잘라 붙여서 좌우가 어긋나지 않는다', () => {
    const left = sine(300, 1.5)
    const right = left.map((v) => -v) // 위상 반대
    const [l, r] = timeStretch([left, right], 1.3, SR)
    expect(l.length).toBe(r.length)
    for (let i = 0; i < l.length; i += 997) expect(r[i]).toBeCloseTo(-l[i], 5)
  })

  it('맨 앞은 원본 그대로 시작한다 (첫 조각의 창 때문에 작아지지 않게)', () => {
    const input = sine(440, 1)
    const [out] = timeStretch([input], 1.2, SR)
    for (let i = 1; i < 200; i++) expect(out[i]).toBeCloseTo(input[i], 4)
  })

  it('scale 1이면 원본 그대로 (복사본)', () => {
    const input = sine(1000, 0.2)
    const [out] = timeStretch([input], 1, SR)
    expect(out).toEqual(input)
    expect(out).not.toBe(input)
  })

  it('잡음의 크기(RMS)도 거의 유지', () => {
    let seed = 1
    const noise = Float32Array.from({ length: SR * 2 }, () => {
      seed = (seed * 1103515245 + 12345) & 0x7fffffff
      return (seed / 0x7fffffff - 0.5) * 0.5
    })
    const [out] = timeStretch([noise], 1.15, SR)
    expect(rms(out, SR / 2, out.length - SR / 2) / rms(noise)).toBeGreaterThan(0.8)
    expect(rms(out, SR / 2, out.length - SR / 2) / rms(noise)).toBeLessThan(1.1)
  })

  it('조각보다 짧은 소리도 길이를 맞춘다', () => {
    const [out] = timeStretch([sine(1000, 0.01)], 1.5, SR)
    expect(out.length).toBe(720)
  })

  it('잘못된 배율은 거부', () => {
    expect(() => timeStretch([sine(100, 0.1)], 0, SR)).toThrow(RangeError)
    expect(() => timeStretch([sine(100, 0.1)], NaN, SR)).toThrow(RangeError)
  })

  it('30초 스테레오도 몇 초 안에 끝난다 (재생 버튼 대기 시간)', () => {
    const left = sine(220, 30)
    const right = sine(330, 30)
    const t = performance.now()
    timeStretch([left, right], 128 / 120, SR)
    expect(performance.now() - t).toBeLessThan(3000)
  })
})
