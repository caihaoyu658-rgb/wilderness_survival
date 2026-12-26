// Node 22+，仓库根目录运行 node scripts/test-session.mjs。使用正式版服务端、独立临时库。
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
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
const dir = mkdtempSync(join(tmpdir(), 'ws-session-'))
const sockets = []
let server

async function connect(username) {
  const ws = new WebSocket('ws://127.0.0.1:' + port + '/ws')
  sockets.push(ws)
  const queue = []
  ws.onmessage = e => queue.push(JSON.parse(e.data))
  ws.onclose = e => queue.push({ type: 'closed', code: e.code })
  await once(ws, 'open', { signal: AbortSignal.timeout(5000) })
  const p = {
    queue, username, send: (type, fields) => ws.send(JSON.stringify({ type, ...fields })),
    close: () => ws.close(),
    async take(type, check = () => true) {
      const until = Date.now() + 6000
      while (Date.now() < until) {
        const i = queue.findIndex(m => m.type === type && check(m))
        if (i >= 0) return queue.splice(i, 1)[0]
        await delay(10)
      }
      throw Error('等待 ' + type + ' 超时，收到 ' + [...new Set(queue.map(m => m.type))].join(','))
    },
  }
  if (username) {
    p.send('register', { username, password: 'test-only' })
    const result = await p.take('authResult')
    assert.ok(result.ok && result.token, result.reason)
    p.token = result.token
  }
  return p
}

try {
  const config = JSON.parse(readFileSync('shared/game-config.json', 'utf8'))
  config.rewards.startingDiamonds = 100
  Object.assign(config.roles.shooter, { maxHp: 1000, bulletSpeed: 50 })
  config.skills.shield.duration = 12000
  const file = join(dir, 'config.json')
  writeFileSync(file, JSON.stringify(config), 'utf8')
  server = spawn(exe, ['--config', file, '--data', join(dir, 'session.sqlite3')], {
    cwd: dir, windowsHide: true, stdio: ['ignore', 'pipe', 'inherit'],
    env: { ...process.env, PORT: String(port), EDITOR_PORT: '0', WS_LOOPBACK_ONLY: '1' },
  })
  await serverReady(server, port)
  const [host, guest, a, b, spare] = await Promise.all(['sHost', 'sGuest', 'sA', 'sB', 'sExtra'].map(connect))
  guest.send('buy', { kind: 'skill', id: 'shield' })
  assert.ok((await guest.take('shopResult')).ok)
  guest.send('setLoadout', { skills: ['shield', 'dash'] })
  assert.ok((await guest.take('shopResult')).ok)
  const base = { mode: 'campaign', role: 'shooter', actionEpoch: true }
  host.send('join', { ...base, token: host.token })
  const party = (await host.take('welcome')).campaign.partyId
  const enter = (p, options) => p.send('join', { ...base, party, token: p.token, ...options })
  for (const p of [a, b, guest]) {
    enter(p)
    p.welcome = await p.take('welcome')
    const { player } = await host.take('playerJoined', m => m.player.id === p.welcome.selfId)
    assert.equal(player.resumeKey, undefined)
  }
  const { selfId, epoch, resumeKey } = guest.welcome
  assert.ok(resumeKey && Number.isInteger(epoch))
  const next = await connect()
  const resume = { token: guest.token, resume: true, resumeKey }
  enter(next, { ...resume, resumeKey: 'not-the-issued-key' })
  assert.match((await next.take('joinFailed')).reason, /已在本局/)

  // 同一槽按序发送，第一条实际释放的方向必须来自合法消息，避免靠 sleep 推断拒绝。
  async function cast(p, slot, skill) {
    p.send('skill', { slot, epoch: epoch - 1, dirX: -1, dirY: 0 })
    p.send('skill', { slot, dirX: 0, dirY: -1 })
    p.send('skill', { slot, epoch, dirX: 1, dirY: 0 })
    const used = await host.take('skillUsed', m => m.id === selfId)
    assert.deepEqual([used.skill, used.dirX, used.dirY], [skill, 1, 0])
  }
  await cast(guest, 0, 'shield')
  guest.send('attack', { epoch, dirX: 1, dirY: 0 })
  const { bullet } = await host.take('bulletFired', m => m.bullet.ownerId === selfId)
  enter(next, resume)
  const live = await next.take('welcome')
  assert.equal((await guest.take('closed')).code, 4001)
  assert.equal(live.selfId, selfId)
  assert.equal(live.epoch, epoch)
  assert.ok(live.bullets.some(x => x.id === bullet.id && x.ownerId === selfId && x.vx === bullet.vx))
  assert.ok(live.players.find(x => x.id === selfId).shieldMs > 0)
  assert.ok(live.loadout.skills[0].remainingMs > 0)
  await cast(next, 1, 'dash')
  assert.ok(!host.queue.some(m => m.type === 'playerLeft' || m.type === 'playerJoined'))

  const lobby = check => spare.take('lobby', m => m.rooms.some(r => r.id === party && check(r)))
  next.close()
  await host.take('playerLeft', m => m.id === selfId)
  await lobby(r => r.reserved.includes(guest.username) && r.members.length + 1 === r.maxPlayers)
  enter(spare)
  assert.match((await spare.take('joinFailed')).reason, /房间已满/)
  const back = await connect()
  enter(back, resume)
  const restored = await back.take('welcome')
  assert.equal(restored.selfId, selfId, '续接后飞行中的弹体仍归原玩家所有')
  assert.equal(restored.resumeKey, resumeKey, '重连欢迎包丢失后仍能使用原凭据')
  assert.ok(restored.players.find(x => x.id === restored.selfId).shieldMs > 0)
  assert.ok(restored.loadout.skills.every(s => s.remainingMs > 0))
  await host.take('playerJoined', m => m.player.id === restored.selfId)
  back.send('leaveMatch')
  await host.take('playerLeft', m => m.id === restored.selfId)
  assert.equal((await back.take('closed')).code, 1000)
  enter(spare)
  const final = await spare.take('welcome')
  assert.deepEqual(final.players.map(x => x.name).sort(), [host, a, b, spare].map(x => x.username).sort())
  console.log('闯关：半开续接、弹体与增益、关卡动作校验、断线留位、回房和主动放位通过')
} finally {
  for (const ws of sockets) ws.close()
  if (server?.pid && server.exitCode === null && server.signalCode === null && server.kill()) await once(server, 'exit')
  rmSync(dir, { recursive: true, force: true, maxRetries: 3 })
}
