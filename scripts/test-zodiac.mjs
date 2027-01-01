// Node 22+，仅限回环夹具与临时存档。真实开房、招式和掉落，调整坦克以缩短测试时间。
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { heroServer } from './hero-fixture.mjs'

const dir = mkdtempSync(join(tmpdir(), 'wilderness-zodiac-'))
const data = join(dir, 'accounts.json')
const settings = join(dir, 'config.json')
const config = JSON.parse(readFileSync('shared/game-config.json', 'utf8'))
const catalog = JSON.parse(readFileSync('shared/gear.json', 'utf8'))
const names = '鼠牛虎兔龙蛇马羊猴鸡狗猪'
const spells = '百穴夜行 撼岳冲锋 裂风虎爪 追月连跃 九霄落雷 蚀骨蛇阵 烈焰奔袭 灵祷回响 千影分身 破晓金翎 冥犬追魂 崩山重踏'.split(' ')
const shapes = 'Circle Lane Lane Circle Circle Circle Lane Ring Lane Lane Circle Circle'.split(' ')
const expected = []
Object.assign(config.roles.tank, { maxHp: 1000, range: 500, arc: 360, damage: 24, cooldown: 100 })
writeFileSync(settings, JSON.stringify(config))
let server

async function create(username) {
  const client = await server.connect(username)
  client.send('register', { username, password: 'test-only' })
  const { token } = await client.take('authResult')
  assert.ok(token)
  const { account } = await client.take('account')
  return { ...client, username, token, account }
}

async function battle(i) {
  const stage = i + 5
  const host = await create('sign' + stage)
  const players = [host]
  host.send('createRoom', { role: 'tank', bossLevel: stage })
  const { room } = await host.take('room')
  assert.equal(room.levels.length, 16)
  assert.equal(room.startLevel, stage)
  const info = room.levels[stage-1]
  assert.equal(info.name[1], names[i])
  assert.equal(info.feature, 'zodiac')
  assert.ok(info.boss && info.waves === 1)
  if (stage === 9) {
    const ally = await create('thunderAlly')
    players.push(ally)
    ally.send('auth', { token: ally.token })
    await ally.take('authResult')
    ally.send('joinRoom', { role: 'tank', room: room.id })
    assert.match((await ally.take('roomError')).reason, /刷新/)
    ally.send('auth', { token: ally.token, supportsZodiac: true })
    await ally.take('authResult')
    ally.send('joinRoom', { role: 'tank', room: room.id })
    await ally.take('room')
  }
  host.send('startRoom')
  for (const p of players) {
    await p.take('roomStarted')
    p.send('join', { mode: 'boss', role: 'tank', party: room.id, token: p.token })
    const w = await p.take('welcome')
    assert.equal(w.campaign.levelName, info.name)
    assert.equal(w.campaign.level, stage)
    assert.equal(w.campaign.bossPhase, 1)
    assert.equal(w.mode, 'boss')
    p.id = w.selfId
  }
  const { monster } = await host.take('monsterSpawned', m => m.monster.boss)
  assert.equal(monster.name, info.name)
  assert.ok(monster.maxHp > config.monsters.wolfking.maxHp * 2)
  const see = async (matches, ms = 8500) => (await host.take('campaign', m => matches(m.campaign), ms)).campaign
  const first = await see(c => c.trial?.strike)
  const s = first.trial.strike
  assert.equal(first.trial.kind, 'zodiac')
  assert.equal(s.kind, 'z' + shapes[i])
  assert.equal(s.name, spells[i])
  assert.ok(first.trial.braced && s.left > 0 && s.left <= s.period && s.points.length > 0)
  assert.ok(s.radius > s.inner && s.inner >= 0)
  if (s.kind === 'zLane') assert.equal(s.points.length % 2, 0)
  if (stage === 9) {
    assert.deepEqual(new Set(s.points.map(a => a.carrier)), new Set(players.map(p => p.id)))
    const peerView = await players[1].take('campaign', m => m.campaign.trial?.strike)
    assert.deepEqual(peerView.campaign.trial.strike.points, s.points)
  }
  if ([5, 12, 13, 15].includes(stage)) {
    const { monster: spirit } = await host.take('monsterSpawned', m => !m.monster.boss)
    assert.equal(spirit.name, '幽灵')
    assert.equal(spirit.type, 'bat')
  }
  await see(c => c.trial?.cycle === 1 && !c.trial.strike)
  const attackUntil = async check => {
    const timer = setInterval(() => host.send('attack', {dirX: 1, dirY: 0}), 135)
    try { return await see(check) } finally { clearInterval(timer) }
  }
  for (const phase of [2, 3]) {
    const changed = await attackUntil(c => c.bossPhase === phase)
    assert.equal(changed.trial.kind, 'zodiac')
    const warn = await see(c => c.bossPhase === phase && c.trial?.strike)
    assert.equal(warn.trial.strike.name, s.name)
    await see(c => c.bossPhase === phase && c.trial && !c.trial.strike && c.elapsedMs > warn.elapsedMs)
  }
  const end = await attackUntil(c => c.phase === 'complete')
  for (const p of players) {
    const drop = end.runs.find(r => r.name === p.username).gearLoot
    const item = catalog.find(g => g.tier === stage)
    assert.equal(drop.id, item.id)
    assert.equal(drop.affixes.length, 3)
    assert.equal(new Set([item.stat, ...drop.affixes.map(a => a.stat)]).size, 4)
    expected.push({ p, drop, item })
  }
  host.send('restart')
  const { campaign } = await host.take('levelStart')
  assert.equal(campaign.level, stage)
  assert.equal(campaign.bossPhase, 1)
  assert.ok(!campaign.trial && campaign.runs.every(r => !r.gearLoot))
  console.log(info.name, s.name, players.length + '人', catalog.find(g => g.tier === stage).name)
}

try {
  server = await heroServer(data, settings)
  await Promise.all(Array.from(names, (_, i) => battle(i)))
  await server.stop()
  server = await heroServer(data, settings)
  assert.equal(expected.length, 13)
  for (const { p, drop, item } of expected) {
    const bag = await server.connect('gear' + p.username)
    bag.send('auth', { token: p.token })
    const { account } = await bag.take('account')
    assert.equal(account.gear.length, p.account.gear.length + 1)
    assert.deepEqual(account.gear.find(g => g.uid === drop.uid), drop)
    const equipped = await bag.shop('equipGear', { role: 'tank', slot: item.slot, uid: drop.uid })
    assert.equal(equipped.builds.tank.slots[item.slot], drop.uid)
  }
  console.log('十二生肖三阶段、幽灵、双人落雷、重开、独立装备及重启穿戴检查通过')
} finally {
  await server?.stop()
  rmSync(dir, { recursive: true, force: true })
}
