// Node 22+，先编译服务端。只对回环地址和临时存档运行，不依赖客户端或浏览器。
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { serverReady } from './test-server-ready.mjs'

const exe = process.env.FIXTURE_TEST_EXE ?? ('server/build/wilderness-fixtures' + (process.platform === 'win32' ? '.exe' : ''))
const reservation = createServer().listen(0, '127.0.0.1')
await once(reservation, 'listening')
const { port } = reservation.address()
await new Promise(resolve => reservation.close(resolve))
const dir = mkdtempSync(join(tmpdir(), 'ws-expedition-'))
const sockets = []
let server, sweep

async function connect() {
  const ws = new WebSocket('ws://127.0.0.1:' + port + '/ws')
  sockets.push(ws)
  const messages = []
  ws.onmessage = e => messages.push(JSON.parse(e.data))
  await once(ws, 'open', { signal: AbortSignal.timeout(5000) })
  return {
    send: (type, fields = {}) => ws.send(JSON.stringify({ type, ...fields })),
    async take(type, check = () => true, timeout = 5000) {
      const deadline = Date.now() + timeout
      while (Date.now() < deadline) {
        const index = messages.findIndex(m => m.type === type && check(m))
        if (index >= 0) return messages.splice(index, 1)[0]
        await delay(15)
      }
      throw Error('等待 ' + type + ' 超时，收到 ' + [...new Set(messages.map(m => m.type))].join(','))
    },
    close: () => ws.close(),
  }
}

async function player(username) {
  const ws = await connect()
  ws.send('register', { username, password: 'test-only' })
  const { token } = await ws.take('authResult')
  assert.ok(token)
  assert.equal((await ws.take('lobby')).supportsExpedition, true)
  return { ws, username, token }
}

const run = (c, p) => c.runs.find(r => r.name === p.username)
function checkOffers(c, p) {
  const r = run(c, p)
  assert.equal(c.draftOpen, true)
  assert.equal(r.offers.length, 3)
  assert.equal(new Set(r.offers).size, 3)
  assert.ok(r.offers.every(k => !r.perks.includes(k)))
  return r.offers
}
function pick(p, c, key) {
  p.ws.send('pickPerk', { epoch: c.epoch, wave: c.wave, key })
}

async function retryCheckpoint() {
  const solo = await player('fireRetry')
  const { ws, token } = solo
  ws.send('createRoom', { expedition: true })
  const { room } = await ws.take('room')
  ws.send('startRoom')
  await ws.take('roomStarted')
  ws.send('join', { mode: 'campaign', role: 'shooter', party: room.id, token })
  const { campaign: intro } = await ws.take('welcome')
  const choice = checkOffers(intro, solo)[0]
  pick(solo, intro, choice)
  const { monster } = await ws.take('monsterSpawned')
  ws.send('move', { x: monster.x + 4, y: monster.y })
  const first = await ws.take('playerKilled')
  assert.equal(first.respawnMs, 3000)
  await ws.take('playerRespawned')
  const { campaign: failed } = await ws.take('campaign', m => m.campaign.phase === 'failed')
  assert.deepEqual(run(failed, solo).perks, [choice])
  const { campaign: retry } = await ws.take('levelStart', () => true, 6500)
  assert.equal(retry.level, intro.level)
  assert.notEqual(retry.epoch, intro.epoch)
  assert.deepEqual(run(retry, solo).perks, [])
  const options = checkOffers(retry, solo)
  pick(solo, intro, options[0])
  pick(solo, retry, options[1])
  const { campaign: confirmed } = await ws.take('campaign', m => m.campaign.epoch === retry.epoch && run(m.campaign, solo).picked)
  assert.deepEqual(run(confirmed, solo).perks, [options[1]])
  ws.close()
  console.log('单人复活、团灭重试回滚本关强化、旧轮次拒绝通过')
}

