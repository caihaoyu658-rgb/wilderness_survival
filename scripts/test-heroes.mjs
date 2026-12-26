// Node 22+，只使用本机临时存档和配置。可用 FIXTURE_TEST_EXE 指定已编译的位置夹具版本。
import assert from 'node:assert/strict'
import { serverReady } from './test-server-ready.mjs'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'

const exe = process.env.FIXTURE_TEST_EXE ?? ('server/build/wilderness-fixtures' + (process.platform === 'win32' ? '.exe' : ''))
const config = JSON.parse(readFileSync('shared/game-config.json', 'utf8'))
Object.assign(config.rewards, { startingGold: 8000, startingDiamonds: 500 })
// 第一波固定为不移动的靶子，确保能区分普攻、远征第三击和主动技能。
Object.assign(config.monsters.slime, { speed: 0, knockbackTaken: 0, maxHp: 40, cooldown: 500, damage: 2 })
Object.assign(config.skills.shockwave, { cooldown: 500, damage: 50, radius: 10 })
for (const role of ['fox', 'smith', 'sol', 'shooter']) {
  Object.assign(config.roles[role], { maxHp: 100, cooldown: 100 })
}
config.roles.shooter.bulletSpeed = 50
const dir = mkdtempSync(join(tmpdir(), 'ws-heroes-'))
const file = join(dir, 'config.json')
writeFileSync(file, JSON.stringify(config))
const port = String(35000 + Math.floor(Math.random() * 10000))
const server = spawn(exe, ['--config', file, '--data', join(dir, 'accounts.json')], {
  env: { ...process.env, PORT: port, EDITOR_PORT: '0', WS_LOOPBACK_ONLY:'1' }, windowsHide: true, stdio: ['ignore', 'pipe', 'inherit'],
})
const sockets = []
const right = { dirX: 1, dirY: 0 }

async function player(username, role, relic, skills, team) {
  const ws = new WebSocket('ws://127.0.0.1:' + port + '/ws')
  sockets.push(ws)
  const messages = []
  ws.onmessage = e => messages.push(JSON.parse(e.data))
  await once(ws, 'open', { signal: AbortSignal.timeout(5000) })
  const send = (type, fields) => ws.send(JSON.stringify({ type, ...fields }))
  async function take(type, check = () => true) {
    for (let i = 0; i < 300; i++) {
      const index = messages.findIndex(m => m.type === type && check(m))
      if (index >= 0) return messages.splice(index, 1)[0]
      await delay(20)
    }
    throw Error(username + ' 等待 ' + type + ' 超时，消息有 ' + messages.map(m => m.type).join(','))
  }
  send('register', { username, password: 'test-only' })
  const { token } = await take('authResult')
  assert.ok(token)
  await take('account')
  async function shop(type, request) {
    send(type, request)
    const result = await take('shopResult')
    assert.ok(result.ok, result.reason)
    return (await take('account')).account
  }
  if (config.roles[role].special) await shop('buy', { kind: 'role', id: role })
  await shop('buy', { kind: 'relic', id: relic })
  assert.equal((await shop('equipRelic', { id: relic })).equippedRelic, relic)
  for (const id of skills) await shop('buy', { kind: 'skill', id })
  assert.deepEqual((await shop('setLoadout', { skills })).loadout.skills, skills)
  send('join', { mode: team ? 'team' : 'campaign', token, role, team })
  const { selfId: id, players, campaign, loadout } = await take('welcome')
  const me = players.find(p => p.id === id)
  assert.equal(me.role, role)
  assert.deepEqual(loadout.skills.map(s => s.id), skills)
  const stats = config.roles[role]
  const gear = config.relics.find(r => r.id === relic)
  if (team) assert.equal(me.maxHp, stats.maxHp)
  else {
    assert.equal(campaign.runs[0].relic, relic)
    assert.equal(me.maxHp, stats.maxHp + (stats.campaignHp ?? 0) + gear.hp)
    assert.equal(me.attackMs, Math.floor(stats.cooldown * (100 - (stats.campaignHaste ?? 0) - gear.haste) / 100))
  }
  return { id, take, send, messages }
}

