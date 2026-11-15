import { describe, expect, it } from 'vitest'
import type { Clip, Track } from '../api'
import { clipEndTick } from './edit'
import {
  clipsInRect,
  copySelection,
  groupCopy,
  groupDuplicate,
  groupMove,
  groupTrim,
  locate,
  paste,
} from './selection'
import { PPQ } from './time'

const BAR = 4 * PPQ
const BPM = 128
// 48kHz, 128 BPM 1마디 = 90000샘플. 스템 4마디
const stem = { sample_rate: 48000, bpm: 128, frames: 360000 }
const stems = new Map([[1, stem]])

let nextId = 1
function clip(trackId: number, start: number, lengthBars = 1, offset = 0): Clip {
  return {
    id: nextId++,
    track_id: trackId,
    pitch_semitones: 0,
    stem_id: 1,
    start_tick: start,
    offset_frames: offset,
    length_frames: 90000 * lengthBars,
    stretch_mode: 'none',
  }
}

// 트랙 3개: [0] 1마디·3마디, [1] 2마디, [2] 비어 있음
function project() {
  nextId = 1
  const a = clip(10, 0)
  const b = clip(10, BAR * 2)
  const c = clip(11, BAR)
  const tracks = [
    { id: 10, clips: [a, b] },
    { id: 11, clips: [c] },
    { id: 12, clips: [] },
  ] as unknown as Track[]
  return { tracks, a, b, c }
}

describe('범위 선택', () => {
  it('사각형에 조금이라도 걸친 클립', () => {
    const { tracks, a, c } = project()
    // 1마디 후반 ~ 2마디 초반, 트랙 0~1
    expect(clipsInRect(tracks, stems, BPM, { tick0: BAR - 10, tick1: BAR + 10, track0: 0, track1: 1 })).toEqual([a.id, c.id])
  })

  it('거꾸로 끌어도(오른쪽→왼쪽, 아래→위) 같은 결과', () => {
    const { tracks, a, c } = project()
    expect(clipsInRect(tracks, stems, BPM, { tick0: BAR + 10, tick1: BAR - 10, track0: 1, track1: 0 })).toEqual([a.id, c.id])
  })

  it('트랙 범위 밖은 제외', () => {
    const { tracks, c } = project()
    expect(clipsInRect(tracks, stems, BPM, { tick0: 0, tick1: BAR * 10, track0: 1, track1: 2 })).toEqual([c.id])
  })
})

describe('묶음 이동', () => {
  it('간격을 유지한 채 같이 움직인다 (기준 클립은 그리드에 맞춤)', () => {
    const { tracks, a, b, c } = project()
    const items = locate(tracks, new Set([a.id, b.id, c.id]))
    const anchor = items.find((i) => i.clip.id === b.id)!
    const moved = groupMove(items, anchor, BAR + 100, 1, BAR, 3)
    expect(moved.map((m) => [m.start_tick, m.trackIndex])).toEqual([
      [BAR, 1],
      [BAR * 3, 1],
      [BAR * 2, 2],
    ])
  })

  it('맨 앞 클립이 0에 닿으면 묶음 전체가 멈춘다', () => {
    const { tracks, b, c } = project()
    const items = locate(tracks, new Set([b.id, c.id]))
    const moved = groupMove(items, items[0], -BAR * 5, 0, BAR, 3)
    expect(moved.map((m) => m.start_tick).sort((x, y) => x - y)).toEqual([0, BAR])
  })

  it('위아래 끝 트랙을 넘어가지 않는다', () => {
    const { tracks, a, c } = project()
    const items = locate(tracks, new Set([a.id, c.id])) // 트랙 0, 1
    expect(groupMove(items, items[0], 0, 5, BAR, 3).map((m) => m.trackIndex)).toEqual([1, 2])
    expect(groupMove(items, items[0], 0, -5, BAR, 3).map((m) => m.trackIndex)).toEqual([0, 1])
  })
})

