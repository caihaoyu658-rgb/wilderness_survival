// Node 22+，仓库根目录运行 node scripts/test-team-shards.mjs。正式版、本机回环、独立临时库。
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { copyFileSync, mkdtempSync, rmSync } from 'node:fs'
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
const dir = mkdtempSync(join(tmpdir(), 'ws-team-shards-'))
const sockets = []
let server

async function until(label, check) {
  const end = Date.now() + 10000
  while (Date.now() < end) {
    if (check()) return
    await delay(10)
  }
  throw Error('等待超时：' + label)
}

async function connect(username) {
  const ws = new WebSocket('ws://127.0.0.1:' + port + '/ws')
  sockets.push(ws)
  const p = {
    username, close: () => ws.close(), casts: [],
    cast: (slot, dirX) => ws.send(JSON.stringify({ type: 'skill', slot, dirX, dirY: 0 })),
  }
  ws.onmessage = e => {
    const m = JSON.parse(e.data)
    if (m.type === 'lobby') p.team = m.team
    if (m.type === 'authResult') p.auth = m
    if (m.type === 'welcome' || m.type === 'joinFailed') p.result = m
    if (m.type === 'skillUsed') p.casts.push(m.dirX)
  }
  await once(ws, 'open', { signal: AbortSignal.timeout(5000) })
  if (username) {
    ws.send(JSON.stringify({ type: 'register', username, password: 'test-only' }))
    await until('注册 ' + username, () => p.auth)
    assert.ok(p.auth.ok && p.auth.token, p.auth.reason)
  }
  p.enter = async (token = p.auth.token, team) => {
    ws.send(JSON.stringify({ type: 'join', mode: 'team', role: 'shooter', token, team }))
    await until('进入团队战', () => p.result)
    assert.equal(p.result.mode, 'team', p.result.reason)
    return p.result.players
  }
  return p
}

try {
  const file = join(dir, 'config.json')
  copyFileSync('shared/game-config.json', file)
  server = spawn(exe, ['--config', file, '--data', join(dir, 'team.sqlite3')], {
    cwd: dir, windowsHide: true, stdio: ['ignore', 'pipe', 'inherit'],
    env: { ...process.env, PORT: String(port), EDITOR_PORT: '0', WS_LOOPBACK_ONLY: '1' },
  })
  await serverReady(server, port)
  // 始终留一个大厅观察者，检查广播而不是重新连接读取首包。只保留最新快照。
  const lobby = await connect()
  async function expectLobby(instances, fresh, count) {
    await until('分场数 ' + instances + '，满场 ' + fresh + '，可加入场人数 ' + count, () => {
      const t = lobby.team
      return t?.instances === instances && t.fresh === fresh && t.red + t.blue === count
    })
    assert.equal(lobby.team.limit, 48)
    assert.deepEqual(lobby.team.scores, { red: 0, blue: 0 })
  }
  await expectLobby(1, false, 0)
  const first = []
  for (let i = 0; i < 48; i += 4)
    first.push(...await Promise.all([1, 2, 3, 4].map(n => connect('shard' + (i + n)))))
  const extra = await connect('shard49')
  const rosters = await Promise.all(first.map(p => p.enter()))
  const full = rosters.find(r => r.length === 48)
  assert.deepEqual(full?.map(p => p.name).sort(), first.map(p => p.username).sort())
  assert.equal(full.filter(p => p.team === 'red').length, 24)
  await expectLobby(1, true, 0)

  const second = await extra.enter(extra.auth.token, 'red')
  assert.deepEqual(second.map(p => p.name), [extra.username])
  await expectLobby(2, false, 1)
  assert.equal(lobby.team.red, 1)
  // positions 是增量包，不能据此数全场人数。用不同方向的技能做双向有序广播检查。
  extra.cast(0, -1)
  await until('分场技能', () => extra.casts.length)
  first[0].cast(0, 1)
  await until('首场 48 人收到技能', () => first.every(p => p.casts.includes(1)))
  for (const p of first) assert.deepEqual(p.casts, [1])
  extra.cast(1, -1)
  await until('分场第二次技能', () => extra.casts.filter(x => x === -1).length === 2)
  assert.deepEqual(extra.casts, [-1, -1])
  extra.close()
  await expectLobby(1, true, 0)

  // 首场腾出一席，原第 49 人应补进首场，而不是开新场或沿用已回收的分场。
  first.pop().close()
  await expectLobby(1, false, 47)
  const back = await connect()
  const joined = await back.enter(extra.auth.token)
  assert.deepEqual(joined.map(p => p.name).sort(), [...first, extra].map(p => p.username).sort())
  await expectLobby(1, true, 0)
  for (const p of [...first, back]) p.close()
  await expectLobby(1, false, 0)
  console.log('团队战：48 人满场提示、第 49 人分场、场内同步隔离、断线回收、首场补位与保留通过')
} finally {
  for (const ws of sockets) ws.close()
  if (server?.pid && server.exitCode === null && server.signalCode === null && server.kill()) await once(server, 'exit')
  rmSync(dir, { recursive: true, force: true, maxRetries: 3 })
}
