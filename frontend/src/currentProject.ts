import { ApiError, createProject, getProject, type ProjectDetail } from './api'

// 임시: 프로젝트 목록·공유 링크가 생기기 전까지, 이 브라우저에서 쓰던 프로젝트 id를 기억한다
const KEY = 'web-daw:projectId'

export function loadProjectId(): number | null {
  try {
    const value = Number(localStorage.getItem(KEY))
    return Number.isInteger(value) && value > 0 ? value : null
  } catch {
    return null // 저장소 접근이 막힌 환경 (시크릿 모드 등)
  }
}

export function saveProjectId(id: number | null) {
  try {
    if (id === null) localStorage.removeItem(KEY)
    else localStorage.setItem(KEY, String(id))
  } catch {
    // 저장 실패는 무시: 새로고침하면 새 프로젝트로 시작할 뿐
  }
}

let pending: Promise<ProjectDetail> | null = null

/**
 * 쓰던 프로젝트를 불러오고, 없으면 새로 만든다.
 * 개발 모드에서 화면이 두 번 마운트돼도 프로젝트가 두 개 생기지 않도록 같은 요청을 공유한다.
 */
export function loadCurrentProject(): Promise<ProjectDetail> {
  pending ??= (async () => {
    const id = loadProjectId()
    if (id !== null) {
      try {
        return await getProject(id)
      } catch (err) {
        if (!(err instanceof ApiError && err.status === 404)) throw err
      }
    }
    const created = await createProject('My Project')
    saveProjectId(created.id)
    return { ...created, stems: [], tracks: [], memos: [] }
  })().catch((err) => {
    pending = null // 실패하면 다음 호출 때 다시 시도
    throw err
  })
  return pending
}
