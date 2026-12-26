// 先编译服务端，从项目根目录用 Node 22+ 运行。所有掉落和测试配置都写到临时目录。
import assert from 'node:assert/strict'
import { heroServer } from './hero-fixture.mjs'
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

let server
const dir = mkdtempSync(join(tmpdir(), 'ws-boss-'))
const config = JSON.parse(readFileSync('shared/game-config.json', 'utf8'))
const catalog = JSON.parse(readFileSync('shared/gear.json', 'utf8'))
// 限定首领的移动，保留攻击、弹幕和机关。坦克能持续观察，射手用来验证团灭和重试。
for (const key of ['wolfking', 'lich', 'astrarch', 'dragon']) config.monsters[key].speed = 0
Object.assign(config.roles.tank, { maxHp: 1000, range: 500, arc: 360, damage: 26, cooldown: 100 })
Object.assign(config.roles.shooter, { maxHp: 1, campaignHp: 0 })
config.monsters.wolfking.cooldown = 200
writeFileSync(join(dir, 'config.json'), JSON.stringify(config))
async function register(username) {
  const player = await server.connect(username)
  player.send('register', { username, password: 'test-only' })
  const { token } = await player.take('authResult')
  assert.ok(token)
  const { account } = await player.take('account')
  return { ...player, username, token, account }
}

async function begin(stage, size, role = 'tank', prefix = role) {
  const group = await Promise.all(Array.from({ length: size }, (_, i) => register(prefix + stage + '-' + i)))
  const host = group[0]
  host.send('createRoom', { bossLevel: stage, role })
  const { room } = await host.take('room')
  assert.equal(room.boss, true)
  assert.equal(room.levels.length, 4)
  assert.equal(room.startLevel, stage)
  assert.ok(room.levels.every(l => l.waves === 1 && l.boss))
  for (const member of group.slice(1)) {
    member.send('joinRoom', { room: room.id, role })
    await member.take('room')
  }
  host.send('startRoom')
  for (const member of group) {
    await member.take('roomStarted')
    member.send('join', { mode: 'boss', party: room.id, role, token: member.token })
    const welcome = await member.take('welcome')
    member.welcome = welcome
    assert.equal(welcome.mode, 'boss')
    const dimensions = [[45,39], [45,45], [43,43], [35,35]]
    assert.deepEqual([welcome.world.width, welcome.world.height], dimensions[stage - 1])
    assert.equal(welcome.world.tileSize, 32)
    assert.equal(welcome.campaign.levelCount, 4)
    assert.equal(welcome.campaign.level, stage)
    assert.equal(welcome.campaign.shards, 0)
  }
  if (role === 'tank' && stage === 1) {
    const outsider = await register('outsider')
    for (const mode of ['boss', 'campaign']) {
      outsider.send('join', { mode, party: room.id, token: outsider.token })
      await outsider.take('joinFailed')
    }
  }
  const { monster } = await host.take('monsterSpawned', m => m.monster.boss)
  host.send('move', { x: monster.x + 4, y: monster.y })
  return { group, host, monster }
}

function checkNoCamp(c) {
  assert.equal(c.shards, 0)
  for (const run of c.runs) {
    assert.equal(run.shards, 0)
    assert.equal(run.blade + run.focus + run.armor + run.wind, 0)
    assert.equal(run.previews, undefined)
    assert.equal(run.revision, 0)
  }
}

async function dragonMove(host, action, check = () => true) {
  const { campaign } = await host.take('campaign', m => {
    const trial = m.campaign.trial
    return trial?.dragon?.action === action && check(trial)
  })
  return campaign.trial
}

