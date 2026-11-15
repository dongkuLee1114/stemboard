// 어떤 프로젝트를 열지 정한다.
// 로그인하면 첫 화면은 항상 프로젝트 목록. 주소에 번호가 있을 때만(/p/12, 공유 링크) 그 프로젝트를 바로 연다.
// 공유 링크는 /p/12?share=<키> : 키로 공동 작업자 등록을 한 뒤 연다.

const PATH = /^\/p\/(\d+)\/?$/

const validId = (value: number) => (Number.isSafeInteger(value) && value > 0 ? value : null)

/** 주소에서 프로젝트 번호 (/p/12 → 12). 아니면 null */
export function projectIdFromPath(path: string): number | null {
  const m = PATH.exec(path)
  return m ? validId(Number(m[1])) : null
}

export const projectPath = (id: number) => `/p/${id}`

/** 공유 링크 전체 주소 */
export const shareUrl = (origin: string, id: number, token: string) =>
  `${origin}${projectPath(id)}?share=${encodeURIComponent(token)}`

export type StartChoice = { kind: 'open'; id: number; shareToken: string | null } | { kind: 'pick' }

/** 처음 화면: 무엇을 열지 (path = location.pathname, search = location.search) */
export function startingProject(path: string, search: string): StartChoice {
  const id = projectIdFromPath(path)
  if (id === null) return { kind: 'pick' }
  const token = new URLSearchParams(search).get('share')
  return { kind: 'open', id, shareToken: token && token.trim() ? token.trim() : null }
}

/** 프로젝트를 연 뒤: 주소창을 /p/12로 (공유 키는 한 번 썼으면 주소에서 뺀다) */
export function markOpened(id: number) {
  if (window.location.pathname + window.location.search !== projectPath(id)) {
    window.history.replaceState(null, '', projectPath(id))
  }
}

/** 다른 프로젝트로 이동 (페이지를 새로 열어서 재생·오디오 상태를 깨끗하게 시작) */
export function goToProject(id: number) {
  window.location.assign(projectPath(id))
}

/** 프로젝트 목록 화면으로 (지금 프로젝트를 지웠을 때 등) */
export function goToPicker() {
  window.location.assign('/')
}
