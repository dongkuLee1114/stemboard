import { describe, expect, it } from 'vitest'
import { isSilent, SPECTRUM_FLOOR_DB, SPECTRUM_TOP_DB, spectrumColumns, spectrumY } from './spectrum'

const SR = 48000
const BINS = 4096 // fftSize 8192 → bin 하나 = 5.859375 Hz

function binsWith(values: Record<number, number>, base = -120) {
  const b = new Float32Array(BINS).fill(base)
  for (const [k, v] of Object.entries(values)) b[Number(k)] = v
  return b
}

describe('spectrumColumns', () => {
  it('넓은 칸(고음)은 칸 안의 가장 큰 bin: 좁은 피크가 사라지지 않는다', () => {
    const k = Math.round(10000 / (SR / 2 / BINS)) // 10kHz 근처 bin
    const out = spectrumColumns(binsWith({ [k]: -20 }), SR, [9000, 11000], new Float32Array(1))
    // 기울기: 10kHz는 1kHz보다 log2(10)옥타브 위 → +4.5 × 3.32
    const center = Math.sqrt(9000 * 11000)
    expect(out[0]).toBeCloseTo(-20 + 4.5 * Math.log2(center / 1000), 4)
  })

  it('좁은 칸(저음)은 이웃 bin 사이를 직선으로 잇는다', () => {
    const binHz = SR / 2 / BINS
    // 칸 가운데가 정확히 bin 10과 11의 중간
    const lo = 10.4 * binHz
    const hi = 10.6 * binHz
    const out = spectrumColumns(binsWith({ 10: -30, 11: -40 }), SR, [lo, hi], new Float32Array(1))
    const center = Math.sqrt(lo * hi)
    expect(out[0]).toBeCloseTo(-35 + 4.5 * Math.log2(center / 1000), 3)
  })

  it('1kHz는 기울기 보정이 0', () => {
    const k = Math.round(1000 / (SR / 2 / BINS))
    const binHz = SR / 2 / BINS
    const out = spectrumColumns(binsWith({ [k]: -12 }), SR, [k * binHz - 1, k * binHz + 1], new Float32Array(1))
    expect(out[0]).toBeCloseTo(-12 + 4.5 * Math.log2(k * binHz / 1000), 2)
    expect(Math.abs(4.5 * Math.log2((k * binHz) / 1000))).toBeLessThan(0.02)
  })

  it('조용하면(-Infinity·바닥 아래) isSilent', () => {
    const edges = [20, 100, 1000, 20000]
    expect(isSilent(spectrumColumns(new Float32Array(BINS).fill(-Infinity), SR, edges, new Float32Array(3)))).toBe(true)
    expect(isSilent(spectrumColumns(binsWith({ 20: -10 }), SR, edges, new Float32Array(3)))).toBe(false)
  })
})

describe('spectrumY', () => {
  it('위쪽 dB = 맨 위, 바닥 = 맨 아래, 범위 밖은 붙는다', () => {
    expect(spectrumY(SPECTRUM_TOP_DB)).toBe(0)
    expect(spectrumY(SPECTRUM_FLOOR_DB)).toBe(1)
    expect(spectrumY((SPECTRUM_TOP_DB + SPECTRUM_FLOOR_DB) / 2)).toBeCloseTo(0.5)
    expect(spectrumY(12)).toBe(0)
    expect(spectrumY(-200)).toBe(1)
    expect(spectrumY(-Infinity)).toBe(1)
  })
})
