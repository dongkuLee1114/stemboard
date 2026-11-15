// 어떤 프로젝트를 열지 정한다.
// 주소(/p/12)가 우선이고, 없으면 이 브라우저에서 마지막으로 연 프로젝트, 그것도 없으면 목록에서 고른다.
// (예전에는 기억한 번호가 없으면 빈 프로젝트를 새로 만들어서, 다른 기기에서 열면 스템이 없는 것처럼 보였다)

const KEY = 'web-daw:projectId'
const PATH = /^\/p\/(\d+)\/?$/

export function loadProjectId(): number | null {
  try {
    return validId(Number(localStorage.getItem(KEY)))
  } catch {
    return null // 저장소 접근이 막힌 환경 (시크릿 모드 등)
  }
}

export function saveProjectId(id: number | null) {
  try {
    if (id === null) localStorage.removeItem(KEY)
    else localStorage.setItem(KEY, String(id))
  } catch {
    // 저장 실패는 무시: 다음에 목록에서 고르면 된다
  }
}

const validId = (value: number) => (Number.isSafeInteger(value) && value > 0 ? value : null)

/** 주소에서 프로젝트 번호 (/p/12 → 12). 아니면 null */
export function projectIdFromPath(path: string): number | null {
  const m = PATH.exec(path)
  return m ? validId(Number(m[1])) : null
}

export const projectPath = (id: number) => `/p/${id}`

export type StartChoice =
  | { kind: 'open'; id: number; from: 'url' | 'remembered' }
  | { kind: 'pick' }

/** 처음 화면: 무엇을 열지 */
export function startingProject(path: string, remembered: number | null): StartChoice {
  const fromUrl = projectIdFromPath(path)
  if (fromUrl !== null) return { kind: 'open', id: fromUrl, from: 'url' }
  if (remembered !== null) return { kind: 'open', id: remembered, from: 'remembered' }
  return { kind: 'pick' }
}

/** 프로젝트를 연 뒤: 주소창을 /p/12로 (공유할 수 있게) 바꾸고 기억해 둔다 */
export function markOpened(id: number) {
  saveProjectId(id)
  if (window.location.pathname !== projectPath(id)) window.history.replaceState(null, '', projectPath(id))
}

/** 다른 프로젝트로 이동 (페이지를 새로 열어서 재생·오디오 상태를 깨끗하게 시작) */
export function goToProject(id: number) {
  saveProjectId(id)
  window.location.assign(projectPath(id))
}

/** 프로젝트 목록 화면으로 (지금 프로젝트를 지웠을 때 등) */
export function goToPicker() {
  saveProjectId(null)
  window.location.assign('/')
}
