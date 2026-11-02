import { describe, expect, it } from 'vitest'
import { envelopeCoef, followEnvelope } from './envelope'

const SR = 48000

function run(input: number[], attackSec: number, releaseSec: number) {
  const out = new Float32Array(input.length)
  followEnvelope(input, out, { env: 0 }, envelopeCoef(attackSec, SR), envelopeCoef(releaseSec, SR))
  return out
}

describe('envelope follower', () => {
  it('Attack·Release 0이면 입력 그대로 (순수 RMSC)', () => {
    const input = [0, 0.5, 1, 0.2, 0, 0.7]
    expect([...run(input, 0, 0)]).toEqual(input.map(Math.fround))
  })

  it('Attack: 계단 입력에 시정수만큼 지나면 63%까지 올라온다', () => {
    const attack = 0.01
    const out = run(new Array(SR / 10).fill(1), attack, 0)
    expect(out[Math.round(attack * SR) - 1]).toBeCloseTo(1 - Math.exp(-1), 2)
    expect(out[out.length - 1]).toBeCloseTo(1, 4)
  })

  it('Release: 입력이 끊기면 시정수만큼 지나 37%로 내려온다, 올라갈 땐 즉시', () => {
    const release = 0.1
    const input = [1, ...new Array(SR).fill(0)]
    const out = run(input, 0, release)
    expect(out[0]).toBe(1) // Attack 0 → 바로 올라감
    expect(out[Math.round(release * SR)]).toBeCloseTo(Math.exp(-1), 2)
  })

  it('블록이 나뉘어도 이어진다 (오디오는 128샘플씩 처리)', () => {
    const input = new Array(512).fill(0).map((_, i) => (i < 200 ? 1 : 0))
    const whole = run(input, 0.002, 0.01)
    const state = { env: 0 }
    const parts: number[] = []
    for (let i = 0; i < 512; i += 128) {
      const out = new Float32Array(128)
      followEnvelope(input.slice(i, i + 128), out, state, envelopeCoef(0.002, SR), envelopeCoef(0.01, SR))
      parts.push(...out)
    }
    expect(parts).toEqual([...whole])
  })

  it('계수: 시간이 길수록 1에 가깝다', () => {
    expect(envelopeCoef(0, SR)).toBe(0)
    expect(envelopeCoef(0.001, SR)).toBeLessThan(envelopeCoef(0.1, SR))
    expect(envelopeCoef(1, SR)).toBeLessThan(1)
  })
})
