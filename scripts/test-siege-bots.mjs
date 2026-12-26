// 从仓库根目录运行 node scripts/test-siege-bots.mjs（Node 22+）。只使用独立测试服和临时存档。
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'

const exe = process.env.SIEGE_TEST_EXE ?? ('server/build/wilderness-server' + (process.platform === 'win32' ? '.exe' : ''))
const config = JSON.parse(readFileSync('shared/game-config.json', 'utf8'))
// 提高水晶生命，确保观察完整的自动行动和计时结束。各房间并行进行。
Object.assign(config.siege.core, { durationMs: 10000, maxHp: 100000 })
Object.assign(config.siege.economy, { attackStart: 96, defendStart: 96, harvestMs: 900 })
const ferryTest = process.argv.includes('--ferry')
if (ferryTest) {
  config.siege.core.durationMs = 42000
  config.siege.economy.income = 40
}
const reservation = createServer()
reservation.listen(0, '127.0.0.1')
await once(reservation, 'listening')
const { port } = reservation.address()
await new Promise(resolve => reservation.close(resolve))
const dir = mkdtempSync(join(tmpdir(), 'wilderness-bots-'))
const sockets = []
let server

async function start() {
  const file = join(dir, 'config.json')
  writeFileSync(file, JSON.stringify(config))
  server = spawn(exe, ['--config', file, '--data', join(dir, 'accounts.json')], {
    env: { ...process.env, PORT: String(port), EDITOR_PORT: '0', WS_LOOPBACK_ONLY: '1' }, windowsHide: true,
  })
  let log = ''
  server.stdout.on('data', chunk => { log += chunk })
  server.stderr.on('data', chunk => { log += chunk })
  await once(server, 'spawn')
  for (let i = 0; i < 100 && server.exitCode === null; i++) {
    if (log.includes('ws://localhost:' + port + '/ws')) return
    await delay(50)
  }
  throw Error('人机测试服启动失败 ' + log)
}

async function connect(name) {
  const ws = new WebSocket('ws://127.0.0.1:' + port + '/ws')
  sockets.push(ws)
  const inbox = []
  ws.onmessage = e => inbox.push(JSON.parse(e.data))
  await once(ws, 'open', { signal: AbortSignal.timeout(3000) })
  return {
    name,
    send: (type, fields = {}) => ws.send(JSON.stringify({ type, ...fields })),
    close: () => ws.close(),
    async take(type, test = () => true, timeout = 4000) {
      const until = Date.now() + timeout
      while (Date.now() < until) {
        const index = inbox.findIndex(m => m.type === type && test(m))
        if (index >= 0) return inbox.splice(index, 1)[0]
        if (ws.readyState === WebSocket.CLOSED) break
        await delay(15)
      }
      const last = inbox.findLast(m => m.type === 'siege')
      const reasons = inbox.filter(m => m.reason).map(m => m.reason)
      throw Error(name + ' 等待 ' + type + ' 超时，阶段 ' + last?.phase + '，' + reasons.join('，'))
    },
    async reject(type, fields) {
      this.send(type, fields)
      assert.ok((await this.take('roomError')).reason, type + ' 应返回失败原因')
    },
    async room() { return (await this.take('room')).room },
  }
}

async function player(name) {
  const p = await connect(name)
  p.initialLobby = await p.take('lobby')
  assert.equal(p.initialLobby.supportsSiegeBots, true, '测试服未启用攻防人机')
  p.send('register', { username: name, password: 'test-only' })
  const auth = await p.take('authResult')
  assert.ok(auth.token, auth.reason)
  p.token = auth.token
  return p
}

const bots = (botAttacker, botDefenders) => ({ botAttacker, botDefenders })
const botNames = room => room.members.filter(m => m.bot).map(m => m.name).sort()
const heroes = state => state.units.filter(u => u.kind === 'hero')
const create = (size, map, attacker, count) => ({
  role: 'shooter', siegeSize: size, siegeMap: map, attacker, ...bots(!attacker, count),
})