async function hero(role, relic) {
  const { id, send, take } = await player(role, role, relic, ['beam', 'chain'])
  const { monster } = await take('monsterSpawned')
  send('move', { x: monster.x - 20, y: monster.y })
  await take('damaged', m => m.id === id)
  const damage = n => take('damaged', m => m.id === monster.id && m.amount === n)
  for (let i = 0; i < 3; i++) {
    send('attack', right)
    if (i < 2) await delay(150)
  }
  if (role === 'fox') {
    const arrows = []
    for (let i = 0; i < 5; i++) arrows.push((await take('bulletFired')).bullet.vy)
    assert.equal(new Set(arrows).size, 3)
    await damage(config.roles.fox.damage + 1)
  } else if (role === 'smith') {
    const hit = await take('strikePath')
    assert.equal(hit.skill, 'chain')
    assert.ok(hit.path.length >= 2 && hit.path.length <= 5)
    await damage(config.roles.smith.damage + 3)
  } else {
    const hit = await take('strikePath')
    assert.equal(hit.skill, 'beam')
    assert.equal(hit.radius, 13)
    await damage(config.roles.sol.damage + 2)
  }
  send('skill', { slot: 0, ...right })
  await take('strikePath', m => m.skill === 'beam' && m.radius === config.skills.beam.radius)
  await damage(config.skills.beam.damage + config.skills.beam.campaignBonus)
  if (relic === 'nectar') assert.equal((await take('healed', m => m.id === id)).amount, 1)
  send('skill', { slot: 1, ...right })
  await take('strikePath', m => m.skill === 'chain')
  await damage(config.skills.chain.damage + config.skills.chain.campaignBonus)
}

async function harvest() {
  const { id, send, take } = await player('harvest', 'shooter', 'reaper', ['shockwave'])
  for (let i = 0; i < 3; i++) {
    const { monster } = await take('monsterSpawned')
    send('move', { x: monster.x + 2, y: monster.y })
    await take('damaged', m => m.id === id && m.by === monster.id)
    send('skill', { slot: 0, ...right })
    await take('monsterKilled', m => m.id === monster.id)
    await delay(550)
  }
  assert.equal((await take('healed', m => m.id === id && m.amount === 2)).amount, 2)
}

async function teams() {
  const red = await player('red1', 'fox', 'spark', ['chain', 'beam'], 'red')
  const ward = await player('red2', 'sol', 'reaper', ['aegis'], 'red')
  const blue1 = await player('blue1', 'smith', 'nectar', ['chain'], 'blue')
  const blue2 = await player('blue2', 'shooter', 'plume', ['beam'], 'blue')
  for (const [p, x] of [[red, 930], [ward, 946], [blue1, 976], [blue2, 1000]]) {
    p.send('move', { x, y: 960 })
    await red.take('positions', m => m.players.some(q => q.id === p.id && q.x === x))
  }
  for (const [slot, skill] of ['chain', 'beam'].entries()) {
    red.send('skill', { slot, ...right })
    const fx = await red.take('strikePath')
    assert.equal(fx.skill, skill)
    if (!slot) assert.deepEqual(fx.path.map(p => p.x), [930, 976, 1000])
    for (const foe of [blue1, blue2]) {
      const hit = await red.take('damaged', m => m.id === foe.id)
      assert.equal(hit.amount, config.skills[skill].damage)
    }
  }
  blue2.send('attack', { dirX: -1, dirY: 0 })
  const { bullet } = await red.take('bulletFired')
  ward.send('skill', { slot: 0, ...right })
  const barrier = await red.take('skillUsed', m => m.skill === 'aegis')
  assert.deepEqual(new Set(barrier.allies), new Set([red.id, ward.id]))
  await red.take('bulletRemoved', m => m.id === bullet.id)
  blue1.send('skill', { slot: 0, ...right })
  await red.take('strikePath', m => m.id === blue1.id)
  await delay(100)
  assert.equal(red.messages.filter(m => m.type === 'damaged').length, 0)
}

try {
  await serverReady(server, port)
  assert.equal(server.exitCode, null)
  await Promise.all([hero('fox', 'plume'), hero('smith', 'spark'), hero('sol', 'nectar'), harvest(), teams()])
  console.log('三名英雄的远征被动、四件装备、连锁和贯穿、友军保护与清弹通过')
} finally {
  for (const ws of sockets) ws.close()
  if (server.exitCode === null && server.kill()) await once(server, 'exit')
  rmSync(dir, { recursive: true, force: true })
}
