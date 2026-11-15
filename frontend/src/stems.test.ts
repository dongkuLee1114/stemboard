import { describe, expect, it } from 'vitest'
import type { Clip, Stem, Track } from './api'
import { clipCountsByStem, withoutStems } from './stems'

const clip = (id: number, stem_id: number): Clip => ({
  id,
  pitch_semitones: 0,
  track_id: 1,
  stem_id,
  start_tick: 0,
  offset_frames: 0,
  length_frames: 100,
  stretch_mode: 'none',
})
const track = (id: number, clips: Clip[]) => ({ id, clips, effects: [] }) as unknown as Track
const stem = (id: number) => ({ id }) as Stem

const project = {
  stems: [stem(1), stem(2), stem(3)],
  tracks: [track(10, [clip(100, 1), clip(101, 2), clip(102, 1)]), track(11, [clip(103, 3)])],
}

describe('stems', () => {
  it('스템별 클립 수', () => {
    expect(clipCountsByStem(project)).toEqual(
      new Map([
        [1, 2],
        [2, 1],
        [3, 1],
      ]),
    )
  })

  it('스템 하나 지우기: 그 스템의 클립만 빠지고 트랙은 남는다', () => {
    const next = withoutStems(project, new Set([1]))
    expect(next.stems.map((s) => s.id)).toEqual([2, 3])
    expect(next.tracks.map((t) => t.clips.map((c) => c.id))).toEqual([[101], [103]])
  })

  it('관계없는 트랙은 그대로 (같은 객체)', () => {
    const next = withoutStems(project, new Set([1]))
    expect(next.tracks[1]).toBe(project.tracks[1])
  })

  it('전체 삭제: 트랙은 남기고 비우기 / 트랙까지 지우기', () => {
    const all = new Set([1, 2, 3])
    const kept = withoutStems(project, all)
    expect(kept.stems).toEqual([])
    expect(kept.tracks.map((t) => t.clips)).toEqual([[], []])
    expect(withoutStems(project, all, true).tracks).toEqual([])
  })

  it('원본은 바꾸지 않는다', () => {
    withoutStems(project, new Set([1, 2, 3]), true)
    expect(project.stems).toHaveLength(3)
    expect(project.tracks[0].clips).toHaveLength(3)
  })
})
