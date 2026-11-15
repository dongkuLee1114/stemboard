/**
 * 브라우저에서 WAV 파일 읽기 (서버를 거치지 않는 직접 업로드용).
 *
 * 서버(backend/app/audio.py, peaks.py)가 하던 일을 똑같이 한다:
 * 헤더에서 포맷 읽기 → 내용 해시(SHA-256) → 파형 피크(256샘플마다 최소·최대, int8).
 * 피크 계산 방식이 서버와 같아야 파형이 똑같이 보인다 (wav.test.ts에서 서버 결과와 비교).
 */

/** 서버의 SAMPLES_PER_PEAK와 같아야 한다 */
export const SAMPLES_PER_PEAK = 256

export interface WavInfo {
  sampleRate: number
  channels: number
  frames: number
  /** soundfile과 같은 이름: PCM_U8, PCM_16, PCM_24, PCM_32, FLOAT, DOUBLE */
  subtype: string
  /** 오디오 데이터가 시작하는 위치 (바이트) */
  dataOffset: number
  /** 한 프레임(모든 채널의 샘플 1개씩)의 바이트 수 */
  blockAlign: number
}

export class WavError extends Error {}

const FORMAT_PCM = 1
const FORMAT_FLOAT = 3
const FORMAT_EXTENSIBLE = 0xfffe

const ascii = (view: DataView, at: number) =>
  String.fromCharCode(view.getUint8(at), view.getUint8(at + 1), view.getUint8(at + 2), view.getUint8(at + 3))

/** RIFF/WAVE 헤더를 읽는다. WAV가 아니거나 지원하지 않는 형식이면 WavError */
export function parseWav(buffer: ArrayBuffer): WavInfo {
  const view = new DataView(buffer)
  if (buffer.byteLength < 12 || ascii(view, 0) !== 'RIFF' || ascii(view, 8) !== 'WAVE') {
    throw new WavError('WAV 파일이 아니에요')
  }
  let fmt: { tag: number; channels: number; sampleRate: number; blockAlign: number; bits: number } | null = null
  let pos = 12
  while (pos + 8 <= buffer.byteLength) {
    const id = ascii(view, pos)
    const size = view.getUint32(pos + 4, true)
    const body = pos + 8
    if (id === 'fmt ') {
      if (size < 16 || body + 16 > buffer.byteLength) throw new WavError('WAV 헤더가 손상됐어요')
      let tag = view.getUint16(body, true)
      if (tag === FORMAT_EXTENSIBLE && size >= 40) tag = view.getUint16(body + 24, true) // 하위 형식 GUID의 앞 2바이트
      fmt = {
        tag,
        channels: view.getUint16(body + 2, true),
        sampleRate: view.getUint32(body + 4, true),
        blockAlign: view.getUint16(body + 12, true),
        bits: view.getUint16(body + 14, true),
      }
    } else if (id === 'data') {
      if (!fmt) throw new WavError('WAV 헤더가 손상됐어요')
      if (fmt.channels < 1 || fmt.blockAlign < 1 || fmt.sampleRate < 1) throw new WavError('WAV 헤더가 손상됐어요')
      // 크기가 파일보다 크게 적힌 경우(녹음이 끊긴 파일 등)는 실제로 있는 만큼만
      const dataSize = Math.min(size, buffer.byteLength - body)
      return {
        sampleRate: fmt.sampleRate,
        channels: fmt.channels,
        frames: Math.floor(dataSize / fmt.blockAlign),
        subtype: subtypeName(fmt.tag, fmt.bits),
        dataOffset: body,
        blockAlign: fmt.blockAlign,
      }
    }
    pos = body + size + (size % 2) // 청크는 짝수 바이트로 맞춰져 있다
  }
  throw new WavError('WAV 파일에 오디오 데이터가 없어요')
}

