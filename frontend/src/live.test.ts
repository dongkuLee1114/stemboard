import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError, type LiveState, type ProjectDetail } from './api'
import { startLiveSync, type LiveOptions } from './live'

const project = (name: string) => ({ id: 1, name }) as unknown as ProjectDetail

/** 서버 흉내: 지금 지문과 프로젝트. since가 같으면 프로젝트는 빼고 */
function fakeServer() {
  const s = {
    version: 'v1',
    project: project('처음'),
    calls: [] as (string | null)[],
    fail: null as Error | null,
    async fetchLive(_id: number, since: string | null): Promise<LiveState> {
      s.calls.push(since)
      if (s.fail) throw s.fail
      return { version: s.version, viewers: [{ user_id: 1, display_name: 'free' }], project: since === s.version ? null : s.project }
    },
  }
  return s
}

const flush = () => vi.advanceTimersByTimeAsync(0)

describe('startLiveSync', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  function start(server: ReturnType<typeof fakeServer>, extra: Partial<LiveOptions> = {}) {
    const applied: string[] = []
    const viewers: number[] = []
    const gone = vi.fn()
    const sync = startLiveSync({
      projectId: 1,
      fetchLive: server.fetchLive,
      canApply: () => true,
      onRemote: (p) => applied.push(p.name),
      onViewers: (v) => viewers.push(v.length),
      onGone: gone,
      interval: 1000,
      ...extra,
    })
    return { sync, applied, viewers, gone }
  }

  it('처음엔 전체를 받고, 그 뒤로는 바뀌었을 때만 반영한다', async () => {
    const server = fakeServer()
    const { sync, applied } = start(server)
    await flush()
    expect(applied).toEqual(['처음'])
    await vi.advanceTimersByTimeAsync(3000)
    expect(applied).toEqual(['처음']) // 그대로면 반영 안 함
    expect(server.calls).toEqual([null, 'v1', 'v1', 'v1'])

    server.version = 'v2'
    server.project = project('바뀜')
    await vi.advanceTimersByTimeAsync(1000)
    expect(applied).toEqual(['처음', '바뀜'])
    sync.stop()
  })

  it('편집 중이면 미뤘다가, 편집이 끝나면 반영한다', async () => {
    const server = fakeServer()
    let busy = true
    const { sync, applied } = start(server, { canApply: () => !busy })
    await flush()
    await vi.advanceTimersByTimeAsync(2000)
    expect(applied).toEqual([])
    expect(server.calls).toEqual([null, null, null]) // 반영 못 했으니 계속 전체를 다시 받는다
    busy = false
    await vi.advanceTimersByTimeAsync(1000)
    expect(applied).toEqual(['처음'])
    sync.stop()
  })

  it('탭이 숨겨져 있으면 묻지 않고, pollNow로 바로 묻는다', async () => {
    const server = fakeServer()
    let hidden = true
    const { sync } = start(server, { hidden: () => hidden })
    await vi.advanceTimersByTimeAsync(5000)
    expect(server.calls).toEqual([])
    hidden = false
    sync.pollNow()
    await flush()
    expect(server.calls).toEqual([null])
    sync.stop()
  })

  it('잠깐 연결이 끊겨도 계속 묻고, 404면 멈추고 알린다', async () => {
    const server = fakeServer()
    server.fail = new ApiError(0, '연결 안 됨')
    const { gone, applied } = start(server)
    await vi.advanceTimersByTimeAsync(2000)
    expect(server.calls.length).toBe(3)
    server.fail = null
    await vi.advanceTimersByTimeAsync(1000)
    expect(applied).toEqual(['처음'])

    server.fail = new ApiError(404, '없음')
    await vi.advanceTimersByTimeAsync(1000)
    expect(gone).toHaveBeenCalledTimes(1)
    const n = server.calls.length
    await vi.advanceTimersByTimeAsync(5000)
    expect(server.calls.length).toBe(n) // 멈춤
  })

  it('stop하면 더 묻지 않는다 · 접속자 목록은 매번 알린다', async () => {
    const server = fakeServer()
    const { sync, viewers } = start(server)
    await flush()
    await vi.advanceTimersByTimeAsync(2000)
    expect(viewers).toEqual([1, 1, 1])
    sync.stop()
    await vi.advanceTimersByTimeAsync(5000)
    expect(server.calls.length).toBe(3)
  })
})
