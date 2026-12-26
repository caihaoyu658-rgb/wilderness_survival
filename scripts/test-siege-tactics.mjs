// 从仓库根目录运行 node scripts/test-siege-tactics.mjs（Node 22+）。
// 仅使用临时测试服。按服务端帧里的倒计时和事件做断言，不依赖网络往返的精确时长。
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
const { tactics, spells, core, economy, bolt, ram, imp, moth, witch, bloom, spring } = config.siege
Object.assign(core, { durationMs: 25000, maxHp: 10000, regenEnabled: 0 })
// 将定时收入推迟到比赛结束以后，便于验证每次扣费、采集奖励、退款及重复请求。
Object.assign(economy, { attackStart: 140, defendStart: 120, incomeMs: 60000, harvestMs: 2000 })
Object.assign(tactics, {
  captureMs: 1500, cycleMs: 10000, reward: 24, boostMs: 4000,
  orderCost: 10, orderRadius: 155, orderMs: 2000, orderCooldownMs: 4000, hastePct: 45, chillPct: 45,
  lavaTickMs: 500, lavaPeriodMs: 5000, lavaActiveMs: 2000, lavaWarnMs: 1000, lavaDamage: 7,
})
Object.assign(bolt, { cost: 40, maxHp: 100, power: 10, range: 500, intervalMs: 450 })
// 甲虫只打一次，保留伤口供强化和按血量折价回收测试。
Object.assign(ram, { maxHp: 1000, speed: 1, sight: 700, range: 500, power: 25, intervalMs: 60000, buildingsOnly: 1 })
Object.assign(imp, { cost: 12, speed: 50, maxHp: 1003, power: 0, sight: 0 })
Object.assign(moth, { speed: 80, maxHp: 1000, power: 0, sight: 0 })
Object.assign(spells, {
  meteorCost: 21, meteorPower: 60, meteorRadius: 125, meteorMs: 1600,
  veilCost: 17, veilRadius: 135, veilMs: 3200, wardCost: 13, wardRadius: 155,
  wardPower: 65, wardMs: 4000, healCost: 16, healRadius: 165, healPower: 35,
})
// 让雾巫停在西侧，只靠技能伤害同时制造英雄、建筑与水晶的缺血状态。
Object.assign(witch, { speed: 1, maxHp: 1000, power: 0, sight: 0, skillPower: 20, skillRadius: 450 })
spring.intervalMs = bloom.intervalMs = 800
const ferryOnly = process.argv.includes('--ferry')
if (ferryOnly) {
  core.durationMs = 42000
  if (process.argv.includes('--full-ward')) spells.wardPower = 100
  Object.assign(moth, { speed: 1, maxHp: 10000 })
}

const reservation = createServer()
reservation.listen(0, '127.0.0.1')
await once(reservation, 'listening')
const { port } = reservation.address()
await new Promise(resolve => reservation.close(resolve))
const dir = mkdtempSync(join(tmpdir(), 'wilderness-tactics-'))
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
  throw Error('战术测试服启动失败 ' + log)
}

async function connect(name) {
  const ws = new WebSocket('ws://127.0.0.1:' + port + '/ws')
  sockets.push(ws)
  const inbox = []
  ws.onmessage = e => inbox.push(JSON.parse(e.data))
  await once(ws, 'open', { signal: AbortSignal.timeout(3000) })
  return {
    name,
    send: (type, data = {}) => ws.send(JSON.stringify({ type, ...data })),
    async take(type, check = () => true, timeout = 5000) {
      const end = Date.now() + timeout
      let last
      while (Date.now() < end) {
        // 按顺序消费快照，不让后续余额、冷却等断言误用旧帧。
        const i = inbox.findIndex(m => m.type === type)
        if (i >= 0) {
          last = inbox.splice(i, 1)[0]
          if (check(last)) return last
          continue
        }
        if (ws.readyState === WebSocket.CLOSED) break
        await delay(10)
      }
      const reasons = inbox.filter(m => m.reason).map(m => m.reason)
      throw Error(name + ' 等待 ' + type + ' 超时，剩余 ' + last?.ms + 'ms，' + reasons.join('，'))
    },
    async reject(type, data, reason) {
      this.send(type, data)
      assert.match((await this.take('siegeError')).reason, reason)
    },
    frame(check, timeout) { return this.take('siege', check, timeout) },
  }
}

