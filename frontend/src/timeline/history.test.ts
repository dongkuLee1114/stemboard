import { describe, expect, it } from 'vitest'
import type { Clip, ClipBatchInput, ClipBatchResult } from '../api'
import { ClipHistory, HISTORY_LIMIT, type PlannedStep } from './history'

/** 서버 흉내: 배치를 받아 클립을 저장하고, 새로 만든 클립에는 새 id를 준다 */
class FakeServer {
  clips = new Map<number, Clip>()
  private nextId = 1

  apply(batch: Partial<ClipBatchInput>): ClipBatchResult {
    for (const id of batch.delete ?? []) {
      if (!this.clips.delete(id)) throw new Error(`없는 클립 ${id}`)
    }
    const updated = (batch.update ?? []).map(({ id, ...patch }) => {
      const clip = this.clips.get(id)
      if (!clip) throw new Error(`없는 클립 ${id}`)
      const next = { ...clip, ...patch }
      this.clips.set(id, next)
      return next
    })
    const created = (batch.create ?? []).map((c) => {
      const clip: Clip = { offset_frames: 0, length_frames: 1000, stretch_mode: 'none', pitch_semitones: 0, ...c, id: this.nextId++ } as Clip
      this.clips.set(clip.id, clip)
      return clip
    })
    return { created, updated, deleted: batch.delete ?? [] }
  }

  /** 비교용: id를 뺀 모습 (시작 위치 순) */
  shape() {
    return [...this.clips.values()]
      .map((c) => {
        const rest: Partial<Clip> = { ...c }
        delete rest.id
        return rest as Omit<Clip, 'id'>
      })
      .sort((a, b) => a.track_id - b.track_id || a.start_tick - b.start_tick)
  }
}

/** App이 하는 일: 편집 전 모습을 잡아두고, 서버에 보내고, 기록 */
function edit(server: FakeServer, history: ClipHistory, batch: Partial<ClipBatchInput>) {
  const touched = [...(batch.update ?? []).map((u) => u.id), ...(batch.delete ?? [])]
  const before = touched.map((id) => ({ ...server.clips.get(id)! }))
  const result = server.apply(batch)
  history.record(before, [...result.created, ...result.updated])
  return result
}

function run(server: FakeServer, history: ClipHistory, plan: PlannedStep | null) {
  expect(plan).not.toBeNull()
  history.finish(plan!, server.apply(plan!.batch))
}

const newClip = (start_tick: number, track_id = 1) => ({ track_id, stem_id: 7, start_tick })

