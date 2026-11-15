import type { BatchCreate, BatchUpdate, Clip, ClipBatchInput, ClipBatchResult } from '../api'

/**
 * 클립 편집 되돌리기(Ctrl+Z) / 다시 하기(Ctrl+Shift+Z).
 *
 * 한 단계 = 한 번의 클립 배치(옮기기·자르기·지우기·붙여넣기 …)에서 '바뀌기 전'과 '바뀐 뒤'의 클립 모습.
 * 되돌리기는 '바뀐 뒤 → 바뀌기 전'으로 가는 배치를 서버에 다시 보내는 것이다.
 *
 * 지운 클립을 되돌리면 서버가 새 id로 다시 만든다. 그래서 기록에는 '처음 id'를 쓰고,
 * 지금 그 클립의 실제 id는 따로 들고 있다가 배치를 만들 때 바꿔 끼운다.
 */
export interface HistoryStep {
  before: Clip[]
  after: Clip[]
}

/** 기억하는 단계 수 (넘으면 오래된 것부터 버림) */
export const HISTORY_LIMIT = 100

/** 되돌리기·다시 하기를 서버에 보내기 직전의 계획 */
export interface PlannedStep {
  direction: 'undo' | 'redo'
  batch: ClipBatchInput
  /** batch.create[i]가 어떤 클립(처음 id)을 다시 만드는 것인지 */
  recreated: number[]
}

const FIELDS = ['track_id', 'stem_id', 'start_tick', 'offset_frames', 'length_frames', 'stretch_mode', 'pitch_semitones'] as const

export class ClipHistory {
  private undoStack: HistoryStep[] = []
  private redoStack: HistoryStep[] = []
  /** 처음 id → 지금 id (다시 만들어진 클립만) */
  private toCurrent = new Map<number, number>()
  /** 지금 id → 처음 id */
  private toOriginal = new Map<number, number>()

  get canUndo() {
    return this.undoStack.length > 0
  }

  get canRedo() {
    return this.redoStack.length > 0
  }

  /** 새 편집을 기록한다 (지금 id로 받아서 처음 id로 바꿔 둔다). 다시 하기 목록은 비운다 */
  record(before: Clip[], after: Clip[]) {
    if (before.length === 0 && after.length === 0) return
    const original = (c: Clip) => ({ ...c, id: this.toOriginal.get(c.id) ?? c.id })
    this.undoStack.push({ before: before.map(original), after: after.map(original) })
    if (this.undoStack.length > HISTORY_LIMIT) this.undoStack.shift()
    this.redoStack = []
  }

  /** 다 잊는다 (서버와 어긋났을 때, 스템을 지웠을 때 등) */
  clear() {
    this.undoStack = []
    this.redoStack = []
    this.toCurrent.clear()
    this.toOriginal.clear()
  }

  /** 되돌리기 계획. 아직 목록은 그대로 (finish를 불러야 반영) */
  planUndo(): PlannedStep | null {
    const step = this.undoStack.at(-1)
    return step ? { direction: 'undo', ...this.transition(step.after, step.before) } : null
  }

  planRedo(): PlannedStep | null {
    const step = this.redoStack.at(-1)
    return step ? { direction: 'redo', ...this.transition(step.before, step.after) } : null
  }

  /** 서버가 계획대로 저장했으면: 단계를 반대쪽 목록으로 옮기고, 다시 만들어진 클립의 새 id를 기억한다 */
  finish(plan: PlannedStep, result: Pick<ClipBatchResult, 'created'>) {
    const [from, to] = plan.direction === 'undo' ? [this.undoStack, this.redoStack] : [this.redoStack, this.undoStack]
    const step = from.pop()
    if (step) to.push(step)
    plan.recreated.forEach((originalId, i) => {
      const created = result.created[i]
      if (!created) return
      const old = this.toCurrent.get(originalId)
      if (old !== undefined) this.toOriginal.delete(old)
      this.toCurrent.set(originalId, created.id)
      this.toOriginal.set(created.id, originalId)
    })
  }

  private current(originalId: number) {
    return this.toCurrent.get(originalId) ?? originalId
  }

  /** from 모습 → to 모습으로 가는 배치 */
  private transition(from: Clip[], to: Clip[]): Omit<PlannedStep, 'direction'> {
    const fromById = new Map(from.map((c) => [c.id, c]))
    const toIds = new Set(to.map((c) => c.id))
    const create: BatchCreate[] = []
    const update: BatchUpdate[] = []
    const recreated: number[] = []

    for (const target of to) {
      const was = fromById.get(target.id)
      if (!was) {
        recreated.push(target.id)
        create.push({
          track_id: target.track_id,
          stem_id: target.stem_id,
          start_tick: target.start_tick,
          offset_frames: target.offset_frames,
          length_frames: target.length_frames,
          stretch_mode: target.stretch_mode,
          pitch_semitones: target.pitch_semitones,
        })
        continue
      }
      const patch: BatchUpdate = { id: this.current(target.id) }
      let changed = false
      for (const f of FIELDS) {
        if (f === 'stem_id') continue // 클립의 스템은 바뀌지 않는다
        if (was[f] !== target[f]) {
          ;(patch as Record<string, unknown>)[f] = target[f]
          changed = true
        }
      }
      if (changed) update.push(patch)
    }
    const remove = from.filter((c) => !toIds.has(c.id)).map((c) => this.current(c.id))
    return { batch: { create, update, delete: remove }, recreated }
  }
}