async function match(label, map, size = 2, role = 'tank') {
  const people = await Promise.all(Array.from({ length: size }, async (_, n) => {
    const p = await connect(label + n)
    p.send('register', { username: p.name, password: 'test-only' })
    const auth = await p.take('authResult')
    assert.ok(auth.token, auth.reason)
    p.token = auth.token
    return p
  }))
  const [a, d, mate] = people
  a.send('createRoom', { siegeSize: size, siegeMap: map, attacker: true, role })
  const { room } = await a.take('room')
  for (const p of people.slice(1)) {
    p.send('joinRoom', { room: room.id, role })
    await p.take('room')
  }
  a.send('startRoom')
  await Promise.all(people.map(async p => {
    await p.take('roomStarted')
    p.send('join', { mode: 'siege', party: room.id, token: p.token, role })
    p.init = await p.take('siegeInit')
    assert.equal(p.init.map, map)
    assert.equal(p.init.points.length, 2)
    assert.equal(p.init.gates.length, 2)
    assert.equal(p.init.exits.length, 2)
    assert.ok(p.init.zones.length > 0)
    assert.deepEqual(p.init.config.tactics, tactics)
    assert.deepEqual(p.init.config.spells, spells)
    p.send('ready')
  }))
  const first = await d.frame(m => m.phase === 'playing')
  assert.equal(d.init.ferry, ferryOnly)
  assert.equal(first.ferry, undefined)
  assert.equal(first.objective.owner, '')
  assert.equal(first.objective.progress, 0)
  assert.equal(first.orders.attack.cooldownMs, 0)
  assert.equal(first.orders.defend.cooldownMs, 0)
  return { a, d, mate, first, init: d.init }
}

const unit = (m, kind) => m.units.find(u => u.kind === kind)
const distance = (p, q) => Math.hypot(p.x - q.x, p.y - q.y)
const atCore = { x: 800, y: 500 }
const contains = (r, p, pad = 0) =>
  p.x >= r.x - pad && p.x <= r.x + r.w + pad && p.y >= r.y - pad && p.y <= r.y + r.h + pad
const free = (init, m, p) => !init.obstacles.some(o => contains(o, p, 25)) &&
  [...m.units, ...m.trees].every(u => distance(p, u) > 43)

async function gates(map) {
  const { a, d, first, init } = await match('gate' + map, map)
  const { gates, exits, bounds } = init
  assert.deepEqual(bounds, { x: -480, y: -300, w: 2560, h: 1600 })
  assert.ok(gates.every(p => contains(bounds, p, -40) && (p.x < 0 || p.x > 1600 || p.y < 0 || p.y > 1000)))
  for (const gate of gates) assert.equal(first.trees.filter(t => distance(gate, t) <= 210).length, 1)
  for (const tree of first.trees) {
    const rich = gates.some(p => distance(p, tree) <= 210)
    assert.equal(tree.yield, economy.harvest * (rich ? 2 : 1))
  }
  const discounted = Math.ceil(imp.cost * 0.8)
  let state = first
  for (const [i, gate] of gates.entries()) {
    // 验证水门的相对偏移与恰好 110 像素的边界。第二张图的熔炉原地强化。
    const offsets = i === 0 ? [[24, 18], [-24, 18], [24, -18], [-24, -18]] :
      [[110, 0], [-110, 0], [0, 110], [0, -110], [66, 88], [-66, 88], [66, -88], [-66, -88]]
    const valid = p => contains(bounds, p, -40) && distance(p, atCore) >= init.banRadius && free(init, state, p)
    const destination = map === 1 ? exits[i] : gate
    const placement = offsets.map(([x, y]) => ({
      source: { x: gate.x + x, y: gate.y + y },
      target: { x: destination.x + x, y: destination.y + y },
    })).find(({ source, target }) => valid(source) && valid(target))
    assert.ok(placement, '门 ' + i + ' 需要可用的入口和落点')
    const { source, target } = placement
    a.send('siegePlace', { kind: 'imp', ...source })
    state = await d.frame(m => m.effects.some(e => e.kind === 'gate'))
    const event = state.effects.find(e => e.kind === 'gate')
    const spawn = state.effects.find(e => e.kind === 'spawn' && e.id === event.id)
    const troop = state.units.find(u => u.id === event.id)
    assert.equal(distance(event, source), 0)
    assert.equal(event.tx, target.x)
    assert.equal(event.ty, target.y)
    assert.equal(event.radius, 110)
    assert.equal(distance(spawn, target), 0)
    assert.ok(distance(troop, target) <= 6)
    assert.equal(event.amount, discounted)
    assert.equal(spawn.amount, discounted)
    assert.equal(state.attackSource, first.attackSource - discounted * (i + 1))
    assert.equal(Boolean(troop.forged), map === 2)
    assert.equal(troop.maxHp, map === 2 ? Math.round(imp.maxHp * 1.35) : imp.maxHp)
    assert.equal(troop.hp, troop.maxHp)
    // 在水门入口重复出牌时，入口本身空着，出口已有单位，仍须拒绝并保持余额。
    await a.reject('siegePlace', { kind: 'imp', ...source }, /已有单位/)
  }
  const outside = [[111, 0], [-111, 0], [0, 111], [0, -111]].map(([x, y]) =>
    ({ x: gates[0].x + x, y: gates[0].y + y })).find(p => contains(bounds, p, -40) && free(init, state, p))
  assert.ok(outside, '门外应可按原价召唤')
  a.send('siegePlace', { kind: 'imp', ...outside })
  const plain = await d.frame(m => m.effects.some(e => e.kind === 'spawn'))
  const spawn = plain.effects.find(e => e.kind === 'spawn')
  assert.ok(!plain.effects.some(e => e.kind === 'gate'))
  assert.equal(distance(spawn, outside), 0)
  assert.equal(plain.units.find(u => u.id === spawn.id).maxHp, imp.maxHp)
  assert.equal(plain.attackSource, first.attackSource - 2 * discounted - imp.cost)
  console.log(map === 1 ? '水门偏移、占位与折扣边界通过' : '熔炉强化、占位与折扣边界通过')
}

