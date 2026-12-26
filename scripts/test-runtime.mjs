// Node 22+ / Python 3.9+。只启动本机正式版二进制，所有账户与数据库都来自本次临时目录。
import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { once } from 'node:events'
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { serverReady } from './test-server-ready.mjs'

const exe = process.env.RUNTIME_TEST_EXE ?? 'server/build/wilderness-server' + (process.platform === 'win32' ? '.exe' : '')
const python = process.env.PYTHON ?? (process.platform === 'win32' ? 'python' : 'python3')
const users = Number(process.env.WS_TEST_USERS ?? 24)
const rounds = Number(process.env.WS_TEST_ROUNDS ?? 100)
assert.ok(Number.isInteger(users) && users >= 4 && users <= 64)
assert.ok(Number.isInteger(rounds) && rounds >= 20 && rounds <= 1200)
const dir = mkdtempSync(join(tmpdir(), 'ws-runtime-'))
const old = join(dir, 'accounts.json')
const db = join(dir, 'accounts.sqlite3')
const cfg = join(dir, 'test-config.json')
const snapshots = join(dir, 'snapshots')
const restored = join(dir, 'restore.sqlite3')
const config = JSON.parse(readFileSync('shared/game-config.json', 'utf8'))
config.rewards.startingDiamonds = 100
// 保持模拟玩家存活，避免用大量已死亡、实际未参与移动的连接虚报负载。
config.roles.shooter.maxHp = 1000
writeFileSync(cfg, JSON.stringify(config))
const options = { windowsHide: true, env: { ...process.env, EDITOR_PORT: '0', WS_LOOPBACK_ONLY: '1', PYTHONUTF8: '1' } }
let server, port
const sockets = []

async function start(file) {
  const probe = createServer().listen(0, '127.0.0.1')
  await once(probe, 'listening')
  port = probe.address().port
  await new Promise(resolve => probe.close(resolve))
  server = spawn(exe, ['--config', cfg, '--data', file], {
    ...options, env: { ...options.env, PORT: String(port) }, stdio: ['ignore', 'pipe', 'inherit'],
  })
  await serverReady(server, port)
  server.stdout.on('data', text => {
    for (const line of text.toString().split(/\r?\n/)) if (line.includes('[metrics]')) console.log(line)
  })
}
async function stop() {
  for (const socket of sockets.splice(0)) socket.close()
  if (server?.exitCode === null && server.signalCode === null && server.kill()) await once(server, 'exit')
  server = undefined
}
function command(bin, args, success = true) {
  const result = spawnSync(bin, args, { ...options, encoding: 'utf8', timeout: 10000 })
  if (result.error) throw result.error
  assert.equal(result.status === 0, success, '子进程结果不符合预期: ' + result.status)
  return result.stdout
}
async function connect() {
  const ws = new WebSocket('ws://127.0.0.1:' + port + '/ws')
  sockets.push(ws)
  const queue = []
  const peer = {
    frames: 0, corrections: 0, last: undefined,
    send(type, data = {}) { ws.send(JSON.stringify({ type, ...data })) },
    close() { ws.close() },
    async take(type, check = () => true) {
      const until = Date.now() + 8000
      while (Date.now() < until) {
        const i = queue.findIndex(m => m.type === type && check(m))
        if (i !== -1) return queue.splice(i, 1)[0]
        await delay(10)
      }
      throw Error('等待 ' + type + ' 超时')
    },
  }
  ws.onmessage = e => {
    const msg = JSON.parse(e.data)
    if (msg.type === 'positions') {
      const position = msg.players.find(p => p.id === peer.id)
      if (position) { peer.last = position; peer.frames++ }
      return
    }
    if (msg.type === 'positionCorrection') peer.corrections++
    if (['authResult', 'welcome', 'account', 'shopResult', 'goalResult', 'positionCorrection', 'skillUsed',
         'room', 'roomStarted', 'roomError', 'joinFailed', 'itemUsed', 'siegeInit', 'siege', 'arena'].includes(msg.type)) queue.push(msg)
  }
  await once(ws, 'open', { signal: AbortSignal.timeout(6000) })
  return peer
}
const identity = i => ({ username: 'runTest' + i, password: 'fixture-only' })
async function auth(index, action) {
  const p = await connect()
  p.send(action, typeof index === 'string' ? { token: index } : identity(index))
  const result = await p.take('authResult')
  assert.ok(result.ok, result.reason)
  p.token = result.token
  p.account = (await p.take('account')).account
  return p
}
async function enter(p) {
  p.send('join', { mode: 'team', role: 'shooter', token: p.token })
  const welcome = await p.take('welcome')
  p.id = welcome.selfId
  p.spawn = welcome.players.find(a => a.id === p.id)
  p.world = welcome.world
  return p
}
async function lockedDatabase(file, verify) {
  const locker = spawn(python, ['-u', '-c', 'import sqlite3,sys; c=sqlite3.connect(sys.argv[1]); c.execute("BEGIN IMMEDIATE"); print("ready"); sys.stdin.readline(); c.rollback()', file], options)
  try {
    await once(locker.stdout, 'data', { signal: AbortSignal.timeout(4000) })
    await verify()
  } finally {
    if (locker.exitCode === null) {
      const exit = once(locker, 'exit')
      locker.stdin.end('\n')
      await exit
    }
  }
}