async function battle(room, people, outsider) {
  const names = room.members.map(m => m.name).sort()
  const ai = botNames(room)
  assert.ok(room.siege && !room.arena)
  assert.equal(names.length, room.maxPlayers)
  assert.equal(new Set(names).size, names.length)
  assert.equal(new Set(room.members.map(m => m.id)).size, names.length)
  assert.equal(ai.length, names.length - people.length)
  assert.ok(names.includes(room.attacker))
  const { id } = room
  // 新连接的首个快照可能已包含满员房间，大厅无变化时服务端不会重复推送。
  const hasRoom = m => m.rooms.some(r => r.id === id && r.host === people[0].name &&
    r.attacker === room.attacker && r.members.length === room.maxPlayers)
  const listing = hasRoom(outsider.initialLobby) ? outsider.initialLobby : await outsider.take('lobby', hasRoom)
  const listed = listing.rooms.find(r => r.id === id)
  assert.equal(listed.botCount, ai.length)
  assert.deepEqual(listed.members.sort(), names)
  await outsider.reject('joinRoom', { room: id, role: 'tank' })

  people[0].send('startRoom')
  const clients = await Promise.all(people.map(async p => {
    await p.take('roomStarted', m => m.id === id)
    p.close()
    const game = await connect(p.name)
    game.send('join', { mode: 'siege', party: id, token: p.token, role: 'tank' })
    const init = await game.take('siegeInit')
    assert.equal(init.self, p.name)
    assert.equal(init.attacker, room.attacker)
    assert.equal(init.map, room.startLevel)
    assert.deepEqual(init.bots.slice().sort(), ai)
    game.init = init
    return game
  }))
  // 即便真人账号恰好和人机同名，仍不能在 loading 时认领人机席位。
  outsider.send('join', { mode: 'siege', party: id, token: outsider.token, role: 'tank' })
  await outsider.take('joinFailed')
  for (const client of clients) client.send('ready')
  const [game] = clients
  await game.take('siege', m => m.phase === 'countdown')
  const first = await game.take('siege', m => m.phase === 'playing', 5000)
  assert.deepEqual(heroes(first).map(u => u.name).sort(), names.filter(name => name !== room.attacker))

  // 真人全程不发送操作，战场上的出牌和采集只能来自人机。
  const guards = heroes(first).filter(u => ai.includes(u.name))
  const cards = []
  async function verifyDeployment(attacking) {
    const isCard = u => attacking ? config.siege[u.kind]?.speed > 0 : ['bolt','frost','flare'].includes(u.kind)
    const findCard = m => m.effects.find(e => e.kind === 'spawn' && m.units.some(u => u.id === e.id && isCard(u)))
    const deployed = await game.take('siege', findCard, 8500)
    const effect = findCard(deployed)
    const card = deployed.units.find(u => u.id === effect.id)
    cards.push(card.kind)
    const gate = deployed.effects.find(e => e.kind === 'gate' && e.id === card.id)
    const cost = config.siege[card.kind].cost
    assert.equal(effect.amount, gate ? Math.ceil(cost * 0.8) : cost)
    if (gate) {
      assert.ok(attacking && game.init.gates.some(p => Math.hypot(gate.x - p.x, gate.y - p.y) <= 111))
      assert.equal(gate.tx, effect.x)
      assert.equal(gate.ty, effect.y)
    }
    const distance = Math.hypot(effect.x - 800, effect.y - 500)
    if (attacking) assert.ok(distance >= game.init.banRadius - 1)
    else {
      assert.ok(distance >= 74 && distance <= game.init.buildRadius + 1)
      if (guards.length < heroes(first).length) assert.ok(deployed.defendSource >= config.siege.flare.cost)
    }
  }
  if (ai.includes(room.attacker)) {
    await verifyDeployment(true)
    await game.take('siege', m => m.effects.some(e => e.kind === 'skill' &&
      m.units.some(u => u.id === e.id && u.skillMs > 0)), 9000)
  }
  if (guards.length) {
    await verifyDeployment(false)
    await game.take('siege', m => m.effects.some(e => e.kind === 'harvest' &&
      guards.some(u => u.id === e.id)), 8500)
  }
  for (const client of clients) {
    const end = await client.take('siege', m => m.phase === 'finished', config.siege.core.durationMs + 2000)
    assert.equal(end.winner, 'defend')
    assert.equal(end.concluded, true)
    assert.equal(end.crossings.length, ferryTest ? 2 : 0)
    if (ferryTest) {
      // 真人不操作，单边人机必须实际产生护灯进度，而非直接获得脚本奖励。
      const aiAttacks = ai.includes(room.attacker)
      const active = await client.take('siege', m => m.ferry?.phase === 'crossing' &&
        (aiAttacks ? m.ferry.charge > 0 : m.ferry.charge < 0))
      assert.ok(aiAttacks ? active.ferry.charge > 0 : active.ferry.charge < 0)
    }
    client.close()
  }
  console.log('地图', room.startLevel, '·', people.length, '名真人和', ai.length, '名人机通过，自动出牌', cards.join('、'))
}