try {
  const config = JSON.parse(readFileSync('shared/game-config.json', 'utf8'))
  // 与常规闯关回归相同的清场配置，仅缩短临时服的战斗时间，保留真实发牌倒计时。
  Object.assign(config.roles.assassin, { maxHp: 1000, range: 500, arc: 360, damage: 100, cooldown: 100, lunge: 0 })
  Object.assign(config.monsters.slime, { damage: 30, cooldown: 200 })
  const file = join(dir, 'config.json')
  writeFileSync(file, JSON.stringify(config))
  server = spawn(exe, ['--config', file, '--data', join(dir, 'accounts.json')], {
    env: { ...process.env, PORT: String(port), EDITOR_PORT: '0', WS_LOOPBACK_ONLY: '1' },
    windowsHide: true, stdio: ['ignore', 'pipe', 'inherit'],
  })
  await serverReady(server, port)
  const [host, guest, other] = await Promise.all(['fireHost', 'fireGuest', 'classic'].map(player))
  const h = host.ws
  h.send('createRoom', { expedition: true })
  const { room } = await h.take('room')
  assert.equal(room.expedition, true)
  guest.ws.send('joinRoom', { room: room.id })
  assert.equal((await guest.ws.take('room')).room.expedition, true)
  h.send('startRoom')
  const enter = (p, resume = false) => p.ws.send('join', {
    mode: 'campaign', role: 'assassin', token: p.token, party: room.id, resume,
  })
  for (const p of [host, guest]) {
    await p.ws.take('roomStarted')
    enter(p)
    p.welcome = await p.ws.take('welcome')
  }
  enter(other, true)
  await other.ws.take('joinFailed')
  other.ws.send('join', { mode: 'campaign', role: 'shooter', token: other.token })
  const classic = (await other.ws.take('welcome')).campaign
  assert.equal(classic.expedition, undefined)
  assert.equal(run(classic, other).offers, undefined)
  other.ws.close()

  async function resumeGuest() {
    guest.ws.close()
    await h.take('playerLeft', m => m.id === guest.welcome.selfId)
    guest.ws = await connect()
    enter(guest, true)
    guest.welcome = await guest.ws.take('welcome')
    return guest.welcome
  }
  const state = async (check, ms) => (await h.take('campaign', m => check(m.campaign), ms)).campaign
  const intro = guest.welcome.campaign
  assert.equal(intro.expedition, true)
  assert.equal(intro.phase, 'intro')
  assert.equal(intro.wave, 0)
  const offered = checkOffers(intro, guest)
  const auto = checkOffers(intro, host)[0]
  assert.deepEqual(run((await resumeGuest()).campaign, guest).offers, offered)
  pick(guest, { ...intro, epoch: intro.epoch - 1 }, offered[0])
  pick(guest, { ...intro, wave: 1 }, offered[0])
  for (const key of ['unknown', 'keep', offered[1], offered[2]]) pick(guest, intro, key)
  await state(c => run(c, guest)?.picked === offered[1])
  const reconnect = (await resumeGuest()).campaign
  assert.deepEqual(run(reconnect, guest).offers, offered)
  assert.deepEqual(run(reconnect, guest).perks, [offered[1]])
  assert.equal(run(reconnect, guest).picked, offered[1])
  assert.equal(run(reconnect, host).picked, '')
  assert.ok(reconnect.phaseMs < intro.phaseMs)
  const first = await state(c => c.phase === 'fighting' && c.wave === 1, 12000)
  assert.equal(first.draftOpen, false)
  assert.deepEqual(run(first, host).perks, [auto])
  assert.deepEqual(run(first, guest).perks, [offered[1]])
  guest.ws.send('move', { x: 500, y: 500 })
  guest.ws.send('skill', { slot: 1, dirX: 1, dirY: 0 })
  const cast = await guest.ws.take('skillUsed', m => m.id === guest.welcome.selfId)
  const back = await resumeGuest()
  assert.ok(back.loadout.skills[1].remainingMs > 0 && back.loadout.skills[1].remainingMs <= cast.cooldown)
  assert.equal(back.players.find(p => p.id === back.selfId).x, 500)
  console.log('经典模式隔离、选牌校验、断线保留候选与选择、超时托管、位置和冷却恢复通过')

  const corners = [[320, 320], [832, 320], [832, 832], [320, 832]]
  let step = 0
  sweep = setInterval(() => {
    const [x, y] = corners[step++ % corners.length]
    h.send('move', { x, y })
    h.send('attack', { dirX: 1, dirY: 0 })
  }, 135)
  for (const wave of [1, 2]) {
    const draft = await state(c => c.wave === wave && c.phase === 'break' && c.draftOpen)
    for (const p of [host, guest]) {
      const options = checkOffers(draft, p)
      pick(p, intro, options[1])
      pick(p, draft, options[0])
    }
    const next = await state(c => c.phase === 'fighting' && c.wave === wave + 1)
    for (const p of [host, guest]) {
      const prev = run(draft, p)
      assert.deepEqual(run(next, p).perks, [...prev.perks, prev.offers[0]])
    }
  }
  const clear = await state(c => c.phase === 'cleared')
  clearInterval(sweep)
  assert.equal(run(clear, guest).earnedClear, true, '同关重连应保留断线前的参战记录')
  const paid = await resumeGuest()
  assert.equal(run(paid.campaign, guest).earnedClear, true)
  assert.equal(run(paid.campaign, guest).shards, run(clear, guest).shards)
  const again = await resumeGuest()
  assert.equal(again.loadout.gold, paid.loadout.gold)
  assert.equal(again.loadout.diamonds, paid.loadout.diamonds)
  assert.equal(run(again.campaign, guest).shards, run(clear, guest).shards)
  const journal = await connect()
  journal.send('auth', { token: host.token })
  const { account: before } = await journal.take('account')
  const { goals, day } = before.journey
  const score = id => goals.find(g => g.id === id).progress
  assert.equal(score('dawn'), 1)
  assert.equal(score('spark'), 1)
  assert.equal(score('patrol'), 1)
  assert.ok(score('hunt') > 0)
  journal.send('claimGoals', { day, id: 'spark', target: 1, gold: 2000 })
  assert.equal((await journal.take('goalResult')).ok, false)
  const denied = (await journal.take('account')).account
  assert.equal(denied.gold, before.gold)
  const amount = goals.filter(g => g.progress >= g.target).reduce((n,g) => n + g.gold, 0)
  journal.send('claimGoals', { day, id: 'all' })
  journal.send('claimGoals', { day, id: 'all' })
  assert.equal((await journal.take('goalResult')).gold, amount)
  assert.equal((await journal.take('goalResult')).ok, false)
  const after = (await journal.take('account')).account
  assert.equal(after.gold, before.gold + amount)
  assert.ok(after.journey.goals.find(g => g.id === 'patrol').claimed)
  journal.close()
  console.log('真实过关累计每日任务和成就、未达标拒绝、批量领取和重复提交通过')
  h.send('camp', { action: 'next', epoch: clear.epoch, revision: run(clear, host).revision })
  const { campaign: second } = await h.take('levelStart')
  assert.equal(second.level, 2)
  const replacement = checkOffers(second, guest)[2]
  pick(host, second, 'keep')
  pick(guest, second, replacement)
  const result = await state(c => c.epoch === second.epoch && c.phase === 'fighting')
  assert.deepEqual(run(result, host).perks, run(clear, host).perks)
  assert.deepEqual(run(result, guest).perks, [...run(clear, guest).perks.slice(1), replacement])
  console.log('三波清场、过期提交、营地过关、满槽保留与替换通过')
  h.close()
  guest.ws.close()
  await retryCheckpoint()
} finally {
  clearInterval(sweep)
  for (const ws of sockets) ws.close()
  if (server?.exitCode === null && server.kill()) await once(server, 'exit')
  rmSync(dir, { recursive: true, force: true, maxRetries: 3 })
}
