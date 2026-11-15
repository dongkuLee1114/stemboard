/**
 * virtualSpacer (Dankidz의 VST3 리버브, 2025 정통학술제) — C++ processor.cpp를 그대로 옮긴 것.
 *
 * 구조: Pre-Delay → 입력 HPF/LPF → 입력 확산 올패스 2개 → (Early: 확산 신호 × 0.5)
 *       → (Late: 콤 6개 평균 → 출력 확산 올패스 2개 → 꼬리 LPF) → Early/Late 섞기 → Mid/Side 폭 → Dry/Wet
 *
 * C++은 float(32비트)로 계산하므로 여기서도 Math.fround로 같은 정밀도로 맞춘다
 * (virtualSpacer.test.ts에서 원본을 컴파일해 만든 결과와 샘플 단위로 비교).
 *
 * 원본과 다른 점 하나: 원본은 Room Size를 바꾸면 콤·올패스 버퍼를 비운다(잔향이 끊김).
 * 웹에서는 노브를 돌리는 동안 계속 끊기지 않도록 길이만 바꾸고 버퍼는 유지한다.
 */

const f = Math.fround

/** AudioWorklet에 등록하는 처리기 이름 */
export const SPACER_PROCESSOR = 'virtual-spacer'

const MAX_PRE_DELAY_SAMPLES = 48000 // 원본 kMaxPreDelaySamples (~1초 @48k)
const MAX_DELAY_SAMPLES = 131072 // 원본 kMaxDelaySamples
const ALLPASS_MAX = 8192
const NUM_COMBS = 6
const PI = f(3.14159265)
const HALF_PI = f(1.57079633)

const COMB_BASE_L = [31.1, 47.3, 55.7, 68.9, 83.3, 97.9].map(f)
const COMB_BASE_R = [33.7, 43.9, 60.1, 72.7, 89.6, 104.9].map(f)

/** 원본과 같은 0~1 파라미터 (VST의 normalized 값) */
export interface SpacerNormalized {
  roomSize: number
  decay: number
  preDelay: number
  lowCut: number
  highCut: number
  stereoWidth: number
  earlyLate: number
  mix: number
}

/** 원본 헤더의 기본값 (stereoWidth만 컨트롤러 기본 0.5 = 폭 100%) */
export const SPACER_DEFAULTS: SpacerNormalized = {
  roomSize: 0.5,
  decay: 0.2,
  preDelay: 0,
  lowCut: 0,
  highCut: 0,
  stereoWidth: 0.5,
  earlyLate: 0.5,
  mix: 0.5,
}

/** 화면 단위(초·ms·Hz·%) → 원본 플러그인의 0~1 값 (원본 process()의 매핑을 거꾸로) */
export function spacerNormalized(p: {
  room_size_pct: number
  decay_s: number
  pre_delay_ms: number
  low_cut_hz: number
  high_cut_hz: number
  width_pct: number
  early_late_pct: number
  mix_pct: number
}): SpacerNormalized {
  const clamp01 = (v: number) => Math.min(1, Math.max(0, v))
  return {
    roomSize: clamp01(p.room_size_pct / 100),
    decay: clamp01(Math.sqrt(Math.max(0, p.decay_s - 0.4) / 11.6)), // 원본: 0.4 + d² × 11.6
    preDelay: clamp01(p.pre_delay_ms / 200), // 원본: d × 200ms
    lowCut: clamp01((p.low_cut_hz - 20) / 480), // 원본: 20 + d × 480
    highCut: clamp01((20000 - p.high_cut_hz) / 17000), // 원본: 20000 − d × 17000 (콤 감쇠·꼬리 LPF도 이 값으로)
    stereoWidth: clamp01(p.width_pct / 200), // 원본: 폭 배율 = d × 2
    earlyLate: clamp01(p.early_late_pct / 100),
    mix: clamp01(p.mix_pct / 100),
  }
}

class Comb {
  buffer: Float32Array
  size = 1
  index = 0
  feedback = f(0.7)
  filterStore = 0

  constructor(capacity: number) {
    this.buffer = new Float32Array(capacity)
  }

  reset(newSize: number, fb: number, clear: boolean) {
    this.size = Math.min(Math.max(1, newSize), this.buffer.length)
    if (clear) {
      this.index = 0
      this.filterStore = 0
      this.buffer.fill(0)
    } else if (this.index >= this.size) {
      this.index = 0
    }
    this.feedback = f(fb)
  }

  process(input: number, damp: number): number {
    const output = this.buffer[this.index]
    // 피드백 경로의 1차 LPF (Freeverb식 HF 감쇠)
    this.filterStore = f(output + f(damp * f(this.filterStore - output)))
    this.buffer[this.index] = input + f(this.filterStore * this.feedback)
    if (++this.index >= this.size) this.index = 0
    return output
  }
}

class Allpass {
  buffer = new Float32Array(ALLPASS_MAX)
  size = 1
  index = 0
  feedback = f(0.5)

  reset(newSize: number, fb: number, clear: boolean) {
    this.size = Math.min(Math.max(1, newSize), ALLPASS_MAX)
    if (clear) {
      this.index = 0
      this.buffer.fill(0)
    } else if (this.index >= this.size) {
      this.index = 0
    }
    this.feedback = f(fb)
  }

