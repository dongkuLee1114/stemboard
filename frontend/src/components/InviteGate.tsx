import { useEffect, useState, type FormEvent, type ReactNode } from 'react'
import { ApiError, enterInvite, getInviteStatus, INVITE_REQUIRED_EVENT, inviteEvents } from '../api'

type GateState = 'checking' | 'locked' | 'open'

/** 서버가 잠들어 있다 깨어나는 중일 수 있다고 알려주기 시작하는 시간 (무료 서버는 깨는 데 1분 가까이 걸림) */
const SLOW_MS = 2500

/**
 * 배포 서버의 초대 코드 화면. 서버가 코드를 요구하지 않으면(로컬 개발) 바로 앱을 보여준다.
 * 쓰는 도중에 쿠키가 만료되어 서버가 코드를 다시 요구해도 이 화면으로 돌아온다.
 */
export function InviteGate({ children }: { children: ReactNode }) {
  const [state, setState] = useState<GateState>('checking')
  const [slow, setSlow] = useState(false)

  useEffect(() => {
    let alive = true
    const timer = setTimeout(() => setSlow(true), SLOW_MS)
    getInviteStatus()
      .then((s) => alive && setState(s.required && !s.ok ? 'locked' : 'open'))
      // 확인 자체가 안 되면(서버 꺼짐 등) 앱을 띄워서 앱의 연결 오류 안내를 보여준다
      .catch(() => alive && setState('open'))
      .finally(() => clearTimeout(timer))
    const lock = () => setState('locked')
    inviteEvents.addEventListener(INVITE_REQUIRED_EVENT, lock)
    return () => {
      alive = false
      clearTimeout(timer)
      inviteEvents.removeEventListener(INVITE_REQUIRED_EVENT, lock)
    }
  }, [])

  if (state === 'open') return children
  return (
    <div className="invite-gate">
      <div className="invite-card">
        <h1>Stemboard</h1>
        {state === 'checking' ? (
          <p className="invite-hint" role="status">
            {slow ? '서버를 깨우는 중이에요… 처음 접속하면 1분 정도 걸릴 수 있어요' : '연결하는 중…'}
          </p>
        ) : (
          <InviteForm onDone={() => setState('open')} />
        )}
      </div>
    </div>
  )
}

function InviteForm({ onDone }: { onDone: () => void }) {
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function submit(e: FormEvent) {
    e.preventDefault()
    if (!code.trim() || busy) return
    setBusy(true)
    setError(null)
    try {
      await enterInvite(code.trim())
      onDone()
    } catch (err) {
      setError(err instanceof ApiError ? err.message : '확인하지 못했어요. 잠시 후 다시 시도해주세요')
      setBusy(false)
    }
  }

  return (
    <form onSubmit={submit}>
      <p className="invite-hint">초대 코드를 입력하면 들어갈 수 있어요</p>
      <input
        className="invite-input"
        value={code}
        autoFocus
        autoComplete="off"
        spellCheck={false}
        maxLength={200}
        placeholder="초대 코드"
        aria-label="초대 코드"
        aria-invalid={error !== null}
        onChange={(e) => setCode(e.target.value)}
      />
      {error && (
        <p className="invite-error" role="alert">
          {error}
        </p>
      )}
      <button className="invite-submit" type="submit" disabled={!code.trim() || busy}>
        {busy ? '확인 중…' : '들어가기'}
      </button>
    </form>
  )
}
