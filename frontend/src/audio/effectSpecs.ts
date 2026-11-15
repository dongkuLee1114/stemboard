import type {
  CompressorParams,
  DelayParams,
  DelayTime,
  EffectParams,
  EffectType,
  EqBand,
  EqBandType,
  EqParams,
  ReverbParams,
} from '../api'

/**
 * 이펙트 설정값 정의 (화면의 노브와 기본값). 이펙트 용어는 DAW 공통이라 영어로 쓴다.
 * 범위·기본값은 백엔드 schemas.py의 EqBand / CompressorParams와 같아야 한다 (테스트로 확인).
 */

/** 노브를 돌린 양(0~1)을 값으로 바꾸는 방식. 주파수처럼 넓은 범위는 로그가 자연스럽다 */
export type Curve = 'linear' | 'log' | 'pow2' | 'pow3'

export interface ParamSpec {
  key: string
  label: string
  min: number
  max: number
  default: number
  step: number
  /** pct: 0~1 값을 %로 표시 / percent: 이미 0~100인 값 */
  unit: 'hz' | 'db' | 'ms' | 's' | 'ratio' | 'q' | 'pct' | 'percent'
  curve: Curve
  /** 가운데(0)를 기준으로 양쪽으로 움직이는 값 (EQ 게인) */
  bipolar?: boolean
  /** 최솟값일 때 숫자 대신 보여줄 글자 (예: 볼륨 -∞) */
  floorLabel?: string
  /** 최댓값일 때 숫자 대신 보여줄 글자 (예: 필터 Off) */
  ceilLabel?: string
}

export const EFFECT_NAMES: Record<EffectType, { name: string; short: string }> = {
  eq: { name: 'Parametric EQ', short: 'EQ' },
  compressor: { name: 'Compressor', short: 'Comp' },
  delay: { name: 'Delay', short: 'Delay' },
  reverb: { name: 'virtualSpacer', short: 'Spacer' },
}

export const EFFECT_TYPES = Object.keys(EFFECT_NAMES) as EffectType[]

// ---------- EQ ----------

export const EQ_BAND_COUNT = 8

/** 밴드 번호별 색 (1번부터) */
export const EQ_BAND_COLORS = ['#e5484d', '#f0a63c', '#e6d34a', '#6fdc7c', '#3ecfcf', '#4d8cf0', '#a07cf0', '#e070c0']

export const EQ_BAND_TYPES: { value: EqBandType; label: string }[] = [
  { value: 'low_cut', label: 'Low Cut' },
  { value: 'low_shelf', label: 'Low Shelf' },
  { value: 'peak', label: 'Peak' },
  { value: 'notch', label: 'Notch' },
  { value: 'high_shelf', label: 'High Shelf' },
  { value: 'high_cut', label: 'High Cut' },
]

export const EQ_FREQ: ParamSpec = { key: 'freq_hz', label: 'Freq', min: 20, max: 20000, default: 1000, step: 1, unit: 'hz', curve: 'log' }
export const EQ_GAIN: ParamSpec = { key: 'gain_db', label: 'Gain', min: -18, max: 18, default: 0, step: 0.1, unit: 'db', curve: 'linear', bipolar: true }
export const EQ_Q: ParamSpec = { key: 'q', label: 'Q', min: 0.1, max: 18, default: 1, step: 0.01, unit: 'q', curve: 'log' }

/** 게인을 쓰는 밴드 (컷·노치는 게인이 없다) */
export const usesGain = (type: EqBandType) => type === 'peak' || type === 'low_shelf' || type === 'high_shelf'
/** Q를 쓰는 밴드 (브라우저 셸프 필터는 Q를 쓰지 않는다) */
export const usesQ = (type: EqBandType) => type !== 'low_shelf' && type !== 'high_shelf'

/** 처음 넣었을 때의 8밴드 (백엔드 default_eq_bands와 같음) */
export function defaultEqBands(): EqBand[] {
  const layout: [EqBandType, number, boolean, number][] = [
    ['low_cut', 30, false, 0.71],
    ['low_shelf', 80, true, 0.71],
    ['peak', 200, true, 1],
    ['peak', 500, true, 1],
    ['peak', 1500, true, 1],
    ['peak', 4000, true, 1],
    ['high_shelf', 10000, true, 0.71],
    ['high_cut', 18000, false, 0.71],
  ]
  return layout.map(([type, freq_hz, on, q]) => ({ on, type, freq_hz, gain_db: 0, q }))
}

// ---------- Compressor ----------

export const COMPRESSOR_PARAMS: (ParamSpec & { key: keyof CompressorParams })[] = [
  { key: 'threshold_db', label: 'Threshold', min: -60, max: 0, default: -24, step: 0.1, unit: 'db', curve: 'linear' },
  { key: 'ratio', label: 'Ratio', min: 1, max: 20, default: 4, step: 0.1, unit: 'ratio', curve: 'pow2' },
  { key: 'attack_ms', label: 'Attack', min: 0, max: 1000, default: 3, step: 0.1, unit: 'ms', curve: 'pow3' },
  { key: 'release_ms', label: 'Release', min: 10, max: 1000, default: 250, step: 1, unit: 'ms', curve: 'log' },
  { key: 'knee_db', label: 'Knee', min: 0, max: 40, default: 6, step: 0.1, unit: 'db', curve: 'linear' },
  { key: 'makeup_db', label: 'Makeup', min: 0, max: 24, default: 0, step: 0.1, unit: 'db', curve: 'linear' },
]