async function dragonPhase(phase, [host, ally], monster) {
  const boss = config.monsters.dragon
  const me = host.welcome.selfId, other = ally.welcome.selfId
  const hit = (id, amount) => host.take('damaged', m => m.id === id && m.by === monster.id && m.amount === amount)
  if (phase === 1) {
    // 房主在龙头右侧，队员站在龙尾扫过的外环。两人分别只吃一次伤害。
    ally.send('move', { x: monster.x, y: monster.y + 150 })
    const { dragon } = await dragonMove(host, 'breath')
    assert.equal(dragon.id, monster.id)
    assert.ok(dragon.angle > 0 && dragon.angle < Math.PI / 2)
    await dragonMove(host, 'blaze')
    await hit(me, boss.damage)
    const tail = await dragonMove(host, 'tail')
    assert.ok(tail.dragon.inner < 150 && tail.dragon.radius > 150)
    await dragonMove(host, 'sweep')
    await hit(other, boss.damage)
    assert.ok(!host.messages.some(m => m.type === 'damaged' && m.amount === boss.damage))
  } else if (phase === 2) {
    const aim = await dragonMove(host, 'aim')
    assert.equal(aim.marked, me)
    const ice = aim.points.find(p => p.carrier === 'ice')
    const { from } = aim.dragon
    host.send('move', { x: (ice.x + from.x) / 2, y: (ice.y + from.y) / 2 })
    await dragonMove(host, 'aim', t => t.progress === 1)
    const locked = await dragonMove(host, 'dive')
    assert.equal(locked.progress, 1)
    assert.ok(Math.hypot(locked.dragon.to.x - ice.x, locked.dragon.to.y - ice.y) < 2)
    host.send('move', { x: from.x + 125, y: from.y })
    const flight = await dragonMove(host, 'flight')
    assert.deepEqual(flight.dragon.to, locked.dragon.to)
    const stun = await dragonMove(host, 'stunned')
    assert.equal(stun.points.length, 0)
    assert.ok(!host.messages.some(m => m.type === 'damaged' && m.id === me && m.amount === boss.damage + 1))
    for (const id of [me, other]) await host.take('healed', m => m.id === id && m.amount === 2)
    await host.take('damaged', m => m.id === monster.id && m.by === me && m.amount === 18 * 2)
    host.send('move', { x: ice.x + 4, y: ice.y })
  } else {
    const nova = await dragonMove(host, 'nova')
    const ring = nova.points.find(p => p.carrier === 'shelter')
    host.send('move', { x: ring.x, y: ring.y })
    ally.send('move', { x: ring.x + ring.radius + 20, y: ring.y })
    await dragonMove(host, 'eruption')
    await hit(other, boss.damage + 3)
    assert.ok(!host.messages.some(m => m.type === 'damaged' && m.id === me && m.amount === boss.damage + 3))
    await host.take('damaged', m => m.id === monster.id && m.by === me && m.amount === 15 * 2)
    await host.take('bulletFired', m => m.bullet.ownerId === monster.id)
  }
}

async function missedCharge() {
  // 另开单人房间，故意维持正东方向，验证撞空的伤害和残留地火。
  const { host, monster } = await begin(4, 1, 'tank', 'miss')
  const timer = setInterval(() => host.send('attack', { dirX: 1, dirY: 0 }), 125)
  try { await host.take('campaign', m => m.campaign.bossPhase === 2) }
  finally { clearInterval(timer) }
  const dive = await dragonMove(host, 'dive')
  assert.equal(dive.progress, 0)
  const burn = await dragonMove(host, 'hunt', t => t.points.some(p => p.carrier === 'fire'))
  const fire = burn.points[0]
  assert.ok(fire.left > 0)
  await host.take('damaged', m => m.id === host.welcome.selfId && m.amount === config.monsters.dragon.damage + 1)
  host.send('move', { x: fire.x, y: fire.y })
  await host.take('damaged', m => m.id === host.welcome.selfId && m.by === monster.id && m.amount === 1)
  await host.close()
  console.log('魔龙冲撞落空后的地火通过')
}

