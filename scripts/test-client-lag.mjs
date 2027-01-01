// node scripts/test-client-lag.mjs。使用客户端已有的依赖，在内存中运行真实采样代码，不连接服务器。
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { runInNewContext } from 'node:vm'

const require = createRequire(new URL('../client/package.json', import.meta.url))
const { buildSync } = require('esbuild')
const source = buildSync({
  stdin: {
    contents: "export * from './net/GameClient'; export * from './net/latency'; export * from './net/lagMonitor'; export * from './game/feedback'",
    resolveDir: fileURLToPath(new URL('../client/src/', import.meta.url)),
  },
  bundle: true, write: false, platform: 'node', format: 'cjs', external: ['vue'],
}).outputFiles[0].text

function setup(prefs = {}) {
  let now = 0, timer, visibility
  const module = {}
  const document = {
    hidden: false,
    addEventListener(_, fn) { visibility = fn },
    removeEventListener(_, fn) { if (visibility === fn) visibility = null },
  }
  const reports = []
  const socket = {
    readyState: 1, bufferedAmount: 0,
    close() { this.readyState = 3 },
    receive(message) { this.onmessage({ data: JSON.stringify(message) }) },
    send(data) {
      const msg = JSON.parse(data)
      if (msg.type === 'lagReport') reports.push(msg)
      if (msg.type === 'latencyProbe') this.seq = msg.seq
    },
  }
  runInNewContext(source, {
    module, require, document, performance: { now: () => now }, setTimeout, clearTimeout,
    WebSocket: Object.assign(function () { return socket }, { OPEN: 1 }),
    localStorage: { getItem: () => JSON.stringify(prefs), setItem: (_, data) => Object.assign(prefs, JSON.parse(data)) },
    window: {
      matchMedia: () => ({ matches: false }),
      setTimeout(fn, delay) { timer = { fn, due: now + delay }; return 1 },
      clearTimeout() { timer = null },
    },
  })
  const app = module.exports
  return {
    ...app, socket, reports,
    frames(n, dt) { for (let i = 0; i < n; i++) app.sampleFrame(now += dt) },
    hide(hidden) { document.hidden = hidden; visibility() },
    nextProbe() { now = Math.max(now, timer.due); timer.fn() },
    reply(ms, seq = socket.seq) {
      now += ms
      app.receiveLatency(socket, { type: 'latencyReply', seq, serverMs: 2, queueMs: 1, processingMs: 1, tickMaxMs: 7 })
    },
  }
}

{
  const a = setup()
  const lobby = a.connectLobby('test', { onStatus() {} }, 'ws://test.invalid')
  a.socket.onopen()
  assert.equal(a.socket.seq, undefined, '认证前不探测')
  a.socket.receive({ type: 'authResult', ok: true })
  assert.equal(a.socket.seq, 1)
  a.frames(160, 50)
  assert.equal(a.reports.length, 0, '大厅不触发低帧日志')
  lobby.close()
  assert.equal(a.latency.status, 'idle')

  const b = setup()
  const joined = b.GameClient.connect({ token: 'test', mode: 'campaign', role: 'shooter' }, 'ws://test.invalid')
  b.socket.onopen()
  b.frames(160, 50)
  assert.equal(b.reports.length, 0, '收到 welcome 前不采样')
  b.socket.receive({ type: 'welcome' })
  const { client } = await joined
  client.setHandler(() => {})
  b.frames(120, 50)
  client.setHandler(null)
  client.setHandler(() => {})
  b.frames(120, 50)
  assert.equal(b.reports.length, 0, '换关时重新预热')
  b.frames(1, 50)
  assert.equal(b.reports[0].reason, 'fps')
  client.close()
  assert.equal(b.lowFrameRate.value, false)
  assert.equal(b.latency.status, 'idle')
}

