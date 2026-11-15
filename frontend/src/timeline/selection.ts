import type { Clip, Stem, Track } from '../api'
import { clipEndTick, snapUp, trimEnd, trimStart } from './edit'
import type { ClipFields } from './preview'
import { snap } from './time'

/**
 * 여러 클립을 선택해서 한꺼번에 편집하는 계산 (전부 순수 함수).
 * 기준 클립(마우스로 잡은 클립)을 그리드에 맞추고, 나머지는 같은 양만큼 움직여서 서로 간격을 유지한다.
 */
type StemFields = Pick<Stem, 'sample_rate' | 'bpm' | 'frames'>
type Stems = Map<number, StemFields>

/** 클립과 그 클립이 있는 트랙의 순서(위에서부터 몇 번째) */
export interface Located {
  clip: Clip
  trackIndex: number
}

export function locate(tracks: Track[], ids: Set<number>): Located[] {
  const out: Located[] = []
  tracks.forEach((t, trackIndex) => {
    for (const clip of t.clips) if (ids.has(clip.id)) out.push({ clip, trackIndex })
  })
  return out
}

// ---------- 범위 선택 ----------

export interface Rect {
  tick0: number
  tick1: number
  track0: number
  track1: number
}

/** 사각형에 조금이라도 걸친 클립 id (FL Studio와 같음) */
export function clipsInRect(tracks: Track[], stems: Stems, bpm: number, r: Rect): number[] {
  const [t0, t1] = [Math.min(r.tick0, r.tick1), Math.max(r.tick0, r.tick1)]
  const [k0, k1] = [Math.min(r.track0, r.track1), Math.max(r.track0, r.track1)]
  const ids: number[] = []
  tracks.forEach((t, i) => {
    if (i < k0 || i > k1) return
    for (const clip of t.clips) {
      const stem = stems.get(clip.stem_id)
      if (!stem) continue
      if (clip.start_tick <= t1 && clipEndTick(clip, stem, bpm) >= t0) ids.push(clip.id)
    }
  })
  return ids
}

// ---------- 이동 · 복제 ----------

export interface Placement {
  clipId: number
  trackIndex: number
  start_tick: number
}

/**
 * 선택 묶음 이동. 묶음 전체가 같은 양만큼 움직인다.
 * 맨 앞 클립이 0보다 앞으로, 또는 위아래 끝 트랙을 넘어가려 하면 묶음 전체가 거기서 멈춘다.
 */
export function groupMove(
  items: Located[],
  anchor: Located,
  deltaTicks: number,
  deltaTracks: number,
  grid: number,
  trackCount: number,
): Placement[] {
  let dt = snap(anchor.clip.start_tick + deltaTicks, grid) - anchor.clip.start_tick
  const minStart = Math.min(...items.map((i) => i.clip.start_tick))
  if (minStart + dt < 0) dt = -minStart

  const minTrack = Math.min(...items.map((i) => i.trackIndex))
  const maxTrack = Math.max(...items.map((i) => i.trackIndex))
  const dk = Math.min(Math.max(deltaTracks, -minTrack), trackCount - 1 - maxTrack)

  return items.map((i) => ({ clipId: i.clip.id, trackIndex: i.trackIndex + dk, start_tick: i.clip.start_tick + dt }))
}

export interface NewPlacement {
  trackIndex: number
  fields: ClipFields
}

const fieldsOf = (c: Clip): ClipFields => ({
  stem_id: c.stem_id,
  start_tick: c.start_tick,
  offset_frames: c.offset_frames,
  length_frames: c.length_frames,
  stretch_mode: c.stretch_mode,
  pitch_semitones: c.pitch_semitones,
})

/** Shift+드래그: 놓은 자리에 묶음 복사본. 제자리에 놓으면(이동량 0) 만들지 않는다 */
export function groupCopy(
  items: Located[],
  anchor: Located,
  deltaTicks: number,
  deltaTracks: number,
  grid: number,
  trackCount: number,
): NewPlacement[] | null {
  const moved = groupMove(items, anchor, deltaTicks, deltaTracks, grid, trackCount)
  const unchanged = moved.every((m, i) => m.start_tick === items[i].clip.start_tick && m.trackIndex === items[i].trackIndex)
  if (unchanged) return null
  return moved.map((m, i) => ({ trackIndex: m.trackIndex, fields: { ...fieldsOf(items[i].clip), start_tick: m.start_tick } }))
}

/** Ctrl+B: 묶음 전체를 바로 뒤(묶음 끝의 다음 그리드 경계)에 복제. 간격은 그대로 */
export function groupDuplicate(items: Located[], stems: Stems, bpm: number, grid: number): NewPlacement[] {
  const ends = items.map((i) => clipEndTick(i.clip, stems.get(i.clip.stem_id)!, bpm))
  const minStart = Math.min(...items.map((i) => i.clip.start_tick))
  const shift = snapUp(Math.max(...ends), grid) - minStart
  return items.map((i) => ({ trackIndex: i.trackIndex, fields: { ...fieldsOf(i.clip), start_tick: i.clip.start_tick + shift } }))
}

// ---------- 길이 조절 ----------

export interface TrimPatch {
  clipId: number
  patch: Pick<Clip, 'length_frames'> & Partial<Pick<Clip, 'start_tick' | 'offset_frames'>>
}

/**
 * 선택 묶음 길이 조절 (FL처럼 전부 같이). 잡은 클립의 끝을 그리드에 맞추고,
 * 다른 클립들도 같은 양(틱)만큼 늘이거나 줄인다. 각자 원본 범위를 넘지 않는다.
 */
export function groupTrim(
  items: Located[],
  anchor: Located,
  edge: 'left' | 'right',
  deltaTicks: number,
  grid: number,
  stems: Stems,
  bpm: number,
): TrimPatch[] {
  const stemOf = (c: Clip) => stems.get(c.stem_id)!
  if (edge === 'left') {
    const d = snap(anchor.clip.start_tick + deltaTicks, grid) - anchor.clip.start_tick
    return items.map((i) => ({ clipId: i.clip.id, patch: trimStart(i.clip, stemOf(i.clip), i.clip.start_tick + d, bpm) }))
  }
  const anchorEnd = clipEndTick(anchor.clip, stemOf(anchor.clip), bpm)
  const d = snap(anchorEnd + deltaTicks, grid) - anchorEnd
  return items.map((i) => {
    const end = clipEndTick(i.clip, stemOf(i.clip), bpm)
    return { clipId: i.clip.id, patch: trimEnd(i.clip, stemOf(i.clip), end + d, bpm) }
  })
}

// ---------- 복사 · 붙여넣기 ----------

/** 복사해 둔 클립들. 시작 위치는 묶음의 맨 앞 기준 상대값 */
export interface Clipboard {
  items: { trackId: number; fields: ClipFields }[]
}

export function copySelection(items: Located[]): Clipboard {
  const minStart = Math.min(...items.map((i) => i.clip.start_tick))
  return {
    items: items.map((i) => ({
      trackId: i.clip.track_id,
      fields: { ...fieldsOf(i.clip), start_tick: i.clip.start_tick - minStart },
    })),
  }
}

/** 붙여넣기: 원래 있던 트랙에, 묶음 맨 앞이 atTick에 오도록. 그새 지워진 트랙의 클립은 건너뛴다 */
export function paste(clipboard: Clipboard, atTick: number, trackIds: Set<number>) {
  return clipboard.items
    .filter((i) => trackIds.has(i.trackId))
    .map((i) => ({ track_id: i.trackId, ...i.fields, start_tick: atTick + i.fields.start_tick }))
}