async function win(stage, size, monsterType, phases) {
  const { group, host, monster } = await begin(stage, size)
  assert.equal(monster.type, monsterType)
  if (stage === 4) assert.equal(monster.maxHp, Math.round(config.monsters.dragon.maxHp * (1 + .85 * (size - 1))))
  else assert.ok(monster.maxHp > config.monsters[monsterType].maxHp * size)
  const see = async (check, timeout) => (await host.take('campaign', m => check(m.campaign), timeout)).campaign
  const first = await see(c => c.phase === 'fighting')
  checkNoCamp(first)
  assert.equal(first.bossPhase, 1)
  assert.equal(first.trial.kind, phases[0])
  host.send('camp', { epoch: first.epoch, action: 'buy', key: 'blade', revision: 0 })
  if (stage === 1) {
    const wave = await see(c => c.trial?.cycle === 1, 9000)
    assert.notEqual(wave.trial.points[0].y, first.trial.points[0].y)
  } else if (stage === 2) {
    assert.ok(monster.faust)
    const speeds = new Set()
    const { count, speed } = config.monsters.lich.burst
    for (let i = 0; i < count * 2; i++) {
      const { bullet } = await host.take('bulletFired', m => m.bullet.ownerId === monster.id, 6500)
      speeds.add(Math.round(Math.hypot(bullet.vx, bullet.vy)))
    }
    assert.ok(speeds.has(speed) && speeds.has(Math.round(speed * .62)))
  } else if (stage === 3) {
    assert.equal(first.trial.points.length, 2)
    await host.take('monsterPulse', m => m.id === monster.id && m.ms > 0)
  } else await dragonPhase(1, group, monster)
  async function attackUntil(check) {
    const timer = setInterval(() => host.send('attack', { dirX: 1, dirY: 0 }), 125)
    try { return await see(check) }
    finally { clearInterval(timer) }
  }
  const middle = await attackUntil(c => c.bossPhase === 2)
  assert.equal(middle.trial.kind, phases[1])
  if (stage === 2) {
    const { x, y } = middle.trial.points[0]
    host.send('move', { x, y })
    await host.take('explosion', m => m.id === host.welcome.selfId && m.hits.includes(monster.id), 8000)
    host.send('move', { x: monster.x + 4, y: monster.y })
  }
  if (stage === 3) {
    assert.ok(middle.zone.target < first.zone.target)
    await host.take('telegraph', m => m.id === 'meteor')
  }
  if (stage === 4) await dragonPhase(2, group, monster)
  const last = await attackUntil(c => c.bossPhase === 3)
  assert.equal(last.trial.kind, phases[2])
  if (stage === 1) {
    const marked = last.trial.marked || (await see(c => c.trial?.marked)).trial.marked
    assert.notEqual(marked, monster.id)
  } else if (stage === 2) {
    const rotated = await see(c => c.trial?.cycle === 1 && c.bossPhase === 3, 6500)
    assert.notEqual(rotated.trial.points[0].x, last.trial.points[0].x)
  } else if (stage === 3) {
    assert.ok(last.zone.target < middle.zone.target)
  } else await dragonPhase(3, group, monster)
  const complete = await attackUntil(c => c.phase === 'complete')
  assert.equal(complete.runs.length, size)
  checkNoCamp(complete)
  assert.ok(!host.messages.some(m => m.campaign?.phase === 'cleared' || m.type === 'relicDrop'))
  host.send('camp', { epoch: first.epoch, action: 'next', revision: 0 })
  host.send('restart')
  const { campaign: next } = await host.take('levelStart')
  assert.equal(next.level, stage)
  assert.equal(next.epoch, first.epoch + 1)
  assert.equal(next.bossPhase, 1)
  assert.ok(next.runs.every(r => !r.gearLoot))
  for (const member of group) {
    const loot = complete.runs.find(r => r.name === member.username).gearLoot
    const spec = catalog.find(g => g.id === loot.id)
    assert.ok(spec.tier === stage || spec.tier === 4)
    if (spec.tier === 4) assert.equal(loot.affixes.length, 3)
    assert.ok([2, 3].includes(loot.affixes.length) && loot.affixes.every(a => a.value > 0))
    assert.equal(new Set([spec.stat, ...loot.affixes.map(a => a.stat)]).size, loot.affixes.length + 1)
    const bag = await server.connect('bag')
    bag.send('auth', { token: member.token })
    const { account } = await bag.take('account')
    assert.equal(account.gear.length, member.account.gear.length + 1)
    assert.deepEqual(account.gear.find(g => g.uid === loot.uid), loot)
  }
  console.log(complete.levelName + ' 三阶段、独立掉落与重开通过，人数 ' + size)
}