async function journalTests(original, first, migrate) {
  // 仅改临时账号数据模拟跨日，不调整电脑时钟。昨天已领的每日奖励应重新开放，永久成就不变。
  const fixture = join(dir, 'journey.json')
  const dest = join(dir, 'journey.sqlite3')
  const raw = JSON.parse(original.toString('utf8'))
  const j = raw.accounts[0].journey
  // 用没有 RC5 攻防字段的旧格式迁移，新增统计不得阻断登录或污染历史。
  for (const key of ['siegeStarts','siegeDrops','siegeAgain','duelDone','duelAttackWin','soloDone','soloWin','siegeFirst','siegeFirstDone'])
    delete j.counts[key]
  const today = first.account.journey.day
  const yesterday = new Date(Date.parse(today) - 86400000).toISOString().slice(0, 10)
  j.registered = yesterday
  j.days = [
    { date: yesterday, counts: { ...j.counts, entered: 1, clears: 1, claimed: 2 }, ids: ['patrol'] },
    { date: today, counts: { ...j.counts, entered: 1, clears: 2, kills: 6 }, ids: [] },
  ]
  j.ids = ['dawn']
  Object.assign(j.counts, { entered: 2, clears: 3, kills: 6, claimed: 2 })
  writeFileSync(fixture, JSON.stringify(raw))
  migrate(fixture, dest, true)
  await start(dest)
  const a = await auth(first.token, 'auth')
  const b = await auth(first.token, 'auth')
  const goal = (account, id) => account.journey.goals.find(g => g.id === id)
  assert.ok(goal(a.account, 'dawn').claimed)
  assert.equal(goal(a.account, 'patrol').claimed, false)
  const claim = (peer, id, day = today) => peer.send('claimGoals', { id, day })
  for (const [id, day] of [['all', yesterday], ['unknown', today], ['dawn', today]]) {
    claim(a, id, day)
    assert.equal((await a.take('goalResult')).ok, false)
    assert.deepEqual((await a.take('account')).account, a.account)
  }
  await lockedDatabase(dest, async () => {
    claim(a, 'all')
    const error = await a.take('goalResult')
    assert.equal(error.ok, false)
    assert.match(error.reason, /存档/)
    assert.deepEqual((await a.take('account')).account, a.account)
  })
  claim(a, 'patrol')
  claim(b, 'patrol')
  const results = await Promise.all([a.take('goalResult'), b.take('goalResult')])
  assert.equal(results.filter(r => r.ok).length, 1)
  assert.equal(results.reduce((sum, r) => sum + r.gold, 0), 20)
  for (const p of [a, b]) {
    const updated = (await p.take('account')).account
    assert.ok(goal(updated, 'patrol').claimed)
    assert.equal(updated.gold, first.account.gold + 20)
  }
  claim(a, 'all')
  const all = await a.take('goalResult')
  assert.deepEqual([all.ok, all.count, all.gold, all.diamonds], [true, 2, 25, 1])
  const output = command(exe, ['--config', cfg, '--stats', '--data', dest])
  assert.ok(!output.includes(first.token) && !output.includes(identity(0).username))
  const stats = JSON.parse(output)
  assert.equal(stats.days.length, 7)
  assert.equal(stats.days[0].nextDay, undefined)
  assert.equal(stats.days[1].newUsers, 1)
  assert.equal(stats.days[1].nextDay, 1)
  assert.deepEqual([stats.days[1].siegeFirst, stats.days[1].siegeStarts, stats.days[1].duelDone], [0,0,0])
  assert.deepEqual([stats.days[0].claimants, stats.days[0].active, stats.days[0].repeat], [1, 1, 1])
  await stop()
  await start(dest)
  const back = await auth(first.token, 'auth')
  assert.equal(back.account.gold, first.account.gold + 45)
  assert.equal(back.account.diamonds, first.account.diamonds + 1)
  assert.ok(back.account.journey.goals.filter(g => g.daily).every(g => g.claimed))
  claim(back, 'all')
  assert.equal((await back.take('goalResult')).ok, false)
  await stop()
  console.log('跨日、双端同时领取、写锁回滚、成就去重、重启、七日汇总与次日参战口径通过')
}

