import { ApiError, type LiveState, type ProjectDetail, type Viewer } from './api'

/**
 * 실시간 동기화: 몇 초마다 서버에 '바뀐 게 있나요?'를 묻고, 누군가 바꿨으면 새 프로젝트를 받아 화면에 반영한다.
 * 같은 요청이 '나 아직 보고 있어요' 신호도 겸해서, 지금 같이 보고 있는 사람 목록도 받는다.
 *
 * 내가 편집하는 중(저장 대기·드래그·글자 입력)에는 받은 내용을 바로 덮어쓰지 않고 다음 번으로 미룬다.
 * 미루면 지문을 갱신하지 않으므로 서버는 다음에도 새 프로젝트를 보내 준다.
 */
export const LIVE_INTERVAL_MS = 2000

export interface LiveOptions {
  projectId: number
  fetchLive: (projectId: number, since: string | null) => Promise<LiveState>
  /** 지금 받은 내용을 화면에 반영해도 되는지 (편집 중이면 false) */
  canApply: () => boolean
  onRemote: (project: ProjectDetail) => void
  onViewers: (viewers: Viewer[]) => void
  /** 프로젝트가 지워졌거나 더 이상 볼 수 없음 (404) */
  onGone: () => void
  /** 탭이 숨겨져 있는지 (숨겨져 있으면 묻지 않는다) */
  hidden?: () => boolean
  interval?: number
}

export interface LiveSync {
  stop(): void
  /** 바로 한 번 묻기 (탭이 다시 보일 때 등) */
  pollNow(): void
}

export function startLiveSync(o: LiveOptions): LiveSync {
  const interval = o.interval ?? LIVE_INTERVAL_MS
  let version: string | null = null
  let timer: ReturnType<typeof setTimeout> | null = null
  let running = false
  let stopped = false

  const schedule = () => {
    if (stopped) return
    if (timer) clearTimeout(timer)
    timer = setTimeout(() => void tick(), interval)
  }

  async function tick() {
    if (stopped || running) return
    if (o.hidden?.()) return schedule()
    running = true
    try {
      const state = await o.fetchLive(o.projectId, version)
      if (stopped) return
      o.onViewers(state.viewers)
      if (!state.project) {
        version = state.version
      } else if (o.canApply()) {
        o.onRemote(state.project)
        version = state.version
      }
      // 반영하지 못했으면 지문을 그대로 둬서 다음에 다시 받는다
    } catch (err) {
      if (err instanceof ApiError && err.status === 404) {
        stopped = true
        o.onGone()
        return
      }
      // 잠깐 연결이 끊긴 것 등은 다음 번에 다시
    } finally {
      running = false
    }
    schedule()
  }

  void tick()
  return {
    stop() {
      stopped = true
      if (timer) clearTimeout(timer)
    },
    pollNow() {
      if (!running) void tick()
    },
  }
}