async function soloDefense() {
  const host = await player('soloGuard')
  const options = create(2, 1, false, 0)
  for (const invalid of [bots(true, -1), bots(true, 0.5), bots(true, 1), bots(1, 0), bots(true, '0'), { attacker: true }]) {
    await host.reject('createRoom', { ...options, ...invalid })
  }
  host.send('createRoom', options)
  const room = await host.room()
  assert.equal(room.startLevel, 1)
  assert.equal(room.maxPlayers, 2)
  assert.deepEqual(botNames(room), [room.attacker])
  const impostor = await player(room.attacker)
  await battle(room, [host], impostor)
}

async function dualDefense(botAlly) {
  const host = await player(botAlly ? 'withBot' : 'withFriend')
  host.send('createRoom', create(3, 2, false, Number(botAlly)))
  let room = await host.room()
  const people = [host]
  if (!botAlly) {
    const friend = await player('friend')
    friend.send('joinRoom', { room: room.id, role: 'mage' })
    room = await host.room()
    people.push(friend)
  }
  assert.ok(botNames(room).includes(room.attacker))
  await battle(room, people, await player('extra' + host.name))
}

async function soloAttack(count) {
  const host = await player('soloAttack' + count)
  host.send('createRoom', create(1 + count, 2, true, count))
  const room = await host.room()
  assert.equal(room.startLevel, 2)
  assert.equal(room.maxPlayers, 1 + count)
  assert.equal(room.attacker, host.name)
  assert.equal(botNames(room).length, count)
  await battle(room, [host], await player('extra' + count))
}

async function mixed() {
  const original = await player('firstHost')
  const next = await player('人机·射手')
  original.send('createRoom', create(3, 1, false, 0))
  const pending = await original.room()
  await original.reject('startRoom')
  next.send('joinRoom', { room: pending.id, role: 'mage' })
  const full = await next.room()
  assert.equal(full.attacker, pending.attacker)
  await next.reject('setSiegeBots', bots(false, 0))
  await original.reject('setAttacker', { id: full.selfId })
  await original.reject('setSiegeBots', bots(true, 1))
  original.send('leaveRoom')
  const inherited = await next.room()
  assert.equal(inherited.hostId, full.selfId)
  assert.equal(inherited.attacker, pending.attacker)
  assert.equal(inherited.members.length, 2)
  next.send('setSiegeBots', bots(false, 0))
  const clear = await next.room()
  assert.equal(clear.members.length, 1)
  assert.equal(clear.attacker, '')
  next.send('setAttacker', { id: clear.selfId })
  assert.equal((await next.room()).attacker, next.name)
  await next.reject('setSiegeBots', bots(true, 0))
  await next.reject('setSiegeBots', bots(false, 3))
  await next.reject('setSiegeBots', bots(false, 1.5))
  next.send('setSiegeBots', bots(false, 2))
  const filled = await next.room()
  assert.equal(botNames(filled).length, 2)
  assert.equal(new Set(filled.members.map(m => m.name)).size, 3)
  await original.reject('joinRoom', { room: pending.id, role: 'tank' })
  next.send('setSiegeBots', bots(false, 1))
  assert.equal((await next.room()).members.length, 2)
  original.send('joinRoom', { room: pending.id, role: 'tank' })
  const final = await next.room()
  assert.equal(final.attacker, next.name)
  assert.equal(final.members.find(m => m.name === original.name)?.role, 'tank')
  await battle(final, [next, original], await player('extraMixed'))
}

try {
  await start()
  if (ferryTest) await Promise.all([soloDefense(), soloAttack(1), soloAttack(2)])
  else await Promise.all([soloDefense(), soloAttack(1), soloAttack(2), mixed(), dualDefense(true), dualDefense(false)])
} finally {
  for (const ws of sockets) ws.close()
  if (server?.pid && server.exitCode === null && server.kill()) await once(server, 'exit')
  rmSync(dir, { recursive: true, force: true })
}