describe('ClipHistory', () => {
  it('옮기기를 되돌리고 다시 한다', () => {
    const server = new FakeServer()
    const h = new ClipHistory()
    const [clip] = server.apply({ create: [newClip(0)] }).created
    const start = server.shape()

    edit(server, h, { update: [{ id: clip.id, start_tick: 960, track_id: 2 }] })
    const moved = server.shape()
    expect(h.canUndo).toBe(true)

    const plan = h.planUndo()!
    expect(plan.batch).toEqual({ create: [], update: [{ id: clip.id, start_tick: 0, track_id: 1 }], delete: [] })
    run(server, h, plan)
    expect(server.shape()).toEqual(start)
    expect(h.canUndo).toBe(false)
    expect(h.canRedo).toBe(true)

    run(server, h, h.planRedo())
    expect(server.shape()).toEqual(moved)
  })

  it('지운 클립을 되돌리면 새 id로 다시 만들어지고, 그 뒤 기록도 새 id로 이어진다', () => {
    const server = new FakeServer()
    const h = new ClipHistory()
    const [a] = server.apply({ create: [newClip(0)] }).created

    edit(server, h, { update: [{ id: a.id, start_tick: 480 }] }) // 1) 옮기기
    edit(server, h, { delete: [a.id] }) // 2) 지우기
    expect(server.clips.size).toBe(0)

    run(server, h, h.planUndo()) // 2) 되돌림 → 새 id로 다시 생김
    const [again] = server.clips.values()
    expect(again.id).not.toBe(a.id)
    expect(again.start_tick).toBe(480)

    run(server, h, h.planUndo()) // 1) 되돌림 → 새 id 클립을 원래 자리로
    expect(server.shape()).toEqual([{ track_id: 1, stem_id: 7, start_tick: 0, offset_frames: 0, length_frames: 1000, stretch_mode: 'none', pitch_semitones: 0 }])

    // 다시 하기 두 번: 옮기고 지움
    run(server, h, h.planRedo())
    expect([...server.clips.values()][0].start_tick).toBe(480)
    run(server, h, h.planRedo())
    expect(server.clips.size).toBe(0)

    // 지운 걸 또 되돌리면 또 새 id → 그 클립으로 새 편집을 기록해도 되돌리기가 맞게 따라간다
    run(server, h, h.planUndo())
    const [third] = server.clips.values()
    edit(server, h, { update: [{ id: third.id, start_tick: 1920 }] })
    run(server, h, h.planUndo())
    expect([...server.clips.values()][0].start_tick).toBe(480)
    run(server, h, h.planUndo()) // 맨 처음 옮기기 이전으로 (새 편집을 해서 '지우기 다시 하기'는 사라졌다)
    expect([...server.clips.values()][0].start_tick).toBe(0)
  })

  it('자르기(하나 줄이고 하나 만들기)를 되돌리면 원래 한 조각으로', () => {
    const server = new FakeServer()
    const h = new ClipHistory()
    const [a] = server.apply({ create: [{ ...newClip(0), length_frames: 1000 }] }).created
    const whole = server.shape()

    edit(server, h, {
      update: [{ id: a.id, length_frames: 400 }],
      create: [{ ...newClip(400), offset_frames: 400, length_frames: 600 }],
    })
    expect(server.clips.size).toBe(2)
    run(server, h, h.planUndo())
    expect(server.shape()).toEqual(whole)
    run(server, h, h.planRedo())
    expect(server.clips.size).toBe(2)
    run(server, h, h.planUndo())
    expect(server.shape()).toEqual(whole)
  })

  it('붙여넣기를 되돌리면 지우고, 다시 하면 또 만든다', () => {
    const server = new FakeServer()
    const h = new ClipHistory()
    edit(server, h, { create: [newClip(0), newClip(960, 2)] })
    const pasted = server.shape()
    run(server, h, h.planUndo())
    expect(server.clips.size).toBe(0)
    run(server, h, h.planRedo())
    expect(server.shape()).toEqual(pasted)
  })

  it('피치·템포 맞춤 변경도 되돌리고, 지웠다 되살린 클립은 피치까지 그대로', () => {
    const server = new FakeServer()
    const h = new ClipHistory()
    const [a] = server.apply({ create: [newClip(0)] }).created
    edit(server, h, { update: [{ id: a.id, pitch_semitones: 5, stretch_mode: 'stretch' }] })
    run(server, h, h.planUndo())
    expect(server.clips.get(a.id)).toMatchObject({ pitch_semitones: 0, stretch_mode: 'none' })
    run(server, h, h.planRedo())
    edit(server, h, { delete: [a.id] })
    run(server, h, h.planUndo())
    expect([...server.clips.values()][0]).toMatchObject({ pitch_semitones: 5, stretch_mode: 'stretch' })
  })

  it('새 편집을 하면 다시 하기 목록은 사라진다', () => {
    const server = new FakeServer()
    const h = new ClipHistory()
    const [a] = server.apply({ create: [newClip(0)] }).created
    edit(server, h, { update: [{ id: a.id, start_tick: 100 }] })
    run(server, h, h.planUndo())
    expect(h.canRedo).toBe(true)
    edit(server, h, { update: [{ id: a.id, start_tick: 200 }] })
    expect(h.canRedo).toBe(false)
    expect(h.planRedo()).toBeNull()
  })

  it(`최대 ${HISTORY_LIMIT}단계까지만 기억하고, clear하면 전부 잊는다`, () => {
    const server = new FakeServer()
    const h = new ClipHistory()
    const [a] = server.apply({ create: [newClip(0)] }).created
    for (let i = 1; i <= HISTORY_LIMIT + 5; i++) edit(server, h, { update: [{ id: a.id, start_tick: i }] })
    let n = 0
    while (h.canUndo) {
      run(server, h, h.planUndo())
      n++
    }
    expect(n).toBe(HISTORY_LIMIT)
    expect(server.clips.get(a.id)!.start_tick).toBe(5) // 맨 처음 5단계는 잊었다
    h.clear()
    expect(h.canUndo || h.canRedo).toBe(false)
  })

  it('아무것도 안 바뀐 편집은 기록하지 않는다', () => {
    const h = new ClipHistory()
    h.record([], [])
    expect(h.canUndo).toBe(false)
  })
})
