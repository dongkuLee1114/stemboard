import type { Track } from '../api'

/**
 * 트랙 켜기/끄기 · 솔로 · 잠금 (FL Studio 방식)
 * - 클릭: 이 트랙 켜기 ↔ 끄기
 * - 우클릭(솔로): 이 트랙만 켜고 나머지는 끈다. 이미 솔로 상태면 전부 다시 켠다
 * - Shift+클릭(잠금): 잠긴 트랙은 다른 트랙을 솔로해도 자동으로 꺼지지 않는다
 *
 * 결과는 '바뀌는 트랙만' 담은 목록이다. 그대로 서버에 한 번에 보낸다.
 */
export type TrackState = Pick<Track, 'id' | 'muted' | 'locked'>

export interface StateChange {
  id: number
  muted?: boolean
  locked?: boolean
}

export function toggleTrack(track: TrackState): StateChange[] {
  return [{ id: track.id, muted: !track.muted }]
}

export function toggleLock(track: TrackState): StateChange[] {
  return [{ id: track.id, locked: !track.locked }]
}

export function soloTrack(tracks: TrackState[], id: number): StateChange[] {
  const target = tracks.find((t) => t.id === id)
  if (!target) return []
  // 솔로의 영향을 받는 트랙: 자기 자신과 잠긴 트랙은 빼고
  const others = tracks.filter((t) => t.id !== id && !t.locked)

  const alreadySolo = !target.muted && others.length > 0 && others.every((t) => t.muted)
  if (alreadySolo) {
    // 솔로 해제: 꺼 두었던 트랙을 전부 다시 켠다
    return others.filter((t) => t.muted).map((t) => ({ id: t.id, muted: false }))
  }

  const changes: StateChange[] = []
  if (target.muted) changes.push({ id: target.id, muted: false })
  for (const t of others) if (!t.muted) changes.push({ id: t.id, muted: true })
  return changes
}

/** 바뀐 내용을 트랙 목록에 반영 (화면을 먼저 바꿀 때) */
export function applyStateChanges<T extends TrackState>(tracks: T[], changes: StateChange[]): T[] {
  const byId = new Map(changes.map((c) => [c.id, c]))
  return tracks.map((t) => {
    const c = byId.get(t.id)
    if (!c) return t
    const patch: Partial<TrackState> = {}
    if (c.muted !== undefined) patch.muted = c.muted
    if (c.locked !== undefined) patch.locked = c.locked
    return { ...t, ...patch }
  })
}