async function buildings() {
  const { a, d, mate, first, init } = await match('structure', 1, 3)
  const location = [920, 900, 940, 980, 1000].map(x => ({ x, y: 500 }))
    .find(p => !init.zones.some(z => contains(z, p)) && free(init, first, p))
  assert.ok(location, '东路应存在干燥的塔位')
  d.send('siegePlace', { kind: 'bolt', ...location })
  const built = await d.frame(m => unit(m, 'bolt'))
  const tower = unit(built, 'bolt')
  const { id, upgradeCost } = tower
  assert.equal(tower.owner, d.name)
  assert.equal(tower.level, 1)
  assert.equal(tower.stats.power, bolt.power)
  assert.equal(tower.stats.range, bolt.range)
  assert.equal(upgradeCost, Math.ceil(bolt.cost * 0.6))
  assert.equal(tower.refund, bolt.cost / 2)
  assert.equal(built.defendSource, first.defendSource - bolt.cost)
  await a.reject('siegeBuilding', { id, action: 'sell' }, /守护/)
  for (const action of ['upgrade', 'sell']) await mate.reject('siegeBuilding', { id, action }, /队友/)
  await d.reject('siegeBuilding', { id, action: 'unknown' }, /操作/)
  const drop = [1200, 1250, 1300].map(x => ({ x, y: 500 })).find(p => free(init, built, p))
  assert.ok(drop, '东路应可召唤甲虫')
  a.send('siegePlace', { kind: 'ram', ...drop })
  const hit = await d.frame(m => unit(m, 'bolt')?.hp < bolt.maxHp)
  assert.equal(unit(hit, 'bolt').hp, bolt.maxHp - ram.power)
  d.send('siegeBuilding', { id, action: 'upgrade' })
  const upgraded = await d.frame(m => unit(m, 'bolt')?.level === 2)
  const strong = unit(upgraded, 'bolt')
  assert.equal(strong.maxHp, bolt.maxHp * 1.5)
  assert.equal(strong.stats.power, bolt.power * 1.5)
  assert.equal(strong.hp, strong.maxHp - ram.power)
  assert.equal(strong.upgradeCost, 0)
  assert.equal(strong.refund, Math.floor((bolt.cost + upgradeCost) * strong.hp / strong.maxHp / 2))
  assert.equal(upgraded.defendSource, built.defendSource - upgradeCost)
  await d.reject('siegeBuilding', { id, action: 'upgrade' }, /强化/)
  await d.frame(m => m.effects.some(e => e.kind === 'attack' && e.id === id && e.amount === bolt.power * 1.5))
  d.send('siegeBuilding', { id, action: 'sell' })
  await d.reject('siegeBuilding', { id, action: 'sell' }, /建筑/)
  const sold = await d.frame(m => !unit(m, 'bolt'))
  assert.equal(sold.defendSource, upgraded.defendSource + strong.refund)
  // 加载和开战倒计时也有 ms，只有战斗中的两帧能按剩余局时比较。
  assert.equal((await mate.frame(m => m.phase === 'playing' && m.ms <= sold.ms)).defendSource, sold.defendSource)
  console.log('建筑归属、强化、伤害、按血量回收和双守方余额通过')
}

