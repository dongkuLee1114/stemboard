import { describe, expect, it } from 'vitest'
import type { Peaks } from '../api'
import { columnFrames, rangeMinMax } from './waveform'

// 피크 4개: [-10,10], [-50,50], [0,127], [-127,0]  (피크 1개 = 100샘플)
const peaks: Peaks = { samplesPerPeak: 100, data: new Int8Array([-10, 10, -50, 50, 0, 127, -127, 0]) }

describe('columnFrames', () => {
  it('클립 구간을 폭에 고르게 나눈다', () => {
    expect(columnFrames(0, 400, 4, 0)).toEqual([0, 100])
    expect(columnFrames(0, 400, 4, 3)).toEqual([300, 400])
  })

  it('offset부터 시작한다 (자른 클립의 뒷조각)', () => {
    expect(columnFrames(200, 200, 2, 0)).toEqual([200, 300])
  })
})

describe('rangeMinMax', () => {
  it('한 피크 구간', () => {
    expect(rangeMinMax(peaks, 100, 200)).toEqual([-50 / 127, 50 / 127])
  })

  it('여러 피크를 합친다 (축소해서 한 줄에 많이 들어갈 때)', () => {
    expect(rangeMinMax(peaks, 0, 400)).toEqual([-1, 1])
  })

  it('한 줄이 피크보다 좁아도(확대) 해당 피크를 쓴다', () => {
    expect(rangeMinMax(peaks, 210, 215)).toEqual([0, 1])
  })

  it('데이터 범위 밖이면 null', () => {
    expect(rangeMinMax(peaks, 400, 500)).toBeNull()
  })
})
