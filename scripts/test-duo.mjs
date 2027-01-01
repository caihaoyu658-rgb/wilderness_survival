// 使用 Node 22+ 和 FIXTURE_TEST_EXE 指定的测试服务端，仅在本机临时存档中运行。
// node scripts/test-duo.mjs --timed 额外运行限时平局和蓝队领先两局。
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { heroServer } from './hero-fixture.mjs'

let server

async function player(name) {
  const client = await server.connect(name)
  client.send('register', { username: name, password: 'test-only' })
  const { token, reason } = await client.take('authResult')
  assert.ok(token, reason)
  await client.take('account')
  return { ...client, name, token }
}

async function create(host) {
  host.send('createRoom', { arenaSize: 4, role: 'tank' })
  const { room } = await host.take('room')
  assert.equal(room.hostId, room.selfId)
  assert.equal(room.arena, true)
  assert.equal(room.maxPlayers, 4)
  assert.deepEqual(room.members.map(m => m.team), ['red'])
  return room.id
}

async function enter(p, id) {
  p.send('joinRoom', { room: id, role: 'tank' })
  const { room } = await p.take('room', m => m.room.id === id)
  p.seat = room.selfId
  return room
}

async function refused(p, type, fields) {
  p.send(type, fields)
  await p.take('roomError')
}

async function cannotPlay(p, party, role = 'tank') {
  const client = await server.connect(p.name + ' 未授权进场')
  client.send('join', { mode: 'arena', party, role, token: p.token })
  await client.take('joinFailed')
  await client.close()
}

async function handover() {
  const [host, next, guest] = await Promise.all(['first', 'second', 'third'].map(player))
  const id = await create(host)
  const old = await server.connect('旧版大厅')
  old.send('auth', { token: next.token, supportsZodiac: true })
  await old.take('account')
  await refused(old, 'joinRoom', { room: id })
  await old.close()
  next.send('auth', { token: next.token, supportsZodiac: true, supportsDuo: true })
  await next.take('account')
  await enter(next, id)
  await enter(guest, id)
  await host.close()
  const { room } = await next.take('room', m => m.room.hostId === next.seat)
  assert.equal(room.members.length, 2)
  next.send('kickMember', { id: guest.seat })
  await guest.take('roomClosed')
  await next.take('room', m => m.room.members.length === 1)
  await refused(next, 'startRoom')
  next.send('leaveRoom')
  await next.close()
  const view = await server.connect('退房后大厅')
  assert.ok(!(await view.take('lobby')).rooms.some(r => r.id === id))
  await Promise.all([view.close(), guest.close()])
  console.log('2v2 房主交接、踢人、退房解散通过')
}

async function waitingRoom([a, b, c, d], outsider) {
  const id = await create(a)
  const sides = async expected => {
    const { room } = await a.take('room')
    assert.deepEqual(room.members.map(m => m.team), expected)
    return room
  }
  const pair = await enter(b, id)
  await sides(['red', 'blue'])
  await refused(b, 'setArenaTeam', { id: pair.hostId, team: 'blue' })
  b.send('setArenaTeam', { team: 'red' })
  await sides(['red', 'red'])
  a.send('setArenaTeam', { id: b.seat, team: 'blue' })
  await sides(['red', 'blue'])
  b.send('setArenaTeam', { team: 'red' })
  await sides(['red', 'red'])
  await enter(c, id)
  await sides(['red', 'red', 'blue'])
  await refused(a, 'startRoom')
  await cannotPlay(a, id)
  await enter(d, id)
  await sides(['red', 'red', 'blue', 'blue'])
  const lobby = await outsider.take('lobby', m => m.rooms.some(r => r.id === id && r.members.length === 4))
  assert.equal(lobby.supportsDuo, true)
  const summary = lobby.rooms.find(r => r.id === id)
  assert.equal(summary.status, 'waiting')
  assert.deepEqual(summary.teamCounts, { red: 2, blue: 2 })
  await refused(outsider, 'joinRoom', { room: id })
  await refused(c, 'setArenaTeam', { team: 'red' })
  const swap = { redId: b.seat, blueId: c.seat }
  await refused(b, 'swapArenaTeams', swap)
  a.send('swapArenaTeams', swap)
  const teams = ['red', 'blue', 'red', 'blue']
  await sides(teams)
  for (const role of ['shooter', 'tank']) {
    c.send('updateMember', { role })
    assert.equal((await sides(teams)).members.find(m => m.id === c.seat).role, role)
  }
  await refused(d, 'startRoom')
  for (const p of [a, b, c, d]) assert.ok(!p.messages.some(m => m.type === 'roomStarted'))
  a.send('startRoom')
  for (const p of [a, b, c, d]) assert.equal((await p.take('roomStarted')).id, id)
  const view = await server.connect('开战后大厅')
  assert.ok(!(await view.take('lobby')).rooms.some(r => r.id === id))
  await view.close()
  await refused(outsider, 'joinRoom', { room: id })
  await cannotPlay(outsider, id)
  await cannotPlay(c, id, 'shooter')
  console.log('2v2 满员等待、房主开局、换队换英雄、锁定席位通过')
  return id
}

async function load(group, party) {
  // 逆序加载，并故意发送相反的阵营，出生队伍和位置都必须取自等待室。
  for (const [i, p] of [...group.entries()].reverse()) {
    await p.close()
    p.game = await server.connect(p.name + ' 进场')
    const red = i % 2 === 0
    p.game.send('join', { mode: 'arena', party, role: 'tank', token: p.token, team: red ? 'blue' : 'red' })
    const { arena, players, selfId } = await p.game.take('welcome')
    assert.equal(arena.phase, 'loading')
    assert.deepEqual(arena.teamScores, { red: 0, blue: 0 })
    p.id = selfId
    const me = players.find(m => m.id === selfId)
    assert.equal(me.team, red ? 'red' : 'blue')
    assert.deepEqual([me.x, me.y], [red ? 144 : 848, i < 2 ? 304 : 432])
    if (i !== 0) p.game.send('ready')
  }
  const observer = group[3].game
  await observer.take('arena', m => m.arena.phase === 'loading' && m.arena.scores.length === 4)
  await cannotPlay(group[0], party)
  group[0].game.send('ready')
  await observer.take('arena', m => m.arena.phase === 'countdown')
}

