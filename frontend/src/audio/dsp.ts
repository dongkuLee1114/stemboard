import type { CompressorParams, DelayParams, Effect, EqBand, EqParams, Track } from '../api'
import { DELAY_NOTES } from './effectSpecs'

/**
 * 이펙트 소리 처리에 필요한 계산 (Web Audio 노드를 만들지 않는 순수 함수 → 테스트로 확인).
 */

// ---------- 어떤 이펙트가 실제로 소리를 바꾸나 ----------

/** 소리에 걸리는 이펙트를 순서대로. Free 플랜이거나 꺼둔 이펙트는 건너뛴다 */
export function activeEffects(track: Pick<Track, 'effects'>, effectsAllowed: boolean): Effect[] {
  if (!effectsAllowed) return []
  return track.effects.filter((e) => e.enabled).sort((a, b) => a.position - b.position || a.id - b.id)
}

// ---------- EQ ----------

export interface BiquadSpec {
  type: BiquadFilterType
  frequency: number
  /** lowpass·highpass는 dB 단위 (Web Audio 규칙), 나머지는 보통 Q */
  Q: number
  gain: number
}

/** lowpass·highpass를 봉우리 없이 평평하게 (버터워스). Web Audio에서 이 두 필터의 Q는 dB 단위 */
export const BUTTERWORTH_Q_DB = 20 * Math.log10(Math.SQRT1_2)

/** 아무것도 바꾸지 않는 필터 (게인 0인 Peak는 정확히 원래 소리 그대로) */
const PASS_THROUGH: BiquadSpec = { type: 'peaking', frequency: 1000, Q: 1, gain: 0 }

/**
 * 밴드 하나 → 브라우저 필터 설정.
 * 꺼진 밴드도 필터 개수는 그대로 두고 '통과'로 만든다 (켜고 끌 때 다시 연결할 필요가 없다).
 */
export function bandToBiquad(band: EqBand, sampleRate: number): BiquadSpec {
  if (!band.on) return PASS_THROUGH
  const frequency = Math.min(band.freq_hz, (sampleRate / 2) * 0.99) // 샘플레이트로 표현할 수 있는 한계 안으로
  // Web Audio의 lowpass·highpass Q는 dB 단위라서 바꿔 준다 (Q 0.71 → -3 dB = 버터워스, 봉우리 없음)
  const resonanceDb = 20 * Math.log10(band.q)
  switch (band.type) {
    case 'low_cut':
      return { type: 'highpass', frequency, Q: resonanceDb, gain: 0 }
    case 'high_cut':
      return { type: 'lowpass', frequency, Q: resonanceDb, gain: 0 }
    case 'low_shelf':
      return { type: 'lowshelf', frequency, Q: 1, gain: band.gain_db }
    case 'high_shelf':
      return { type: 'highshelf', frequency, Q: 1, gain: band.gain_db }
    case 'peak':
      return { type: 'peaking', frequency, Q: band.q, gain: band.gain_db }
    case 'notch':
      return { type: 'notch', frequency, Q: band.q, gain: 0 }
  }
}

/** EQ 설정 → 필터 8개 (밴드 순서대로 직렬) */
export function eqBands(p: EqParams, sampleRate: number): BiquadSpec[] {
  // 예전 형식(밴드 없음)의 EQ는 소리를 바꾸지 않는다
  return Array.isArray(p.bands) ? p.bands.map((b) => bandToBiquad(b, sampleRate)) : []
}

// ---------- 컴프레서 ----------

/**
 * 브라우저 컴프레서(DynamicsCompressorNode)는 소리를 0.006초 늦춰서 미리 본다 (룩어헤드).
 * 크롬·파이어폭스·사파리가 같은 코드(WebKit에서 나온)라 값도 같다.
 */
export const COMPRESSOR_LATENCY = 0.006

const toDb = (x: number) => 20 * Math.log10(x)
const fromDb = (db: number) => 10 ** (db / 20)

/**
 * 브라우저 컴프레서가 스스로 올리는 볼륨 (dB).
 * 브라우저 컴프레서는 '압축한 만큼 자동으로 키우는' 기능이 항상 켜져 있어서, 기본값만 넣어도
 * 작은 소리가 10 dB 가까이 커진다. 이 값을 빼 줘야 메이크업 노브가 0일 때 원래 크기가 된다.
 * WebKit/Chromium DynamicsCompressorKernel의 계산을 그대로 옮긴 것.
 */
