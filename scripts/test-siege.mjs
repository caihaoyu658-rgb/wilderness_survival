// 编译服务端后在仓库根目录执行 node scripts/test-siege.mjs（Node 22+）。
// 两场比赛共用一个独立的测试进程，配置、账号及编辑器覆盖均与正式存档隔离。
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
const { core, economy, brute, bolt, ram, witch, wolf, moth, wall } = config.siege
Object.assign(core, { maxHp: 60, durationMs: 10000, regenEnabled: 1, regenDelayMs: 450, regenIntervalMs: 850, regenAmount: 4 })
Object.assign(economy, {
  attackStart: 80, defendStart: 48, dualPercent: 170, harvest: 14, harvestMs: 400,
  income: 7, incomeMs: 2000, incomeGrowth: 4, growthMs: 5000,
})
// 潮汐群岛让炮塔独自拦下重甲怪，等到收入增长再远程扣血，验证回血和限时胜利。
Object.assign(brute, { cost: 43, skillCost: 11, speed: 56, skillCooldownMs: 9000 })
Object.assign(bolt, { cost: 32, power: 50, intervalMs: 500 })
Object.assign(witch, { cost: 30, speed: 1, skillCost: 10, skillRadius: 450, skillPower: 12 })
moth.cost = 999
// 熔火裂谷用两只怪分别检查索敌和绕墙。甲虫只攻击建筑，生命足够穿过两名守护者。
Object.assign(wolf, { maxHp: 300, speed: 220, power: 5 })
Object.assign(ram, { maxHp: 500, power: 90, speed: 240, buildingsOnly: 1, sight: 130 })

const reservation = createServer()
reservation.listen(0, '127.0.0.1')
await once(reservation, 'listening')
const { port } = reservation.address()
await new Promise(resolve => reservation.close(resolve))
const dir = mkdtempSync(join(tmpdir(), 'wilderness-siege-'))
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
  throw Error('攻防测试服启动失败 ' + log)
}

async function connect() {
  const ws = new WebSocket('ws://127.0.0.1:' + port + '/ws')
  sockets.push(ws)
  const inbox = []
  ws.onmessage = e => inbox.push(JSON.parse(e.data))
  await once(ws, 'open', { signal: AbortSignal.timeout(3000) })
  return {
    send: (type, fields = {}) => ws.send(JSON.stringify({ type, ...fields })),
    close: () => ws.close(),
    async take(type, check = () => true, timeout = 5000) {
      const until = Date.now() + timeout
      while (Date.now() < until) {
        const index = inbox.findIndex(m => m.type === type && check(m))
        if (index !== -1) return inbox.splice(index, 1)[0]
        if (ws.readyState === WebSocket.CLOSED) break
        await delay(15)
      }
      const last = inbox.findLast(m => m.type === 'siege')
      const errors = inbox.filter(m => m.reason).map(m => m.reason)
      throw Error(`等待 ${type} 超时，剩余 ${last?.ms}ms，${errors.join('，')}`)
    },
    async reject(type, fields, expected) {
      this.send(type, fields)
      assert.match((await this.take('siegeError')).reason, expected)
    },
  }
}

async function player(name) {
  const lobby = await connect()
  lobby.send('register', { username: name, password: 'test-only' })
  const { token } = await lobby.take('authResult')
  assert.ok(token)
  return { name, token, lobby }
}

