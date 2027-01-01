// Node 22+，从仓库根目录运行 node scripts/test-lag-server.mjs。仅启动回环测试服，使用临时数据库。
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtempSync, rmSync } from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { serverReady } from './test-server-ready.mjs'

const exe = resolve(process.env.RUNTIME_TEST_EXE ?? ('server/build/wilderness-server' + (process.platform === 'win32' ? '.exe' : '')))
const probe = createServer().listen(0, '127.0.0.1')
await once(probe, 'listening')
const { port } = probe.address()
await new Promise(done => probe.close(done))
const dir = mkdtempSync(join(tmpdir(), 'ws-lag-'))
const sockets = []
const sample = {
  reason: 'fps', fps: 16, worstFrameMs: 128, frameCap: 60, quality: 'hd',
  reduced: false, adaptive: true, rttMs: 125, serverMs: 0.125, tickMaxMs: 4.5, timeouts: 0,
}

async function connect() {
  const ws = new WebSocket('ws://127.0.0.1:' + port + '/ws')
  sockets.push(ws)
  const inbox = []
  ws.onmessage = e => inbox.push(JSON.parse(e.data))
  await once(ws, 'open', { signal: AbortSignal.timeout(5000) })
  function send(type, fields) { ws.send(JSON.stringify({ type, ...fields })) }
  async function request(type, fields, expected) {
    send(type, fields)
    const until = Date.now() + 5000
    while (Date.now() < until) {
      const i = inbox.findIndex(m => m.type === expected)
      if (i >= 0) return inbox.splice(i, 1)[0]
      await delay(10)
    }
    throw Error('等待 ' + expected + ' 超时，收到 ' + [...new Set(inbox.map(m => m.type))].join(','))
  }
  return {
    request,
    report: fields => send('lagReport', { ...sample, ...fields }),
    // 探测回包确认同一连接之前的消息已处理，无需假定服务器耗时。
    flush: () => request('latencyProbe', { seq: 1 }, 'latencyReply'),
    async register(username) {
      const result = await request('register', { username, password: 'test-only' }, 'authResult')
      assert.ok(result.ok && result.token, result.reason)
      return result.token
    },
  }
}

let output = ''
const server = spawn(exe, ['--config', resolve('shared/game-config.json'), '--data', join(dir, 'lag.sqlite3')], {
  cwd: dir, windowsHide: true, stdio: ['ignore', 'pipe', 'inherit'],
  env: { ...process.env, PORT: String(port), EDITOR_PORT: '0', WS_LOOPBACK_ONLY: '1' },
})
server.stdout.setEncoding('utf8').on('data', chunk => { output += chunk })
const expected = []
try {
  await serverReady(server, port)
  const lobby = await connect()
  lobby.report({ username: 'fake', reason: 'timeout' })
  const token = await lobby.register('lagLobby')
  for (const invalid of [
    { reason: 'fps\n[lag] fake' }, { quality: 'bad' }, { reduced: 'false' }, { adaptive: 1 },
    { fps: -1 }, { fps: 1001 }, { fps: '16' }, { frameCap: 90 }, { worstFrameMs: 60001 },
    { rttMs: undefined }, { serverMs: null }, { tickMaxMs: -1 }, { timeouts: 1.5 },
    { timeouts: 21 }, { extra: 'x'.repeat(1024) },
  ]) lobby.report({ worstFrameMs: 999, ...invalid })
  lobby.report({ username: 'fake', mode: 'team', partyId: 'fake', level: 999, token, extra: '\n[lag] fake' })
  lobby.report({ reason: 'stall' })
  await lobby.flush()
  expected.push({ username: 'lagLobby', mode: 'lobby', ...sample })

  const reconnect = await connect()
  assert.ok((await reconnect.request('auth', { token }, 'authResult')).ok)
  reconnect.report({ reason: 'timeout' })
  await reconnect.flush()

  const player = await connect()
  const gameToken = await player.register('lagGame')
  const welcome = await player.request('join', { mode: 'campaign', token: gameToken, role: 'shooter' }, 'welcome')
  player.report({ reason: 'stall', mode: 'fake', level: 88, partyId: 'wrong' })
  await player.flush()
  expected.push({ username: 'lagGame', mode: 'campaign', partyId: welcome.campaign.partyId,
    level: 1, expedition: false, ...sample, reason: 'stall' })

  const host = await connect()
  const siegeToken = await host.register('lagSiege')
  const { room } = await host.request('createRoom', {
    role: 'shooter', siegeSize: 2, siegeMap: 2, attacker: true, botAttacker: false, botDefenders: 1,
  }, 'room')
  await host.request('startRoom', {}, 'roomStarted')
  const siege = await connect()
  await siege.request('join', { mode: 'siege', party: room.id, token: siegeToken, role: 'shooter' }, 'siegeInit')
  const timeout = { reason: 'timeout', fps: 0, worstFrameMs: 0, frameCap: 0, rttMs: 0, serverMs: 0, tickMaxMs: 0, timeouts: 2 }
  siege.report(timeout)
  await siege.flush()
  expected.push({ username: 'lagSiege', mode: 'siege', partyId: room.id, siegeMap: 2, ...sample, ...timeout })
} finally {
  for (const ws of sockets) ws.close()
  if (server.pid && server.exitCode === null && server.signalCode === null) {
    const closed = once(server, 'close', { signal: AbortSignal.timeout(5000) })
    server.kill()
    await closed
  }
  rmSync(dir, { recursive: true, force: true })
}

const reports = output.split(/\r?\n/).filter(line => line.includes('[lag] '))
  .map(line => JSON.parse(line.slice(line.indexOf('[lag] ') + 6)))
assert.deepEqual(reports, expected)
console.log('卡顿日志验证通过，已检查认证、字段白名单、畸形数据、同账号跨连接限频、大厅、闯关及攻防。')
