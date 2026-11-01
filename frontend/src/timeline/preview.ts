import type { Clip, Track } from '../api'

/**
 * 드래그 중인 편집의 "미리보기". 서버에 저장하기 전, 화면에만 반영할 변경이다.
 * 마우스를 놓으면 이 값대로 저장하고 미리보기는 지운다.
 */
export type ClipFields = Pick<Clip, 'stem_id' | 'start_tick' | 'offset_frames' | 'length_frames' | 'stretch_mode'>

export type Preview =
  | { kind: 'move'; clipId: number; trackId: number; start_tick: number }
  | { kind: 'copy'; trackId: number; clip: ClipFields }
  | { kind: 'trim'; clipId: number; patch: Partial<ClipFields> }

/** 미리보기 복사본에 붙이는 임시 id (서버 id는 항상 양수) */
export const GHOST_ID = -1

const byStart = (a: Clip, b: Clip) => a.start_tick - b.start_tick || a.id - b.id

/** clip을 track_id에 맞는 트랙에 넣거나 교체한다 (다른 트랙에 있었으면 빼낸다) */
export function upsertClip(tracks: Track[], clip: Clip): Track[] {
  return tracks.map((t) => {
    const others = t.clips.filter((c) => c.id !== clip.id)
    if (t.id === clip.track_id) return { ...t, clips: [...others, clip].sort(byStart) }
    return others.length === t.clips.length ? t : { ...t, clips: others }
  })
}

export function removeClip(tracks: Track[], clipId: number): Track[] {
  return tracks.map((t) =>
    t.clips.some((c) => c.id === clipId) ? { ...t, clips: t.clips.filter((c) => c.id !== clipId) } : t,
  )
}

function findClip(tracks: Track[], clipId: number): Clip | undefined {
  for (const t of tracks) {
    const c = t.clips.find((c) => c.id === clipId)
    if (c) return c
  }
}

/** 미리보기를 반영한 트랙 목록 (원본은 건드리지 않는다) */
export function applyPreview(tracks: Track[], preview: Preview | null): Track[] {
  if (!preview) return tracks
  switch (preview.kind) {
    case 'move': {
      const clip = findClip(tracks, preview.clipId)
      if (!clip) return tracks
      return upsertClip(tracks, { ...clip, track_id: preview.trackId, start_tick: preview.start_tick })
    }
    case 'copy':
      return upsertClip(tracks, { ...preview.clip, id: GHOST_ID, track_id: preview.trackId })
    case 'trim': {
      const clip = findClip(tracks, preview.clipId)
      if (!clip) return tracks
      return upsertClip(tracks, { ...clip, ...preview.patch })
    }
  }
}