describe('묶음 복제', () => {
  it('Shift+드래그: 놓은 자리에 같은 구간의 복사본', () => {
    const { tracks, a, c } = project()
    const items = locate(tracks, new Set([a.id, c.id]))
    const copies = groupCopy(items, items[0], BAR * 4, 0, BAR, 3)!
    expect(copies.map((x) => [x.trackIndex, x.fields.start_tick])).toEqual([
      [0, BAR * 4],
      [1, BAR * 5],
    ])
  })

  it('제자리에 놓으면 복사하지 않는다', () => {
    const { tracks, a } = project()
    const items = locate(tracks, new Set([a.id]))
    expect(groupCopy(items, items[0], 50, 0, BAR, 3)).toBeNull()
  })

  it('Ctrl+B: 묶음 끝 바로 다음에 간격 그대로', () => {
    const { tracks, a, b, c } = project()
    const items = locate(tracks, new Set([a.id, b.id, c.id]))
    // 묶음: 0 ~ 3마디 끝 → 복사본은 3마디 끝(=BAR*3)부터
    const dup = groupDuplicate(items, stems, BPM, BAR)
    expect(dup.map((x) => x.fields.start_tick).sort((x, y) => x - y)).toEqual([BAR * 3, BAR * 4, BAR * 5])
  })

  it('Ctrl+B 한 개짜리는 기존 복제와 같다', () => {
    const { tracks, b } = project()
    const items = locate(tracks, new Set([b.id]))
    expect(groupDuplicate(items, stems, BPM, BAR)[0].fields.start_tick).toBe(clipEndTick(b, stem, BPM))
  })
})

describe('묶음 길이 조절', () => {
  it('오른쪽 끝: 모두 같은 양만큼 줄어든다', () => {
    const { tracks, a, b } = project()
    const items = locate(tracks, new Set([a.id, b.id]))
    const patches = groupTrim(items, items[0], 'right', -PPQ * 2, PPQ, stems, BPM)
    expect(patches.map((p) => p.patch.length_frames)).toEqual([45000, 45000]) // 1마디 → 반 마디
  })

  it('왼쪽 끝: 모두 같은 양만큼 앞부분이 잘리고 끝은 제자리', () => {
    const { tracks, a, c } = project()
    const items = locate(tracks, new Set([a.id, c.id]))
    const patches = groupTrim(items, items[0], 'left', PPQ, PPQ, stems, BPM)
    expect(patches.map((p) => [p.patch.start_tick, p.patch.offset_frames, p.patch.length_frames])).toEqual([
      [PPQ, 22500, 67500],
      [BAR + PPQ, 22500, 67500],
    ])
  })

  it('각자 원본 범위를 넘지 않는다 (하나가 한계에 닿아도 다른 건 계속)', () => {
    nextId = 1
    const full = clip(10, 0, 4) // 스템 전체
    const half = clip(11, 0, 2) // 앞 2마디
    const tracks = [{ id: 10, clips: [full] }, { id: 11, clips: [half] }] as unknown as Track[]
    const items = locate(tracks, new Set([full.id, half.id]))
    const patches = groupTrim(items, items[1], 'right', BAR, BAR, stems, BPM) // 1마디 늘이기
    expect(patches.map((p) => p.patch.length_frames)).toEqual([360000, 270000]) // full은 이미 끝, half는 3마디로
  })
})

describe('복사 · 붙여넣기', () => {
  it('원래 트랙에, 묶음 맨 앞이 붙여넣을 위치에 오도록', () => {
    const { tracks, b, c } = project()
    const cb = copySelection(locate(tracks, new Set([b.id, c.id])))
    const pasted = paste(cb, BAR * 8, new Set([10, 11, 12]))
    expect(pasted.map((p) => [p.track_id, p.start_tick])).toEqual([
      [10, BAR * 9],
      [11, BAR * 8],
    ])
    expect(pasted[0].length_frames).toBe(b.length_frames)
  })

  it('그새 지워진 트랙의 클립은 건너뛴다', () => {
    const { tracks, b, c } = project()
    const cb = copySelection(locate(tracks, new Set([b.id, c.id])))
    expect(paste(cb, 0, new Set([11])).map((p) => p.track_id)).toEqual([11])
  })
})
