import { useEffect, useMemo, useState, type FormEvent, type ReactNode } from 'react'
import { ApiError, authEvents, getMe, login, LOGIN_REQUIRED_EVENT, logout, type AuthUser } from '../api'
import { AuthContext, type Auth } from '../auth'

type GateState = { kind: 'checking' } | { kind: 'login'; expired?: boolean } | { kind: 'in'; user: AuthUser }

/** 서버가 잠들어 있다 깨어나는 중일 수 있다고 알려주기 시작하는 시간 (무료 서버는 깨는 데 1분 가까이 걸림) */
const SLOW_MS = 2500

/**
 * 로그인 화면. 로그인돼 있으면 바로 앱을 보여준다.
 * 쓰는 도중에 로그인이 끊기면(만료·다른 곳에서 비밀번호 변경) 다시 이 화면으로 온다.
 */
export function AuthGate({ children }: { children: ReactNode }) {
  const [state, setState] = useState<GateState>({ kind: 'checking' })
  const [slow, setSlow] = useState(false)

  useEffect(() => {
    let alive = true
    const timer = setTimeout(() => setSlow(true), SLOW_MS)
    getMe()
      .then(({ user }) => alive && setState(user ? { kind: 'in', user } : { kind: 'login' }))
      .catch(() => alive && setState({ kind: 'login' }))
      .finally(() => clearTimeout(timer))
    const expired = () => setState({ kind: 'login', expired: true })
    authEvents.addEventListener(LOGIN_REQUIRED_EVENT, expired)
    return () => {
      alive = false
      clearTimeout(timer)
      authEvents.removeEventListener(LOGIN_REQUIRED_EVENT, expired)
    }
  }, [])

  const user = state.kind === 'in' ? state.user : null
  const auth = useMemo<Auth | null>(
    () =>
      user && {
        user,
        async logout() {
          try {
            await logout()
          } finally {
            // 새로 시작해서 재생·오디오·화면 상태를 깨끗하게 (주소는 그대로 → 다시 로그인하면 같은 프로젝트)
            window.location.reload()
          }
        },
      },
    [user],
  )

  if (auth) return <AuthContext.Provider value={auth}>{children}</AuthContext.Provider>
  return (
    <div className="invite-gate">
      <div className="invite-card">
        <h1>Stemboard</h1>
        {state.kind === 'checking' ? (
          <p className="invite-hint" role="status">
            {slow ? '서버를 깨우는 중이에요… 처음 접속하면 1분 정도 걸릴 수 있어요' : '연결하는 중…'}
          </p>
        ) : (
          <LoginForm expired={state.kind === 'login' && state.expired === true} onDone={(u) => setState({ kind: 'in', user: u })} />
        )}
      </div>
    </div>
  )
}

function LoginForm({ expired, onDone }: { expired: boolean; onDone: (user: AuthUser) => void }) {
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function submit(e: FormEvent) {
    e.preventDefault()
    if (!username.trim() || !password || busy) return
    setBusy(true)
    setError(null)
    try {
      onDone(await login(username.trim(), password))
    } catch (err) {
      setError(err instanceof ApiError ? err.message : '로그인하지 못했어요. 잠시 후 다시 시도해주세요')
      setPassword('')
      setBusy(false)
    }
  }

  return (
    <form onSubmit={submit} className="login-form">
      <p className="invite-hint">{expired ? '로그인이 끝났어요. 다시 로그인해주세요' : '로그인해서 시작하세요'}</p>
      <input
        className="invite-input"
        value={username}
        autoFocus
        autoComplete="username"
        autoCapitalize="none"
        spellCheck={false}
        maxLength={40}
        placeholder="아이디"
        aria-label="아이디"
        onChange={(e) => setUsername(e.target.value)}
      />
      <input
        className="invite-input"
        type="password"
        value={password}
        autoComplete="current-password"
        maxLength={200}
        placeholder="비밀번호"
        aria-label="비밀번호"
        aria-invalid={error !== null}
        onChange={(e) => setPassword(e.target.value)}
      />
      {error && (
        <p className="invite-error" role="alert">
          {error}
        </p>
      )}
      <button className="invite-submit" type="submit" disabled={!username.trim() || !password || busy}>
        {busy ? '확인 중…' : '로그인'}
      </button>
    </form>
  )
}