async function orders() {
  const { a, d, mate, first, init } = await match('order', 1, 3)
  // 旧图两侧的落点现在位于圣坛内，会触发驻守，改从扩展后的东西长街起步。
  const west = { x: init.bounds.x + 200, y: 500 }
  const east = { x: init.bounds.x + init.bounds.w - 200, y: 500 }
  await a.reject('siegeOrder', { x: -4 }, /坐标/)
  await a.reject('siegeOrder', { x: init.bounds.x - 1, y: 500 }, /地图/)
  await d.reject('siegeOrder', { x: 80, y: init.bounds.y + init.bounds.h + 1 }, /地图/)
  a.send('siegeOrder', west)
  d.send('siegeOrder', east)
  const cast = await d.frame(m => m.orders.attack.ms > 0 && m.orders.defend.ms > 0)
  assert.equal(cast.orders.attack.spell, 'drum')
  assert.equal(cast.orders.defend.spell, 'ice')
  for (const [order, point] of [[cast.orders.attack, west], [cast.orders.defend, east]]) {
    assert.equal(distance(order, point), 0)
    assert.ok(order.ms <= tactics.orderMs)
    assert.equal(order.cooldownMs - order.ms, tactics.orderCooldownMs - tactics.orderMs)
  }
  assert.equal(cast.attackSource, first.attackSource - tactics.orderCost)
  assert.equal(cast.defendSource, first.defendSource - tactics.orderCost)
  // 相同的飞行怪物分置东西两侧，避免水面减速干扰阵营指令的移速差。
  a.send('siegePlace', { kind: 'moth', ...west })
  a.send('siegePlace', { kind: 'moth', ...east })
  await a.reject('siegeOrder', east, /冷却/)
  await mate.reject('siegeOrder', west, /冷却/)
  const pair = m => m.units.filter(u => u.kind === 'moth').sort((u, v) => u.x - v.x)
  const start = await d.frame(m => pair(m).length === 2)
  const moving = await d.frame(m => m.ms <= start.ms - 600)
  assert.ok(moving.orders.attack.ms > 0 && moving.orders.defend.ms > 0)
  const base = moth.speed * (start.ms - moving.ms) / 1000
  for (const [index, pct] of [[0, tactics.hastePct], [1, -tactics.chillPct]]) {
    const { stats } = pair(moving)[index]
    assert.equal(stats.speed, moth.speed * (100 + pct) / 100)
    assert.equal(stats.intervalMs, Math.round(moth.intervalMs * 100 / (100 + pct)))
    assert.equal(stats.sight, moth.sight)
    const moved = distance(pair(start)[index], pair(moving)[index])
    assert.ok(Math.abs(moved - base * (1 + pct / 100)) < 2, '怪物移速应符合指令倍率')
  }
  const ended = await d.frame(m => !m.orders.defend.ms && !m.orders.attack.ms)
  assert.ok(ended.orders.defend.cooldownMs > 0)
  assert.equal(ended.attackSource, cast.attackSource - 2 * moth.cost)
  assert.equal(ended.defendSource, cast.defendSource)
  await d.frame(m => !m.orders.defend.cooldownMs)
  const expanded = { x: init.bounds.x + 100, y: init.bounds.y + 100 }
  mate.send('siegeOrder', { spell: 'ice', ...expanded })
  const again = await d.frame(m => m.orders.defend.ms > 0)
  assert.equal(again.defendSource, first.defendSource - 2 * tactics.orderCost)
  assert.equal(distance(again.orders.defend, expanded), 0)
  console.log('双方指令位置、消耗、加减速、共用冷却和再次施放通过')
}

