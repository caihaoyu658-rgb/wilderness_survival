import { readonly, ref } from 'vue'
import type { LagReport } from '../../../shared/protocol'

const WARMUP_MS = 3000
const adaptive = ref(false)
export const lowFrameRate = readonly(adaptive)
type Report = (reason: LagReport['reason'], fps: number, worstFrameMs: number) => void

// 只有降档信号需要响应式更新。普通帧只累计数字，不启动额外的绘制循环或定时器。
function createWindow(battle: boolean, report: Report) {
  return {
    battle, report, readyAt: -1, previous: -1, start: -1,
    frames: 0, worst: 0, fps: 0, lastWorst: 0,
    slowSeconds: 0, highRtt: 0, timeouts: 0,
  }
}
let current: ReturnType<typeof createWindow> | null = null

export function startLagMonitor(battle: boolean, report: Report) {
  current = createWindow(battle, report)
  adaptive.value = false
}

export function stopLagMonitor() {
  current = null
  adaptive.value = false
}

// 换关和切回前台需要重新预热，但保留本局已经生效的降档。
export function resetLagWindow() {
  if (current) current = createWindow(current.battle, current.report)
}

export function clearLowFrameRate() {
  adaptive.value = false
  resetLagWindow()
}

export function recordLagFrame(now: number) {
  const m = current
  if (!m?.battle || document.hidden || !Number.isFinite(now)) return
  // 从首帧开始预热，避免把进房后等待地图和素材的时间算成卡顿。
  if (m.readyAt < 0 || now < m.previous) m.readyAt = now + WARMUP_MS
  if (m.previous < m.readyAt) {
    m.previous = m.start = now
    return
  }
  const gap = now - m.previous
  m.previous = now
  m.worst = Math.max(m.worst, gap)
  ++m.frames
  const elapsed = now - m.start
  if (elapsed >= 1000) {
    m.fps = Math.round(m.frames * 1000 / elapsed)
    m.lastWorst = m.worst
    m.slowSeconds = m.fps < 25 ? m.slowSeconds + 1 : 0
    m.start = now
    m.frames = m.worst = 0
    if (m.slowSeconds >= 3) {
      adaptive.value = true
      m.report('fps', m.fps, m.lastWorst)
      return
    }
  }
  if (gap >= 500) m.report('stall', m.fps, Math.max(m.worst, m.lastWorst))
}

export function recordLagLatency(rttMs: number | null) {
  const m = current
  if (!m || (m.battle && (m.readyAt < 0 || m.previous < m.readyAt))) return
  m.highRtt = rttMs !== null && rttMs >= 120 ? m.highRtt + 1 : 0
  m.timeouts = rttMs === null ? m.timeouts + 1 : 0
  if (m.highRtt >= 3 || m.timeouts >= 2) {
    m.report(m.timeouts ? 'timeout' : 'latency', m.fps, Math.max(m.worst, m.lastWorst))
  }
}
