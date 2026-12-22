/**
 * 登录服务：连接服务端注册或登录，拿到令牌后把会话写进 sessionStorage。
 * 之后的连接（大厅、游戏）都带着这个令牌，服务端据此知道是哪个账号。
 * 令牌由服务端保存，服务端重启后仍然有效；密码只在注册、登录时发送一次。
 */
import type { ServerMessage } from '../../../shared/protocol'
import { serverUrl } from '@/net/GameClient'

export interface User {
  username: string
  token: string
}

const STORAGE_KEY = 'ws_session'
/** 等服务端回复最多等多久（毫秒） */
const AUTH_TIMEOUT_MS = 8000

export function getCurrentUser(): User | null {
  try {
    const raw = sessionStorage.getItem(STORAGE_KEY)
    return raw ? (JSON.parse(raw) as User) : null
  } catch {
    return null
  }
}

export function isLoggedIn(): boolean {
  return getCurrentUser() !== null
}

export function login(username: string, password: string): Promise<User> {
  return authRequest('login', username, password)
}

export function register(username: string, password: string): Promise<User> {
  return authRequest('register', username, password)
}

export function logout(): void {
  sessionStorage.removeItem(STORAGE_KEY)
}

/** 开一个临时连接发送注册 / 登录，等到 authResult 就关掉 */
function authRequest(type: 'login' | 'register', username: string, password: string): Promise<User> {
  const name = username.trim()
  if (!name || !password) return Promise.reject(new Error('请输入账号和密码'))

  return new Promise((resolve, reject) => {
    const ws = new WebSocket(serverUrl())
    let settled = false
    const finish = (fn: () => void) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      ws.close()
      fn()
    }
    const timer = setTimeout(() => finish(() => reject(new Error('服务器没有响应，请稍后再试'))), AUTH_TIMEOUT_MS)

    ws.onopen = () => ws.send(JSON.stringify({ type, username: name, password }))
    ws.onmessage = (ev) => {
      const msg = JSON.parse(ev.data as string) as ServerMessage
      if (msg.type !== 'authResult') return
      finish(() => {
        if (!msg.ok || !msg.token || !msg.username) {
          reject(new Error(msg.reason ?? '登录失败'))
          return
        }
        const user: User = { username: msg.username, token: msg.token }
        sessionStorage.setItem(STORAGE_KEY, JSON.stringify(user))
        resolve(user)
      })
    }
    ws.onclose = () => finish(() => reject(new Error('无法连接服务器，请确认服务端已启动')))
  })
}