async function match(map, size) {
  const people = await Promise.all(Array.from({ length: size }, (_, i) => player('siege' + map + i)))
  const outsider = await player('outside' + map)
  const host = people[0].lobby
  const guest = people[1].lobby
  const attacker = people.at(-1)
  const role = 'shooter'
  host.send('createRoom', { role, siegeSize: size, siegeMap: 3 - map, attacker: size === 2 })
  const { room } = await host.take('room')
  assert.ok(room.siege && !room.arena)
  assert.equal(room.maxPlayers, size)
  assert.equal(room.attacker, size === 2 ? people[0].name : '')
  const { id } = room
  await guest.take('lobby', m => m.supportsSiege && m.rooms.some(r => r.id === id && r.siege && r.level === 3 - map))
  host.send('startRoom')
  await host.take('roomError')

  const duplicate = await connect()
  duplicate.send('auth', { token: people[0].token })
  await duplicate.take('authResult')
  duplicate.send('joinRoom', { room: id, role })
  await duplicate.take('roomError')
  for (const p of people.slice(1)) {
    p.lobby.send('joinRoom', { room: id, role })
    await p.lobby.take('room')
  }
  const full = (await host.take('room', m => m.room.members.length === size)).room
  assert.equal(full.attacker, size === 2 ? people[0].name : people[1].name)
  // 同一连接用换职业消息作同步点，确认非房主不能擅自选图或换位。
  guest.send('setRoomLevel', { level: map })
  guest.send('setAttacker', { id: full.members.at(-1).id })
  guest.send('updateMember', { role: 'tank' })
  const locked = (await host.take('room', m => m.room.members[1]?.role === 'tank')).room
  assert.equal(locked.startLevel, 3 - map)
  assert.equal(locked.attacker, full.attacker)
  host.send('setRoomLevel', { level: map })
  host.send('setAttacker', { id: full.members.at(-1).id })
  await guest.take('room', m => m.room.startLevel === map && m.room.attacker === attacker.name)
  host.send('startRoom')
  const join = { party: id, mode: 'siege', role: 'mage' }
  await Promise.all(people.map(async p => {
    await p.lobby.take('roomStarted', m => m.id === id)
    p.lobby.close()
    p.game = await connect()
    p.game.send('join', { ...join, token: p.token })
    const init = await p.game.take('siegeInit')
    assert.equal(init.self, p.name)
    assert.equal(init.attacker, attacker.name)
    assert.equal(init.map, map)
    assert.deepEqual(init.bounds, { x: -480, y: -300, w: 2560, h: 1600 })
    assert.ok(init.banRadius > init.buildRadius && init.obstacles.length > 0)
    assert.equal(init.config.core.durationMs, core.durationMs)
    await p.game.take('siege', m => m.phase === 'loading')
    p.init = init
  }))
  outsider.lobby.send('join', { ...join, token: outsider.token })
  duplicate.send('join', { ...join, token: people[0].token })
  await outsider.lobby.take('joinFailed')
  await duplicate.take('joinFailed')
  for (const p of people) p.game.send('ready')
  const a = attacker.game
  const d = people[0].game
  await a.take('siege', m => m.phase === 'countdown')
  a.send('siegePlace', { kind: 'imp', x: 400, y: 500 })
  const first = await d.take('siege', m => m.phase === 'playing')
  assert.equal(first.units.length, size - 1)
  assert.ok(first.units.every(u => u.kind === 'hero' && u.name !== attacker.name))
  assert.equal(first.units[0].role, role)
  assert.equal(first.attackSource, Math.round(economy.attackStart * (size === 2 ? 1 : economy.dualPercent / 100)))
  assert.equal(first.defendSource, Math.round(economy.defendStart * (size === 2 ? 1 : 1.25)))
  let beetleId
  if (map === 1) await courtyard(a, d, first, attacker.init)
  else beetleId = await canyon(a, d, people[1].game, first, attacker.init)
  for (const p of people) {
    const last = await p.game.take('siege', m => m.phase === 'finished', core.durationMs + 2000)
    assert.equal(last.winner, map === 1 ? 'defend' : 'attack')
    assert.equal(last.participated, true)
    assert.equal(last.hp, map === 1 ? core.maxHp : 0)
    const { sources, loss, restored, prevented } = last.turns
    assert.equal(sources.reduce((sum, item) => sum + item.amount, 0), loss)
    assert.equal(core.maxHp - loss + restored, last.hp)
    if (map === 1) {
      assert.equal(restored, witch.skillPower)
      assert.deepEqual(sources, [{ kind: 'witch', skill: true, amount: witch.skillPower }])
      assert.equal(last.coreHit, undefined)
    } else {
      assert.equal(last.coreHit.kind, 'ram')
      assert.equal(last.coreHit.skill, false)
      assert.ok(last.coreHit.amount > 0 && last.coreHit.amount <= core.maxHp)
      assert.equal(prevented, 0, '溢出伤害不算作减免')
    }
    const journal = await connect()
    journal.send('auth', { token: p.token })
    const { goals } = (await journal.take('account')).account.journey
    const side = p === attacker ? 'attack' : 'defend'
    assert.equal(goals.find(g => g.id === 'crystal').progress, side === last.winner ? 1 : 0)
    assert.equal(goals.find(g => g.id === 'patrol').progress, 1)
    journal.close()
    if (map === 2) assert.ok(last.effects.some(e =>
      e.kind === 'attack' && e.id === beetleId && e.tx === 800 && e.ty === 500))
    p.game.close()
  }
  console.log(`地图 ${map} · ${size - 1} 守 1 攻通过`)
}

