import { describe, expect, it } from 'vitest'
import type { Clip, Stem, Track } from '../api'
import { PPQ, type Tempo } from './time'
import {
  MAX_PX_PER_TICK,
  MAX_TRACK_HEIGHT,
  MIN_PX_PER_TICK,
  MIN_TRACK_HEIGHT,
  RULER_HEIGHT,
  TRACK_HEIGHT,
  contentHeight,
  hitTest,
  tickToX,
  trackIndexAtY,
  toContentY,
  visibleGridTicks,
  wheelToScroll,
  xToTick,
  zoomAt,
  zoomTracksAt,
  type WheelLike,
} from './view'

const T: Tempo = { bpm: 120, timeSigNum: 4, timeSigDen: 4 }

describe('좌표 변환', () => {
  it('틱 → x → 틱 왕복', () => {
    expect(xToTick(tickToX(12345, 0.03, 200), 0.03, 200)).toBeCloseTo(12345)
  })

  it('스크롤한 만큼 왼쪽으로 밀린다', () => {
    expect(tickToX(3840, 0.025, 0)).toBe(96)
    expect(tickToX(3840, 0.025, 96)).toBe(0)
  })

  it('y 좌표 → 트랙 번호', () => {
    expect(trackIndexAtY(0)).toBe(-1) // 눈금자
    expect(trackIndexAtY(RULER_HEIGHT)).toBe(0)
    expect(trackIndexAtY(RULER_HEIGHT + TRACK_HEIGHT - 1)).toBe(0)
    expect(trackIndexAtY(RULER_HEIGHT + TRACK_HEIGHT * 2 + 5)).toBe(2)
  })
})

describe('줌', () => {
  it('마우스 아래의 박자 위치는 줌 후에도 그대로', () => {
    const before = { px: 0.025, scroll: 500 }
    const anchorX = 300
    const tickUnderMouse = xToTick(anchorX, before.px, before.scroll)

    const after = zoomAt(before.px, 2, anchorX, before.scroll)
    expect(after.pxPerTick).toBe(0.05)
    expect(xToTick(anchorX, after.pxPerTick, after.scrollLeft)).toBeCloseTo(tickUnderMouse)
  })

  it('최소/최대 줌을 넘지 않는다', () => {
    expect(zoomAt(MIN_PX_PER_TICK, 0.1, 0, 0).pxPerTick).toBe(MIN_PX_PER_TICK)
    expect(zoomAt(MAX_PX_PER_TICK, 10, 0, 0).pxPerTick).toBe(MAX_PX_PER_TICK)
  })

  it('스크롤은 0보다 작아지지 않는다', () => {
    expect(zoomAt(0.025, 0.5, 400, 0).scrollLeft).toBe(0)
  })
})

describe('화면에 그릴 그리드 간격', () => {
  it('충분히 확대하면 16분음표까지', () => {
    expect(visibleGridTicks(T, 0.1)).toBe(PPQ / 4) // 240틱 = 24px
  })

  it('기본 줌에서는 박 단위', () => {
    expect(visibleGridTicks(T, 0.025)).toBe(PPQ) // 960틱 = 24px
  })

  it('많이 축소하면 마디, 더 축소하면 2마디·4마디 단위', () => {
    expect(visibleGridTicks(T, 0.005)).toBe(3840) // 1마디 = 19px
    expect(visibleGridTicks(T, 0.004)).toBe(3840 * 2) // 1마디가 15px라 촘촘 → 2마디
    expect(visibleGridTicks(T, 0.002)).toBe(3840 * 4)
  })
})