async function reconnect(player, role, edit) {
  const { token, welcome } = player
  await player.close()
  const next = await server.connect('reconnect-' + role)
  if (edit) {
    next.send('auth', { token })
    const { account } = await next.take('account')
    await next.shop('setLoadout', { role, skills: ['star'] })
    await next.shop('equipGear', { role, slot: 'chest', uid: account.gear.find(g => g.id === 'scoutChest').uid })
  }
  assert.ok(welcome.resumeKey)
  const fields = { mode: 'boss', token, party: welcome.campaign.partyId, resume: true, resumeKey: welcome.resumeKey }
  next.send('join', { ...fields, role: 'mage' })
  await next.take('joinFailed')
  next.send('join', { ...fields, role })
  const restored = await next.take('welcome')
  assert.equal(restored.selfId, welcome.selfId)
  return { ...next, token, welcome: restored, self: restored.players.find(p => p.id === restored.selfId) }
}

async function resume() {
  const { host, monster } = await begin(1, 1, 'assassin')
  const hit = await host.take('damaged', m => m.id === host.welcome.selfId)
  host.send('move', { x: monster.x + 66, y: monster.y })
  host.send('skill', { slot: 0, dirX: 1, dirY: 0 })
  await host.take('skillUsed')
  const back = await reconnect(host, 'assassin', true)
  assert.equal(back.self.hp, hit.hp)
  assert.equal(back.self.maxHp, host.welcome.players[0].maxHp)
  assert.deepEqual(back.welcome.loadout.skills.map(s => s.id), ['dash', 'star'])
  assert.ok(back.welcome.loadout.skills[0].remainingMs > 0)
  await back.close()
  console.log('首领战重连保留生命、原出战栏和技能冷却通过')
}

async function retry() {
  const { host } = await begin(1, 1, 'shooter')
  const down = await host.take('playerKilled')
  const dead = await reconnect(host, 'shooter')
  assert.equal(dead.self.alive, false)
  assert.equal(dead.self.hp, 0)
  assert.ok(dead.self.respawnMs > 0 && dead.self.respawnMs <= down.respawnMs)
  await dead.take('playerRespawned')
  const back = await reconnect(dead, 'shooter')
  assert.ok(back.self.alive && back.self.hp === back.self.maxHp && back.self.shieldMs > 0)
  const { campaign } = await back.take('campaign', m => m.campaign.phase === 'failed')
  assert.equal(campaign.runs[0].gearLoot, undefined)
  const { campaign: next } = await back.take('levelStart')
  assert.equal(next.epoch, campaign.epoch + 1)
  assert.equal(next.level, 1)
  const bag = await server.connect('bag')
  bag.send('auth', { token: host.token })
  assert.deepEqual((await bag.take('account')).account.gear, host.account.gear)
  console.log('单人复活、团灭无掉落与原关重试通过')
}

try {
  server = await heroServer(join(dir, 'accounts.json'), join(dir, 'config.json'))
  await Promise.all([
    win(1, 1, 'wolfking', ['tide', 'whirlpool', 'bounty']),
    win(2, 2, 'lich', ['mirror', 'shade', 'mirror']),
    win(3, 4, 'astrarch', ['turrets', 'tiles', 'beam']),
    win(4, 2, 'dragon', ['dragon', 'dragon', 'dragon']),
    missedCharge(),
    retry(),
    resume(),
  ])
} finally {
  await server?.stop()
  rmSync(dir, { recursive: true, force: true })
}
