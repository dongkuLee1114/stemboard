import { describe, expect, it } from 'vitest'
import fixtures from './wav.fixtures.json'
import { analyzeWav, computePeaks, parseWav, SAMPLES_PER_PEAK, toBase64, WavError } from './wav'

const bytes = (b64: string) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))

describe('서버(Python soundfile)와 같은 결과', () => {
  for (const c of fixtures.cases) {
    it(c.name, async () => {
      const data = bytes(c.wav)
      const result = await analyzeWav(new Blob([data]))
      expect(result.info).toMatchObject({ sampleRate: c.sampleRate, channels: c.channels, frames: c.frames, subtype: c.subtype })
      expect(result.sha256).toBe(c.sha256)

      const peaks = Array.from(new Int8Array(bytes(result.peaks).buffer))
      expect(peaks.length).toBe(2 * Math.ceil(c.frames / SAMPLES_PER_PEAK))
      // 반올림 방식 차이로 ±1까지는 같은 것으로 본다 (화면에서는 구분 안 됨)
      const worst = Math.max(...peaks.map((p, i) => Math.abs(p - c.peaks[i])))
      expect(worst).toBeLessThanOrEqual(1)
    })
  }
})

describe('parseWav', () => {
  const header = (text: string) => new TextEncoder().encode(text).buffer as ArrayBuffer

  it('WAV가 아니면 WavError', () => {
    expect(() => parseWav(header('ID3\u0004 not a wav file'))).toThrow(WavError)
    expect(() => parseWav(new ArrayBuffer(4))).toThrow('WAV 파일이 아니에요')
  })

  it('data 청크가 없으면 WavError', () => {
    const wav = bytes(fixtures.cases[0].wav)
    const cut = wav.slice(0, 36) // RIFF + fmt까지만
    expect(() => parseWav(cut.buffer)).toThrow('오디오 데이터가 없어요')
  })

  it('지원하지 않는 형식(예: 압축 WAV)이면 WavError', () => {
    const wav = bytes(fixtures.cases[0].wav)
    new DataView(wav.buffer).setUint16(20, 2, true) // format 2 = ADPCM
    expect(() => parseWav(wav.buffer)).toThrow('지원하지 않는 WAV 형식')
  })

  it('data 크기가 실제보다 크게 적힌 파일은 있는 만큼만', () => {
    const c = fixtures.cases[0]
    const wav = bytes(c.wav)
    const info = parseWav(wav.buffer)
    new DataView(wav.buffer).setUint32(info.dataOffset - 4, 0xffffffff, true)
    expect(parseWav(wav.buffer).frames).toBe(c.frames)
  })
})

describe('computePeaks', () => {
  it('빈 오디오면 빈 결과', () => {
    const c = fixtures.cases[0]
    const info = { ...parseWav(bytes(c.wav).buffer), frames: 0 }
    expect(computePeaks(bytes(c.wav).buffer, info).length).toBe(0)
  })
})

describe('toBase64', () => {
  it('큰 배열도 나눠서 변환 (btoa와 같은 결과)', () => {
    const data = Uint8Array.from({ length: 100_000 }, (_, i) => (i * 31) % 256)
    expect(atob(toBase64(data)).length).toBe(100_000)
    expect(toBase64(new Uint8Array([104, 105]))).toBe(btoa('hi'))
  })
})