  process(x: number): number {
    const y = this.buffer[this.index]
    const out = f(-x + y)
    this.buffer[this.index] = x + f(y * this.feedback)
    if (++this.index >= this.size) this.index = 0
    return out
  }
}

export class VirtualSpacer {
  private readonly sr: number
  private p: SpacerNormalized = { ...SPACER_DEFAULTS }
  private builtRoom = NaN

  private preL = new Float32Array(MAX_PRE_DELAY_SAMPLES)
  private preR = new Float32Array(MAX_PRE_DELAY_SAMPLES)
  private preW = 0 // 원본은 L/R 쓰기 위치가 따로지만 항상 같이 움직인다

  private hpXL = 0
  private hpYL = 0
  private hpXR = 0
  private hpYR = 0
  private lpYL = 0
  private lpYR = 0
  private tailL = 0
  private tailR = 0

  private inApL1 = new Allpass()
  private inApL2 = new Allpass()
  private inApR1 = new Allpass()
  private inApR2 = new Allpass()
  private combL: Comb[]
  private combR: Comb[]
  private outApL1 = new Allpass()
  private outApL2 = new Allpass()
  private outApR1 = new Allpass()
  private outApR2 = new Allpass()

  constructor(sampleRate: number) {
    this.sr = f(sampleRate > 0 ? sampleRate : 44100)
    // 가장 큰 방(×1.5)의 가장 긴 콤까지 들어가는 길이 (원본은 131072 고정)
    const capacity = Math.min(MAX_DELAY_SAMPLES, Math.ceil((105 * 1.5 * 0.001 + 0.01) * this.sr) + 8)
    this.combL = Array.from({ length: NUM_COMBS }, () => new Comb(capacity))
    this.combR = Array.from({ length: NUM_COMBS }, () => new Comb(capacity))
    this.updateReverbDelays(true)
  }

  /** 파라미터 바꾸기 (다음 블록부터 적용. Room Size가 바뀌면 딜레이 길이를 다시 잡는다) */
  setParams(next: Partial<SpacerNormalized>) {
    this.p = { ...this.p, ...next }
    if (this.p.roomSize !== this.builtRoom) this.updateReverbDelays(false)
  }

  private msToSmp(ms: number): number {
    let n = Math.trunc(f(f(f(ms * f(0.001)) * this.sr) + 0.5))
    if (n < 64) n = 64
    if (n > MAX_DELAY_SAMPLES - 4) n = MAX_DELAY_SAMPLES - 4
    return n
  }

  private updateReverbDelays(clear: boolean) {
    const scale = f(f(0.8) + f(f(this.p.roomSize) * f(0.7)))
    const ms = (v: number) => this.msToSmp(f(v))
    this.inApL1.reset(ms(8.3), 0.78, clear)
    this.inApL2.reset(ms(13.7), 0.76, clear)
    this.inApR1.reset(ms(9.7), 0.79, clear)
    this.inApR2.reset(ms(15.1), 0.75, clear)
    for (let i = 0; i < NUM_COMBS; i++) {
      this.combL[i].reset(this.msToSmp(f(COMB_BASE_L[i] * scale)), 0.7, clear)
      this.combR[i].reset(this.msToSmp(f(COMB_BASE_R[i] * scale)), 0.7, clear)
    }
    this.outApL1.reset(ms(11.3), 0.65, clear)
    this.outApL2.reset(ms(19.7), 0.65, clear)
    this.outApR1.reset(ms(12.7), 0.65, clear)
    this.outApR2.reset(ms(21.1), 0.65, clear)
    this.builtRoom = this.p.roomSize
  }