// 同一账号可以多端查看大厅，但不能在同一局占用多个席位。
async function twoWindows() {
  const file = join(dir, 'two-windows.sqlite3')
  await start(file)
  const a = await auth(30, 'register')
  const b = await auth(a.token, 'auth')
  const other = await auth(31, 'register')
  const sync = async () => {
    const result = await a.take('shopResult')
    assert.ok(result.ok, result.reason)
    const own = (await a.take('account')).account
    assert.deepEqual((await b.take('account')).account, own)
    return own
  }
  a.send('buy', { kind: 'item', id: 'bomb', count: 1 })
  const bought = await sync()
  assert.equal(bought.items.bomb, 1)
  assert.equal(bought.gold, a.account.gold - config.items.bomb.price.gold)
  a.send('setLoadout', { skills: ['dash','star'], item: 'bomb' })
  assert.equal((await sync()).loadout.item, 'bomb')
  a.send('createRoom', { role: 'tank' })
  const { room } = await a.take('room')
  b.send('joinRoom', { room: room.id, role: 'shooter' })
  assert.match((await b.take('roomError')).reason, /账号已在房间中/)
  other.send('joinRoom', { room: room.id, role: 'tank' })
  const seats = (await a.take('room')).room.members
  assert.deepEqual(seats.map(m => m.name), [identity(30).username, identity(31).username])
  a.send('leaveRoom')
  await other.take('room', m => m.room.members.length === 1)
  await enter(a)
  b.send('join', { mode:'team', team:'blue', role:'shooter', token:b.token })
  assert.match((await b.take('joinFailed')).reason, /已在团队对战/)
  a.send('ready')
  a.send('useItem', { dirX: 1, dirY: 0 })
  assert.equal((await a.take('itemUsed')).left, 0)
  const after = (await b.take('account')).account
  assert.equal(after.items.bomb, 0)
  assert.equal(after.loadout.item, undefined)
  b.send('setLoadout', { skills: ['star'], item: after.loadout.item })
  assert.ok((await b.take('shopResult')).ok)
  assert.deepEqual((await b.take('account')).account.loadout.skills, ['star'])
  // 其他账号不能收到前两个窗口的账号快照。
  other.send('refreshGoals')
  assert.deepEqual((await other.take('account')).account, other.account)
  a.close()
  await delay(250)
  await enter(b)
  await stop()
  await start(file)
  const back = await auth(a.token, 'auth')
  assert.deepEqual(back.account.loadout, { skills: ['star'] })
  assert.equal(back.account.items.bomb, 0)
  assert.equal(back.account.gold, bought.gold)
  await stop()
  console.log('双窗口购买同步、余额隔离、同局去重、离开换端、末件道具清槽与重启换技通过')
}

