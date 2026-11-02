import { describe, expect, it } from 'vitest'
import type { Memo } from './api'
import { STICKY, autoTarget, dropTarget, memoAt, openTodoCount, placeStickies, sortMemos, targetFor } from './memos'

const memo = (id: number, tick: number, over: Partial<Memo> = {}) => ({ id, tick, todo: false, done: false, ...over }) as Memo

describe('번역 대상', () => {
  it('한국어 → 영어, 영어·일본어 → 한국어', () => {
    expect(autoTarget('킥 좀 더 펀치있게')).toBe('en')
    expect(autoTarget('make the kick punchier')).toBe('ko')
    expect(autoTarget('キックをもっと強く')).toBe('ko')
    expect(autoTarget('808 ㅋㅋ')).toBe('en')
  })

  it('직접 고른 언어가 우선', () => {
    expect(targetFor('킥', 'ja')).toBe('ja')
    expect(targetFor('kick', 'auto')).toBe('ko')
  })
})

describe('메모 목록', () => {
  it('위치 순서, 같은 위치면 먼저 쓴 것부터', () => {
    expect(sortMemos([memo(3, 960), memo(2, 0), memo(1, 960)]).map((m) => m.id)).toEqual([2, 1, 3])
  })

  it('안 끝난 할 일 수', () => {
    expect(openTodoCount([memo(1, 0, { todo: true }), memo(2, 0, { todo: true, done: true }), memo(3, 0)])).toBe(1)
  })
})

describe('memoAt (눈금자 깃발 클릭)', () => {
  const px = 0.1 // 1틱 = 0.1px
  const memos = [memo(1, 1000), memo(2, 1050)] // x = 100, 105

  it('깃발 위를 누르면 그 메모', () => {
    expect(memoAt([memo(1, 1000)], 103, 6, px, 0)).toBe(1)
  })

  it('겹치면 오른쪽(나중 위치) 깃발', () => {
    expect(memoAt(memos, 106, 6, px, 0)).toBe(2)
  })

  it('스크롤을 반영한다', () => {
    expect(memoAt([memo(1, 1000)], 53, 6, px, 50)).toBe(1)
  })

  it('깃발이 아닌 곳은 null (눈금자 아래쪽, 다른 위치)', () => {
    expect(memoAt([memo(1, 1000)], 103, 22, px, 0)).toBeNull()
    expect(memoAt([memo(1, 1000)], 300, 6, px, 0)).toBeNull()
    expect(memoAt([memo(1, 1000)], 103, 40, px, 0)).toBeNull()
  })
})

describe('포스트잇 배치', () => {
  const view = { pxPerTick: 0.1, scrollLeft: 0, scrollTop: 0, trackHeight: 72, width: 1000, height: 500 }
  const m = (id: number, tick: number, track_id: number | null) => memo(id, tick, { track_id })

  it('트랙 메모는 그 트랙 줄에, 프로젝트 메모는 맨 위 고정', () => {
    const placed = placeStickies([m(1, 1000, 20), m(2, 2000, null)], [10, 20], view)
    const byId = new Map(placed.map((p) => [p.memo.id, p]))
    expect(byId.get(1)).toMatchObject({ x: 100, y: 72 * 2 - STICKY.height - STICKY.laneBottom, pinned: false })
    expect(byId.get(2)).toMatchObject({ x: 200, y: STICKY.pinnedTop, pinned: true })
  })

  it('없는 트랙(지워진 트랙)의 메모는 프로젝트 메모처럼', () => {
    expect(placeStickies([m(1, 0, 99)], [10], view)[0].pinned).toBe(true)
  })

  it('가로·세로 스크롤을 따라간다 (고정 메모는 세로 스크롤 무시)', () => {
    const v = { ...view, scrollLeft: 50, scrollTop: 30 }
    const placed = placeStickies([m(1, 1000, 10), m(2, 1000, null)], [10], v)
    expect(placed.find((p) => p.memo.id === 1)).toMatchObject({ x: 50, y: 72 - STICKY.height - STICKY.laneBottom - 30 })
    expect(placed.find((p) => p.memo.id === 2)).toMatchObject({ x: 50, y: STICKY.pinnedTop })
  })

  it('같은 줄에서 겹치면 계단처럼 비킨다', () => {
    const base = 72 - STICKY.height - STICKY.laneBottom
    const placed = placeStickies([m(1, 1000, 10), m(2, 1100, 10), m(3, 9000, 10)], [10], view)
    expect(placed.map((p) => p.y)).toEqual([base, base - STICKY.cascade, base])
    const pinned = placeStickies([m(1, 1000, null), m(2, 1100, null)], [10], view)
    expect(pinned.map((p) => p.y)).toEqual([STICKY.pinnedTop, STICKY.pinnedTop + STICKY.cascade])
  })

  it('프로젝트 메모와 첫 트랙 메모는 같은 위치여도 겹치지 않는다', () => {
    const [a, b] = placeStickies([m(1, 1000, null), m(2, 1000, 10)], [10], view)
    expect(Math.abs(a.y - b.y)).toBeGreaterThanOrEqual(STICKY.height)
  })

  it('화면 밖은 그리지 않는다', () => {
    expect(placeStickies([m(1, 20000, 10)], [10], view)).toEqual([]) // x = 2000 > 1000
    expect(placeStickies([m(1, 0, 10)], [10], { ...view, scrollTop: 200 })).toEqual([])
  })
})

describe('포스트잇 놓기', () => {
  const v = { pxPerTick: 0.1, scrollLeft: 0, scrollTop: 0, trackHeight: 72 }

  it('위치는 스냅, 줄은 그 트랙', () => {
    expect(dropTarget(103, 80, [10, 20], v, 960)).toEqual({ tick: 960, track_id: 20 })
  })

  it('트랙 줄 밖(맨 위 위·빈 아래)은 프로젝트 메모', () => {
    expect(dropTarget(100, -5, [10, 20], v, 960).track_id).toBeNull()
    expect(dropTarget(100, 72 * 2 + 1, [10, 20], v, 960).track_id).toBeNull()
  })

  it('스크롤 반영, 0보다 앞으로는 못 감', () => {
    expect(dropTarget(10, 10, [10, 20], { ...v, scrollLeft: 96, scrollTop: 72 }, 960)).toEqual({ tick: 960, track_id: 20 })
    expect(dropTarget(-50, 10, [10], v, 960).tick).toBe(0)
  })
})