describe('클릭 위치 판정', () => {
  // 120 BPM, 44.1kHz 2초 스템 = 4박 = 1마디. 줌 0.025면 96px
  const stem = { id: 1, sample_rate: 44100, bpm: null, frames: 88200 } as Stem
  const stems = new Map([[1, stem]])
  const clip = (id: number, start: number) =>
    ({ id, track_id: 10, stem_id: 1, start_tick: start, offset_frames: 0, length_frames: 88200, stretch_mode: 'none' }) as Clip
  const tracks = [
    { id: 10, clips: [clip(1, 0), clip(2, 3840 * 2)] },
    { id: 11, clips: [] },
  ] as unknown as Track[]
  const y = RULER_HEIGHT + 10 // 첫 트랙

  const hit = (x: number, yy = y) => hitTest(x, yy, tracks, stems, 120, 0.025, 0)

  it('클립 가운데는 body, 양 끝 6px 안쪽은 left/right', () => {
    expect(hit(48)?.zone).toBe('body')
    expect(hit(2)?.zone).toBe('left')
    expect(hit(93)?.zone).toBe('right')
  })

  it('어느 클립인지 구분한다', () => {
    expect(hit(48)?.clip.id).toBe(1)
    expect(hit(192 + 48)?.clip.id).toBe(2)
  })

  it('빈 곳, 빈 트랙, 눈금자, 트랙 아래는 null', () => {
    expect(hit(150)).toBeNull()
    expect(hit(48, RULER_HEIGHT + TRACK_HEIGHT + 10)).toBeNull()
    expect(hit(48, 5)).toBeNull()
    expect(hit(48, RULER_HEIGHT + TRACK_HEIGHT * 5)).toBeNull()
  })

  it('스크롤하면 그만큼 밀린 위치에서 잡힌다', () => {
    expect(hitTest(48, y, tracks, stems, 120, 0.025, 192)?.clip.id).toBe(2)
  })

  it('아주 짧은 클립도 가운데를 잡을 수 있다', () => {
    const tiny = [{ id: 10, clips: [{ ...clip(1, 0), length_frames: 2205 }] }] as unknown as Track[] // 2.4px
    expect(hitTest(1.2, y, tiny, stems, 120, 0.025, 0)?.zone).toBe('body')
  })
})

describe('세로 스크롤', () => {
  it('눈금자는 스크롤과 상관없이 고정', () => {
    expect(toContentY(10, 300)).toBe(10)
  })

  it('트랙 영역은 scrollTop만큼 밀린다', () => {
    expect(toContentY(RULER_HEIGHT + 5, 300)).toBe(RULER_HEIGHT + 305)
    expect(trackIndexAtY(toContentY(RULER_HEIGHT + 5, TRACK_HEIGHT * 3))).toBe(3)
  })

  it('내용 높이에는 새 트랙용 빈 레인이 하나 더 있다', () => {
    expect(contentHeight(0)).toBe(RULER_HEIGHT + TRACK_HEIGHT)
    expect(contentHeight(4)).toBe(RULER_HEIGHT + TRACK_HEIGHT * 5)
  })
})

describe('휠 → 스크롤', () => {
  const wheel = (o: Partial<WheelLike>): WheelLike => ({ deltaX: 0, deltaY: 0, deltaMode: 0, shiftKey: false, ...o })

  it('그냥 휠은 위아래', () => {
    expect(wheelToScroll(wheel({ deltaY: 100 }))).toEqual({ dx: 0, dy: 100 })
  })

  it('Shift + 휠은 좌우 (브라우저가 deltaX로 바꿔 보내도)', () => {
    expect(wheelToScroll(wheel({ deltaY: 100, shiftKey: true }))).toEqual({ dx: 100, dy: 0 })
    expect(wheelToScroll(wheel({ deltaX: 100, shiftKey: true }))).toEqual({ dx: 100, dy: 0 })
  })

  it('트랙패드 가로 스와이프는 좌우', () => {
    expect(wheelToScroll(wheel({ deltaX: -40, deltaY: 3 }))).toEqual({ dx: -40, dy: 0 })
  })

  it('줄 단위 휠(Firefox)은 픽셀로 바꾼다', () => {
    expect(wheelToScroll(wheel({ deltaY: 3, deltaMode: 1 }))).toEqual({ dx: 0, dy: 48 })
  })
})

describe('세로 확대/축소 (트랙 높이)', () => {
  it('트랙 높이에 따라 트랙 번호가 바뀐다', () => {
    expect(trackIndexAtY(RULER_HEIGHT + 100, 40)).toBe(2)
    expect(contentHeight(3, 40)).toBe(RULER_HEIGHT + 160)
  })

  it('마우스 아래의 트랙 위치는 확대 후에도 그대로', () => {
    const anchorY = RULER_HEIGHT + 150
    const before = { h: 72, top: 100 }
    const pos = (150 + before.top) / before.h // 트랙 3.47번째 쯤

    const after = zoomTracksAt(before.h, 1.5, anchorY, before.top)
    expect(after.trackHeight).toBe(108)
    expect((150 + after.scrollTop) / after.trackHeight).toBeCloseTo(pos, 5)
  })

  it('최소/최대 높이를 넘지 않고, 스크롤은 0 아래로 안 간다', () => {
    expect(zoomTracksAt(MIN_TRACK_HEIGHT, 0.5, 200, 0).trackHeight).toBe(MIN_TRACK_HEIGHT)
    expect(zoomTracksAt(MAX_TRACK_HEIGHT, 2, 200, 0).trackHeight).toBe(MAX_TRACK_HEIGHT)
    expect(zoomTracksAt(72, 0.5, RULER_HEIGHT + 10, 0).scrollTop).toBe(0)
  })
})