// 用正式版移动校验和真实结算路径，验证每个席位独立计分，重启后不能再领。
async function participation() {
  const file = join(dir, 'participation.sqlite3')
  const quick = structuredClone(config)
  quick.siege.core.durationMs = 10000
  quick.arena.roundSeconds = 15
  writeFileSync(cfg, JSON.stringify(quick))
  try {
    await start(file)
    const [attacker, idle, guard, near, walked] = await Promise.all(
      [10, 11, 12, 13, 14].map(n => auth(n, 'register')))
    async function play(mode, group) {
      const siege = mode === 'siege'
      const [host] = group
      host.send('createRoom', siege ? { siegeSize: 3, siegeMap: 1, attacker: true } : { arenaSize: 2 })
      const { room } = await host.take('room')
      for (const p of group.slice(1)) {
        p.send('joinRoom', { room: room.id, role: 'tank' })
        await p.take('room')
      }
      host.send('startRoom')
      for (const p of group) {
        await p.take('roomStarted')
        p.send('join', { mode, party: room.id, role: 'tank', token: p.token })
        const init = await p.take(siege ? 'siegeInit' : 'welcome')
        if (!siege) p.spawn = init.players.find(a => a.id === init.selfId)
        p.send('ready', { tides: true })
      }
      const state = m => siege ? m : m.arena
      await host.take(mode, m => state(m).phase === 'countdown')
      if (siege) idle.send('siegeOrder', { spell: 'ice', x: 800, y: 500 })
      else near.send('attack', { dirX: 1, dirY: 0 })
      await host.take(mode, m => state(m).phase === 'playing')
      if (siege) {
        idle.send('siegeMove', { dx: 0, dy: 0 })
        idle.send('siegePlace', { kind: 'wall', x: 800, y: 500 }) // 水晶上不可建造
        attacker.send('siegeOrder', { spell: 'drum', x: 800, y: 500 })
        guard.send('siegeMove', { dx: 1, dy: 0 })
        await delay(250)
        guard.send('siegeMove', { dx: 1, dy: 0 })
      } else {
        near.send('move', { x: near.spawn.x + 800, y: near.spawn.y })
        await near.take('positionCorrection')
        for (let i = 0; i < 8; i++) {
          await delay(100)
          for (const p of group) {
            const offset = i === 7 && p === near ? 1 : (i % 2 ? 0 : 4)
            p.send('move', { x: p.spawn.x + offset, y: p.spawn.y })
          }
        }
      }
      await Promise.all(group.map(async p => {
        let end
        do { end = state(await p.take(mode)) } while (end.phase !== 'finished')
        if (siege) {
          assert.equal(end.concluded, true)
          assert.equal(end.tides, undefined, '有多名真人时强制使用标准规则')
          assert.ok(end.turns.elapsed >= 10000)
          assert.equal(end.winner, 'defend')
          assert.equal(end.participated, p !== idle)
        } else {
          assert.equal(p.corrections, p === near ? 1 : 0)
          assert.equal(end.scores.find(row => row.name === identity(p === near ? 13 : 14).username).participated, p === walked)
        }
        p.send('ready')
        p.close()
      }))
    }
    await Promise.all([play('siege', [attacker, idle, guard]), play('arena', [near, walked])])
    for (const restarted of [false, true]) {
      if (restarted) {
        await stop()
        await start(file)
      }
      for (const p of [attacker, idle, guard, near, walked]) {
        const eligible = p !== idle && p !== near
        const back = await auth(p.token, 'auth')
        const { journey, gold } = back.account
        const progress = id => journey.goals.find(g => g.id === id).progress
        assert.equal(progress('patrol'), Number(eligible))
        assert.equal(progress('crystal'), Number(p === guard))
        assert.equal(gold, p.account.gold + (eligible && restarted ? 20 : 0))
        back.send('claimGoals', { day: journey.day, id: 'patrol' })
        const result = await back.take('goalResult')
        assert.equal(result.ok, eligible && !restarted)
        assert.equal(result.gold, result.ok ? 20 : 0)
      }
    }
    const report = JSON.parse(command(exe, ['--config', cfg, '--stats', '--data', file])).days[0]
    assert.deepEqual([report.duelDone, report.duelAttackWin, report.siegeStarts, report.siegeUsers], [1, 0, 3, 2])
    console.log('同队独立结算、输局完赛、无效指令、31/32 移动边界、重启防重复领奖通过')
  } finally {
    await stop()
    writeFileSync(cfg, JSON.stringify(config))
  }
}