  /** 한 블록 처리 (원본 process()의 3)~4) 그대로). inR이 없으면 모노 입력 */
  process(inL: Float32Array, inR: Float32Array, outL: Float32Array, outR: Float32Array) {
    const { sr } = this
    const p = this.p
    const dt = f(1 / sr)

    // --- 3) 파라미터 → 실제 값 ---
    const dNorm = f(f(p.decay) * f(p.decay))
    const decayTime = f(f(0.4) + f(dNorm * f(11.6)))

    let preDelaySamples = Math.trunc(f(f(f(f(p.preDelay) * f(0.2)) * sr) + 0.5))
    if (preDelaySamples < 0) preDelaySamples = 0
    if (preDelaySamples >= MAX_PRE_DELAY_SAMPLES) preDelaySamples = MAX_PRE_DELAY_SAMPLES - 1

    let hpFreq = f(20 + f(f(p.lowCut) * 480))
    if (hpFreq < 20) hpFreq = 20
    let lpFreq = f(20000 - f(f(p.highCut) * 17000))
    if (lpFreq < 3000) lpFreq = 3000
    if (lpFreq > 20000) lpFreq = 20000

    const hpRC = f(1 / f(f(2 * PI) * hpFreq))
    const hpAlpha = f(hpRC / f(hpRC + dt))
    const lpRC = f(1 / f(f(2 * PI) * lpFreq))
    const lpAlpha = f(dt / f(lpRC + dt))

    const widthNorm = f(p.stereoWidth)
    const widthScale = widthNorm <= 0.5 ? f(widthNorm * 2) : f(1 + f(f(widthNorm - 0.5) * 2))

    const earlyAmt = f(1 - f(p.earlyLate))
    const lateAmt = f(p.earlyLate)
    const wet = f(Math.sin(f(f(p.mix) * HALF_PI)))
    const dry = f(Math.cos(f(f(p.mix) * HALF_PI)))

    const fbFromRT60 = (delaySamples: number) => {
      if (decayTime <= f(0.01) || delaySamples <= 1) return 0
      const delaySec = f(delaySamples / sr)
      let fb = f(Math.pow(f(0.001), f(delaySec / decayTime))) // decayTime 동안 −60 dB
      // 짧은 딜레이일수록 공진(금속성 울림)을 줄인다
      if (delaySec < f(0.03)) fb = f(fb * f(0.85))
      else if (delaySec < f(0.05)) fb = f(fb * f(0.9))
      else if (delaySec < f(0.08)) fb = f(fb * f(0.95))
      fb = f(fb * f(0.98))
      if (fb > f(0.999)) fb = f(0.999)
      if (fb < 0) fb = 0
      return fb
    }

    const combDamp = f(f(0.5) + f(f(p.highCut) * f(0.3)))
    for (let i = 0; i < NUM_COMBS; i++) {
      this.combL[i].feedback = fbFromRT60(this.combL[i].size)
      this.combR[i].feedback = fbFromRT60(this.combR[i].size)
    }

    let tailCut = f(8000 - f(f(p.highCut) * 3000))
    if (tailCut < 4000) tailCut = 4000
    const tailRC = f(1 / f(f(2 * PI) * tailCut))
    const tailA = f(dt / f(tailRC + dt))

    const invCombs = f(1 / NUM_COMBS)
    const { preL, preR, combL, combR } = this

    // --- 4) 샘플마다 ---
    for (let n = 0; n < outL.length; n++) {
      const L = inL[n]
      const R = inR[n]

      // (1) Pre-delay (원본 processPreDelay: 지연 0이면 그대로 통과, 버퍼도 안 씀)
      let pdL = L
      let pdR = R
      if (preDelaySamples > 0) {
        let read = this.preW - preDelaySamples
        if (read < 0) read += MAX_PRE_DELAY_SAMPLES
        pdL = preL[read]
        pdR = preR[read]
        preL[this.preW] = L
        preR[this.preW] = R
        if (++this.preW >= MAX_PRE_DELAY_SAMPLES) this.preW = 0
      }

      // (2) 입력 HPF
      const hpOutL = f(hpAlpha * f(f(this.hpYL + pdL) - this.hpXL))
      this.hpXL = pdL
      this.hpYL = hpOutL
      const hpOutR = f(hpAlpha * f(f(this.hpYR + pdR) - this.hpXR))
      this.hpXR = pdR
      this.hpYR = hpOutR

      // (3) 입력 LPF
      this.lpYL = f(this.lpYL + f(lpAlpha * f(hpOutL - this.lpYL)))
      this.lpYR = f(this.lpYR + f(lpAlpha * f(hpOutR - this.lpYR)))

      // (4) 입력 확산 올패스
      const diffL = this.inApL2.process(this.inApL1.process(this.lpYL))
      const diffR = this.inApR2.process(this.inApR1.process(this.lpYR))

      // (5) Early: 확산 신호를 살짝 줄인 것
      const earlyL = f(diffL * 0.5)
      const earlyR = f(diffR * 0.5)

      // (6) Late: 콤 6개 평균
      let sumL = 0
      let sumR = 0
      for (let i = 0; i < NUM_COMBS; i++) {
        sumL = f(sumL + combL[i].process(diffL, combDamp))
        sumR = f(sumR + combR[i].process(diffR, combDamp))
      }
      sumL = f(sumL * invCombs)
      sumR = f(sumR * invCombs)

      // (7) 출력 확산 올패스
      let lateL = this.outApL2.process(this.outApL1.process(sumL))
      let lateR = this.outApR2.process(this.outApR1.process(sumR))

      // (8) 꼬리 LPF
      this.tailL = f(this.tailL + f(tailA * f(lateL - this.tailL)))
      this.tailR = f(this.tailR + f(tailA * f(lateR - this.tailR)))
      lateL = this.tailL
      lateR = this.tailR

      // (9) Early/Late
      let wetL = f(f(earlyL * earlyAmt) + f(lateL * lateAmt))
      let wetR = f(f(earlyR * earlyAmt) + f(lateR * lateAmt))

      // (10) 스테레오 폭 (Mid/Side)
      const mid = f(0.5 * f(wetL + wetR))
      const side = f(f(0.5 * f(wetL - wetR)) * widthScale)
      wetL = f(mid + side)
      wetR = f(mid - side)

      // (11) Dry/Wet
      outL[n] = f(dry * L) + f(wet * wetL)
      outR[n] = f(dry * R) + f(wet * wetR)
    }
  }
}
