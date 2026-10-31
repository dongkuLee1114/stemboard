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