// ---------- Delay ----------

/** 고를 수 있는 시간 (박자 이름 → 4분음표 몇 개). free는 ms 노브를 쓴다 */
export const DELAY_NOTES: { value: Exclude<DelayTime, 'free'>; label: string; beats: number }[] = [
  { value: '1/1', label: '1/1', beats: 4 },
  { value: '1/2D', label: '1/2 dotted', beats: 3 },
  { value: '1/2', label: '1/2', beats: 2 },
  { value: '1/2T', label: '1/2 triplet', beats: 4 / 3 },
  { value: '1/4D', label: '1/4 dotted', beats: 1.5 },
  { value: '1/4', label: '1/4', beats: 1 },
  { value: '1/4T', label: '1/4 triplet', beats: 2 / 3 },
  { value: '1/8D', label: '1/8 dotted', beats: 0.75 },
  { value: '1/8', label: '1/8', beats: 0.5 },
  { value: '1/8T', label: '1/8 triplet', beats: 1 / 3 },
  { value: '1/16D', label: '1/16 dotted', beats: 0.375 },
  { value: '1/16', label: '1/16', beats: 0.25 },
  { value: '1/16T', label: '1/16 triplet', beats: 1 / 6 },
  { value: '1/32', label: '1/32', beats: 0.125 },
]

export const DELAY_TIME_MS: ParamSpec = { key: 'time_ms', label: 'Time', min: 10, max: 2000, default: 375, step: 1, unit: 'ms', curve: 'log' }

/** 시간·핑퐁을 뺀 노브들 (화면 순서) */
export const DELAY_PARAMS: (ParamSpec & { key: keyof DelayParams })[] = [
  { key: 'feedback_pct', label: 'Feedback', min: 0, max: 95, default: 40, step: 1, unit: 'percent', curve: 'linear' },
  { key: 'low_cut_hz', label: 'Low Cut', min: 20, max: 2000, default: 100, step: 1, unit: 'hz', curve: 'log', floorLabel: 'Off' },
  { key: 'high_cut_hz', label: 'High Cut', min: 1000, max: 20000, default: 8000, step: 1, unit: 'hz', curve: 'log', ceilLabel: 'Off' },
  { key: 'mix_pct', label: 'Mix', min: 0, max: 100, default: 30, step: 1, unit: 'percent', curve: 'linear' },
]

export function defaultDelay(): DelayParams {
  const knobs = Object.fromEntries(DELAY_PARAMS.map((p) => [p.key, p.default]))
  return { time: '1/8D', time_ms: DELAY_TIME_MS.default, ping_pong: false, ...knobs } as DelayParams
}

// ---------- virtualSpacer (리버브) ----------

/** 원본 플러그인의 노브 순서. Decay는 원본처럼 노브 위치의 제곱(pow2)으로 늘어난다 */
export const REVERB_PARAMS: (ParamSpec & { key: keyof ReverbParams })[] = [
  { key: 'room_size_pct', label: 'Room Size', min: 0, max: 100, default: 50, step: 1, unit: 'percent', curve: 'linear' },
  { key: 'decay_s', label: 'Decay', min: 0.4, max: 12, default: 0.864, step: 0.001, unit: 's', curve: 'pow2' },
  { key: 'pre_delay_ms', label: 'Pre-Delay', min: 0, max: 200, default: 0, step: 1, unit: 'ms', curve: 'linear' },
  { key: 'low_cut_hz', label: 'Low Cut', min: 20, max: 500, default: 20, step: 1, unit: 'hz', curve: 'linear' },
  { key: 'high_cut_hz', label: 'High Cut', min: 3000, max: 20000, default: 20000, step: 10, unit: 'hz', curve: 'linear' },
  { key: 'width_pct', label: 'Width', min: 0, max: 200, default: 100, step: 1, unit: 'percent', curve: 'linear' },
  { key: 'early_late_pct', label: 'Early/Late', min: 0, max: 100, default: 50, step: 1, unit: 'percent', curve: 'linear' },
  { key: 'mix_pct', label: 'Mix', min: 0, max: 100, default: 50, step: 1, unit: 'percent', curve: 'linear' },
]

export function defaultReverb(): ReverbParams {
  return Object.fromEntries(REVERB_PARAMS.map((p) => [p.key, p.default])) as unknown as ReverbParams
}

// ---------- 마스터 · 링 모듈레이션 ----------

export const MASTER_GAIN: ParamSpec = {
  key: 'master_gain_db',
  label: 'Master',
  min: -60,
  max: 6,
  default: 0,
  step: 0.1,
  unit: 'db',
  curve: 'linear',
  floorLabel: '-∞ dB',
}

