import type { Clip, Stem, Track } from '../api'
import { PPQ, clipLengthTicks, ticksPerBar, ticksPerBeat, type Tempo } from './time'

/** 화면 배치 상수 (px) */
export const RULER_HEIGHT = 28
export const TRACK_HEIGHT = 72 // 기본 트랙 높이
export const MIN_TRACK_HEIGHT = 28
export const MAX_TRACK_HEIGHT = 200

/** 줌 = 1틱이 몇 px인가. 기본: 1마디(3840틱) ≈ 96px */
export const DEFAULT_PX_PER_TICK = 0.025
export const MIN_PX_PER_TICK = 0.004 // 1마디 ≈ 15px
export const MAX_PX_PER_TICK = 0.6 // 1마디 ≈ 2300px

export const clampZoom = (px: number) => Math.min(MAX_PX_PER_TICK, Math.max(MIN_PX_PER_TICK, px))

export const tickToX = (tick: number, pxPerTick: number, scrollLeft: number) =>
  tick * pxPerTick - scrollLeft

export const xToTick = (x: number, pxPerTick: number, scrollLeft: number) =>
  (x + scrollLeft) / pxPerTick

/** 화면 y 좌표가 몇 번째 트랙인지. 눈금자 위면 -1 */
export function trackIndexAtY(y: number, trackHeight = TRACK_HEIGHT): number {
  if (y < RULER_HEIGHT) return -1
  return Math.floor((y - RULER_HEIGHT) / trackHeight)
}

/**
 * 마우스 위치(anchorX)를 기준으로 확대/축소한다.
 * 마우스 아래에 있던 박자 위치가 줌 후에도 그대로 마우스 아래에 있도록 스크롤을 보정한다.
 */
export function zoomAt(pxPerTick: number, factor: number, anchorX: number, scrollLeft: number) {
  const next = clampZoom(pxPerTick * factor)
  const anchorTick = xToTick(anchorX, pxPerTick, scrollLeft)
  return { pxPerTick: next, scrollLeft: Math.max(0, anchorTick * next - anchorX) }
}

/**
 * 줌 정도에 맞춰 화면에 그릴 그리드 선 간격(틱)을 고른다.
 * 선이 너무 촘촘하면(최소 간격 미만) 한 단계 굵은 단위로 올라간다.
 */
export function visibleGridTicks(t: Tempo, pxPerTick: number, minGapPx = 16): number {
  const candidates = [PPQ / 4, PPQ / 2, ticksPerBeat(t), ticksPerBar(t)]
  for (const ticks of candidates) {
    if (ticks * pxPerTick >= minGapPx) return ticks
  }
  // 마디 단위도 너무 촘촘하면 2, 4, 8... 마디씩
  let bars = ticksPerBar(t)
  while (bars * pxPerTick < minGapPx) bars *= 2
  return bars
}

// ---------- 마우스가 무엇을 가리키는지 ----------

export type HitZone = 'left' | 'right' | 'body'

export interface Hit {
  trackIndex: number
  clip: Clip
  zone: HitZone
}

/** 클립 양 끝에서 이 폭(px) 안쪽을 잡으면 길이 조절 */
export const EDGE_PX = 6

/**
 * (x, y) 위치에 있는 클립과 잡은 부위를 찾는다. 없으면 null.
 * 겹친 클립은 나중에 그려진(위에 보이는) 것을 고른다.
 */
export function hitTest(
  x: number,
  y: number,
  tracks: Track[],
  stems: Map<number, Stem>,
  bpm: number,
  pxPerTick: number,
  scrollLeft: number,
  trackHeight = TRACK_HEIGHT,
): Hit | null {
  const trackIndex = trackIndexAtY(y, trackHeight)
  const track = tracks[trackIndex]
  if (!track) return null

  for (let i = track.clips.length - 1; i >= 0; i--) {
    const clip = track.clips[i]
    const stem = stems.get(clip.stem_id)
    if (!stem) continue
    const left = tickToX(clip.start_tick, pxPerTick, scrollLeft)
    const width = clipLengthTicks(clip, stem, bpm) * pxPerTick
    if (x < left || x > left + width) continue

    // 아주 짧은 클립은 가운데를 잡을 수 있도록 끝 영역을 줄인다
    const edge = Math.min(EDGE_PX, width / 3)
    const zone: HitZone = x - left <= edge ? 'left' : left + width - x <= edge ? 'right' : 'body'
    return { trackIndex, clip, zone }
  }
  return null
}

// ---------- 세로 스크롤 · 휠 ----------

/**
 * 화면 y → 내용 y. 눈금자는 항상 맨 위에 고정이라 스크롤의 영향을 받지 않고,
 * 그 아래 트랙 영역만 scrollTop만큼 밀린다.
 */
export const toContentY = (viewY: number, scrollTop: number) =>
  viewY < RULER_HEIGHT ? viewY : viewY + scrollTop

/** 트랙 영역 전체 높이. 맨 아래에 빈 레인 하나를 더 둬서 '새 트랙'으로 끌어다 놓을 자리를 만든다 */
export const contentHeight = (trackCount: number, trackHeight = TRACK_HEIGHT) =>
  RULER_HEIGHT + (trackCount + 1) * trackHeight

/**
 * 세로 확대/축소 (Alt + 휠): 트랙 높이를 바꾼다.
 * 마우스 아래에 있던 트랙 위치가 확대 후에도 그대로 마우스 아래에 있도록 세로 스크롤을 보정한다.
 * @param anchorY 마우스의 화면 y (캔버스 기준)
 */
export function zoomTracksAt(trackHeight: number, factor: number, anchorY: number, scrollTop: number) {
  const next = Math.round(Math.min(MAX_TRACK_HEIGHT, Math.max(MIN_TRACK_HEIGHT, trackHeight * factor)))
  const fromTop = Math.max(0, anchorY - RULER_HEIGHT) // 눈금자 아래로 몇 px
  const position = (fromTop + scrollTop) / trackHeight // 몇 번째 트랙의 어디쯤 (소수)
  return { trackHeight: next, scrollTop: Math.max(0, position * next - fromTop) }
}

const LINE_PX = 16 // 휠이 '줄' 단위로 오는 브라우저(Firefox)에서 한 줄 = 16px
const PAGE_PX = 400

export interface WheelLike {
  deltaX: number
  deltaY: number
  deltaMode: number // 0: px, 1: 줄, 2: 페이지
  shiftKey: boolean
}

/**
 * 휠 → 스크롤 이동량.
 * - 그냥 휠: 위아래 이동
 * - Shift + 휠: 좌우 이동
 * - 트랙패드 가로 스와이프(deltaX가 더 큼): 그대로 좌우
 * 브라우저마다 Shift+휠을 deltaX로 바꿔 보내기도 해서, 더 큰 쪽 값을 휠 양으로 쓴다.
 */
export function wheelToScroll(e: WheelLike): { dx: number; dy: number } {
  const unit = e.deltaMode === 1 ? LINE_PX : e.deltaMode === 2 ? PAGE_PX : 1
  const horizontalGesture = Math.abs(e.deltaX) > Math.abs(e.deltaY)
  const amount = (horizontalGesture ? e.deltaX : e.deltaY) * unit

  if (e.shiftKey || horizontalGesture) return { dx: amount, dy: 0 }
  return { dx: 0, dy: amount }
}
