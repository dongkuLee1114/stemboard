import { describe, expect, it } from 'vitest'
import type { Clip, Track } from '../api'
import { GHOST_ID, applyPreview, removeClip, upsertClip } from './preview'

const clip = (id: number, trackId: number, start: number): Clip => ({
  id,
  track_id: trackId,
  stem_id: 1,
  start_tick: start,
  offset_frames: 0,
  length_frames: 1000,
  stretch_mode: 'none',
})
const track = (id: number, clips: Clip[]) => ({ id, clips }) as unknown as Track

const tracks = [track(1, [clip(10, 1, 0), clip(11, 1, 3840)]), track(2, [])]

const ids = (t: Track[]) => t.map((tr) => tr.clips.map((c) => c.id))

describe('upsertClip / removeClip', () => {
  it('같은 트랙 안에서 위치를 바꾸면 시간순으로 다시 정렬', () => {
    const next = upsertClip(tracks, { ...clip(10, 1, 7680) })
    expect(ids(next)).toEqual([[11, 10], []])
  })

  it('다른 트랙으로 옮기면 원래 트랙에서 빠진다', () => {
    const next = upsertClip(tracks, clip(10, 2, 0))
    expect(ids(next)).toEqual([[11], [10]])
  })

  it('새 클립 추가', () => {
    expect(ids(upsertClip(tracks, clip(99, 2, 0)))).toEqual([[10, 11], [99]])
  })

  it('삭제', () => {
    expect(ids(removeClip(tracks, 11))).toEqual([[10], []])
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

  it('이동 미리보기', () => {
    const next = applyPreview(tracks, { kind: 'move', clipId: 10, trackId: 2, start_tick: 960 })
    expect(next[1].clips[0]).toMatchObject({ id: 10, track_id: 2, start_tick: 960 })
  })

  it('복사 미리보기는 임시 id로 추가되고 원본은 그대로', () => {
    const next = applyPreview(tracks, {
      kind: 'copy',
      trackId: 2,
      clip: { stem_id: 1, start_tick: 0, offset_frames: 0, length_frames: 1000, stretch_mode: 'none' },
    })
    expect(ids(next)).toEqual([[10, 11], [GHOST_ID]])
  })

  it('길이 조절 미리보기', () => {
    const next = applyPreview(tracks, { kind: 'trim', clipId: 11, patch: { length_frames: 500 } })
    expect(next[0].clips[1].length_frames).toBe(500)
  })
})