{
  const a = setup()
  a.frames(180, 50) // 单机画面
  assert.equal(a.lowFrameRate.value, false)
  a.startLatency(a.socket, 'battle')
  a.reply(85)
  a.frames(120, 50) // 预热 3 秒 + 不足 3 个低帧窗口
  assert.equal(a.reports.length, 0)
  a.frames(1, 50)
  assert.equal(a.feedback.fps, false)
  assert.equal(a.lightEffects(), true)
  assert.deepEqual(a.reports, [{
    type: 'lagReport', reason: 'fps', fps: 20, worstFrameMs: 50, frameCap: 60, quality: 'hd',
    reduced: false, adaptive: true, rttMs: 85, serverMs: 2, tickMaxMs: 7, timeouts: 0,
  }])
  a.resetLagScene(a.socket)
  assert.equal(a.lowFrameRate.value, true)
  a.frames(599, 50)
  assert.equal(a.reports.length, 1)
  a.frames(2, 50)
  assert.equal(a.reports.length, 2)
  a.clearLowFrameRate()
  assert.equal(a.lightEffects(), false)
  a.frames(121, 50)
  a.stopLatency(a.socket)
  assert.equal(a.lowFrameRate.value, false)
  a.frames(1000, 50)
  assert.equal(a.reports.length, 2)
}

{
  const a = setup({ frameCap: 30 })
  a.startLatency(a.socket, 'battle')
  for (let i = 0; i < 4; ++i) { a.reply(180); a.nextProbe() } // 地图仍在加载
  a.frames(230, 34)
  a.hide(true)
  a.frames(1, 9000)
  a.hide(false)
  a.frames(2, 600)
  a.frames(220, 34)
  a.resetLagScene(a.socket)
  a.frames(1, 3500)
  a.frames(220, 34)
  assert.equal(a.reports.length, 0, '预热、切后台、换关和正常限帧不应触发')
  a.frames(1, 550)
  assert.equal(a.reports[0].reason, 'stall')
  assert.equal(a.reports[0].worstFrameMs, 550)
  assert.equal(a.lowFrameRate.value, false)
}

{
  const a = setup()
  a.startLatency(a.socket)
  a.frames(180, 50)
  assert.equal(a.lowFrameRate.value, false, '大厅不采集帧')
  a.hide(true)
  a.hide(false)
  for (const ms of [150, 130, 119, 120, 120]) { a.reply(ms); a.nextProbe() }
  a.reply(10, a.socket.seq - 1)
  assert.equal(a.reports.length, 0)
  a.reply(113)
  assert.equal(a.reports[0].reason, 'latency')
  assert.equal(a.reports[0].rttMs, 123)
  assert.equal(a.reports[0].fps, 0)
}

{
  const a = setup()
  const old = { ...a.socket }
  a.startLatency(old)
  a.startLatency(a.socket)
  a.stopLatency(old)
  a.nextProbe()
  a.reply(90, old.seq)
  assert.equal(a.reports.length, 0)
  a.nextProbe()
  assert.equal(a.reports[0].reason, 'timeout')
  assert.equal(a.reports[0].timeouts, 2)
  a.startLatency(old)
  a.nextProbe()
  a.nextProbe()
  assert.equal(a.reports.length, 1, '重连不能绕过冷却')
}

{
  const prefs = {}
  const a = setup(prefs)
  a.feedback.lagReports = false
  await require('vue').nextTick()
  const b = setup(prefs)
  b.startLatency(b.socket, 'battle')
  b.frames(150, 50)
  assert.equal(b.lowFrameRate.value, true, '关闭上报不影响本地降档')
  b.socket.bufferedAmount = 100_000
  b.feedback.lagReports = true
  b.frames(50, 50)
  assert.equal(b.reports.length, 0, '关闭上报或发送队列拥堵时不能发送')
  b.socket.bufferedAmount = 0
  let attempts = 0
  b.socket.send = () => { attempts++; throw new Error('disconnected') }
  b.frames(200, 50)
  assert.equal(attempts, 1, '发送失败不中断绘制，也不重复重试')
}

console.log('客户端卡顿采样、自动降档、延迟与超时、关闭上报、连接隔离和限频检查通过')
