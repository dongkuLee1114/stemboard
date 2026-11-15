import { describe, expect, it } from 'vitest'
import { projectIdFromPath, projectPath, shareUrl, startingProject } from './currentProject'

describe('projectIdFromPath', () => {
  it.each([
    ['/p/12', 12],
    ['/p/12/', 12],
    ['/p/1', 1],
  ])('%s → %i', (path, id) => expect(projectIdFromPath(path)).toBe(id))

  it.each(['/', '/p/', '/p/0', '/p/-3', '/p/abc', '/p/12/extra', '/x/12', '/p/99999999999999999999'])(
    '%s → null',
    (path) => expect(projectIdFromPath(path)).toBeNull(),
  )

  it('projectPath와 짝이 맞는다', () => expect(projectIdFromPath(projectPath(42))).toBe(42))
})

describe('startingProject', () => {
  it('로그인 후 첫 화면은 목록 (예전처럼 마지막 프로젝트를 자동으로 열지 않는다)', () => {
    expect(startingProject('/', '')).toEqual({ kind: 'pick' })
  })

  it('주소에 번호가 있으면 그 프로젝트', () => {
    expect(startingProject('/p/7', '')).toEqual({ kind: 'open', id: 7, shareToken: null })
  })

  it('공유 링크면 키도 함께', () => {
    expect(startingProject('/p/7', '?share=abc_DEF-123')).toEqual({ kind: 'open', id: 7, shareToken: 'abc_DEF-123' })
    expect(startingProject('/p/7', '?share=')).toEqual({ kind: 'open', id: 7, shareToken: null })
  })

  it('공유 링크 주소 만들기 ↔ 읽기', () => {
    const url = new URL(shareUrl('https://stemboard.onrender.com', 7, 'k+y/='))
    expect(startingProject(url.pathname, url.search)).toEqual({ kind: 'open', id: 7, shareToken: 'k+y/=' })
  })
})
