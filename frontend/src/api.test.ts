import { afterEach, describe, expect, it, vi } from 'vitest'
import { enterInvite, getProject, INVITE_REQUIRED_EVENT, inviteEvents, translateMemo } from './api'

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

describe('초대 코드', () => {
  it('서버가 초대 코드를 요구하면 이벤트를 보내 코드 화면을 띄운다', async () => {
    const body = { detail: '초대 코드를 입력해주세요', code: 'invite_required' }
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(body), { status: 401 })))
    const heard = vi.fn()
    inviteEvents.addEventListener(INVITE_REQUIRED_EVENT, heard)
    await expect(getProject(1)).rejects.toThrow('초대 코드를 입력해주세요')
    inviteEvents.removeEventListener(INVITE_REQUIRED_EVENT, heard)
    expect(heard).toHaveBeenCalledOnce()
  })

  it('다른 이유의 401(틀린 코드)은 코드 화면 이벤트를 보내지 않는다', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ detail: '초대 코드가 맞지 않아요' }), { status: 401 })))
    const heard = vi.fn()
    inviteEvents.addEventListener(INVITE_REQUIRED_EVENT, heard)
    await expect(enterInvite('nope')).rejects.toThrow('초대 코드가 맞지 않아요')
    inviteEvents.removeEventListener(INVITE_REQUIRED_EVENT, heard)
    expect(heard).not.toHaveBeenCalled()
  })
})