async function damageSpells(ward) {
  const { a, d, first } = await match(ward ? 'ward' : 'meteor', 1)
  const point = { x: 740, y: 500 }
  const reduce = damage => ward ? Math.round(damage * (100 - spells.wardPower) / 100) : damage
  await a.reject('siegeOrder', { spell: 'heal', ...point }, /阵营/)
  await d.reject('siegeOrder', { spell: 'meteor', ...point }, /阵营/)
  await a.reject('siegeOrder', { spell: 'unknown', ...point }, /阵营/)
  d.send('siegePlace', { kind: 'bolt', x: 675, y: 500 })
  a.send('siegePlace', { kind: 'witch', x: 400, y: 500 })
  const base = await d.frame(m => unit(m, 'bolt') && unit(m, 'witch'))
  if (ward) {
    d.send('siegeOrder', { spell: 'ward', ...point })
    const shield = await d.frame(m => m.orders.defend.spell === 'ward' && m.orders.defend.ms > 0)
    assert.equal(shield.defendSource, base.defendSource - spells.wardCost)
    await d.reject('siegeOrder', { spell: 'heal', ...point }, /冷却/)
  }
  a.send('siegeSkill', { id: unit(base, 'witch').id })
  const wounded = await d.frame(m => m.hp < first.hp)
  assert.equal(wounded.hp, first.hp - reduce(witch.skillPower))
  for (const kind of ['hero', 'bolt']) {
    assert.equal(unit(wounded, kind).hp, unit(base, kind).hp - reduce(witch.skillPower))
  }
  a.send('siegeOrder', { spell: 'meteor', ...point })
  const warning = await d.frame(m => m.orders.attack.spell === 'meteor' && m.orders.attack.ms > 0)
  assert.equal(warning.attackSource, first.attackSource - witch.cost - witch.skillCost - spells.meteorCost)
  assert.equal(unit(warning, 'hero').hp, unit(wounded, 'hero').hp)
  assert.equal(unit(warning, 'bolt').hp, unit(wounded, 'bolt').hp)
  await a.reject('siegeOrder', { spell: 'veil', ...point }, /冷却/)
  const hit = await d.frame(m => m.effects.some(e => e.kind === 'meteor' && e.id === 'attack' &&
    e.amount === spells.meteorPower && e.radius === spells.meteorRadius))
  assert.ok(Math.abs(warning.ms - hit.ms - warning.orders.attack.ms) <= 100)
  assert.equal(hit.orders.attack.ms, 0)
  assert.equal(hit.hp, wounded.hp, '陨星不能直接伤害水晶')
  for (const kind of ['hero', 'bolt']) {
    assert.equal(unit(hit, kind).hp, unit(wounded, kind).hp - reduce(spells.meteorPower))
    const loss = hit.effects.find(e => e.kind === 'life' && e.id === unit(hit, kind).id)
    assert.equal(loss?.amount, -reduce(spells.meteorPower), '伤害飘字应计入守护减伤')
  }
  if (ward) {
    assert.ok(hit.orders.defend.ms > 0)
    console.log('守护对水晶、建筑、英雄的减伤与抵挡陨星通过')
    return
  }
  d.send('siegeOrder', { spell: 'heal', ...point })
  const healed = await d.frame(m => m.effects.some(e => e.kind === 'restore' && e.id === 'defend' &&
    e.amount === spells.healPower && e.radius === spells.healRadius))
  assert.equal(healed.orders.defend.spell, 'heal')
  assert.equal(healed.orders.defend.ms, 0)
  assert.equal(healed.hp, hit.hp, '复苏不能恢复水晶')
  assert.equal(healed.defendSource, hit.defendSource - spells.healCost)
  for (const kind of ['hero', 'bolt']) {
    assert.equal(unit(healed, kind).hp, unit(hit, kind).hp + spells.healPower)
    const gain = healed.effects.find(e => e.kind === 'life' && e.id === unit(healed, kind).id)
    assert.equal(gain?.amount, spells.healPower)
  }
  await d.reject('siegeOrder', { spell: 'ice', ...point }, /冷却/)
  console.log('陨星延迟与伤害、复苏治疗、阵营权限及共用冷却通过')
}

async function veil() {
  const { a, d, first } = await match('veil', 1, 2, 'shooter')
  const center = { x: 680, y: 500 }
  const structures = ['bolt', 'spring', 'bloom']
  // 先覆盖暗幕，再造塔，验证持续效果也适用于新建筑。
  a.send('siegeOrder', { spell: 'veil', ...center })
  const cast = await d.frame(m => m.orders.attack.spell === 'veil' && m.orders.attack.ms > 0)
  assert.equal(cast.attackSource, first.attackSource - spells.veilCost)
  structures.forEach((kind, i) => d.send('siegePlace', { kind, x: center.x, y: center.y - 55 + i * 55 }))
  a.send('siegePlace', { kind: 'witch', x: 400, y: 500 })
  const ready = await d.frame(m => unit(m, 'witch') && structures.every(kind => unit(m, kind)))
  const ids = structures.map(kind => unit(ready, kind).id)
  const hero = unit(ready, 'hero')
  a.send('siegeSkill', { id: unit(ready, 'witch').id })
  let heroAttacked = false
  try {
    await d.frame(m => {
      if (!m.orders.attack.ms) return true
      assert.ok(structures.every(kind => unit(m, kind).stats.suppressed))
      assert.equal(unit(m, 'hero').stats.suppressed, false)
      assert.equal(m.defendSource, ready.defendSource)
      assert.ok(!m.effects.some(e => ids.includes(e.id) && ['attack', 'heal', 'income'].includes(e.kind)))
      // 射手留在暗幕中，走到能射中雾巫的位置，验证只有建筑停火。
      const shooter = unit(m, 'hero')
      d.send('siegeMove', { dx: shooter.x > 600 ? -1 : 0, dy: 0 })
      heroAttacked ||= m.effects.some(e => e.kind === 'attack' && e.id === hero.id)
      return false
    })
  } finally {
    d.send('siegeMove', { dx: 0, dy: 0 })
  }
  assert.ok(heroAttacked, '暗幕不应使英雄停火')
  const resumed = new Set()
  await d.frame(m => {
    for (const e of m.effects) {
      if (ids.includes(e.id) && ['attack', 'heal', 'income'].includes(e.kind)) resumed.add(e.kind)
    }
    assert.ok(structures.every(kind => !unit(m, kind).stats.suppressed))
    return resumed.size === 3
  })
  console.log('暗幕暂停攻击、治疗、生产及结束后恢复通过，射手仍可行动')
}

