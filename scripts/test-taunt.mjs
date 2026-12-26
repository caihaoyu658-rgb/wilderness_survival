// Node 22+，在独立端口和临时存档中通过实际挥砍方向、命中与魔龙预警测试嘲讽。
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { heroServer } from './hero-fixture.mjs'

const config = JSON.parse(readFileSync('shared/game-config.json', 'utf8'))
const skill = config.skills.taunt
assert.deepEqual([skill.radius, skill.duration, skill.cooldown], [320, 5000, 15000])
const dir = mkdtempSync(join(tmpdir(), 'ws-taunt-'))
const legacy = {
  username: 'legacy', hash: 'test', salt: 'test', tokens: ['legacy-token'],
  skills: ['dash', 'star'], loadout: { skills: ['star'] }, gold: 13, diamonds: 0,
}
// 固定怪物位置，缩短测试用等待时间。史莱姆的窄角长距离攻击能区分它在瞄准谁。
Object.assign(config.roles.tank, { maxHp: 1000 })
Object.assign(config.monsters.slime, { speed: 0, range: 500, arc: 5, cooldown: 120 })
config.monsters.dragon.speed = 0
Object.assign(skill, { duration: 1600, cooldown: 2500 })
const role = 'tank'
const cast = (p, slot = 0) => p.send('skill', { slot, dirX: 1, dirY: 0 })
let server

async function account(name) {
  const p = await server.connect(name)
  if (name === legacy.username) p.send('auth', { token: legacy.tokens[0] })
  else p.send('register', { username: name, password: 'test-only' })
  const auth = await p.take('authResult')
  assert.ok(auth.ok)
  const { account } = await p.take('account')
  assert.equal(account.skills.filter(id => id === 'taunt').length, 1)
  assert.deepEqual(account.loadout.skills, name === legacy.username ? ['star'] : ['dash', 'star'])
  const equipped = await p.shop('setLoadout', { role, skills: ['taunt', 'dash'] })
  assert.equal(equipped.gold, account.gold)
  assert.equal(equipped.diamonds, account.diamonds)
  return { ...p, token: name === legacy.username ? legacy.tokens[0] : auth.token }
}

async function enter(p, mode, party) {
  p.send('join', { mode, party, role, token: p.token })
  const welcome = await p.take('welcome')
  assert.equal(welcome.mode, mode)
  assert.deepEqual(welcome.loadout.skills.map(s => s.id),
    mode === 'team' || mode === 'arena' ? ['dash'] : ['taunt', 'dash'])
  p.id = welcome.selfId
  p.world = welcome.world
}

async function room(mode, names) {
  const players = await Promise.all(names.map(account))
  const host = players[0]
  host.send('createRoom', { role, bossLevel: mode === 'boss' ? 4 : undefined,
    arenaSize: mode === 'arena' ? players.length : undefined })
  const { room } = await host.take('room')
  for (const p of players.slice(1)) {
    p.send('joinRoom', { room: room.id, role })
    await p.take('room')
  }
  host.send('startRoom')
  for (const p of players) {
    await p.take('roomStarted')
    await enter(p, mode, room.id)
  }
  return players
}

async function pvp() {
  await room('arena', ['arena1', 'arena2'])
  const p = await account('team')
  await enter(p, 'team')
  cast(p, 1)
  cast(p, 0)
  assert.equal((await p.take('skillUsed')).skill, 'dash')
  assert.ok(!p.messages.some(m => m.type === 'skillUsed' && m.skill === 'taunt'))
  console.log('团队和竞技模式排除嘲讽并保留其余技能通过')
}

const distance = (a,b) => Math.hypot(a.x-b.x, a.y-b.y)

// 第一波位置随机。按服务器发来的出生点选取两个圈内目标、一个圈外对照目标。
function layout(monsters, { width, height, tileSize }) {
  for (let x = tileSize; x < width * tileSize; x += tileSize) {
    for (let y = tileSize; y < height * tileSize; y += tileSize) {
      const center = { x, y }
      const inside = monsters.filter(m => distance(m,center) <= skill.radius)
      const outside = monsters.find(m => distance(m,center) > skill.radius)
      const chosen = inside.filter(m => distance(m,center) >= 60)
      if (chosen.length >= 2 && outside) return { center, inside, watched: [...chosen.slice(0,2), outside] }
    }
  }
  assert.fail('找不到两个圈内目标和一个圈外对照目标')
}

