import { describe, expect, it } from 'vitest'
import type { Clip, Track } from '../api'
import { applyPreview, findClip, isGhost, removeClip, upsertClip } from './preview'

const clip = (id: number, trackId: number, start: number): Clip => ({
  id,
  pitch_semitones: 0,
  track_id: trackId,
  stem_id: 1,
  start_tick: start,
  offset_frames: 0,
  length_frames: 1000,
  stretch_mode: 'none',
})
const track = (id: number, clips: Clip[]) => ({ id, clips }) as unknown as Track

const tracks = [track(1, [clip(10, 1, 0), clip(11, 1, 3840)]), track(2, [])]

const ids = (t: Track[]) => t.map((tr) => tr.clips.map((c) => (isGhost(c.id) ? 'ghost' : c.id)))

describe('upsertClip / removeClip', () => {
  it('같은 트랙 안에서 위치를 바꾸면 시간순으로 다시 정렬', () => {
    expect(ids(upsertClip(tracks, clip(10, 1, 7680)))).toEqual([[11, 10], []])
  })

  it('다른 트랙으로 옮기면 원래 트랙에서 빠진다', () => {
    expect(ids(upsertClip(tracks, clip(10, 2, 0)))).toEqual([[11], [10]])
  })

  it('새 클립 추가 / 삭제', () => {
    expect(ids(upsertClip(tracks, clip(99, 2, 0)))).toEqual([[10, 11], [99]])
    expect(ids(removeClip(tracks, 11))).toEqual([[10], []])
  })

  it('찾기', () => {
    expect(findClip(tracks, 11)?.start_tick).toBe(3840)
    expect(findClip(tracks, 999)).toBeUndefined()
  })

  it('원본 배열은 바뀌지 않는다', () => {
    upsertClip(tracks, clip(10, 2, 0))
    removeClip(tracks, 10)
    expect(ids(tracks)).toEqual([[10, 11], []])
  })
})

describe('applyPreview', () => {
  it('미리보기가 없으면 그대로', () => {
    expect(applyPreview(tracks, null)).toBe(tracks)
  })

  it('여러 클립 이동', () => {
    const next = applyPreview(tracks, {
      kind: 'move',
      placements: [
        { clipId: 10, trackId: 2, start_tick: 0 },
        { clipId: 11, trackId: 2, start_tick: 3840 },
      ],
    })
    expect(ids(next)).toEqual([[], [10, 11]])
  })

  it('여러 클립 복사: 임시 id로 추가되고 원본은 그대로', () => {
    const fields = { stem_id: 1, offset_frames: 0, length_frames: 1000, stretch_mode: 'none' as const }
    const next = applyPreview(tracks, {
      kind: 'copy',
      copies: [
        { trackId: 2, clip: { ...fields, start_tick: 0 } },
        { trackId: 2, clip: { ...fields, start_tick: 3840 } },
      ],
    })
    expect(ids(next)).toEqual([[10, 11], ['ghost', 'ghost']])
  })

  it('여러 클립 길이 조절', () => {
    const next = applyPreview(tracks, {
      kind: 'trim',
      patches: [
        { clipId: 10, patch: { length_frames: 500 } },
        { clipId: 11, patch: { length_frames: 400 } },
      ],
    })
    expect(next[0].clips.map((c) => c.length_frames)).toEqual([500, 400])
  })

  it('임시 클립(-2, -3…)은 미리보기 복사본으로 보지 않는다', () => {
    expect(isGhost(-2)).toBe(false)
    expect(isGhost(-1_000_000)).toBe(true)
  })
})