// 依据服务端最新位置连续给出方向，抵达后停止，不直接提交坐标。
async function walk(d, start, goal, stop, limit = 6000) {
  let state = start
  try {
    while (!stop(state)) {
      assert.ok(start.ms - state.ms < limit, '未能到达 ' + JSON.stringify(goal))
      const hero = unit(state, 'hero')
      d.send('siegeMove', { dx: goal.x - hero.x, dy: goal.y - hero.y })
      state = await d.frame()
    }
    return state
  } finally {
    d.send('siegeMove', { dx: 0, dy: 0 })
  }
}

async function richHarvest() {
  const { d, first, init } = await match('rich', 1)
  const tree = first.trees.find(t => t.x < 0 && init.gates.some(g => distance(g, t) <= 210))
  assert.ok(tree, '西侧水门旁应有高产采集点')
  // 沿着中桥离开旧版地图，避免穿过北侧石墙或在圣坛上停留。
  const bridge = { x: tree.x, y: atCore.y }
  const west = await walk(d, first, bridge, m => distance(unit(m, 'hero'), bridge) < 22, 8000)
  await walk(d, west, tree, m => m.trees.some(t => distance(t, tree) === 0 && t.progress > 0))
  const harvest = await d.frame(m => m.effects.some(e => e.kind === 'harvest'))
  const reward = economy.harvest * 2
  assert.equal(harvest.effects.find(e => e.kind === 'harvest').amount, reward)
  assert.equal(harvest.defendSource, first.defendSource + reward)
  assert.ok(harvest.trees.some(t => distance(t, tree) === 0 && t.readyMs > 0))
  console.log('扩展区行走、门边双倍采集与再生计时通过')
}

async function altar(contest) {
  const { a, d, first, init } = await match(contest ? 'contest' : 'claim', 1)
  const point = init.points[first.objective.index]
  const arrival = await walk(d, first, point, m => m.objective.progress > 0)
  assert.ok(arrival.objective.progress < 1)
  assert.equal(arrival.objective.owner, '')
  if (contest) {
    // 守护者刚进圈，在另一侧投放棘精，确保双方都在圈内且不重叠。
    const outward = Math.atan2(point.y - atCore.y, point.x - atCore.x)
    const radius = tactics.pointRadius * 0.65
    const drop = [0, 0.5, -0.5, 1, -1, 1.5, -1.5].map(offset => ({
      x: Math.round(point.x + radius * Math.cos(outward + offset)),
      y: Math.round(point.y + radius * Math.sin(outward + offset)),
    })).find(p => distance(p, atCore) >= init.banRadius && free(init, arrival, p))
    assert.ok(drop, '圣坛内应存在合法的召唤点')
    a.send('siegePlace', { kind: 'imp', ...drop })
    const paused = await d.frame(m => m.objective.contested)
    const held = await d.frame(m => m.ms <= paused.ms - 400)
    assert.ok(held.objective.contested)
    assert.equal(held.objective.progress, paused.objective.progress)
    assert.equal(held.attackSource, first.attackSource - imp.cost)
    assert.ok(distance(unit(held, 'imp'), drop) < 2)
    await walk(d, held, atCore, m => m.objective.progress < 0)
  }
  const won = await d.frame(m => m.objective.owner)
  const side = contest ? 'attack' : 'defend'
  assert.equal(won.objective.owner, side)
  assert.equal(won.objective.progress, contest ? -1 : 1)
  assert.ok(!won.objective.contested && won.objective.boostMs > 0 && won.objective.boostMs <= tactics.boostMs)
  assert.equal(won.attackSource, first.attackSource + (contest ? tactics.reward - imp.cost : 0))
  assert.equal(won.defendSource, first.defendSource + (contest ? 0 : tactics.reward))
  assert.ok(won.effects.some(e => e.kind === 'capture' && e.id === side && e.amount === tactics.reward))
  if (contest) {
    const following = await d.frame(m => m.ms <= won.ms - 400)
    assert.ok(distance(unit(following, 'imp'), unit(won, 'imp')) > 5, '夺取圣坛后应恢复行军')
  }
  const next = await d.frame(m => m.objective.index !== first.objective.index, tactics.cycleMs + 1000)
  assert.equal(next.objective.index, 1 - first.objective.index)
  assert.equal(next.objective.owner, '')
  assert.equal(next.objective.boostMs, 0)
  assert.equal(next.objective.progress, 0)
  assert.equal(next.attackSource, won.attackSource)
  assert.equal(next.defendSource, won.defendSource)
  console.log(side, '圣坛驻守、归属、奖励和轮换通过')
}