async function tideRounds() {
  const file = join(dir, 'tides.sqlite3')
  const quick = structuredClone(config)
  Object.assign(quick.siege.core, { durationMs: 18000, maxHp: 10000 })
  writeFileSync(cfg, JSON.stringify(quick))
  try {
    await start(file)
    async function solo(p, attack, rematch = false) {
      p.send('createRoom', { siegeSize: 2, siegeMap: 1, attacker: attack, botAttacker: !attack, botDefenders: Number(attack) })
      const { room } = await p.take('room')
      p.send('startRoom')
      await p.take('roomStarted')
      p.send('join', { mode: 'siege', role: 'shooter', token: p.token, party: room.id })
      await p.take('siegeInit')
      p.send('ready', { tides: true })
      const start = await p.take('siege', m => m.phase === 'playing')
      assert.deepEqual(start.tides.picked, [])
      assert.equal(start.tides.aid, attack ? 0 : 5)
      if (rematch) { p.close(); return }
      if (attack) p.send('siegeOrder', { spell: 'drum', x: 800, y: 500 })
      let s
      do { s = await p.take('siege') } while (!s.tides?.offers && s.phase !== 'finished')
      const { offers, round } = s.tides
      assert.equal(round, 1)
      assert.equal(new Set(offers).size, 3)
      const pick = (key, n = round) => p.send('siegePick', { key, round: n })
      pick('unknown')
      pick(offers[1], 0)
      p.send('siegeMove', { dx: 1, dy: 0 })
      const frozen = await p.take('siege', m => m.tides.wait < 9500)
      assert.deepEqual([frozen.ms, frozen.hp, frozen.units], [s.ms, s.hp, s.units])
      assert.deepEqual(frozen.tides.picked, [])
      if (attack) { pick(offers[2]); pick(offers[0]) }
      do { s = await p.take('siege') } while (s.phase !== 'finished')
      assert.deepEqual(s.tides.picked, [offers[attack ? 2 : 0]])
      assert.equal(s.participated, attack, '暂停时的操作与自动选牌不应替玩家获得完赛奖励')
      p.close()
      if (attack) await solo(await auth(p.token, 'auth'), true, true)
    }
    await Promise.all([solo(await auth(81, 'register'), true), solo(await auth(82, 'register'), false)])
    await stop()
    const day = JSON.parse(command(exe, ['--config', cfg, '--stats', '--data', file])).days[0]
    assert.deepEqual([day.siegeFirst, day.siegeFirstDone], [2, 1])
    assert.deepEqual([day.siegeStarts, day.siegeUsers, day.siegeAgain, day.siegeDrops, day.soloDone, day.duelDone],
      [3, 1, 1, 1, 1, 0])
    console.log('单人潮印：暂停、无效与重复选择、超时、挂机隔离、重开与中退统计通过')
  } finally {
    await stop()
    writeFileSync(cfg, JSON.stringify(config))
  }
}

async function cancelledMatch(mode, beforeStart = false) {
  await start(join(dir, mode + (beforeStart ? '-countdown' : '') + '.sqlite3'))
  const host = await auth(0, 'register')
  const guest = await auth(1, 'register')
  host.send('createRoom', mode === 'siege' ? { siegeSize: 2, siegeMap: 1, attacker: true } : { arenaSize: 2 })
  const { room } = await host.take('room', m => m.room?.id)
  guest.send('joinRoom', { room: room.id, role: 'tank' })
  await guest.take('room', m => m.room?.members.length === 2)
  host.send('startRoom')
  for (const p of [host, guest]) {
    await p.take('roomStarted')
    p.send('join', { token: p.token, mode, role: 'tank', party: room.id })
    await p.take(mode === 'siege' ? 'siegeInit' : 'welcome')
    p.send('ready')
  }
  const phase = m => mode === 'siege' ? m.phase : m.arena.phase
  await host.take(mode, m => phase(m) === (beforeStart ? 'countdown' : 'playing'))
  guest.close()
  const end = await host.take(mode, m => phase(m) === 'finished')
  const result = mode === 'siege' ? end : end.arena
  if (beforeStart) {
    assert.equal(result.winner, '')
    assert.match(result.reason, /取消/)
  } else assert.equal(result.winner, mode === 'siege' ? 'attack' : identity(0).username)
  if (mode === 'siege') {
    assert.equal(end.concluded, false)
    assert.deepEqual(end.crossings, [])
  }
  for (const p of [host, guest]) {
    const journal = (await auth(p.token, 'auth')).account.journey
    for (const id of ['duelist', 'crystal', 'patrol']) assert.equal(journal.goals.find(g => g.id === id).progress, 0)
  }
  await stop()
  console.log(mode + (beforeStart ? ' 倒计时退出取消' : ' 中途离开判负') + '，双方均不计入完赛与胜利通过')
}