export function autoMakeupDb(thresholdDb: number, kneeDb: number, ratio: number): number {
  const linearThreshold = fromDb(thresholdDb)
  const slope = 1 / ratio

  const kneeCurve = (x: number, k: number) =>
    x < linearThreshold ? x : linearThreshold + (1 - Math.exp(-k * (x - linearThreshold))) / k

  const slopeAt = (x: number, k: number) => {
    if (x < linearThreshold) return 1
    const x2 = x * 1.001
    return (toDb(kneeCurve(x2, k)) - toDb(kneeCurve(x, k))) / (toDb(x2) - toDb(x))
  }

  // 니 끝에서 기울기가 1/ratio가 되는 k를 찾는다
  const x = fromDb(thresholdDb + kneeDb)
  let minK = 0.1
  let maxK = 10000
  let k = 5
  for (let i = 0; i < 15; i++) {
    if (slopeAt(x, k) < slope) maxK = k
    else minK = k
    k = Math.sqrt(minK * maxK)
  }

  const kneeThresholdDb = thresholdDb + kneeDb
  const kneeThreshold = fromDb(kneeThresholdDb)
  const yKneeThresholdDb = toDb(kneeCurve(kneeThreshold, k))

  // 0 dBFS를 넣었을 때 나오는 크기
  const fullRangeGain =
    1 < kneeThreshold ? kneeCurve(1, k) : fromDb(yKneeThresholdDb + slope * (0 - kneeThresholdDb))
  return toDb((1 / fullRangeGain) ** 0.6)
}

/** 메이크업 노브 값에서 브라우저가 몰래 올리는 만큼을 빼서, 실제로 걸어야 할 볼륨 배율 */
export function compressorOutputGain(p: CompressorParams): number {
  return fromDb(p.makeup_db - autoMakeupDb(p.threshold_db, p.knee_db, p.ratio))
}

// ---------- 지연 보정 ----------

/** 트랙 하나에 걸린 이펙트들이 소리를 늦추는 시간 (초) */
export function chainLatency(effects: Pick<Effect, 'type'>[]): number {
  return effects.reduce((sum, e) => sum + (e.type === 'compressor' ? COMPRESSOR_LATENCY : 0), 0)
}

/**
 * 지연 보정: 가장 많이 늦어지는 트랙에 맞춰 나머지 트랙을 일부러 늦춘다.
 * 그래야 컴프를 건 킥과 안 건 베이스가 같은 박자에 맞물린다.
 * @returns 전체 지연(초)과 트랙별로 더 늦출 시간
 */
export function compensationDelays(latencies: Map<number, number>): { total: number; delays: Map<number, number> } {
  const total = Math.max(0, ...latencies.values())
  return { total, delays: new Map([...latencies].map(([id, l]) => [id, total - l])) }
}

// ---------- Delay ----------

/** 딜레이 버퍼 길이 (초). 1/1 음표도 60 BPM까지는 들어간다. 더 느리면 이 길이로 줄인다 */
export const MAX_DELAY_SECONDS = 4
/** 피드백 루프 안의 딜레이는 브라우저 처리 단위(128샘플)보다 짧을 수 없다 → 넉넉히 10ms부터 */
export const MIN_DELAY_SECONDS = 0.01

/** 딜레이 시간 (초): 박자면 프로젝트 BPM으로 계산 (4분음표 = 60/BPM초) */
export function delaySeconds(p: Pick<DelayParams, 'time' | 'time_ms'>, bpm: number): number {
  const note = DELAY_NOTES.find((n) => n.value === p.time)
  const seconds = note ? (note.beats * 60) / bpm : p.time_ms / 1000
  return Math.min(MAX_DELAY_SECONDS, Math.max(MIN_DELAY_SECONDS, seconds))
}

/** 원음·딜레이 비율 (등전력: 50%에서 둘 다 −3 dB → 섞어도 소리 크기가 일정) */
export function delayMix(mixPct: number): { dry: number; wet: number } {
  const angle = (Math.min(100, Math.max(0, mixPct)) / 100) * (Math.PI / 2)
  return { dry: Math.cos(angle), wet: Math.sin(angle) }
}

/**
 * 피드백 루프 안의 [Low Cut, High Cut]. 반복될 때마다 한 번씩 통과해서 점점 어두워진다.
 * 끝값(Off)이면 아무것도 바꾸지 않는 필터 (루프 안이라 아주 작은 깎임도 반복되며 쌓이기 때문)
 */
export function delayFilters(p: Pick<DelayParams, 'low_cut_hz' | 'high_cut_hz'>): [BiquadSpec, BiquadSpec] {
  const low: BiquadSpec =
    p.low_cut_hz <= 20 ? PASS_THROUGH : { type: 'highpass', frequency: p.low_cut_hz, Q: BUTTERWORTH_Q_DB, gain: 0 }
  const high: BiquadSpec =
    p.high_cut_hz >= 20000 ? PASS_THROUGH : { type: 'lowpass', frequency: p.high_cut_hz, Q: BUTTERWORTH_Q_DB, gain: 0 }
  return [low, high]
}

