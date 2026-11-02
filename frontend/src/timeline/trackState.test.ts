import { describe, expect, it } from 'vitest'
import { applyStateChanges, soloTrack, toggleLock, toggleTrack, type TrackState } from './trackState'

const t = (id: number, muted = false, locked = false): TrackState => ({ id, muted, locked })
const mutedIds = (tracks: TrackState[]) => tracks.filter((x) => x.muted).map((x) => x.id)

describe('클릭 / Shift+클릭', () => {
  it('클릭은 켜기 ↔ 끄기', () => {
    expect(toggleTrack(t(1))).toEqual([{ id: 1, muted: true }])
    expect(toggleTrack(t(1, true))).toEqual([{ id: 1, muted: false }])
  })

  it('Shift+클릭은 잠금 ↔ 해제', () => {
    expect(toggleLock(t(1))).toEqual([{ id: 1, locked: true }])
    expect(toggleLock(t(1, false, true))).toEqual([{ id: 1, locked: false }])
  })
})

describe('우클릭 (솔로)', () => {
  const tracks = [t(1), t(2), t(3), t(4)]

  it('이 트랙만 남기고 나머지를 끈다', () => {
    const after = applyStateChanges(tracks, soloTrack(tracks, 2))
    expect(mutedIds(after)).toEqual([1, 3, 4])
  })

  it('같은 트랙을 다시 우클릭하면 전부 다시 켠다', () => {
    const solo = applyStateChanges(tracks, soloTrack(tracks, 2))
    const back = applyStateChanges(solo, soloTrack(solo, 2))
    expect(mutedIds(back)).toEqual([])
  })

  it('다른 트랙을 우클릭하면 솔로가 그 트랙으로 옮겨간다', () => {
    const solo2 = applyStateChanges(tracks, soloTrack(tracks, 2))
    const solo3 = applyStateChanges(solo2, soloTrack(solo2, 3))
    expect(mutedIds(solo3)).toEqual([1, 2, 4])
  })

  it('꺼져 있던 트랙을 우클릭하면 그 트랙이 켜지면서 솔로', () => {
    const start = [t(1), t(2, true), t(3)]
    expect(mutedIds(applyStateChanges(start, soloTrack(start, 2)))).toEqual([1, 3])
  })

  it('잠긴 트랙은 솔로해도 꺼지지 않는다', () => {
    const start = [t(1), t(2, false, true), t(3)]
    const after = applyStateChanges(start, soloTrack(start, 3))
    expect(mutedIds(after)).toEqual([1])
  })

  it('잠긴 트랙이 있어도 다시 우클릭하면 솔로 해제로 인식', () => {
    const start = [t(1), t(2, false, true), t(3)]
    const solo = applyStateChanges(start, soloTrack(start, 3))
    expect(mutedIds(applyStateChanges(solo, soloTrack(solo, 3)))).toEqual([])
  })

  it('잠긴 트랙을 직접 꺼 둔 경우, 솔로 해제해도 그대로 꺼져 있다', () => {
    const start = [t(1), t(2, true, true), t(3)]
    const solo = applyStateChanges(start, soloTrack(start, 3))
    expect(mutedIds(applyStateChanges(solo, soloTrack(solo, 3)))).toEqual([2])
  })

  it('바뀌는 트랙만 돌려준다 (이미 꺼진 트랙은 빼고)', () => {
    const start = [t(1), t(2, true), t(3)]
    expect(soloTrack(start, 1)).toEqual([{ id: 3, muted: true }])
  })

  it('트랙이 하나뿐이면 켜기만 한다', () => {
    expect(soloTrack([t(1, true)], 1)).toEqual([{ id: 1, muted: false }])
    expect(soloTrack([t(1)], 1)).toEqual([])
  })
})
