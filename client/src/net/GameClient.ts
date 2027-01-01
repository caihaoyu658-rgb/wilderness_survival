import type {
  AccountState,
  ClientMessage,
  GameMode,
  GoalResult,
  Role,
  RoomInfo,
  ServerMessage,
  TeamChoice,
  TeamRoomInfo,
  WaitingRoom,
  WelcomeMessage,
} from '../../../shared/protocol'

import { reactive } from 'vue'
import { SceneInbox } from './SceneInbox'
import { receiveLatency, resetLagScene, startLatency, stopLatency } from './latency'
import { ROLE_STATS } from '../../../shared/rules'

// 大厅使用响应式视图，场景直接读取同一组底层数值。
export const liveRoles = reactive(ROLE_STATS)
function parseMessage(data: string): ServerMessage {
  const msg = JSON.parse(data) as ServerMessage
  if (msg.type === 'balance') {
    for (const { id, ...stats } of msg.roles) Object.assign(liveRoles[id], stats)
  }
  return msg
}

type MessageHandler = (msg: ServerMessage) => void

export interface JoinOptions {
  /** 登录时拿到的令牌，服务端用它确认是哪个账号（名字也取自账号） */
  token: string
  mode: GameMode
  role: Role
  /** 团队对战：选择的队伍 */
  team?: TeamChoice
  /** 闯关模式：要进入的房间 id（已经开始的），不填表示新建一个房间直接开始 */
  party?: string
  /** 只尝试恢复原房间里的本账号，禁止自动创建或加入其他局。 */
  resume?: boolean
  resumeKey?: string
  actionEpoch?: boolean
}

/** 大厅显示的实时信息 */
export interface LobbyInfo {
  team: TeamRoomInfo
  rooms: RoomInfo[]
  supportsSiege: boolean
  supportsSiegeBots: boolean
  supportsSiegeV2: boolean
  supportsSiegeV3: boolean
  supportsSiegeV4: boolean
  supportsExpedition: boolean
  supportsDuo: boolean
}

/** 服务端拒绝加入（如未解锁英雄），message 为可直接展示给玩家的原因 */
export class JoinRejectedError extends Error {}

/** 默认连接同源的 /ws，开发环境由 Vite 代理到服务端 */
export function serverUrl(): string {
  const protocol = location.protocol === 'https:' ? 'wss' : 'ws'
  return `${protocol}://${location.host}/ws`
}

/**
 * WebSocket 连接封装。
 * 收到 welcome 之前的消息不会分发；之后在设置 handler 前到达的消息会先缓存，
 * 避免 Phaser 场景尚未创建时丢失 playerJoined 等消息。
 */
export class GameClient {
  onClose: ((code: number) => void) | null = null

  private inbox = new SceneInbox<ServerMessage>()
  private closedByUser = false

  private constructor(private ws: WebSocket) {}

  static connect(join: JoinOptions, url = serverUrl(), signal?: AbortSignal): Promise<{ client: GameClient; welcome: WelcomeMessage }> {
    return new Promise((resolve, reject) => {
      if (signal?.aborted) return reject(signal.reason)
      const ws = new WebSocket(url)
      const client = new GameClient(ws)
      let settled = false
      const abort = () => fail(new Error('连接已取消'))
      const timer = setTimeout(() => fail(new Error('连接超时')), join.resume ? 4000 : 9000)
      signal?.addEventListener('abort', abort, { once: true })
      function finish() {
        settled = true
        clearTimeout(timer)
        signal?.removeEventListener('abort', abort)
      }
      function fail(error: Error) {
        if (settled) return
        finish()
        client.close()
        reject(error)
      }

      ws.onopen = () => client.send({ type: 'join', ...join })

      ws.onmessage = (ev) => {
        const msg = parseMessage(ev.data as string)
        if (msg.type === 'latencyReply') return receiveLatency(ws, msg)
        if (settled) {
          if (ws.readyState === WebSocket.OPEN && !client.inbox.push(msg, (ev.data as string).length)) {
            ws.close(4002, 'scene backlog')
          }
        } else if (msg.type === 'welcome') {
          finish()
          startLatency(ws, 'battle')
          resolve({ client, welcome: msg })
        } else if (msg.type === 'joinFailed') {
          fail(new JoinRejectedError(msg.reason))
        }
      }

      ws.onclose = (event) => {
        stopLatency(ws)
        if (!settled) fail(new Error('无法连接服务器'))
        else if (!client.closedByUser) client.onClose?.(event.code)
      }
    })
  }

