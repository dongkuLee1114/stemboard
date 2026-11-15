// EQ 그래프 뒤에 그리는 실시간 스펙트럼 (FFT) 계산.
// 브라우저 AnalyserNode가 준 주파수별 크기(dB, 선형 간격 bin)를 그래프의 로그 주파수 칸으로 옮긴다.

/** FFT 크기: 48kHz에서 bin 하나가 약 5.9Hz → 저음(40~100Hz)도 구분된다 */
export const SPECTRUM_FFT_SIZE = 8192
/** 프레임 사이를 부드럽게 (0 = 매번 새 값, 1 = 안 바뀜) */
export const SPECTRUM_SMOOTHING = 0.75
/**
 * 기울기 보정 (옥타브당 dB). 음악은 고음일수록 에너지가 작아서 그대로 그리면 오른쪽이 늘 낮게 보인다.
 * 믹스 분석기들이 흔히 쓰는 4.5 dB/oct로 1kHz를 기준으로 기울여서 '고르게 섞인 소리'가 평평하게 보이게.
 */
export const SPECTRUM_TILT_DB_PER_OCT = 4.5
/**
 * 화면 맨 위·맨 아래가 나타내는 dB (기울기 보정 뒤).
 * FFT는 소리를 4096칸에 나눠 담아서 칸 하나의 값은 작다 (보통 스템이 -50~-60 dB 언저리) → 위를 -12로 잡아 그래프 가운데 아래쪽에 오게
 */
export const SPECTRUM_TOP_DB = -12
export const SPECTRUM_FLOOR_DB = -90

/**
 * 칸마다 dB 하나. 칸 경계는 로그 주파수(edges, 길이 = 칸 + 1).
 * 칸 안에 bin이 여러 개면 가장 큰 값(좁은 피크가 사라지지 않게), 하나도 없으면(저음 쪽) 이웃 bin 사이를 이어서.
 */
export function spectrumColumns(bins: Float32Array, sampleRate: number, edges: ArrayLike<number>, out: Float32Array) {
  const binHz = sampleRate / 2 / bins.length
  const last = bins.length - 1
  for (let c = 0; c < out.length; c++) {
    const lo = edges[c] / binHz
    const hi = edges[c + 1] / binHz
    let value: number
    const first = Math.ceil(lo)
    const end = Math.floor(hi)
    if (end >= first) {
      value = -Infinity
      for (let k = Math.max(0, first); k <= Math.min(last, end); k++) if (bins[k] > value) value = bins[k]
    } else {
      // 칸이 bin보다 좁다: 칸 가운데 주파수에서 두 bin 사이를 직선으로
      const pos = Math.min(last, Math.max(0, (lo + hi) / 2))
      const k = Math.min(last - 1, Math.floor(pos))
      const t = pos - k
      value = bins[k] * (1 - t) + bins[k + 1] * t
    }
    const centerHz = Math.sqrt(Math.max(edges[c], 1) * edges[c + 1])
    out[c] = value + SPECTRUM_TILT_DB_PER_OCT * Math.log2(centerHz / 1000)
  }
  return out
}

/** dB → 0(위)~1(아래). 바닥 아래는 1 */
export function spectrumY(db: number): number {
  if (!Number.isFinite(db)) return 1
  const t = (SPECTRUM_TOP_DB - db) / (SPECTRUM_TOP_DB - SPECTRUM_FLOOR_DB)
  return Math.min(1, Math.max(0, t))
}

/** 칸 전부가 바닥 아래(조용함)인지: 그리지 않고 지운다 */
export function isSilent(columns: Float32Array): boolean {
  for (const v of columns) if (v > SPECTRUM_FLOOR_DB) return false
  return true
}