async function campaign() {
  const [caster, ...allies] = await room('campaign', ['legacy','near1','near2','outside'])
  const observer = allies[0]
  const { campaign } = await observer.take('campaign', m => m.campaign.phase === 'fighting')
  const monsters = []
  while (monsters.length < campaign.enemiesLeft) monsters.push((await observer.take('monsterSpawned')).monster)
  const { center, inside, watched } = layout(monsters, caster.world)
  caster.send('move', center)
  for (const [i,m] of watched.entries()) {
    // 每只怪的最近队友都在背向施法者的方向，相距 8 像素。
    const d = distance(m,center)
    allies[i].send('move', { x: m.x + (m.x-center.x)*8/d, y: m.y + (m.y-center.y)*8/d })
  }
  async function checkSwings(taunted, timeout = 900) {
    await Promise.all(watched.map(async (monster, i) => {
      const forced = taunted && i < 2
      const aim = forced ? caster : allies[i]
      const swing = await observer.take('melee', m => {
        if (m.id !== monster.id) return false
        const forward = ((center.x-m.x)*m.dirX + (center.y-m.y)*m.dirY)/distance(center,m)
        return forced ? forward > .99 : forward < -.99
      }, timeout)
      assert.ok(swing.hits.includes(aim.id))
      assert.equal(swing.hits.includes(caster.id), forced)
    }))
  }
  await checkSwings(false)
  const start = Date.now()
  cast(caster)
  const fx = await observer.take('skillUsed')
  assert.equal(fx.skill, 'taunt')
  assert.deepEqual([fx.ms, fx.cooldown], [skill.duration, skill.cooldown])
  assert.deepEqual(fx.targets.sort(), inside.map(m => m.id).sort())
  observer.messages.length = 0
  cast(caster) // 冷却中重复请求不得刷新持续时间
  cast(caster, 1)
  assert.equal((await observer.take('skillUsed')).skill, 'dash')
  await checkSwings(true)
  await delay(skill.duration/2)
  observer.messages.length = 0
  await checkSwings(true)
  await checkSwings(false, skill.duration)
  assert.ok(Date.now()-start >= skill.duration-50)
  assert.ok(!observer.messages.some(m => m.type === 'skillUsed'))
  await delay(Math.max(0, start + skill.cooldown + 100 - Date.now()))
  cast(caster)
  await observer.take('skillUsed', m => m.skill === 'taunt')
  observer.messages.length = 0
  await checkSwings(true)
  await caster.close()
  await observer.take('playerLeft', m => m.id === caster.id)
  observer.messages.length = 0
  await checkSwings(false)
  console.log('新旧账号免费获得、圈内群体转向、圈外不受影响、冷却、到期与离场恢复通过')
}

async function dragon(late) {
  const [caster, ally] = await room('boss', ['dragonHost'+Number(late), 'dragonAlly'+Number(late)])
  const { monster } = await caster.take('monsterSpawned')
  const far = { x: monster.x+180, y: monster.y }
  const near = { x: monster.x, y: monster.y+40 }
  caster.send('move', far)
  ally.send('move', near)
  if (!late) cast(caster)
  const { campaign } = await caster.take('campaign', m => m.campaign.trial?.dragon?.action === 'breath')
  assert.deepEqual(campaign.trial.dragon.to, late ? near : far)
  if (late) cast(caster)
  assert.deepEqual((await caster.take('skillUsed')).targets, [monster.id])
  const hit = await caster.take('damaged', m => m.by === monster.id)
  assert.equal(hit.id, late ? ally.id : caster.id)
  console.log(late ? '嘲讽不改变已锁定的龙息通过' : '嘲讽令魔龙优先攻击更远的施法者通过')
}

try {
  const file = join(dir, 'config.json'), data = join(dir, 'accounts.json')
  writeFileSync(file, JSON.stringify(config))
  writeFileSync(data, JSON.stringify({ version: 1, accounts: [legacy] }))
  server = await heroServer(data, file)
  await Promise.all([campaign(), dragon(false), dragon(true), pvp()])
} finally {
  await server?.stop()
  rmSync(dir, { recursive: true, force: true })
}
