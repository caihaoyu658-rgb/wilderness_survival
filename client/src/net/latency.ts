import { reactive, readonly } from 'vue'
import type { ClientMessage, LagReport, ServerMessage } from '../../../shared/protocol'
import { feedback } from '../game/feedback'
import { lowFrameRate, recordLagLatency, resetLagWindow, startLagMonitor, stopLagMonitor } from './lagMonitor'

const INTERVAL_MS = 2500
const HISTORY_SIZE = 20
const REPORT_INTERVAL_MS = 30_000
const MAX_PENDING_BYTES = 32 * 1024
type Reply = Extract<ServerMessage, { type: 'latencyReply' }>

interface LatencyState {
  status: 'idle' | 'measuring' | 'ok' | 'timeout'
  latest: (Omit<Reply, 'type' | 'seq'> & { rttMs: number; networkMs: number }) | null
  samples: number
  timeouts: number
  medianMs: number | null
  maxMs: number | null
}

const empty: LatencyState = {
  status: 'idle', latest: null, samples: 0, timeouts: 0, medianMs: null, maxMs: null,
}
const state = reactive({ ...empty })
export const latency = readonly(state)

// 只采样当前页面已经认证的那一条连接，切换房间时旧连接可能稍后才关闭。
let active: WebSocket | null = null
let timer: number | undefined
let seq = 0
let sentAt: number | null = null
let lastProbeAt = -Infinity
const recent: (number | null)[] = []
// 同一页面内切换房间或断线重连也共享冷却时间，异常时不积压、不补发。
let nextReportAt = 0

function duration(ms = 0) {
  return Number.isFinite(ms) ? Math.min(60_000, Math.max(0, Math.round(ms * 100) / 100)) : 0
}

function reportLag(reason: LagReport['reason'], fps: number, worstFrameMs: number) {
  if (!feedback.lagReports || document.hidden || !active || active.readyState !== WebSocket.OPEN
      || active.bufferedAmount > MAX_PENDING_BYTES || performance.now() < nextReportAt) return
  nextReportAt = performance.now() + REPORT_INTERVAL_MS
  const sample = state.latest
  const message: LagReport = {
    type: 'lagReport', reason, fps: Math.min(1000, fps), worstFrameMs: duration(worstFrameMs),
    frameCap: feedback.frameCap, quality: feedback.quality, reduced: feedback.reduced,
    adaptive: lowFrameRate.value, rttMs: duration(sample?.rttMs), serverMs: duration(sample?.serverMs),
    tickMaxMs: duration(sample?.tickMaxMs), timeouts: state.timeouts,
  }
  try { active.send(JSON.stringify(message)) } catch { /* 连接关闭时丢弃，不能中断游戏绘制。 */ }
}

function record(sample: LatencyState['latest']) {
  state.latest = sample
  state.status = sample ? 'ok' : 'timeout'
  recent.push(sample?.rttMs ?? null)
  if (recent.length > HISTORY_SIZE) recent.shift()
  const times = recent.filter((t): t is number => t !== null).sort((a, b) => a - b)
  const count = times.length
  state.samples = count
  state.timeouts = recent.length - count
  state.maxMs = times[count - 1] ?? null
  state.medianMs = count ? (times[(count - 1) >> 1]! + times[count >> 1]!) / 2 : null
  recordLagLatency(sample?.rttMs ?? null)
}

function probe() {
  if (!active || active.readyState !== WebSocket.OPEN || document.hidden) return
  // 每轮最多等一次回复。下一轮开始后，迟到的消息不能影响新样本。
  if (sentAt !== null) record(null)
  sentAt = null
  if (active.bufferedAmount <= MAX_PENDING_BYTES) {
    const msg: ClientMessage = { type: 'latencyProbe', seq: ++seq }
    lastProbeAt = sentAt = performance.now()
    try { active.send(JSON.stringify(msg)) } catch { sentAt = null }
  }
  timer = window.setTimeout(probe, INTERVAL_MS)
}

export function receiveLatency(socket: WebSocket, msg: Reply) {
  if (active !== socket || sentAt === null || msg.seq !== seq || document.hidden) return
  const rttMs = performance.now() - sentAt
  const { serverMs, queueMs, processingMs, tickMaxMs } = msg
  if (![serverMs, queueMs, processingMs, tickMaxMs].every(t => Number.isFinite(t) && t >= 0)) return
  sentAt = null
  // 剩余时间还包含代理、浏览器调度等，不能当作纯网络传输耗时。
  const networkMs = Math.max(0, rttMs - serverMs)
  record(rttMs >= INTERVAL_MS ? null : { rttMs, serverMs, queueMs, processingMs, networkMs, tickMaxMs })
}

function onVisibilityChange() {
  resetLagWindow()
  window.clearTimeout(timer)
  sentAt = null
  state.latest = null
  state.status = 'measuring'
  if (!document.hidden) {
    // 快速切回前台时留出余量，避免触发同一连接的 500 毫秒限频。
    const wait = lastProbeAt + 750 - performance.now()
    if (wait > 0) timer = window.setTimeout(probe, wait)
    else probe()
  }
}

export function resetLagScene(socket: WebSocket) {
  if (socket === active) resetLagWindow()
}

export function startLatency(socket: WebSocket, scene: 'lobby' | 'battle' = 'lobby') {
  if (socket === active || socket.readyState !== WebSocket.OPEN) return
  if (active) stopLatency(active)
  active = socket
  startLagMonitor(scene === 'battle', reportLag)
  document.addEventListener('visibilitychange', onVisibilityChange)
  onVisibilityChange()
}

export function stopLatency(socket: WebSocket) {
  if (active !== socket) return
  active = null
  stopLagMonitor()
  document.removeEventListener('visibilitychange', onVisibilityChange)
  window.clearTimeout(timer)
  sentAt = null
  lastProbeAt = -Infinity
  recent.length = 0
  Object.assign(state, empty)
}