function subtypeName(tag: number, bits: number): string {
  if (tag === FORMAT_PCM) {
    if (bits === 8) return 'PCM_U8'
    if (bits === 16 || bits === 24 || bits === 32) return `PCM_${bits}`
  }
  if (tag === FORMAT_FLOAT) {
    if (bits === 32) return 'FLOAT'
    if (bits === 64) return 'DOUBLE'
  }
  throw new WavError(`지원하지 않는 WAV 형식이에요 (format ${tag}, ${bits}-bit)`)
}

/** 샘플 하나를 -1~1 float로 (soundfile이 float32로 읽을 때와 같은 배율) */
function sampleReader(view: DataView, subtype: string): (at: number) => number {
  switch (subtype) {
    case 'PCM_U8':
      return (at) => (view.getUint8(at) - 128) / 128
    case 'PCM_16':
      return (at) => view.getInt16(at, true) / 32768
    case 'PCM_24':
      return (at) => ((view.getUint8(at) | (view.getUint8(at + 1) << 8) | (view.getInt8(at + 2) << 16)) / 8388608)
    case 'PCM_32':
      return (at) => view.getInt32(at, true) / 2147483648
    case 'FLOAT':
      return (at) => view.getFloat32(at, true)
    case 'DOUBLE':
      return (at) => view.getFloat64(at, true)
    default:
      throw new WavError(`지원하지 않는 WAV 형식이에요 (${subtype})`)
  }
}

/**
 * 파형 피크: 채널 평균(모노)을 256샘플씩 묶어 [최소, 최대]를 -127~127 int8로.
 * 결과 길이 = 2 × ceil(frames / 256) 바이트 (서버 peaks.py와 같음)
 */
export function computePeaks(buffer: ArrayBuffer, info: WavInfo): Int8Array {
  const view = new DataView(buffer)
  const read = sampleReader(view, info.subtype)
  const width = info.blockAlign / info.channels
  const count = Math.ceil(info.frames / SAMPLES_PER_PEAK)
  const out = new Int8Array(count * 2)
  const scale = (v: number) => Math.round(Math.min(1, Math.max(-1, v)) * 127)
  const mono = new Float32Array(1) // float32로 반올림 (numpy가 float32로 평균 내는 것과 맞춤)

  for (let p = 0; p < count; p++) {
    const start = p * SAMPLES_PER_PEAK
    const end = Math.min(start + SAMPLES_PER_PEAK, info.frames)
    let lo = Infinity
    let hi = -Infinity
    for (let f = start; f < end; f++) {
      const at = info.dataOffset + f * info.blockAlign
      let sum = 0
      for (let c = 0; c < info.channels; c++) sum += read(at + c * width)
      mono[0] = sum / info.channels
      const v = mono[0]
      if (v < lo) lo = v
      if (v > hi) hi = v
    }
    out[p * 2] = scale(lo)
    out[p * 2 + 1] = scale(hi)
  }
  return out
}

/** 내용 해시 (서버가 같은 파일을 한 번만 저장하는 기준). https 또는 localhost에서만 동작 */
export async function sha256Hex(buffer: ArrayBuffer): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', buffer)
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('')
}

export function toBase64(bytes: Uint8Array): string {
  let text = ''
  const CHUNK = 0x8000 // 한 번에 너무 많은 인자를 넘기지 않게 나눠서
  for (let i = 0; i < bytes.length; i += CHUNK) {
    text += String.fromCharCode(...bytes.subarray(i, i + CHUNK))
  }
  return btoa(text)
}

export interface WavAnalysis {
  info: WavInfo
  sha256: string
  /** int8 피크를 base64로 (서버로 그대로 보냄) */
  peaks: string
  /** 같은 피크 (이 브라우저에서 바로 파형을 그릴 때) */
  peakData: Int8Array
}

/** 파일을 한 번 읽어서 헤더·해시·파형을 모두 구한다 */
export async function analyzeWav(file: Blob): Promise<WavAnalysis> {
  const buffer = await file.arrayBuffer()
  const info = parseWav(buffer)
  const peaks = computePeaks(buffer, info)
  const sha256 = await sha256Hex(buffer)
  return { info, sha256, peaks: toBase64(new Uint8Array(peaks.buffer)), peakData: peaks }
}
