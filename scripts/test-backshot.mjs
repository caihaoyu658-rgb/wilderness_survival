// Node 22+，先编译 server/build.sh --fixtures，再从仓库根目录运行。
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { heroServer } from './hero-fixture.mjs'

const config = JSON.parse(readFileSync('shared/game-config.json', 'utf8'))
// 一箭击杀，限制射程以免撞到出生在远处的怪物。
config.roles.tank.maxHp = 1
config.roles.shooter.bulletRange = 150
Object.assign(config.monsters.slime, { maxHp: 1, speed: 0 })
const right = { dirX: 1, dirY: 0 }
let server

async function joinGame(username, role, team) {
  const p = await server.connect(username)
  p.send('register', { username, password: 'test-only' })
  const { token } = await p.take('authResult')
  assert.ok(token)
  p.send('join', { token, role, mode: team ? 'team' : 'campaign', team, actionEpoch: true })
  const { selfId: id, loadout, world, epoch = 0 } = await p.take('welcome')
  assert.deepEqual(loadout.skills.map(s => s.id), ['dash', 'star'])
  if (role === 'shooter') assert.equal(loadout.backshot.cooldown, 4000)
  else assert.equal(loadout.backshot, undefined)
  return { ...p, id, epoch, world }
}

// 允许本机处理消息的时间差，但每次击杀都必须恰好扣除半秒。
async function checkReduction(p, start, kills) {
  const { remainingMs } = await p.take('backshotCooldown')
  const duration = remainingMs + performance.now() - start
  assert.ok(Math.abs(duration - (4000 - kills * 500)) < 180, `击杀 ${kills} 个单位后实际冷却 ${duration}ms`)
  return remainingMs
}

async function teamBattle() {
  const p = await joinGame('archer', 'shooter', 'red')
  const first = await joinGame('first', 'tank', 'blue')
  const second = await joinGame('second', 'tank', 'blue')
  const { epoch, world: { tileSize } } = p
  const x = 960, y = 960, endX = x + 2 * tileSize
  first.send('backshot', { epoch, ...right })
  first.send('move', { x: x - 48, y })
  second.send('move', { x: endX, y: y + 64 })
  for (const foe of [first, second]) {
    await foe.take('positions', m => m.players.some(q => q.id === foe.id))
  }
  assert.ok(!first.messages.some(m => m.type === 'backshotUsed' || m.type === 'bulletFired'))
  p.send('move', { x, y })
  p.send('backshot', { epoch: epoch + 1, dirX: -1, dirY: 0 })
  assert.equal((await p.take('backshotCooldown')).remainingMs, 0)
  const start = performance.now()
  p.send('backshot', { epoch, ...right })
  p.send('backshot', { epoch, ...right })
  const shot = await p.take('backshotUsed')
  assert.deepEqual([shot.id, shot.fromX, shot.fromY, shot.x, shot.y, shot.cooldown], [p.id, x, y, endX, y, 4000])
  assert.deepEqual(await first.take('backshotUsed'), shot)
  const { bullet } = await p.take('bulletFired')
  assert.equal(bullet.ownerId, p.id)
  assert.equal(bullet.vx, -config.roles.shooter.bulletSpeed)
  assert.ok(bullet.vy === 0)
  assert.ok(bullet.x > x && bullet.x < endX && bullet.y === y)
  await checkReduction(p, start, 0)
  await p.take('playerKilled', m => m.id === first.id && m.killerId === p.id)
  await checkReduction(p, start, 1)
  assert.ok(!p.messages.some(m => m.type === 'backshotUsed' || m.type === 'bulletFired'))

  // 从落点普攻击杀第二人，验证真实位置、普攻独立性与连续击杀叠加。
  p.send('attack', { epoch, dirX: 0, dirY: 1 })
  await p.take('playerKilled', m => m.id === second.id && m.killerId === p.id)
  const remaining = await checkReduction(p, start, 2)
  assert.ok(!first.messages.some(m => m.type === 'backshotCooldown'))
  await delay(remaining + 80)
  p.send('backshot', { epoch, dirX: -1, dirY: 1 })
  const diagonal = await p.take('backshotUsed', undefined, 800)
  assert.ok(Math.abs(Math.hypot(diagonal.x - endX, diagonal.y - y) - 2 * tileSize) < .15)
}

async function campaign() {
  const p = await joinGame('solo', 'shooter')
  const { epoch, world: { tileSize, seed } } = p
  const { monster } = await p.take('monsterSpawned')
  // 花溪栈桥 (21,24) 是岩石，左右均可行走，不能直接跳到另一侧。
  assert.equal(seed, 'campaign-brook')
  const x = 20.5 * tileSize, y = 24.5 * tileSize
  p.send('move', { epoch, x, y })
  const start = performance.now()
  p.send('backshot', { epoch, ...right })
  const shot = await p.take('backshotUsed')
  assert.ok(shot.y === y && shot.x > x && shot.x <= 21 * tileSize - config.player.radius)
  p.send('move', { epoch, x: monster.x - 20, y: monster.y })
  p.send('attack', { epoch, ...right })
  await p.take('monsterKilled', m => m.id === monster.id && m.killerId === p.id)
  await checkReduction(p, start, 1)
}

const dir = mkdtempSync(join(tmpdir(), 'ws-backshot-'))
try {
  const file = join(dir, 'config.json')
  writeFileSync(file, JSON.stringify(config))
  server = await heroServer(join(dir, 'accounts.json'), file)
  await Promise.all([teamBattle(), campaign()])
  console.log('射手专属技能、两格位移、障碍止步、反向单发、冷却和玩家及怪物击杀减免通过')
} finally {
  await server?.stop()
  rmSync(dir, { recursive: true, force: true })
}
