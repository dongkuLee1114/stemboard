import { describe, expect, it } from 'vitest'
import { parseWav, WavError } from './wav'
import { encodeWav, type WavFormat } from './wavEncode'

const SR = 48000
const left = Float32Array.from([0, 0.5, -0.5, 0.999, -1, 0.25, 1.5, -1.5])
const right = left.map((v) => -v / 2)

/** wav.ts와 같은 배율로 샘플을 다시 읽는다 */
function readBack(buffer: ArrayBuffer, format: WavFormat) {
  const info = parseWav(buffer)
  const view = new DataView(buffer)
  const width = info.blockAlign / info.channels
  const out = Array.from({ length: info.channels }, () => new Float32Array(info.frames))
  for (let f = 0; f < info.frames; f++)
    for (let c = 0; c < info.channels; c++) {
      const at = info.dataOffset + f * info.blockAlign + c * width
      out[c][f] =
        format === 'PCM_16'
          ? view.getInt16(at, true) / 32768
          : format === 'PCM_24'
            ? (view.getUint8(at) | (view.getUint8(at + 1) << 8) | (view.getInt8(at + 2) << 16)) / 8388608
            : view.getFloat32(at, true)
    }
  return { info, out }
}

describe('encodeWav', () => {
  it.each([
    ['PCM_16', 2, 1 / 32768],
    ['PCM_24', 3, 1 / 8388608],
  ] as const)('%s: 헤더가 맞고, 샘플은 1 LSB 안으로 되돌아오며, 넘친 값은 끝에 붙는다', (format, bytes, lsb) => {
    const wav = encodeWav([left, right], SR, format, { dither: false })
    const { info, out } = readBack(wav, format)
    expect(info).toMatchObject({ sampleRate: SR, channels: 2, frames: left.length, subtype: format, blockAlign: 2 * bytes })
    for (let i = 0; i < left.length; i++) {
      const clipped = Math.max(-1, Math.min(1 - lsb, left[i]))
      expect(Math.abs(out[0][i] - clipped)).toBeLessThanOrEqual(lsb)
      expect(Math.abs(out[1][i] - Math.max(-1, Math.min(1 - lsb, right[i])))).toBeLessThanOrEqual(lsb)
    }
  })

  it('FLOAT: 그대로 (0 dBFS를 넘은 값도 잘리지 않음)', () => {
    const wav = encodeWav([left, right], 44100, 'FLOAT')
    const { info, out } = readBack(wav, 'FLOAT')
    expect(info).toMatchObject({ sampleRate: 44100, subtype: 'FLOAT' })
    expect(Array.from(out[0])).toEqual(Array.from(left))
    expect(out[0][6]).toBe(1.5)
  })

  it('16비트는 기본으로 디더: 무음도 ±1 LSB 안의 작은 잡음, 24비트는 디더 없음', () => {
    const silence = new Float32Array(4000)
    const d16 = readBack(encodeWav([silence], SR, 'PCM_16'), 'PCM_16').out[0]
    expect(d16.some((v) => v !== 0)).toBe(true)
    expect(Math.max(...d16.map(Math.abs))).toBeLessThanOrEqual(1 / 32768)
    const d24 = readBack(encodeWav([silence], SR, 'PCM_24'), 'PCM_24').out[0]
    expect(d24.every((v) => v === 0)).toBe(true)
  })

  it('모노·빈 파일도 올바른 WAV', () => {
    expect(parseWav(encodeWav([Float32Array.from([0.1, 0.2, 0.3])], SR, 'PCM_24'))).toMatchObject({ channels: 1, frames: 3 })
    expect(parseWav(encodeWav([new Float32Array(0), new Float32Array(0)], SR, 'PCM_16')).frames).toBe(0)
    // 홀수 바이트 데이터(24비트 모노 1샘플)는 짝수로 채워서 RIFF 규칙을 지킨다
    const odd = encodeWav([Float32Array.from([0.5])], SR, 'PCM_24')
    expect(odd.byteLength % 2).toBe(0)
    expect(() => parseWav(odd)).not.toThrow(WavError)
  })
})
