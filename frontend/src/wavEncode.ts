/**
 * WAV 파일 만들기 (내보내기용). wav.ts(읽기)의 반대.
 * - PCM_16: CD 품질. 24비트 → 16비트로 줄이며 생기는 왜곡을 TPDF 디더(아주 작은 잡음)로 덮는다
 * - PCM_24: 믹스·마스터링 전달용 기본값
 * - FLOAT: 32비트 실수. 0 dBFS를 넘은 소리도 잘리지 않고 그대로 남는다
 */
export type WavFormat = 'PCM_16' | 'PCM_24' | 'FLOAT'

const BYTES: Record<WavFormat, number> = { PCM_16: 2, PCM_24: 3, FLOAT: 4 }

export function encodeWav(
  channels: Float32Array[],
  sampleRate: number,
  format: WavFormat,
  options: { dither?: boolean; random?: () => number } = {},
): ArrayBuffer {
  const dither = options.dither ?? format === 'PCM_16'
  const random = options.random ?? Math.random
  const numChannels = channels.length
  const frames = channels[0]?.length ?? 0
  const bytes = BYTES[format]
  const blockAlign = numChannels * bytes
  const dataSize = frames * blockAlign
  const buffer = new ArrayBuffer(44 + dataSize + (dataSize % 2))
  const view = new DataView(buffer)

  const ascii = (at: number, text: string) => {
    for (let i = 0; i < text.length; i++) view.setUint8(at + i, text.charCodeAt(i))
  }
  ascii(0, 'RIFF')
  view.setUint32(4, buffer.byteLength - 8, true)
  ascii(8, 'WAVE')
  ascii(12, 'fmt ')
  view.setUint32(16, 16, true)
  view.setUint16(20, format === 'FLOAT' ? 3 : 1, true)
  view.setUint16(22, numChannels, true)
  view.setUint32(24, sampleRate, true)
  view.setUint32(28, sampleRate * blockAlign, true)
  view.setUint16(32, blockAlign, true)
  view.setUint16(34, bytes * 8, true)
  ascii(36, 'data')
  view.setUint32(40, dataSize, true)

  let at = 44
  if (format === 'FLOAT') {
    for (let f = 0; f < frames; f++)
      for (let c = 0; c < numChannels; c++) {
        view.setFloat32(at, channels[c][f], true)
        at += 4
      }
    return buffer
  }

  // 정수: -1~1 → 정수 범위 (wav.ts가 읽을 때 나누는 값과 같은 배율), 넘치면 끝 값에 붙인다
  const full = format === 'PCM_16' ? 32768 : 8388608
  const max = full - 1
  for (let f = 0; f < frames; f++)
    for (let c = 0; c < numChannels; c++) {
      let v = channels[c][f] * full
      if (dither) v += random() - random() // TPDF: ±1 LSB 삼각 분포
      let q = Math.round(v)
      if (q > max) q = max
      else if (q < -full) q = -full
      if (format === 'PCM_16') {
        view.setInt16(at, q, true)
        at += 2
      } else {
        view.setUint8(at, q & 0xff)
        view.setUint8(at + 1, (q >> 8) & 0xff)
        view.setUint8(at + 2, (q >> 16) & 0xff)
        at += 3
      }
    }
  return buffer
}