async function move(view, p, x) {
  p.game.send('move', { x, y: 360 })
  await view.take('positions', m => m.players.some(q => q.id === p.id && q.x === x))
}

async function combat([a, b, c, d], outsider, party) {
  const view = a.game
  view.send('skill', { slot: 1, dirX: 1, dirY: 0 })
  await view.take('arena', m => m.arena.phase === 'playing')
  assert.ok(!view.messages.some(m => m.type === 'skillUsed'))
  await cannotPlay(outsider, party)
  // 一击同时覆盖队友和敌人。各由一位红队玩家完成击杀，个人均未达到目标。
  await move(view, a, 470)
  await move(view, c, 490)
  await move(view, b, 518)
  a.game.send('attack', { dirX: 1, dirY: 0 })
  assert.equal((await view.take('playerKilled')).id, b.id)
  const { arena } = await view.take('arena', m => m.arena.teamScores.red === 1)
  assert.equal(arena.phase, 'playing')
  assert.equal(arena.winnerTeam, undefined)
  assert.ok(!view.messages.some(m => m.type === 'damaged' && m.id === c.id))
  const revived = await view.take('playerRespawned', m => m.id === b.id)
  assert.deepEqual([revived.x, revived.y], [848, 304])
  await move(view, d, 526)
  c.game.send('attack', { dirX: 1, dirY: 0 })
  for (const p of [a, b, c, d]) {
    const { arena: done } = await p.game.take('arena', m => m.arena.phase === 'finished')
    assert.deepEqual(done.teamScores, { red: 2, blue: 0 })
    assert.equal(done.winner, '')
    assert.equal(done.winnerTeam, 'red')
    assert.deepEqual(done.scores.filter(s => s.team === 'red').map(s => s.kills), [1, 1])
    const journal = await server.connect(p.name + ' 战绩')
    journal.send('auth', { token: p.token, supportsZodiac: true, supportsDuo: true })
    const { goals } = (await journal.take('account')).account.journey
    assert.equal(goals.find(g => g.id === 'duelist').progress, Number(p === a || p === c))
    await journal.close()
  }
  console.log('2v2 逆序进场、同步倒计时、友军免伤、复活、团队合计和胜利记录通过')
}

async function balancedMatch(prefix) {
  const group = await Promise.all(['A', 'B', 'C', 'D'].map(tag => player(prefix + tag)))
  const id = await create(group[0])
  for (const p of group.slice(1)) await enter(p, id)
  group[0].send('startRoom')
  for (const p of group) await p.take('roomStarted')
  await load(group, id)
  return { group, id }
}

async function interrupted() {
  const { group, id } = await balancedMatch('drop')
  await group[3].game.close()
  for (const p of group.slice(0, 3)) {
    const { arena } = await p.game.take('arena', m => m.arena.phase === 'finished')
    assert.equal(arena.winnerTeam, undefined)
    assert.equal(arena.winner, '')
    assert.deepEqual(arena.teamScores, { red: 0, blue: 0 })
  }
  await cannotPlay(group[3], id)
  console.log('2v2 倒计时断开后取消对局、无胜方通过')
}

async function timedMatch(blueLeads) {
  const { group } = await balancedMatch(blueLeads ? 'lead' : 'draw')
  const [red, blue] = group
  const view = blue.game
  await view.take('arena', m => m.arena.phase === 'playing')
  if (blueLeads) {
    await move(view, red, 470)
    await move(view, blue, 510)
    view.send('attack', { dirX: -1, dirY: 0 })
    await view.take('playerKilled', m => m.id === red.id)
  }
  const { arena } = await view.take('arena', m => m.arena.phase === 'finished', config.arena.roundSeconds * 1000 + 3000)
  assert.match(arena.reason, /时间到/)
  assert.deepEqual(arena.teamScores, { red: 0, blue: Number(blueLeads) })
  assert.equal(arena.winner, '')
  assert.equal(arena.winnerTeam, blueLeads ? 'blue' : undefined)
  console.log(blueLeads ? '2v2 时间到蓝队以 1:0 取胜通过' : '2v2 时间到双方同分平局通过')
}

async function regularMatch() {
  await handover()
  const group = await Promise.all(['duoA', 'duoB', 'duoC', 'duoD'].map(player))
  const outsider = await player('duoE')
  const id = await waitingRoom(group, outsider)
  await load(group, id)
  await combat(group, outsider, id)
  await interrupted()
}

const config = JSON.parse(readFileSync('shared/game-config.json', 'utf8'))
Object.assign(config.arena, { target: 2, roundSeconds: 15, heartHeal: 0, respawnMs: 550, protectionMs: 300 })
Object.assign(config.roles.tank, { damage: 20, range: 70, arc: 360 })
const dir = mkdtempSync(join(tmpdir(), 'ws-duo-'))
try {
  const file = join(dir, 'config.json')
  writeFileSync(file, JSON.stringify(config))
  server = await heroServer(join(dir, 'accounts.json'), file)
  const tasks = [regularMatch()]
  if (process.argv.includes('--timed')) tasks.push(timedMatch(false), timedMatch(true))
  await Promise.all(tasks)
} finally {
  await server?.stop()
  rmSync(dir, { recursive: true, force: true })
}