async function storage() {
  await start(old)
  const first = await auth(0, 'register')
  await stop()
  const original = readFileSync(old)
  const migrate = (source, dest, ok) => command(exe, ['--config', cfg, '--import-json', source, '--data', dest], ok)
  await journalTests(original, first, migrate)
  const invalid = JSON.parse(original.toString('utf8'))
  invalid.accounts.push(invalid.accounts[0])
  const corrupt = join(dir, 'duplicate.json')
  writeFileSync(corrupt, JSON.stringify(invalid))
  migrate(corrupt, db, false)
  invalid.accounts.pop()
  invalid.accounts[0].gold = -1
  writeFileSync(corrupt, JSON.stringify(invalid))
  migrate(corrupt, db, false)
  const legacy = join(dir, 'legacy.json')
  const previous = JSON.parse(original.toString('utf8'))
  delete previous.accounts[0].journey
  previous.accounts[0].loadout.item = 'bomb' // 旧存档残留已用完的道具。
  writeFileSync(legacy, JSON.stringify(previous))
  migrate(legacy, db, true)
  migrate(old, db, false)
  assert.ok(readFileSync(old).equals(original))
  await start(db)
  const p = await auth(first.token, 'auth')
  assert.deepEqual(p.account, first.account)
  // 临时库独占写事务，验证服务端在锁冲突时不会发货或扣款。
  await lockedDatabase(db, async () => {
    p.send('buy', { kind: 'relic', id: 'shell' })
    assert.equal((await p.take('shopResult')).ok, false)
    assert.deepEqual((await auth(first.token, 'auth')).account, first.account)
  })
  p.send('buy', { kind: 'relic', id: 'shell' })
  assert.equal((await p.take('shopResult')).ok, true)
  const bought = (await p.take('account')).account
  assert.deepEqual(bought.relics, ['shell'])
  const backup = (...args) => command(python, ['deploy/backup.py', ...args])
  for (let i = 0; i < 3; i++) backup('backup', db, snapshots, '--keep', '2')
  assert.equal(readdirSync(snapshots).length, 2)
  const snap = join(snapshots, readdirSync(snapshots).sort().at(-1))
  backup('restore', snap, restored)
  command(python, ['deploy/backup.py', 'restore', snap, restored], false)
  await stop()
  await start(restored)
  const back = await auth(0, 'login')
  assert.deepEqual(back.account, bought)
  for (let i = 0; i < 7; ++i) await auth(0, 'login')
  const expired = await connect()
  expired.send('auth', { token: first.token })
  assert.equal((await expired.take('authResult')).ok, false)
  for (const s of sockets) if (s !== sockets[0]) s.close()
  sockets.splice(1)
  assert.ok(readFileSync(old).equals(original))
  console.log('迁移、重复账号拒绝、禁止覆盖、令牌、写锁回滚、在线快照轮换、异库恢复及重启登录通过')
  return back
}