function terrainTarget(init, first) {
  // 在本图建筑环内挑一个除了水面或熔岩外都满足建造条件的点，避开树、英雄和障碍。
  const hero = unit(first, 'hero')
  const candidates = []
  for (const zone of init.zones) {
    for (let x = zone.x + 10; x < zone.x + zone.w - 9; x += 10) {
      for (let y = zone.y + 10; y < zone.y + zone.h - 9; y += 10) {
        const p = { x, y }
        if (distance(p, atCore) < 76 || distance(p, atCore) > init.buildRadius) continue
        if (!free(init, first, p)) continue
        const path = Array.from({ length: 30 }, (_, i) =>
          ({ x: hero.x + (x - hero.x) * i / 30, y: hero.y + (y - hero.y) * i / 30 }))
        if (path.some(q => init.obstacles.some(o => contains(o, q, 16)))) continue
        const depth = Math.min(x - zone.x, zone.x + zone.w - x, y - zone.y, zone.y + zone.h - y)
        candidates.push({ p, depth })
      }
    }
  }
  assert.ok(candidates.length, '建筑环内应有可以步行到达的地表效果区')
  return candidates.sort((a, b) => b.depth - a.depth)[0].p
}

async function terrain(map) {
  const { d, first, init } = await match('terrain' + map, map)
  const shore = terrainTarget(init, first)
  await d.reject('siegePlace', { kind: 'bolt', ...shore }, /水域|熔岩/)
  // 建筑环与河岸只交叠一小段。往河心多走一段，确保至少两帧都在水里。
  const river = init.zones.find(zone => contains(zone, shore))
  const target = map === 1 ? { x: river.x + river.w / 2, y: shore.y } : shore
  const inside = p => init.zones.some(zone => contains(zone, p, -2))
  const hero = unit(first, 'hero')
  let previous, slowed = false
  const arrived = await walk(d, first, target, frame => {
    const current = unit(frame, 'hero')
    if (map === 1 && previous && inside(previous.unit) && inside(current)) {
      const base = config.player.speed * config.roles.tank.speed * (previous.ms - frame.ms) / 1000
      const expected = base * (1 - tactics.waterSlowPct / 100)
      if (base > 0 && Math.abs(distance(previous.unit, current) - expected) <= 2) slowed = true
    }
    previous = { unit: current, ms: frame.ms }
    return distance(target, current) < 11 && inside(current)
  })
  assert.equal(arrived.defendSource, first.defendSource)
  if (map === 1) {
    assert.equal(arrived.lavaMs, 0)
    assert.ok(slowed, '涉水时守护者的移动距离应符合减速倍率')
    console.log('水域禁建和涉水减速通过')
    return
  }
  assert.ok(first.lavaMs > 0)
  const warning = await d.frame(m => m.lavaMs > 0 && m.lavaMs <= tactics.lavaWarnMs, tactics.lavaPeriodMs + 1000)
  const burned = m => m.effects.some(e => e.kind === 'lava' && e.id === hero.id && e.amount === tactics.lavaDamage)
  const one = await d.frame(burned)
  const two = await d.frame(burned)
  assert.ok(one.lavaMs < 0 && two.lavaMs < 0)
  assert.equal(unit(one, 'hero').hp, unit(warning, 'hero').hp - tactics.lavaDamage)
  assert.equal(unit(two, 'hero').hp, unit(one, 'hero').hp - tactics.lavaDamage)
  assert.ok(Math.abs(one.ms - two.ms - tactics.lavaTickMs) <= 100)
  const quiet = await d.frame(m => m.lavaMs > 0)
  const safe = await d.frame(m => m.ms <= quiet.ms - tactics.lavaTickMs)
  assert.equal(unit(quiet, 'hero').hp, unit(safe, 'hero').hp)
  console.log('熔岩禁建、预警、连续伤害与休眠通过')
}