async function courtyard(a, d, first, init) {
  const point = { x: 1200, y: 500 }
  const tower = { x: 920, y: 520 }
  const { x, y } = init.obstacles[0]
  await a.reject('siegePlace', { kind: 'imp', y: 500 }, /坐标/)
  await a.reject('siegePlace', { kind: 'imp', x: init.bounds.x - 1, y: 500 }, /地图/)
  await a.reject('siegePlace', { kind: 'imp', x: 800, y: 500 }, /禁区/)
  await a.reject('siegePlace', { kind: 'imp', x, y }, /障碍/)
  await a.reject('siegePlace', { kind: 'bolt', ...tower }, /卡牌/)
  await d.reject('siegePlace', { kind: 'imp', ...point }, /卡牌/)
  await d.reject('siegePlace', { kind: 'wall', ...point }, /建筑区/)
  await a.reject('siegePlace', { kind: 'moth', ...point }, /生命源不足/)
  d.send('siegePlace', { kind: 'bolt', ...tower })
  await d.reject('siegePlace', { kind: 'wall', ...tower }, /已有单位/)
  a.send('siegePlace', { kind: 'brute', ...point })
  const spawn = await a.take('siege', m => m.units.some(u => u.kind === 'brute'))
  const { id, skillMs } = spawn.units.find(u => u.kind === 'brute')
  assert.equal(skillMs, 0)
  await d.reject('siegeSkill', { id }, /进攻者/)
  a.send('siegeSkill', { id })
  await a.reject('siegeSkill', { id }, /冷却/)
  const shield = await d.take('siege', m => m.units.some(u => u.id === id && u.shieldMs > 0 && u.skillMs > 0))
  assert.equal(shield.defendSource, first.defendSource - bolt.cost)
  const spent = brute.cost + brute.skillCost
  const ticks = Math.floor((core.durationMs - shield.ms) / economy.incomeMs)
  assert.equal(shield.attackSource, first.attackSource - spent + ticks * economy.income)

  const hero = first.units[0]
  const tree = first.trees.reduce((nearest, t) => Math.hypot(t.x - hero.x, t.y - hero.y) <
    Math.hypot(nearest.x - hero.x, nearest.y - hero.y) ? t : nearest)
  const move = () => d.send('siegeMove', { dx: tree.x - hero.x, dy: tree.y - hero.y })
  move()
  const repeat = setInterval(move, 150)
  try {
    await d.take('siege', m => m.trees.some(t => t.progress > 0))
  } finally {
    clearInterval(repeat)
    d.send('siegeMove', { dx: 0, dy: 0 })
  }
  const harvest = await d.take('siege', m => m.effects.some(e => e.kind === 'harvest' && e.id === hero.id))
  assert.equal(harvest.defendSource, shield.defendSource + economy.harvest)
  const towerId = shield.units.find(u => u.kind === 'bolt').id
  await d.take('siege', m => m.effects.some(e => e.kind === 'attack' && e.id === towerId))
  const growth = await a.take('siege', m => m.phase === 'playing' && m.ms <= core.durationMs - 6000, 7000)
  assert.equal(growth.income, economy.income + economy.incomeGrowth)
  assert.equal(growth.attackSource, first.attackSource - spent + economy.income * 3 + economy.incomeGrowth)

  a.send('siegePlace', { kind: 'witch', x: 400, y: 500 })
  const summoned = await a.take('siege', m => m.units.some(u => u.kind === 'witch'))
  a.send('siegeSkill', { id: summoned.units.find(u => u.kind === 'witch').id })
  const hit = await d.take('siege', m => m.hp < core.maxHp)
  assert.equal(hit.hp, core.maxHp - witch.skillPower)
  assert.deepEqual(hit.coreHit, {seq:1, kind:'witch', skill:true, amount:witch.skillPower, side:'west', prevented:0})
  assert.ok(hit.regenMs > 0)
  const heal = () => d.take('siege', m => m.effects.some(e => e.kind === 'heal' && e.id === 'core'))
  const one = await heal(), two = await heal()
  assert.deepEqual(one.coreHit, hit.coreHit, '同一击跨快照不能重发新序号')
  assert.equal(one.hp, hit.hp + core.regenAmount)
  assert.equal(two.hp, one.hp + core.regenAmount)
  // 服务器每 100 ms 推一帧，受到攻击的时刻可能落在两帧之间。
  assert.ok(Math.abs(hit.ms - one.ms - core.regenDelayMs) <= 100)
  assert.ok(Math.abs(one.ms - two.ms - core.regenIntervalMs) <= 100)
}

async function canyon(a, d, second, first, init) {
  assert.equal(first.units[1].role, 'tank')
  d.send('siegePlace', { kind: 'wall', x: 800, y: 650 })
  second.send('siegePlace', { kind: 'wall', x: 870, y: 660 })
  for (const client of [d, second]) {
    const built = await client.take('siege', m => m.units.filter(u => u.kind === 'wall').length === 2)
    assert.equal(built.defendSource, first.defendSource - 2 * wall.cost)
  }
  a.send('siegePlace', { kind: 'wolf', x: 1200, y: 500 })
  const bitten = await second.take('siege', m => m.units[1].hp < first.units[1].hp)
  assert.equal(bitten.units[1].hp, first.units[1].hp - wolf.power)
  const barrier = init.obstacles.find(r => r.x < 800 && r.x + r.w > 800 && r.y < 350 && r.y > 0)
  assert.ok(barrier, '北路应有阻挡水晶直线路径的障碍')
  a.send('siegePlace', { kind: 'ram', x: 800, y: Math.min(90, barrier.y - 60) })
  const bypass = await a.take('siege', m => m.units.some(u =>
    u.kind === 'ram' && u.y >= barrier.y && u.y <= barrier.y + barrier.h))
  const beetle = bypass.units.find(u => u.kind === 'ram')
  assert.ok(beetle.x < barrier.x || beetle.x > barrier.x + barrier.w)
  return beetle.id
}

try {
  await start()
  await Promise.all([match(1, 2), match(2, 3)])
} finally {
  for (const ws of sockets) ws.close()
  if (server?.pid && server.exitCode === null && server.kill()) await once(server, 'exit')
  rmSync(dir, { recursive: true, force: true })
}
