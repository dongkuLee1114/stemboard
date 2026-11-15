import { createContext, useContext } from 'react'
import type { AuthUser } from './api'

/** 로그인한 계정과 로그아웃 (AuthGate가 채워 준다) */
export interface Auth {
  user: AuthUser
  logout: () => Promise<void>
}

export const AuthContext = createContext<Auth | null>(null)

/** 작업 화면 안에서 지금 계정 (AuthGate 안에서만 쓴다) */
export function useAuth(): Auth {
  const auth = useContext(AuthContext)
  if (!auth) throw new Error('useAuth는 AuthGate 안에서만 쓸 수 있어요')
  return auth
}
