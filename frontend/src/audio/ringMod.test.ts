import { describe, expect, it } from 'vitest'
import { planRingMod, rectifierCurve, ringModSettings, rmscGain, toggleSidechain, type RingModSettings } from './ringMod'

const t = (id: number, sidechain = false, ring_mod = true) => ({ id, sidechain, ring_mod })
const settings: RingModSettings = { on: true, mix: 1, driveDb: 0, lpfHz: 20000, attackMs: 0, releaseMs: 0 }

describe('rmscGain: 출력 = 원래 소리 × (1 − Mix × |SC|)', () => {
  it('SC가 없으면 그대로, SC가 최대면 완전히 비움 (Mix 100%)', () => {
    expect(rmscGain(0, settings)).toBe(1)
    expect(rmscGain(1, settings)).toBe(0)
    expect(rmscGain(-1, settings)).toBe(0) // 음수도 정류해서 똑같이 깎음
    expect(rmscGain(0.25, settings)).toBe(0.75)
  })

  it('Mix 50%면 최대 절반까지만', () => {
    expect(rmscGain(1, { ...settings, mix: 0.5 })).toBe(0.5)
  })

  it('Drive로 작은 SC도 끝까지 깎고, 넘쳐도 위상이 뒤집히지 않는다 (0 아래로 안 내려감)', () => {
    expect(rmscGain(0.5, { ...settings, driveDb: 20 * Math.log10(2) })).toBeCloseTo(0)
    expect(rmscGain(0.9, { ...settings, driveDb: 24 })).toBe(0)
  })
})

describe('rectifierCurve', () => {
  it('-1 → 1, 0 → 0, 1 → 1', () => {
    const c = rectifierCurve(5)
    expect([...c]).toEqual([1, 0.5, 0, 0.5, 1])
  })
})

describe('planRingMod', () => {
  it('SC 트랙이 없으면 아무것도 하지 않는다', () => {
    const plan = planRingMod([t(1), t(2)], settings, true)
    expect(plan.active).toBe(false)
    expect(plan.depth).toBe(0)
    expect(plan.tracks.get(1)).toEqual({ send: false, affected: false })
  })

  it('SC 트랙의 소리로 나머지(RM 켜짐) 트랙을 깎는다', () => {
    const plan = planRingMod([t(1, true, false), t(2), t(3, false, false)], { ...settings, mix: 0.25 }, true)
    expect(plan.active).toBe(true)
    expect(plan.depth).toBe(0.25)
    expect(plan.tracks.get(1)).toEqual({ send: true, affected: false })
    expect(plan.tracks.get(2)).toEqual({ send: false, affected: true })
    expect(plan.tracks.get(3)).toEqual({ send: false, affected: false })
  })

  it('Attack·Release는 초 단위로', () => {
    const plan = planRingMod([t(1, true), t(2)], { ...settings, attackMs: 5, releaseMs: 250 }, true)
    expect([plan.attack, plan.release]).toEqual([0.005, 0.25])
  })

  it('Drive는 SC 배율 (dB)', () => {
    expect(planRingMod([t(1, true), t(2)], { ...settings, driveDb: 6 }, true).drive).toBeCloseTo(10 ** (6 / 20))
  })

  it('Free 플랜·꺼짐·Mix 0이면 바이패스', () => {
    for (const plan of [
      planRingMod([t(1, true), t(2)], settings, false),
      planRingMod([t(1, true), t(2)], { ...settings, on: false }, true),
      planRingMod([t(1, true), t(2)], { ...settings, mix: 0 }, true),
    ]) {
      expect(plan.active).toBe(false)
      expect([...plan.tracks.values()].every((x) => !x.send && !x.affected)).toBe(true)
    }
  })
})

describe('toggleSidechain', () => {
  it('SC를 켜면 그 트랙의 RM은 꺼진다', () => {
    expect(toggleSidechain({ sidechain: false, ring_mod: true })).toEqual({ sidechain: true, ring_mod: false })
  })
  it('SC를 끄면 RM은 그대로', () => {
    expect(toggleSidechain({ sidechain: true, ring_mod: false })).toEqual({ sidechain: false })
  })
})

it('프로젝트 값 → 설정', () => {
  expect(
    ringModSettings({ rm_on: true, rm_mix: 0.5, rm_drive_db: 3, rm_lpf_hz: 400, rm_attack_ms: 2, rm_release_ms: 90 }),
  ).toEqual({ on: true, mix: 0.5, driveDb: 3, lpfHz: 400, attackMs: 2, releaseMs: 90 })
})
