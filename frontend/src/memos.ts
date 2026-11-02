import type { LangCode, Memo } from './api'
import { RULER_HEIGHT, tickToX } from './timeline/view'

export const LANG_LABELS: Record<LangCode, string> = { ko: '한국어', en: 'English', ja: '日本語' }

/** 번역 대상: 'auto'면 메모 글자를 보고 고른다 */
export type TargetSetting = LangCode | 'auto'

const HANGUL = /[가-힣ㄱ-ㆎ]/
const KANA = /[぀-ヿ]/

/** 자동 번역 대상: 한국어 메모 → 영어, 그 밖(영어·일본어 등) → 한국어 */
export function autoTarget(text: string): LangCode {
  if (HANGUL.test(text)) return 'en'
  if (KANA.test(text)) return 'ko'
  return 'ko'
}

export function targetFor(text: string, setting: TargetSetting): LangCode {
  return setting === 'auto' ? autoTarget(text) : setting
}

/** 타임라인 순서 (같은 위치면 먼저 쓴 것부터) */
export function sortMemos(memos: Memo[]): Memo[] {
  return [...memos].sort((a, b) => a.tick - b.tick || a.id - b.id)
}

/** 아직 안 끝난 할 일 수 */
export const openTodoCount = (memos: Pick<Memo, 'todo' | 'done'>[]) => memos.filter((m) => m.todo && !m.done).length

// ---------- 눈금자 위 메모 깃발 ----------

/** 깃발 크기 (눈금자 위쪽에 그린다) */
export const FLAG = { top: 2, height: 11, width: 9 }

/**
 * 눈금자의 (x, y)에 있는 메모 깃발. 깃발은 메모 위치에서 오른쪽으로 펄럭인다.
 * 여러 개가 겹치면 나중 위치(오른쪽) 것을 고른다.
 */
export function memoAt(
  memos: Pick<Memo, 'id' | 'tick'>[],
  x: number,
  y: number,
  pxPerTick: number,
  scrollLeft: number,
): number | null {
  if (y < 0 || y > RULER_HEIGHT) return null
  let found: { id: number; tick: number } | null = null
  for (const m of memos) {
    const mx = tickToX(m.tick, pxPerTick, scrollLeft)
    if (x >= mx - 3 && x <= mx + FLAG.width + 2 && y <= FLAG.top + FLAG.height + 4) {
      if (!found || m.tick >= found.tick) found = m
    }
  }
  return found?.id ?? null
}

// ---------- 플레이리스트 위 포스트잇 ----------

/** 접힌 포스트잇 크기 (겹침 계산용) */
export const STICKY = { width: 150, height: 22, cascade: 10, pinnedTop: 4, laneBottom: 4 }

export interface StickyPlacement {
  memo: Memo
  /** 화면 좌표 (트랙 영역 기준: 눈금자 바로 아래가 y = 0) */
  x: number
  y: number
  /** 프로젝트 전체 메모: 세로 스크롤과 상관없이 맨 위에 고정 */
  pinned: boolean
}

export interface StickyView {
  pxPerTick: number
  scrollLeft: number
  scrollTop: number
  trackHeight: number
  /** 화면에 보이는 트랙 영역 크기 */
  width: number
  height: number
}

/**
 * 포스트잇을 어디에 그릴지.
 * - 트랙 메모: 그 트랙 줄의 아래쪽 (클립 이름이 있는 위쪽은 가리지 않게)
 * - 프로젝트 메모: 트랙 영역 맨 위에 고정 (첫 트랙 메모와 겹치지 않음)
 * 같은 줄에서 겹치면 계단처럼 조금씩 비켜서 전부 보이게 한다. 화면 밖은 빼고 돌려준다.
 */
export function placeStickies(memos: Memo[], trackIds: number[], v: StickyView): StickyPlacement[] {
  const rowOf = new Map(trackIds.map((id, i) => [id, i]))
  const placed: StickyPlacement[] = []
  const lastInRow = new Map<number, { x: number; depth: number }>() // 줄마다 바로 앞 포스트잇

  for (const memo of sortMemos(memos)) {
    const row = memo.track_id === null ? -1 : (rowOf.get(memo.track_id) ?? -1)
    const pinned = row < 0
    const x = memo.tick * v.pxPerTick - v.scrollLeft
    const prev = lastInRow.get(row)
    const depth = prev && x - prev.x < STICKY.width * 0.6 ? prev.depth + 1 : 0
    lastInRow.set(row, { x, depth })

    const y = pinned
      ? STICKY.pinnedTop + depth * STICKY.cascade // 아래로 비킴
      : (row + 1) * v.trackHeight - v.scrollTop - STICKY.height - STICKY.laneBottom - depth * STICKY.cascade // 위로 비킴
    if (x + STICKY.width < 0 || x > v.width) continue
    if (!pinned && (y + STICKY.height < 0 || y > v.height)) continue
    placed.push({ memo, x, y, pinned })
  }
  return placed
}

/**
 * 포스트잇을 끌어다 놓은 곳 → 새 위치·트랙.
 * y는 트랙 영역 기준 화면 좌표. 트랙 줄 위면 그 트랙, 그 밖이면 프로젝트 전체 메모(null).
 */
export function dropTarget(
  x: number,
  y: number,
  trackIds: number[],
  v: Pick<StickyView, 'pxPerTick' | 'scrollLeft' | 'scrollTop' | 'trackHeight'>,
  snapTicks: number,
): { tick: number; track_id: number | null } {
  const raw = Math.max(0, (x + v.scrollLeft) / v.pxPerTick)
  const tick = snapTicks > 0 ? Math.round(raw / snapTicks) * snapTicks : Math.round(raw)
  const row = Math.floor((y + v.scrollTop) / v.trackHeight)
  return { tick, track_id: y >= 0 && row >= 0 && row < trackIds.length ? trackIds[row] : null }
}