async function movement(peer) {
  const { x, y } = peer.spawn
  peer.send('move', { x: x + 1, y })
  await delay(140)
  assert.equal(peer.last?.x, x + 1)
  peer.send('move', { x: x + 800, y })
  assert.equal((await peer.take('positionCorrection')).x, x + 1)
  // 沿最短可走路径到障碍前一格，完成后尝试正常速度进入不可走格。
  const { seed, width, height, tileSize: tile } = peer.world
  const map = command(exe, ['--dump-map', seed, String(width), String(height)]).trim().split(/\r?\n/)
  const path = [[Math.floor(x / tile), Math.floor(y / tile)]]
  const blocked = (a, b) => !'0126'.includes(map[b]?.[a] ?? 'X')
  const dirs = [[1,0], [-1,0], [0,1], [0,-1]]
  let direction
  for (let n = 0; n < width; n++) {
    const [a,b] = path.at(-1)
    direction = dirs.find(([dx,dy]) => blocked(a + dx, b + dy))
    if (direction) break
    path.push([a + 1,b])
  }
  assert.ok(direction)
  for (const [a,b] of path.slice(1)) {
    await delay(205)
    peer.send('move', { x: (a + .5) * tile, y: (b + .5) * tile })
  }
  await delay(360)
  const [a,b] = path.at(-1), [dx,dy] = direction
  const wall = { x: (a + .5) * tile, y: (b + .5) * tile }
  if (path.length === 1) wall.x++
  assert.equal(peer.corrections, 1)
  peer.send('move', { x: wall.x + dx * 12, y: wall.y + dy * 12 })
  const correction = await peer.take('positionCorrection')
  assert.equal(correction.x, wall.x)
  assert.equal(correction.y, wall.y)
  assert.equal(peer.corrections, 2)
  console.log('正式版：正常移动同步、超距拒绝、障碍碰撞和位置纠正通过')
}

async function dash(peers) {
  const { seed, width, height, tileSize } = peers[0].world
  const map = command(exe, ['--dump-map', seed, String(width), String(height)]).trim().split(/\r?\n/)
  for (const p of peers) {
    const { x, y } = p.spawn
    const col = Math.floor(x / tileSize), row = Math.floor(y / tileSize)
    for (const [dx,dy] of [[1,0], [-1,0], [0,1], [0,-1]]) {
      if (![1, 2].every(i => '0126'.includes(map[row + dy*i]?.[col + dx*i] ?? 'X'))) continue
      const target = { x: x + 64*dx, y: y + 64*dy }
      p.send('move', target)
      await p.take('positionCorrection')
      p.send('skill', { slot: 0, dirX: dx, dirY: dy })
      assert.equal((await p.take('skillUsed')).skill, 'dash')
      p.send('move', target)
      await delay(160)
      assert.deepEqual(p.last, { ...target, id: p.id })
      console.log('相同路径：未使用技能时超距纠正，合法冲刺后同步通过')
      return
    }
  }
  throw Error('没有可检验冲刺的出生点')
}

try {
  await twoWindows()
  await participation()
  await tideRounds()
  await cancelledMatch('arena', true)
  await cancelledMatch('siege', true)
  await cancelledMatch('arena')
  await cancelledMatch('siege')
  const back = await storage()
  await movement(await enter(back))
  const peers = []
  for (let i = 1; i <= users; i += 4) {
    peers.push(...await Promise.all(Array.from({ length: Math.min(4, users - i + 1) }, (_, j) => auth(i+j, 'register').then(enter))))
  }
  const begin = performance.now()
  for (let i = 0; i < rounds; i++) {
    for (const p of peers) {
      p.send('move', { x: p.spawn.x + i % 2, y: p.spawn.y })
      if (i % 10 === 0) p.send('attack', { dirX: 1, dirY: 0 })
    }
    await delay(50)
  }
  await delay(250)
  assert.ok(sockets.every(s => s.readyState === WebSocket.OPEN))
  assert.ok(peers.every(p => p.frames >= rounds * .65 && p.corrections === 0))
  assert.equal(server.exitCode, null)
  console.log('本机团队战：' + users + ' 个活跃客户端，' + rounds + ' 轮，' + (users * rounds) +
    ' 次移动，耗时 ' + ((performance.now() - begin) / 1000).toFixed(1) + 's，零断线，正常移动零纠正，最少回传帧 ' +
    Math.min(...peers.map(p => p.frames)))
  await dash(peers)
} finally {
  await stop()
  rmSync(dir, { recursive: true, force: true, maxRetries: 3 })
}
