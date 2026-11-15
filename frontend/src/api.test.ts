import { afterEach, describe, expect, it, vi } from 'vitest'
import { authEvents, getProject, login, LOGIN_REQUIRED_EVENT, translateMemo } from './api'

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('translateMemo', () => {
  it('번역 결과를 돌려준다', async () => {
    const body = { memo_id: 1, lang: 'en', text: 'Make the kick more punchy', cached: false }
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(body), { status: 200 })))
    await expect(translateMemo(1, 'en')).resolves.toEqual(body)
  })

  it('서버 오류 문장을 그대로 보여준다 (예: Gemini가 느림)', async () => {
    const detail = 'Gemini 응답이 너무 늦어요 (20초 넘음). backend/.env의 GEMINI_MODEL을 …'
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ detail }), { status: 504 })))
    await expect(translateMemo(1, 'en')).rejects.toThrow(detail)
  })

  it('응답이 끝내 안 오면 시간 제한 후 멈추고 안내한다 ("번역 중…"에 멈추지 않게)', async () => {
    vi.useFakeTimers()
    // 끝나지 않는 요청: 중단(abort)될 때만 실패한다
    vi.stubGlobal(
      'fetch',
      vi.fn(
        (_url: string, init: RequestInit) =>
          new Promise((_, reject) => init.signal!.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')))),
      ),
    )
    const pending = translateMemo(1, 'en', 30_000)
    const check = expect(pending).rejects.toThrow('번역 응답이 없어요 (30초)')
    await vi.advanceTimersByTimeAsync(30_000)
    await check
  })
})

describe('로그인', () => {
  it('서버가 로그인을 요구하면(만료 등) 이벤트를 보내 로그인 화면을 띄운다', async () => {
    const body = { detail: '로그인이 필요해요', code: 'login_required' }
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(body), { status: 401 })))
    const heard = vi.fn()
    authEvents.addEventListener(LOGIN_REQUIRED_EVENT, heard)
    await expect(getProject(1)).rejects.toThrow('로그인이 필요해요')
    authEvents.removeEventListener(LOGIN_REQUIRED_EVENT, heard)
    expect(heard).toHaveBeenCalledOnce()
  })

  it('비밀번호가 틀린 401은 로그인 화면 이벤트를 보내지 않고 안내 문장만', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ detail: '아이디 또는 비밀번호가 맞지 않아요' }), { status: 401 })))
    const heard = vi.fn()
    authEvents.addEventListener(LOGIN_REQUIRED_EVENT, heard)
    await expect(login('pro', 'nope')).rejects.toThrow('아이디 또는 비밀번호가 맞지 않아요')
    authEvents.removeEventListener(LOGIN_REQUIRED_EVENT, heard)
    expect(heard).not.toHaveBeenCalled()
  })
})
