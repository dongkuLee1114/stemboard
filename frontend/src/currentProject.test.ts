import { describe, expect, it } from 'vitest'
import { projectIdFromPath, projectPath, startingProject } from './currentProject'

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
  it('주소에 번호가 있으면 그 프로젝트 (기억한 것보다 우선)', () => {
    expect(startingProject('/p/7', 3)).toEqual({ kind: 'open', id: 7, from: 'url' })
  })

  it('주소에 없으면 이 브라우저에서 마지막으로 연 프로젝트', () => {
    expect(startingProject('/', 3)).toEqual({ kind: 'open', id: 3, from: 'remembered' })
  })

  it('둘 다 없으면(처음 쓰는 기기) 새로 만들지 않고 목록에서 고른다', () => {
    expect(startingProject('/', null)).toEqual({ kind: 'pick' })
  })
})
