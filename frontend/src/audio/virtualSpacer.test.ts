import { describe, expect, it } from 'vitest'
import fixtures from './virtualSpacer.fixtures.json'
import { defaultReverb, formatParam, fromPosition, REVERB_PARAMS } from './effectSpecs'
import { SPACER_DEFAULTS, spacerNormalized, VirtualSpacer, type SpacerNormalized } from './virtualSpacer'

const bytes = (b64: string) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))
const KEYS: (keyof SpacerNormalized)[] = ['roomSize', 'decay', 'preDelay', 'lowCut', 'highCut', 'stereoWidth', 'earlyLate', 'mix']

/** 원본 하네스와 똑같이: 128샘플 블록, 결과는 L,R 번갈아 float32 */
function render(sampleRate: number, params: number[], interleaved: Float32Array, block = 128): Float32Array {
  const n = interleaved.length / 2
  const inL = new Float32Array(n)
  const inR = new Float32Array(n)
  for (let i = 0; i < n; i++) {
    inL[i] = interleaved[2 * i]
    inR[i] = interleaved[2 * i + 1]
  }
  const outL = new Float32Array(n)
  const outR = new Float32Array(n)
  const vs = new VirtualSpacer(sampleRate)
  vs.setParams(Object.fromEntries(KEYS.map((k, i) => [k, params[i]])) as unknown as SpacerNormalized)
  for (let pos = 0; pos < n; pos += block) {
    const end = Math.min(n, pos + block)
    vs.process(inL.subarray(pos, end), inR.subarray(pos, end), outL.subarray(pos, end), outR.subarray(pos, end))
  }
  const out = new Float32Array(2 * n)
  for (let i = 0; i < n; i++) {
    out[2 * i] = outL[i]
    out[2 * i + 1] = outR[i]
  }
  return out
}

async function sha256(data: Float32Array) {
  const digest = await crypto.subtle.digest('SHA-256', data.slice().buffer)
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('')
}

describe('원본 C++ virtualSpacer와 비트 단위로 같다', () => {
  for (const c of fixtures.cases) {
    it(c.name, async () => {
      const out = render(c.sampleRate, c.params, new Float32Array(bytes(c.input).buffer))
      expect(Math.max(...out.map(Math.abs))).toBeCloseTo(c.outputPeak, 6)
      expect(await sha256(out)).toBe(c.outputSha256)
    })
  }
})

describe('동작', () => {
  const impulse = (n: number) => {
    const x = new Float32Array(2 * n)
    x[0] = 1
    x[1] = 1
    return x
  }

  it('Mix 0이면 원음 그대로', () => {
    const p = KEYS.map((k) => (k === 'mix' ? 0 : SPACER_DEFAULTS[k]))
    const out = render(44100, p, impulse(2000))
    expect(out[0]).toBeCloseTo(1, 6)
    expect(Math.max(...out.slice(2).map(Math.abs))).toBe(0)
  })

  it('Pre-Delay만큼 잔향이 늦게 시작한다 (Early 100%, 50ms)', () => {
    const p = KEYS.map((k) => ({ mix: 1, preDelay: 0.25, earlyLate: 0 })[k as string] ?? SPACER_DEFAULTS[k])
    const out = render(48000, p, impulse(6000))
    const first = out.findIndex((v) => Math.abs(v) > 1e-6) / 2
    // 50ms = 2400샘플 뒤 + 입력 확산 올패스(8.3ms+13.7ms → 첫 출력은 -x 성분이라 바로 나옴)
    expect(Math.floor(first)).toBe(2400)
  })

  it('폭 0이면 잔향이 모노 (L = R)', () => {
    const p = KEYS.map((k) => ({ mix: 1, stereoWidth: 0 })[k as string] ?? SPACER_DEFAULTS[k])
    const out = render(44100, p, impulse(8000))
    for (let i = 0; i < out.length; i += 2) expect(out[i]).toBe(out[i + 1])
  })

  it('블록 크기가 달라도 결과가 같다 (128 / 64 / 1000)', () => {
    const x = impulse(5000)
    const p = KEYS.map((k) => SPACER_DEFAULTS[k])
    const a = render(44100, p, x, 128)
    expect(render(44100, p, x, 64)).toEqual(a)
    expect(render(44100, p, x, 1000)).toEqual(a)
  })

  it('Room Size를 바꿔도 잔향이 끊기지 않는다 (원본과 다르게 버퍼 유지)', () => {
    const vs = new VirtualSpacer(44100)
    vs.setParams({ mix: 1, decay: 0.6 })
    const n = 128
    const zero = new Float32Array(n)
    const one = new Float32Array(n)
    one[0] = 1
    const L = new Float32Array(n)
    const R = new Float32Array(n)
    vs.process(one, one, L, R)
    for (let i = 0; i < 40; i++) vs.process(zero, zero, L, R) // 약 0.12초
    vs.setParams({ roomSize: 0.9 })
    let energy = 0
    for (let i = 0; i < 20; i++) {
      vs.process(zero, zero, L, R)
      for (const v of L) energy += v * v
    }
    expect(energy).toBeGreaterThan(1e-6)
  })
})

describe('화면 단위 ↔ 원본 0~1', () => {
  it('기본값(원본 플러그인 기본)이 원본 0~1 기본값과 같다', () => {
    const n = spacerNormalized(defaultReverb())
    for (const k of KEYS) expect(n[k]).toBeCloseTo(SPACER_DEFAULTS[k], 6)
  })

  it('끝값', () => {
    expect(
      spacerNormalized({ room_size_pct: 100, decay_s: 12, pre_delay_ms: 200, low_cut_hz: 500, high_cut_hz: 3000, width_pct: 200, early_late_pct: 100, mix_pct: 100 }),
    ).toEqual({ roomSize: 1, decay: 1, preDelay: 1, lowCut: 1, highCut: 1, stereoWidth: 1, earlyLate: 1, mix: 1 })
    expect(
      spacerNormalized({ room_size_pct: 0, decay_s: 0.4, pre_delay_ms: 0, low_cut_hz: 20, high_cut_hz: 20000, width_pct: 0, early_late_pct: 0, mix_pct: 0 }),
    ).toEqual({ roomSize: 0, decay: 0, preDelay: 0, lowCut: 0, highCut: 0, stereoWidth: 0, earlyLate: 0, mix: 0 })
  })

  it('Decay 노브(pow2)와 원본 매핑이 같은 곡선: 노브 위치 = 원본 0~1 값', () => {
    const decay = REVERB_PARAMS.find((p) => p.key === 'decay_s')!
    for (const pos of [0, 0.2, 0.5, 0.8, 1]) {
      const seconds = fromPosition(decay, pos)
      expect(spacerNormalized({ ...defaultReverb(), decay_s: seconds }).decay).toBeCloseTo(pos, 2)
    }
  })

  it('노브 범위가 백엔드 ReverbParams와 같다', () => {
    expect(Object.fromEntries(REVERB_PARAMS.map((p) => [p.key, [p.min, p.max, p.default]]))).toEqual({
      room_size_pct: [0, 100, 50],
      decay_s: [0.4, 12, 0.864],
      pre_delay_ms: [0, 200, 0],
      low_cut_hz: [20, 500, 20],
      high_cut_hz: [3000, 20000, 20000],
      width_pct: [0, 200, 100],
      early_late_pct: [0, 100, 50],
      mix_pct: [0, 100, 50],
    })
    expect(formatParam(REVERB_PARAMS[1], 0.864)).toBe('0.86 s')
    expect(formatParam(REVERB_PARAMS[1], 12)).toBe('12.0 s')
  })
})