export const RM_MIX: ParamSpec = { key: 'rm_mix', label: 'Mix', min: 0, max: 1, default: 1, step: 0.01, unit: 'pct', curve: 'linear' }
export const RM_DRIVE: ParamSpec = { key: 'rm_drive_db', label: 'Drive', min: 0, max: 24, default: 0, step: 0.1, unit: 'db', curve: 'linear' }
export const RM_ATTACK: ParamSpec = { key: 'rm_attack_ms', label: 'Attack', min: 0, max: 100, default: 0, step: 0.1, unit: 'ms', curve: 'pow3' }
export const RM_RELEASE: ParamSpec = { key: 'rm_release_ms', label: 'Release', min: 0, max: 1000, default: 0, step: 1, unit: 'ms', curve: 'pow3' }
export const RM_LPF: ParamSpec = {
  key: 'rm_lpf_hz',
  label: 'LPF',
  min: 20,
  max: 20000,
  default: 20000,
  step: 1,
  unit: 'hz',
  curve: 'log',
  ceilLabel: 'Off',
}

export function defaultCompressor(): CompressorParams {
  return Object.fromEntries(COMPRESSOR_PARAMS.map((p) => [p.key, p.default])) as unknown as CompressorParams
}

export function defaultParams(type: 'eq'): EqParams
export function defaultParams(type: 'compressor'): CompressorParams
export function defaultParams(type: 'delay'): DelayParams
export function defaultParams(type: 'reverb'): ReverbParams
export function defaultParams(type: EffectType): EffectParams
export function defaultParams(type: EffectType): EffectParams {
  if (type === 'eq') return { bands: defaultEqBands() }
  if (type === 'delay') return defaultDelay()
  if (type === 'reverb') return defaultReverb()
  return defaultCompressor()
}

const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x))

/** 값을 step 단위로 맞추고 범위 안으로 (0.1 + 0.2 같은 소수 오차도 정리) */
export function quantize(spec: ParamSpec, value: number): number {
  const decimals = Math.max(0, -Math.floor(Math.log10(spec.step) + 1e-9))
  const stepped = Math.round(value / spec.step) * spec.step
  return Number(clamp(stepped, spec.min, spec.max).toFixed(decimals))
}

/** 값 → 노브 위치 (0~1) */
export function toPosition(spec: ParamSpec, value: number): number {
  const v = clamp(value, spec.min, spec.max)
  const t = (v - spec.min) / (spec.max - spec.min)
  switch (spec.curve) {
    case 'linear':
      return t
    case 'log':
      return Math.log(v / spec.min) / Math.log(spec.max / spec.min)
    case 'pow2':
      return Math.sqrt(t)
    case 'pow3':
      return Math.cbrt(t)
  }
}

/** 노브 위치 (0~1) → 값 (step 단위로 맞춤) */
export function fromPosition(spec: ParamSpec, position: number): number {
  const pos = clamp(position, 0, 1)
  let value: number
  switch (spec.curve) {
    case 'linear':
      value = spec.min + (spec.max - spec.min) * pos
      break
    case 'log':
      value = spec.min * (spec.max / spec.min) ** pos
      break
    case 'pow2':
      value = spec.min + (spec.max - spec.min) * pos ** 2
      break
    case 'pow3':
      value = spec.min + (spec.max - spec.min) * pos ** 3
      break
  }
  return quantize(spec, value)
}

/**
 * 노브를 delta(위치 단위)만큼 돌린 값. 곡선이 휘어 있는 구간(0 근처의 Attack 등)에서는 작은 한 칸이
 * step보다 작아 제자리로 반올림될 수 있어서, 값이 실제로 바뀔 때까지 같은 방향으로 더 돌린다.
 */
export function nudge(spec: ParamSpec, value: number, delta: number): number {
  let position = toPosition(spec, value)
  for (let i = 0; i < 1000; i++) {
    position += delta
    const next = fromPosition(spec, position)
    if (next !== value || position <= 0 || position >= 1) return next
  }
  return value
}

export function formatParam(spec: ParamSpec, value: number): string {
  if (spec.floorLabel && value <= spec.min) return spec.floorLabel
  if (spec.ceilLabel && value >= spec.max) return spec.ceilLabel
  switch (spec.unit) {
    case 'pct':
      return `${Math.round(value * 100)}%`
    case 'percent':
      return `${Math.round(value)}%`
    case 'hz':
      return value >= 1000 ? `${(value / 1000).toFixed(value >= 10000 ? 1 : 2)} kHz` : `${Math.round(value)} Hz`
    case 'db':
      return `${value > 0 && spec.bipolar ? '+' : ''}${value.toFixed(1)} dB`
    case 'ms':
      return value < 10 ? `${value.toFixed(1)} ms` : `${Math.round(value)} ms`
    case 's':
      return value < 10 ? `${value.toFixed(2)} s` : `${value.toFixed(1)} s`
    case 'ratio':
      return `${value.toFixed(1)}:1`
    case 'q':
      return value < 10 ? value.toFixed(2) : value.toFixed(1)
  }
}
