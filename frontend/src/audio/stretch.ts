/**
 * 피치는 그대로 두고 길이만 바꾸는 타임 스트레치 (WSOLA: Waveform Similarity Overlap-Add).
 *
 * 원리: 원본을 짧은 조각(약 40ms)으로 잘라 '조금씩 다른 간격'으로 다시 겹쳐 붙인다.
 * 그냥 겹치면 파형이 어긋나 웅웅거리므로, 조각마다 앞뒤 ±12ms 안에서 바로 앞 조각과
 * 파형이 가장 잘 이어지는 위치를 찾아서 붙인다 (상관도가 가장 높은 곳).
 * 조각 안의 파형은 원본 그대로라서 주파수(피치)는 바뀌지 않는다.
 *
 * 찾는 계산이 가장 무거워서, 먼저 4배 줄인 모노 신호로 대충 찾고 그 근처만 원래 해상도로 다시 찾는다.
 */

/** 조각 길이 (초) */
export const STRETCH_FRAME_SEC = 0.04
/** 이어 붙일 위치를 찾는 범위 (± 초) */
export const STRETCH_TOLERANCE_SEC = 0.012
/** 대충 찾기에서 줄이는 배율 */
const DECIMATE = 4

/**
 * channels를 scale배 길이로 늘이거나 줄인다 (scale 1.25 = 25% 길게 = 느리게, 피치 그대로).
 * 결과 길이는 정확히 round(원본 길이 × scale) 샘플.
 */
export function timeStretch(channels: Float32Array[], scale: number, sampleRate: number): Float32Array<ArrayBuffer>[] {
  if (!(scale > 0) || !Number.isFinite(scale)) throw new RangeError(`scale must be positive (${scale})`)
  const length = channels[0]?.length ?? 0
  const outLength = Math.round(length * scale)
  if (Math.abs(scale - 1) < 1e-9) return channels.map((c) => c.slice())

  const N = Math.max(64, 2 * Math.round((STRETCH_FRAME_SEC * sampleRate) / 2)) // 조각 길이 (짝수)
  const Hs = N / 2 // 출력에서 조각 간격 (50% 겹침)
  const Ha = Hs / scale // 원본에서 조각 간격
  const tol = Math.max(1, Math.round(STRETCH_TOLERANCE_SEC * sampleRate))

  if (length < N) return channels.map((c) => resampleLinear(c, outLength)) // 너무 짧으면 그냥 늘인다

  const window = hann(N)
  const mono = mixDown(channels, length)
  const coarse = decimate(mono, DECIMATE)
  const out = channels.map(() => new Float32Array(outLength + N))
  const weight = new Float32Array(outLength + N)

  // 첫 조각은 그대로. 다음 조각은 '앞 조각이 자연스럽게 이어졌을 위치'(prev + Hs)와 가장 닮은 곳을 찾는다
  let prev = 0
  for (let m = 0; m * Hs < outLength; m++) {
    const nominal = Math.round(m * Ha)
    let pos = nominal
    if (m > 0) pos = bestOffset(mono, coarse, prev + Hs, nominal, tol, Hs, length - N)
    pos = Math.max(0, Math.min(length - N, pos))

    const at = m * Hs
    for (let c = 0; c < channels.length; c++) {
      const src = channels[c]
      const dst = out[c]
      for (let i = 0; i < N; i++) dst[at + i] += src[pos + i] * window[i]
    }
    for (let i = 0; i < N; i++) weight[at + i] += window[i]
    prev = pos
  }

  // 창의 합으로 나눠 크기를 맞춘다 (가운데는 항상 1, 맨 앞뒤 가장자리만 다름)
  return out.map((data) => {
    const result = new Float32Array(outLength)
    for (let i = 0; i < outLength; i++) result[i] = weight[i] > 1e-9 ? data[i] / weight[i] : data[i]
    return result
  })
}

/**
 * 원본의 target 위치(앞 조각이 그대로 이어졌을 곳)와 가장 닮은 조각 시작점을 nominal ± tol 안에서 찾는다.
 * 비교 길이는 겹치는 구간(len). 대충(1/4 해상도) → 정밀(±DECIMATE) 두 단계.
 */
function bestOffset(
  mono: Float32Array,
  coarse: Float32Array,
  target: number,
  nominal: number,
  tol: number,
  len: number,
  maxPos: number,
): number {
  const lo = Math.max(0, nominal - tol)
  const hi = Math.min(maxPos, nominal + tol)
  if (hi <= lo) return Math.max(0, Math.min(maxPos, nominal))
  target = Math.min(target, maxPos)

  // 1) 대충: 줄인 신호에서 정규화 상관도
  const cTarget = Math.floor(target / DECIMATE)
  const cLen = Math.max(1, Math.floor(len / DECIMATE))
  let best = lo
  let bestScore = -Infinity
  for (let p = Math.ceil(lo / DECIMATE); p * DECIMATE <= hi; p++) {
    let dot = 0
    let energy = 0
    for (let i = 0; i < cLen; i++) {
      const a = coarse[p + i] ?? 0
      dot += a * (coarse[cTarget + i] ?? 0)
      energy += a * a
    }
    const score = energy > 1e-12 ? dot / Math.sqrt(energy) : 0
    if (score > bestScore) {
      bestScore = score
      best = p * DECIMATE
    }
  }

  // 2) 정밀: 찾은 곳 ± DECIMATE를 원래 해상도로 (2샘플마다 비교)
  let fine = best
  bestScore = -Infinity
  for (let p = Math.max(lo, best - DECIMATE); p <= Math.min(hi, best + DECIMATE); p++) {
    let dot = 0
    let energy = 0
    for (let i = 0; i < len; i += 2) {
      const a = mono[p + i]
      dot += a * mono[target + i]
      energy += a * a
    }
    const score = energy > 1e-12 ? dot / Math.sqrt(energy) : 0
    if (score > bestScore) {
      bestScore = score
      fine = p
    }
  }
  return fine
}

function hann(n: number): Float32Array {
  const w = new Float32Array(n)
  for (let i = 0; i < n; i++) w[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / n) // 주기형: 50% 겹치면 합이 정확히 1
  return w
}

function mixDown(channels: Float32Array[], length: number): Float32Array {
  if (channels.length === 1) return channels[0]
  const mono = new Float32Array(length)
  for (const c of channels) for (let i = 0; i < length; i++) mono[i] += c[i]
  return mono
}

/** 평균으로 줄이기 (평균이 간단한 저역 통과 역할도 한다) */
function decimate(x: Float32Array, factor: number): Float32Array {
  const out = new Float32Array(Math.floor(x.length / factor))
  for (let i = 0; i < out.length; i++) {
    let sum = 0
    for (let k = 0; k < factor; k++) sum += x[i * factor + k]
    out[i] = sum / factor
  }
  return out
}

function resampleLinear(x: Float32Array, outLength: number): Float32Array<ArrayBuffer> {
  const out = new Float32Array(outLength)
  if (x.length === 0) return out
  const step = outLength > 1 ? (x.length - 1) / (outLength - 1) : 0
  for (let i = 0; i < outLength; i++) {
    const pos = i * step
    const k = Math.floor(pos)
    const t = pos - k
    out[i] = x[k] * (1 - t) + (x[Math.min(k + 1, x.length - 1)] ?? 0) * t
  }
  return out
}