  setHandler(handler: MessageHandler | null) {
    resetLagScene(this.ws)
    this.inbox.setHandler(handler)
  }

  send(msg: ClientMessage) {
    if (this.ws.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(msg))
  }

  close() {
    this.closedByUser = true
    this.onClose = null
    this.inbox.close()
    stopLatency(this.ws)
    this.ws.close()
  }
}

export type LobbyStatus = 'connecting' | 'online' | 'offline'

const LOBBY_RETRY_MS = 3000

export interface LobbyHandlers {
  onLobby: (info: LobbyInfo) => void
  onStatus: (status: LobbyStatus) => void
  /** 账号的货币、背包、出战栏（认证成功后、购买或换装后） */
  onAccount: (account: AccountState) => void
  /** 令牌无效（比如服务端的账号存档被删了），需要重新登录 */
  onAuthFailed: (reason: string) => void
  /** 购买、设置出战栏的结果 */
  onShopResult: (ok: boolean, reason?: string) => void
  onGoalResult: (result: GoalResult) => void
  /** 自己所在的等待中房间有变化；null 表示不在房间里了（断线、被请出） */
  onRoom: (room: WaitingRoom | null) => void
  /** 房间开始了，该进入游戏了 */
  onRoomStarted: (id: string) => void
  /** 房间操作失败、被请出房间等，reason 可以直接展示给玩家 */
  onRoomError: (reason: string) => void
}

export interface LobbyConnection {
  /** 发送房间操作；没连上时直接丢弃 */
  send: (msg: ClientMessage) => void
  close: () => void
}

/**
 * 大厅的连接：不加入游戏，服务端持续推送团队对战的人数比分和闯关房间列表；
 * 连上后先用令牌认证账号，之后在商店购买、设置出战栏、创建和加入闯关房间都走这个连接。
 * 断线后自动重连（等待中的房间会因为断线而退出）。
 */
export function connectLobby(token: string, handlers: LobbyHandlers, url = serverUrl()): LobbyConnection {
  let ws: WebSocket | null = null
  let retryTimer: ReturnType<typeof setTimeout> | undefined
  let stopped = false

  const open = () => {
    handlers.onStatus('connecting')
    ws = new WebSocket(url)
    const socket = ws
    ws.onopen = () => socket.send(JSON.stringify({ type: 'auth', token, supportsZodiac: true, supportsDuo: true }))
    ws.onmessage = (ev) => {
      if (stopped || ws !== socket) return
      const msg = parseMessage(ev.data as string)
      switch (msg.type) {
        case 'latencyReply':
          receiveLatency(socket, msg)
          break
        case 'authResult':
          if (msg.ok) startLatency(socket)
          else handlers.onAuthFailed(msg.reason ?? '登录已失效')
          break
        case 'account':
          handlers.onAccount(msg.account)
          break
        case 'shopResult':
          handlers.onShopResult(msg.ok, msg.reason)
          break
        case 'goalResult':
          handlers.onGoalResult(msg)
          break
        case 'lobby':
          handlers.onStatus('online')
          handlers.onLobby({
            team: msg.team,
            rooms: msg.rooms,
            supportsSiege: !!msg.supportsSiege,
            supportsSiegeBots: !!msg.supportsSiegeBots,
            supportsSiegeV2: !!msg.supportsSiegeV2,
            supportsSiegeV3: !!msg.supportsSiegeV3,
            supportsSiegeV4: !!msg.supportsSiegeV4,
            supportsExpedition: !!msg.supportsExpedition,
            supportsDuo: !!msg.supportsDuo,
          })
          break
        case 'room':
          handlers.onRoom(msg.room)
          break
        case 'roomStarted':
          handlers.onRoomStarted(msg.id)
          break
        case 'roomError':
          handlers.onRoomError(msg.reason)
          break
        case 'roomClosed':
          handlers.onRoom(null)
          handlers.onRoomError(msg.reason)
          break
      }
    }
    ws.onclose = () => {
      stopLatency(socket)
      if (stopped) return
      handlers.onStatus('offline')
      handlers.onRoom(null)
      retryTimer = setTimeout(open, LOBBY_RETRY_MS)
    }
  }
  open()

  return {
    send: (msg) => {
      if (ws?.readyState === WebSocket.OPEN) ws.send(JSON.stringify(msg))
    },
    close: () => {
      stopped = true
      clearTimeout(retryTimer)
      if (ws) stopLatency(ws)
      ws?.close()
    },
  }
}
