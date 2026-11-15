import type { Clip, Stem } from '../api'
import { clipLengthTicks, snap, ticksToSeconds, timeScale } from './time'

/**
 * 편집 동작은 전부 "새 값을 계산만" 하는 순수 함수다.
 * 서버 저장이나 화면 갱신은 이 결과를 받아서 다른 곳에서 한다.
 */

type ClipFields = Pick<Clip, 'stem_id' | 'start_tick' | 'offset_frames' | 'length_frames' | 'stretch_mode'> &
  Partial<Pick<Clip, 'pitch_semitones'>>
type StemFields = Pick<Stem, 'sample_rate' | 'bpm' | 'frames'>

/** 부동소수점 오차 허용치 (틱). 1마디 끝이 3840.0000001처럼 나와도 다음 칸으로 넘어가지 않게 */
const EPS = 1e-6

export function clipEndTick(clip: ClipFields, stem: StemFields, bpm: number) {
  return clip.start_tick + clipLengthTicks(clip, stem, bpm)
}

/** 클립 시작에서 deltaTicks만큼 지난 지점이 원본 스템에서 몇 샘플 뒤인지 (정수) */
export function ticksToSourceFrames(
  deltaTicks: number,
  clip: ClipFields,
  stem: StemFields,
  bpm: number,
): number {
  const seconds = ticksToSeconds(deltaTicks, bpm) / timeScale(clip, stem, bpm)
  return Math.round(seconds * stem.sample_rate)
}

/** 그리드 칸의 다음 경계로 올림 (이미 경계 위면 그대로) */
export function snapUp(ticks: number, grid: number): number {
  return Math.ceil(ticks / grid - EPS) * grid
}

// ---------- 자르기 ----------

export interface SplitResult {
  /** 원래 클립에 적용할 변경 (앞 조각) */
  left: Pick<Clip, 'length_frames'>
  /** 새로 만들 클립 (뒤 조각) */
  right: ClipFields
}

/**
 * atTick 위치에서 클립을 둘로 자른다. 자를 수 없는 위치면 null.
 * 두 조각의 길이 합은 항상 원래 길이와 정확히 같다 (샘플 하나도 잃지 않음).
 */
export function splitClip(
  clip: ClipFields,
  stem: StemFields,
  atTick: number,
  bpm: number,
): SplitResult | null {
  const at = Math.round(atTick)
  if (at <= clip.start_tick || at >= clipEndTick(clip, stem, bpm)) return null

  const leftFrames = ticksToSourceFrames(at - clip.start_tick, clip, stem, bpm)
  if (leftFrames <= 0 || leftFrames >= clip.length_frames) return null

  return {
    left: { length_frames: leftFrames },
    right: {
      stem_id: clip.stem_id,
      stretch_mode: clip.stretch_mode,
      pitch_semitones: clip.pitch_semitones ?? 0,
      start_tick: at,
      offset_frames: clip.offset_frames + leftFrames,
      length_frames: clip.length_frames - leftFrames,
    },
  }
}

// ---------- 복제 ----------

/** 클립 바로 뒤(다음 그리드 경계)에 똑같은 클립을 하나 더. FL의 Ctrl+B */
export function duplicateClip(
  clip: ClipFields,
  stem: StemFields,
  bpm: number,
  grid: number,
): ClipFields {
  return { ...clip, start_tick: snapUp(clipEndTick(clip, stem, bpm), grid) }
}

// ---------- 이동 ----------

/** 드래그로 옮긴 위치를 그리드에 맞춘다 */
export function moveClip(clip: Pick<Clip, 'start_tick'>, deltaTicks: number, grid: number) {
  return { start_tick: snap(clip.start_tick + deltaTicks, grid) }
}

/**
 * Shift+드래그 복제 (FL처럼): 원본은 제자리에 두고, 드래그한 위치에 복사본을 만든다.
 * 같은 트랙에서 제자리에 놓으면(스냅 후 이동량 0) 복사본이 원본과 완전히 겹치므로 만들지 않는다.
 */
export function dragCopy(
  clip: ClipFields,
  deltaTicks: number,
  grid: number,
  movedToOtherTrack: boolean,
): ClipFields | null {
  const { start_tick } = moveClip(clip, deltaTicks, grid)
  if (start_tick === clip.start_tick && !movedToOtherTrack) return null
  return { ...clip, start_tick }
}

// ---------- 길이 조절 (양 끝 드래그) ----------

/**
 * 왼쪽 끝을 newStartTick으로 끌었을 때. 오른쪽 끝(재생이 끝나는 지점)은 그대로 둔다.
 * 원본 스템의 맨 앞보다 더 앞으로는 늘릴 수 없고, 최소 1샘플은 남긴다.
 */
export function trimStart(clip: ClipFields, stem: StemFields, newStartTick: number, bpm: number) {
  let delta = ticksToSourceFrames(Math.round(newStartTick) - clip.start_tick, clip, stem, bpm)
  delta = Math.max(delta, -clip.offset_frames) // 원본 앞을 넘지 않게
  delta = Math.min(delta, clip.length_frames - 1) // 최소 1샘플

  // 실제로 바뀐 샘플 수만큼만 시작 위치를 옮겨야 끝이 제자리에 있는다
  const shiftTicks = clipLengthTicks(
    { length_frames: delta, stretch_mode: clip.stretch_mode },
    stem,
    bpm,
  )
  return {
    start_tick: Math.max(0, Math.round(clip.start_tick + shiftTicks)),
    offset_frames: clip.offset_frames + delta,
    length_frames: clip.length_frames - delta,
  }
}

/** 오른쪽 끝을 newEndTick으로 끌었을 때. 원본 스템의 끝을 넘을 수 없다 */
export function trimEnd(clip: ClipFields, stem: StemFields, newEndTick: number, bpm: number) {
  const wanted = ticksToSourceFrames(newEndTick - clip.start_tick, clip, stem, bpm)
  const max = stem.frames - clip.offset_frames
  return { length_frames: Math.min(Math.max(wanted, 1), max) }
}