// 必须走真实部署、移动和施法消息；不向服务端上报分数或占领结果。
async function ferries(map, ward) {
  const { a, d, first } = await match('light' + map + Number(ward), map)
  const west = map === 1
  const preview = await d.frame(m => m.ferry?.phase === 'warning', 8500)
  const f = preview.ferry
  assert.equal(f.round, 1)
  assert.equal(f.x, west ? 240 : 1360)
  assert.equal(f.endX, west ? 595 : 1005)
  assert.equal(f.charge, 0)
  a.send('siegePlace', { kind: 'moth', x: f.x, y: f.y })
  const waiting = await d.frame(m => unit(m, 'moth'))
  assert.equal(waiting.ferry.charge, 0)
  if (!west) {
    await walk(d, waiting, { x: 1200, y: 500 }, m => unit(m, 'hero').x >= 1190)
    const held = await d.frame(m => m.ferry?.contested, 6500)
    assert.equal(held.ferry.leader, 'attack')
    const next = await d.frame(m => m.ms < held.ms - 300)
    assert.equal(next.ferry.charge, held.ferry.charge)
    assert.equal(next.ferry.contested, true)
  } else if (ward) {
    await d.frame(m => m.ferry?.phase === 'crossing' && m.ferry.ms < 1600, 15500)
    d.send('siegeOrder', { spell: 'ward', ...atCore })
  }
  const result = await d.frame(m => m.ferry?.phase === 'result', 16500)
  assert.equal(result.ferry.leader, west ? 'attack' : 'defend')
  const damage = west ? (ward ? Math.round(600*(100-spells.wardPower)/100) : 600) : 0
  const prevented = west ? 600-damage : 0
  if (west) assert.deepEqual(result.coreHit, {seq:1,kind:'ferry',skill:false,side:'west',amount:damage,prevented})
  else assert.equal(result.coreHit, undefined)
  assert.equal(result.hp, first.hp - damage)
  assert.equal(result.ferry.amount, west ? damage : economy.harvest)
  const other = await a.frame(m => m.ferry?.phase === 'result')
  assert.deepEqual(other.ferry, result.ferry)
  const second = await d.frame(m => m.ferry?.round === 2, 7000)
  assert.equal(second.ferry.x, 1600 - f.x)
  assert.equal(second.coreHit, undefined, '旧的伤害提示应已过期')
  assert.equal(second.ferry.charge, 0)
  if (west) await walk(d, second, { x: 1170, y: 500 }, m => unit(m, 'hero').x >= 1160)
  const secondResult = await d.frame(m => m.ferry?.round === 2 && m.ferry.phase === 'result', 16000)
  assert.equal(secondResult.ferry.leader, west ? 'defend' : '')
  const end = await d.frame(m => m.phase === 'finished', 7500)
  assert.equal(end.concluded, true)
  assert.deepEqual(end.crossings, west ? ['attack', 'defend'] : ['defend', ''])
  assert.equal(end.hp, first.hp - damage)
  assert.equal(end.turns.prevented, prevented)
  assert.deepEqual(end.turns.sources, damage ? [{kind:'ferry',skill:false,amount:damage}] : [])
  assert.equal(end.turns.first<0, damage===0, '完全抵挡不算破防')
  assert.equal(end.defendSource, first.defendSource + economy.harvest - (ward ? spells.wardCost : 0))
  console.log('渡灯：地图', map, '守护', ward, end.crossings, '水晶受损', damage, '通过')
}

try {
  await start()
  if (ferryOnly) await Promise.all([ferries(1, false), ferries(1, true), ferries(2, false)])
  else await Promise.all([
    orders(), buildings(), altar(false), altar(true), terrain(1), terrain(2),
    gates(1), gates(2), richHarvest(), damageSpells(false), damageSpells(true), veil(),
  ])
} finally {
  for (const ws of sockets) ws.close()
  if (server?.pid && server.exitCode === null && server.kill()) await once(server, 'exit')
  rmSync(dir, { recursive: true, force: true })
}
