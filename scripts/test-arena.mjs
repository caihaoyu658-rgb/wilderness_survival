// 先编译服务端，再用 Node 22+ 从项目根目录运行。测试进程只读写临时配置和存档。
import assert from 'node:assert/strict'
import { serverReady } from './test-server-ready.mjs'
import { spawn, execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { once } from 'node:events'
import ts from '../client/node_modules/typescript/lib/typescript.js'

const exe = process.env.FIXTURE_TEST_EXE ?? ('server/build/wilderness-fixtures' + (process.platform === 'win32' ? '.exe' : ''))
const source = readFileSync('shared/map.ts', 'utf8')
const js = ts.transpile(source, { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 })
const { generateMap, isWalkable } = await import('data:text/javascript;base64,' + Buffer.from(js).toString('base64'))
// 按调整前的不可通行格数降序排列，同种子不同尺寸分开统计。
const maps = [
  ['wilderness', 60, 60, 612],
  ['campaign-mist', 42, 42, 531],
  ['campaign-altar', 44, 44, 482],
  ['campaign-goldmine', 46, 46, 463],
  ['campaign-bloodmoon', 40, 40, 456],
  ['campaign-astral-2', 43, 41, 452],
  ['campaign-astral-1', 45, 37, 448],
  ['dragon-caldera', 35, 35, 444],
  ['campaign-astral-3', 45, 43, 444],
  ['campaign-toxic', 44, 44, 443],
  ['campaign-volcano', 44, 44, 417],
  ['campaign-bloom-1', 37, 37, 392],
  ['campaign-bloom-2', 39, 35, 392],
  ['campaign-den', 40, 40, 391],
  ['campaign-bloom-4', 43, 39, 380],
  ['campaign-swamp', 44, 44, 379],
  ['campaign-brook', 36, 36, 375],
  ['campaign-forge-1', 43, 35, 364],
  ['campaign-forge-2', 39, 39, 364],
  ['campaign-reef-4', 41, 39, 360],
  ['campaign-reef-1', 45, 39, 356],
  ['campaign-bloom-3', 39, 43, 356],
  ['campaign-reef-2', 41, 35, 352],
  ['campaign-forge-3', 43, 43, 348],
  ['campaign-forge-3', 41, 41, 340],
  ['campaign-throne', 40, 40, 337],
  ['campaign-reef-3', 43, 37, 336],
  ['campaign-eclipse', 38, 38, 334],
  ['campaign-ruins-2', 43, 35, 320],
  ['campaign-beacons', 38, 34, 314],
  ['campaign-ruins-1', 37, 37, 312],
  ['campaign-canyon', 38, 38, 304],
  ['campaign-reef-1', 37, 35, 304],
  ['campaign-frost', 40, 40, 302],
  ['campaign-workshop', 44, 44, 297],
  ['campaign-lantern', 34, 30, 284],
  ['campaign-ruins-4', 45, 45, 276],
  ['campaign-ruins-3', 41, 41, 260],
  ['campaign-ruins-4', 45, 39, 260],
  ['campaign-hunt', 38, 38, 235],
  ['campaign-forge', 42, 42, 227],
  ['arena-tides', 31, 23, 204],
  ['arena-grove', 31, 23, 168],
  ['campaign-trial', 40, 40, 131],
]
for (const [index, [seed, w, h, before]] of maps.entries()) {
  const map = generateMap(w, h, seed)
  const blocked = map.flat().filter(tile => !isWalkable(tile)).length
  // 对称地图按四格一组取整，最多相差两格。
  if (index < maps.length / 2) assert.ok(Math.abs(blocked - before * 0.8) <= 2, seed)
  else assert.equal(blocked, before, seed)
  const serverMap = execFileSync(exe, ['--dump-map',seed,String(w),String(h)], {encoding:'utf8', windowsHide:true})
  assert.equal(serverMap.trim().replaceAll('\r',''), map.map(row=>row.join('')).join('\n'))
}
console.log('地图逐格一致')
const dir = mkdtempSync(join(tmpdir(), 'ws-arena-'))
const config = JSON.parse(readFileSync('shared/game-config.json', 'utf8'))
// 加快击败与复活，缩短测试时长
Object.assign(config.arena, { target: 2, heartIntervalMs: 700, respawnMs: 550, protectionMs: 300 })
Object.assign(config.roles.tank, { damage: 20, cooldown: 100 })
config.rewards.startingGold = 5000
config.rewards.startingDiamonds = 500
Object.assign(config.bossLoot.faust, {chance:100, epic:0, legend:100})
// 仅测试服的刺客扩大清场范围，并提高生命以便静止观察怪物行为和点灯进度。
Object.assign(config.roles.assassin, {maxHp:1000, range:500, arc:360, damage:100, cooldown:100, lunge:0})
// 单关星砂配置上限为 100。测试服压低锻造价格，一次营地内覆盖所有档位和零余额换装。
Object.assign(config.campaign, {gearCost:4, upgradeStep:1})
const { gearCost, upgradeStep, maxRank, runeCost, tonicCost } = config.campaign
const forgeCost = n => n*gearCost + n*(n-1)/2*upgradeStep
const shards = forgeCost(maxRank) + forgeCost(4) + 2*runeCost + tonicCost
// 首杀就达到血月缩时上限，确保一次扫到多个随机出生的目标也得到确定的结果。
Object.assign(config.campaign, {shards, bloodmoonKillMs:1750, bloodmoonMaxSavedMs:1750})
Object.assign(config.monsters.slime, {damage:30, cooldown:200})
// 让冲击波只打掉一点生命，观察花灵是否正确选择伤员且不会过量治疗。
Object.assign(config.skills.shockwave, {damage:1, knockback:0})
config.monsters.bloom.mend.interval = 500
// 加快预警触发，保留完整蓄力时长。
config.monsters.charger.cooldown = 250
config.monsters.prism.cooldown = 250
writeFileSync(join(dir,'config.json'),JSON.stringify(config))
const port = String(34000 + Math.floor(Math.random()*10000))
const server = spawn(exe,['--config',join(dir,'config.json'),'--data',join(dir,'accounts.json')],{
  env:{...process.env,PORT:port,EDITOR_PORT:'0',WS_LOOPBACK_ONLY:'1'}, windowsHide:true, stdio:['ignore','pipe','inherit'],
})
const sockets = []
async function connect() {
  const ws = new WebSocket('ws://127.0.0.1:' + port + '/ws')
  const messages = []
  ws.onmessage = e => messages.push(JSON.parse(e.data))
  sockets.push(ws)
  await once(ws,'open',{signal:AbortSignal.timeout(5000)})
  return {
    send: (type, fields={}) => ws.send(JSON.stringify({type,...fields})),
    async take(type, check=()=>true, timeout=5000) {
      for(let i=0;i<timeout/20;i++){
        const index = messages.findIndex(m=>m.type===type && check(m))
        if(index>=0) return messages.splice(index,1)[0]
        await delay(20)
      }
      throw Error('等待 ' + type + ' 超时，收到 ' + [...new Set(messages.map(m=>m.type))].join(','))
    },
    count: (type,check) => messages.filter(m=>m.type===type && check(m)).length,
    close: () => ws.close(),
  }
}
async function player(username) {
  const lobby = await connect()
  lobby.send('register',{username,password:'test-only'})
  const {token,reason} = await lobby.take('authResult')
  assert.ok(token,username+' 注册失败: '+reason)
  const {account} = await lobby.take('account')
  assert.deepEqual(account.loadout.skills,['dash','star'])
  return {lobby,token,username}
}
async function equipShell(lobby) {
  lobby.send('equipRelic',{id:'shell'})
  assert.equal((await lobby.take('shopResult')).ok,false)
  lobby.send('buy',{kind:'relic',id:'shell'})
  assert.equal((await lobby.take('shopResult')).ok,true)
  const {account} = await lobby.take('account')
  assert.deepEqual(account.relics,['shell'])
  assert.equal(account.diamonds,500-config.relics.find(r=>r.id==='shell').diamonds)
  lobby.send('buy',{kind:'relic',id:'shell'})
  assert.equal((await lobby.take('shopResult')).ok,false)
  lobby.send('equipRelic',{id:'shell'})
  assert.equal((await lobby.take('shopResult')).ok,true)
  assert.equal((await lobby.take('account')).account.equippedRelic,'shell')
}
async function match(size) {
  const group = await Promise.all(Array.from({length:size},(_,i)=>player('test'+size+i)))
  const host = group[0].lobby
  await equipShell(host)
  host.send('createRoom',{arenaSize:size})
  const {room} = await host.take('room')
  assert.equal(room.maxPlayers,size)
  host.send('startRoom')
  await host.take('roomError')
  for (const p of group.slice(1)) {
    p.lobby.send('joinRoom',{room:room.id})
    await p.lobby.take('room')
  }
  host.send('startRoom')
  for (const p of group) {
    await p.lobby.take('roomStarted')
    p.lobby.close()
    p.game = await connect()
    const role = p === group.at(-1) ? 'shooter' : 'tank'
    p.game.send('join',{mode:'arena',party:room.id,token:p.token,role})
    const welcome = await p.game.take('welcome')
    assert.equal(welcome.campaign,undefined)
    assert.equal(welcome.players.at(-1).attackMs,undefined)
    assert.equal(welcome.arena.phase,'loading')
    assert.equal(welcome.loadout.item,undefined)
    p.id = welcome.selfId
    assert.equal(welcome.world.seed, size === 3 ? 'arena-tides' : 'arena-grove')
    assert.equal(welcome.players.at(-1).maxHp, config.roles[role].maxHp+config.arena.bonusHp)
    assert.equal(new Set(welcome.players.map(p=>p.team)).size,welcome.players.length)
    p.game.send('ready')
  }
  const me = group[0].game, other = group.at(-1).game
  const attack = () => me.send('attack',{dirX:1,dirY:0})
  await me.take('arena',m=>m.arena.phase==='countdown')
  me.send('skill',{slot:1,dirX:1,dirY:0})
  await me.take('arena',m=>m.arena.phase==='playing')
  assert.equal(me.count('skillUsed',()=>true),0)
  me.send('skill',{slot:1,dirX:1,dirY:0})
  const skill = await me.take('skillUsed')
  assert.equal(skill.skill,'star')
  for (let i=0;i<config.skills.star.count;i++) await me.take('bulletFired')
  me.send('move',{x:480,y:360})
  other.send('move',{x:522,y:360})
  await me.take('positions',m=>m.players.some(p=>p.x===522))
  await me.take('pickupSpawned')
  other.send('attack',{dirX:-1,dirY:0})
  other.send('attack',{dirX:-1,dirY:0})
  const arrow = await other.take('bulletFired',m=>m.bullet.ownerId === group.at(-1).id)
  assert.equal(arrow.bullet.vx, -config.roles.shooter.bulletSpeed)
  const damage = await me.take('damaged',m=>m.id===group[0].id)
  assert.equal(damage.amount,config.roles.shooter.damage)
  const pickup = await me.take('pickupTaken',m=>m.by===group[0].id)
  assert.equal(pickup.hp,config.roles.tank.maxHp+config.arena.bonusHp)
  assert.equal(other.count('bulletFired',m=>m.bullet.ownerId===group.at(-1).id),0)
  attack()
  await me.take('playerKilled')
  await me.take('playerRespawned')
  other.send('move',{x:522,y:360})
  await me.take('positions',m=>m.players.some(p=>p.x===522))
  attack()
  assert.equal((await me.take('arena',m=>m.arena.scores.some(p=>p.kills===1))).arena.phase,'playing')
  await delay(400)
  assert.equal(me.count('playerKilled',()=>true),0)
  attack()
  const {arena} = await me.take('arena',m=>m.arena.phase==='finished')
  assert.equal(arena.winner,group[0].username)
  assert.equal(arena.scores[0].kills,2)
  for (const p of group) {
    const journal = await connect()
    journal.send('auth',{token:p.token})
    const {goals} = (await journal.take('account')).account.journey
    assert.equal(goals.find(g=>g.id==='duelist').progress,p===group[0]?1:0)
    const played = p===group[0] || p===group.at(-1)
    assert.equal(arena.scores.find(row=>row.name===p.username).participated,played)
    assert.equal(goals.find(g=>g.id==='patrol').progress,Number(played))
    journal.close()
  }
  for(const p of group) p.game.close()
  console.log(size+' 人竞技场通过')
}
async function campaignGrowth() {
  const host = await player('campHost'), guest = await player('campGuest')
  const dropped = await player('campLost')
  host.lobby.send('createRoom')
  const {room} = await host.lobby.take('room')
  for (const p of [guest,dropped]) {
    p.lobby.send('joinRoom',{room:room.id})
    await p.lobby.take('room')
  }
  host.lobby.send('startRoom')
  // 让房主最后进场，确认房主身份不受加载速度影响。
  for (const p of [guest,dropped,host]) {
    await p.lobby.take('roomStarted')
    p.lobby.send('join',{mode:'campaign',role:'assassin',party:room.id,token:p.token})
    const welcome = await p.lobby.take('welcome')
    assert.equal(welcome.campaign.host,host.username)
    assert.equal(welcome.campaign.levelCount,40)
    p.id = welcome.selfId
  }
  const h = host.lobby
  await h.take('campaign',m=>m.campaign.wave===1&&m.campaign.phase==='fighting')
  dropped.lobby.send('skill',{slot:1,dirX:1,dirY:0})
  await dropped.lobby.take('skillUsed',m=>m.id===dropped.id)
  dropped.lobby.close()
  await h.take('playerLeft',m=>m.id===dropped.id)
  const corners = [[320,320],[832,320],[832,832],[320,832]]
  const sweep = setInterval(()=>{
    const [x,y] = corners.shift()
    corners.push([x,y])
    h.send('move',{x,y})
    h.send('attack',{dirX:1,dirY:0})
  },135)
  let state
  try {
    for(let wave=2;wave<=3;wave++) await h.take('campaign',m=>m.campaign.wave===wave&&m.campaign.phase==='fighting')
    state = (await h.take('campaign',m=>m.campaign.phase==='cleared')).campaign
  } finally { clearInterval(sweep) }
  assert.equal(state.gold,config.rewards.levelClear)
  assert.equal((await h.take('reward',m=>m.reason?.startsWith('完成第'))).gold,state.gold)
  const own = c=>c.runs.find(r=>r.name===host.username)
  assert.equal(own(state).earnedClear,true)
  const idle = c=>c.runs.find(r=>r.name===guest.username)
  assert.equal(idle(state).earnedClear,false)
  assert.equal(idle(state).shards,0)
  const check = await connect()
  check.send('auth',{token:guest.token})
  const {account} = await check.take('account')
  assert.equal(account.gold,config.rewards.startingGold)
  assert.equal(account.diamonds,config.rewards.startingDiamonds)
  assert.equal(account.journey.goals.find(g=>g.id==='dawn').progress,0)
  check.send('claimGoals',{day:account.journey.day,id:'patrol'})
  assert.equal((await check.take('goalResult')).ok,false)
  check.close()
  guest.lobby.close()
  await h.take('campaign',m=>m.campaign.runs.length===1)
  guest.lobby = await connect()
  guest.lobby.send('join',{mode:'campaign',party:room.id,role:'assassin',token:guest.token,resume:true})
  const rejoined = await guest.lobby.take('welcome')
  assert.equal(rejoined.campaign.phase,'cleared')
  assert.equal(idle(rejoined.campaign).earnedClear,false)
  assert.equal(rejoined.loadout.gold,account.gold)
  assert.equal(guest.lobby.count('reward',()=>true),0)
  const late = await connect()
  late.send('join',{mode:'campaign',party:room.id,role:'assassin',token:dropped.token,resume:true})
  const missed = await late.take('welcome')
  const lostRun = missed.campaign.runs.find(p=>p.name===dropped.username)
  assert.equal(lostRun.earnedClear,false,'参战后离线错过过关，不显示未发放的奖励')
  assert.equal(lostRun.shards,0)
  assert.equal(missed.loadout.diamonds,config.rewards.startingDiamonds)
  late.close()
  const cmd = (action,key)=>({epoch:state.epoch,revision:own(state).revision,action,key})
  guest.lobby.send('camp',cmd('next'))
  assert.equal(own(state).previews.focus.cost,config.campaign.gearCost)
  h.send('camp',cmd('equip','focus')) // 空槽不能免费锻造
  const dup = cmd('buy','blade')
  h.send('camp',dup)
  h.send('camp',dup)
  state = (await h.take('campaign',m=>own(m.campaign)?.blade===1)).campaign
  assert.equal(own(state).shards,config.campaign.shards-config.campaign.gearCost)
  assert.equal(own(state).damage,config.roles.assassin.damage)
  assert.equal(own(state).attackMs,98)
  async function trade(action,key) {
    const before = own(state)
    const preview = before.previews[key]
    const request = cmd(action,key)
    h.send('camp',request)
    state = (await h.take('campaign',m=>own(m.campaign)?.revision===request.revision+1)).campaign
    if (preview) {
      assert.equal(own(state).shards,before.shards-preview.cost)
      for (const stat of ['damage','attackMs','maxHp','skillHaste','pulseDamage','bloomHeal']) {
        assert.equal(own(state)[stat],preview[stat])
      }
    }
  }
  await trade('buy','blade')
  assert.equal(own(state).focus,2)
  assert.equal(own(state).damage,config.roles.assassin.damage)
  assert.equal(own(state).previews.focus.cost,0)
  h.send('camp',cmd('buy','focus')) // 不能误扣星砂或跳级
  await trade('equip','focus')
  assert.equal(own(state).skillHaste,2*config.campaign.focusHaste)
  assert.equal(own(state).pulseDamage,config.campaign.pulseDamage)
  assert.equal(own(state).damage,config.roles.assassin.damage)
  await trade('buy','wind')
  assert.equal(own(state).maxHp,config.roles.assassin.maxHp)
  await trade('buy','wind')
  await trade('buy','wind')
  assert.equal(own(state).maxHp,config.roles.assassin.maxHp+1)
  assert.equal(own(state).attackMs,100-3*config.campaign.windHaste)
  await trade('equip','armor')
  assert.equal(own(state).bloomHeal,config.campaign.bloomHeal)
  await trade('buy','armor')
  assert.equal(own(state).bloomHeal,config.campaign.bloomHeal+1)
  await trade('equip','blade')
  for (let rank=2;rank<config.campaign.maxRank;rank++) {
    assert.equal(own(state).previews.blade.cost,gearCost+rank*upgradeStep)
    await trade('buy','blade')
    assert.equal(own(state).damage,config.roles.assassin.damage+(rank+1<7 ? 1 : 2))
    assert.equal(own(state).previews.focus.pulseDamage,config.campaign.pulseDamage+(rank+1<6 ? 1 : 2))
  }
  assert.equal(own(state).previews.blade,undefined)
  h.send('camp',cmd('buy','blade'))
  await trade('equip','focus')
  await trade('equip','blade')
  for (const key of ['pulse','bloom','tonic']) await trade('buy',key)
  assert.equal(own(state).shards,0)
  h.send('camp',cmd('buy','armor'))
  await trade('equip','wind')
  await trade('equip','armor')
  await trade('ready')
  const run = own(state)
  assert.equal(run.blade,config.campaign.maxRank)
  assert.equal(run.damage,config.roles.assassin.damage+2)
  assert.equal(run.attackMs,90)
  assert.equal(run.maxHp,config.roles.assassin.maxHp+4*config.campaign.armorHp)
  assert.equal(run.useFocus,false)
  assert.ok(run.ready && run.pulse && run.bloom && run.tonic)
  assert.equal(state.runs.find(p=>p.name===guest.username).blade,0)
  await delay(4200)
  assert.equal(h.count('levelStart',()=>true),0)
  h.send('camp',cmd('next'))
  const level = await h.take('levelStart')
  assert.equal(level.campaign.level,2)
  assert.equal(own(level.campaign).previews,undefined)
  assert.equal(own(level.campaign).blade,run.blade)
  assert.equal(level.campaign.gold,state.gold+config.campaign.goldStep)
  assert.equal(level.players.find(p=>p.id===host.id).hp,run.maxHp)
  assert.equal(own(level.campaign).ready,false)
  h.send('skill',{slot:0,dirX:1,dirY:0})
  await h.take('explosion')
  h.close()
  await guest.lobby.take('campaign',m=>m.campaign.host===guest.username)
  guest.lobby.close()
  console.log('房主交接、营地暂停、两槽升级、切换、技能联动和递增奖励通过')
}

// 从选关入口开始，保留同一批玩家的两个视角，避免依赖房间编号和随机出生点。
async function scenario(level, size=1) {
  const party = await Promise.all(Array.from({length:size}, (_,i)=>player('trial'+level+'p'+i)))
  const host = party[0].lobby
  if (level===4) {
    host.send('buy',{kind:'skill',id:'shockwave'})
    assert.ok((await host.take('shopResult')).ok)
    host.send('setLoadout',{skills:['shockwave']})
    assert.ok((await host.take('shopResult')).ok)
  }
  host.send('createRoom')
  const {room} = await host.take('room')
  host.send('setRoomLevel',{level})
  for (const {lobby} of party.slice(1)) {
    lobby.send('joinRoom',{room:room.id})
    await lobby.take('room')
  }
  host.send('startRoom')
  for (const p of party) {
    await p.lobby.take('roomStarted')
    p.lobby.send('join',{mode:'campaign',role:'assassin',party:room.id,token:p.token})
    p.welcome = await p.lobby.take('welcome')
    assert.equal(p.welcome.campaign.level,level)
  }
  const {campaign} = await host.take('campaign',m=>m.campaign.phase==='fighting')
  return {party,host,campaign}
}

async function lightBeacons() {
  const {party,host} = await scenario(7,2)
  const guest = party[1].lobby
  const {world,campaign} = party[0].welcome
  assert.equal(world.seed,'campaign-beacons')
  assert.equal(campaign.feature,'beacons')
  assert.deepEqual(campaign.beacons.map(b=>b.progress),[0,0,0])
  assert.deepEqual(party[1].welcome.campaign.beacons,campaign.beacons)
  const moveTo = (client,index)=>{
    const {x,y,radius} = campaign.beacons[index]
    assert.ok(radius>0)
    client.send('move',{x,y,epoch:campaign.epoch})
  }
  moveTo(host,0)
  moveTo(guest,1)
  const partial = await host.take('campaign',m=>m.campaign.beacons[0].progress>=20)
  const before = partial.campaign.beacons[0].progress
  assert.ok(before<100)
  moveTo(host,2)
  // 两个人在两个不同的圈里站满，原来那个圈既不清零也不能自己点亮。
  const two = await guest.take('campaign',m=>m.campaign.beacons[1].progress===100 &&
    m.campaign.beacons[2].progress===100)
  assert.equal(two.campaign.phase,'fighting')
  const saved = two.campaign.beacons[0].progress
  assert.ok(saved>=before && saved<100)
  assert.equal(host.count('campaign',m=>m.campaign.phase==='cleared'),0)
  moveTo(host,0)
  const cleared = await Promise.all(party.map(p=>p.lobby.take('campaign',m=>m.campaign.phase==='cleared')))
  for (const {campaign:done} of cleared) assert.deepEqual(done.beacons.map(b=>b.progress),[100,100,100])
  const done = cleared[0].campaign
  const run = done.runs.find(r=>r.name===party[0].username)
  host.send('camp',{action:'next',epoch:done.epoch,revision:run.revision})
  for (const {lobby} of party) {
    const {campaign:next} = await lobby.take('levelStart')
    assert.equal(next.level,8)
    assert.ok(!next.beacons?.length)
    lobby.close()
  }
  console.log('双人分头点灯、离圈保留进度、三灯齐亮和房主继续第 8 关通过')
}

async function bloodMoon() {
  const {host,party,campaign:start} = await scenario(13)
  assert.equal(party[0].welcome.world.seed,'campaign-bloodmoon')
  assert.equal(start.feature,'survive')
  const {monster} = await host.take('monsterSpawned')
  host.send('move',{x:monster.x,y:monster.y})
  host.send('attack',{dirX:1,dirY:0})
  await host.take('monsterKilled',m=>m.killerId===party[0].welcome.selfId)
  const {campaign:after} = await host.take('campaign',m=>m.campaign.timeSavedMs>0)
  assert.equal(after.timeSavedMs,config.campaign.bloodmoonMaxSavedMs)
  // 比较同一台服务端的两组时间，排除网络等待和正常倒计时。
  const cut = start.phaseMs-after.phaseMs-(after.elapsedMs-start.elapsedMs)
  assert.ok(cut>0 && Math.abs(cut-after.timeSavedMs)<5)
  host.close()
  console.log('血月击杀缩短剩余时间通过')
}

async function newMonster(level,type) {
  const {host,party,campaign} = await scenario(level)
  const wave = []
  for (let i=0;i<campaign.enemiesLeft;i++) wave.push((await host.take('monsterSpawned')).monster)
  const monster = wave.find(m=>m.type===type)
  assert.ok(monster, '第 '+level+' 关首波缺少 '+type)
  assert.equal(monster.name,config.monsters[type].name)
  // 角兽出生在 32 像素格中心，身体半径 13；偏移 4 像素会让贴右墙的目标不满足冲锋净空。
  host.send('move',{x:monster.x+(type==='charger'?1:4),y:monster.y})
  if (type==='charger') {
    const charge = await host.take('monsterCharge',m=>m.id===monster.id)
    assert.ok(charge.ms>0 && charge.radius>0)
    assert.ok([charge.x,charge.y,charge.toX,charge.toY].every(Number.isFinite))
  }
  if (type==='bloom') {
    host.send('skill',{slot:0,dirX:1,dirY:0})
    const heal = await host.take('monsterMend',m=>m.id===monster.id)
    const target = wave.find(m=>m.id===heal.target)
    assert.equal(target?.type,'slime')
    assert.equal(heal.amount,1)
    assert.equal(heal.hp,target.maxHp)
  }
  if (type==='splitter' || type==='bloom') {
    host.send('attack',{dirX:1,dirY:0})
    await host.take('monsterKilled',m=>m.id===monster.id)
  }
  if (type==='bloom') {
    assert.equal(party[0].welcome.world.seed,'campaign-lantern')
    await host.take('pickupSpawned',m=>m.pickup.kind!=='coin' &&
      Math.hypot(m.pickup.x-monster.x,m.pickup.y-monster.y)<64)
  }
  if (type==='splitter') {
    // 首波消息已取完，后续出现的两只史莱姆必须来自分裂。
    const slime = async ()=>(await host.take('monsterSpawned',m=>m.monster.type==='slime')).monster
    const a = await slime(), b = await slime()
    assert.notEqual(a.id,b.id)
    for (const child of [a,b]) assert.ok(Math.hypot(child.x-monster.x,child.y-monster.y)<128)
  }
  if (type==='prism') {
    // 连续两轮，每轮四个不同的方向，一轮十字、一轮斜向。
    const patterns = []
    for (let round=0;round<2;round++) {
      const warning = await host.take('monsterPattern',m=>m.id===monster.id)
      assert.ok(warning.ms>0 && warning.range>0 && Number.isFinite(warning.angle))
      const directions = []
      for (let i=0;i<4;i++) {
        const {bullet} = await host.take('bulletFired',m=>m.bullet.ownerId===monster.id)
        directions.push([Math.sign(bullet.vx)||0,Math.sign(bullet.vy)||0])
      }
      patterns.push(directions.sort())
    }
    const straight = [[-1,0],[0,-1],[0,1],[1,0]]
    const diagonal = [[-1,-1],[-1,1],[1,-1],[1,1]]
    assert.deepEqual(patterns,patterns[0][0][1]===0 ? [straight,diagonal] : [diagonal,straight])
  }
  host.close()
  console.log('第 '+level+' 关 '+monster.name+' 通过')
}

async function eclipseBoss() {
  const {lobby,token} = await player('eclipse')
  await equipShell(lobby)
  lobby.send('createRoom')
  const {room} = await lobby.take('room')
  lobby.send('setRoomLevel',{level:22})
  lobby.send('startRoom')
  await lobby.take('roomStarted')
  lobby.send('join',{mode:'campaign',party:room.id,role:'assassin',token})
  const {campaign:initial} = await lobby.take('welcome')
  assert.equal(initial.runs[0].blade,3)
  assert.equal(initial.runs[0].focus,3)
  assert.equal(initial.runs[0].wind,3)
  assert.equal(initial.runs[0].relic,'shell')
  assert.equal(initial.runs[0].maxHp,config.roles.assassin.maxHp+(config.roles.assassin.campaignHp??0)+3*config.campaign.armorHp+config.relics.find(r=>r.id==='shell').hp)
  assert.equal(initial.gold,config.rewards.levelClear+21*config.campaign.goldStep)
  const corners = [[300,300],[910,300],[910,910],[300,910]]
  const sweep = setInterval(()=>{
    const [x,y] = corners.shift()
    corners.push([x,y])
    lobby.send('move',{x,y})
    lobby.send('attack',{dirX:1,dirY:0})
  },130)
  try {
    for(let wave=1;wave<=3;wave++) await lobby.take('campaign',m=>m.campaign.wave===wave&&m.campaign.phase==='fighting')
    const {monster} = await lobby.take('monsterSpawned',m=>m.monster.faust)
    assert.ok(monster.boss && monster.maxHp > config.monsters.lich.maxHp)
    const clear = await lobby.take('campaign',m=>m.campaign.phase==='cleared')
    assert.ok(clear.campaign.runs[0].shards>0)
    const drop = await lobby.take('relicDrop',m=>m.text.includes('传说'))
    assert.ok(clear.campaign.runs[0].loot.includes(drop.text))
    const bag = await connect()
    bag.send('auth',{token})
    assert.ok((await bag.take('account')).account.relics.some(id=>config.relics.some(r=>r.tier===3&&r.id===id)))
    bag.close()
  } finally { clearInterval(sweep) }
  lobby.send('camp',{action:'next',epoch:initial.epoch,revision:initial.runs[0].revision})
  assert.equal((await lobby.take('levelStart')).campaign.level,23)
  lobby.close()
  console.log('Faust、装备掉落和新区域衔接通过')
}

async function soloRevive() {
  const {lobby,token}=await player('soloRise')
  lobby.send('join',{mode:'campaign',role:'shooter',token})
  const welcome = await lobby.take('welcome')
  const {monster} = await lobby.take('monsterSpawned')
  const x = monster.x + 4, y = monster.y
  lobby.send('move',{x,y})
  const killed = await lobby.take('playerKilled')
  assert.equal(killed.respawnMs,3000)
  const revived = await lobby.take('playerRespawned')
  assert.ok(Math.abs(revived.x-x)<0.1 && Math.abs(revived.y-y)<0.1)
  assert.equal(revived.hp,welcome.players[0].maxHp)
  lobby.close()
  console.log('单人原地复活通过')
}

const trials = ['pearls','tide','escort','whirlpool','tiles','mirror','shade','bounty',
  'buds','chain','escort','buds','turrets','beam','tiles','tide','mirror','finale']

// 走真实的选关、同步与结算流程。测试角色的高生命与范围攻击仅用于缩短战斗。
async function expedition(kind, index) {
  const level = index + 23
  const {host,party,campaign:start} = await scenario(level,level === 23 ? 2 : 1)
  const {world, campaign:initial, selfId} = party[0].welcome
  const {points} = start.trial
  assert.equal(start.feature,kind)
  assert.equal(start.trial.kind,level===40 ? 'bounty' : kind)
  assert.equal(world.seed, 'campaign-'+world.theme+'-'+(level - ({reef:22,ruins:26,bloom:30,forge:34,astral:37})[world.theme]))
  const move = ({x,y}, client=host) => client.send('move',{x,y,epoch:start.epoch})
  const see = (check, timeout) => host.take('campaign',m=>m.campaign.trial && check(m.campaign),timeout)
  let sweep
  try {
    if (kind === 'pearls') {
      const guest = party[1].lobby
      move(points[1])
      move(points[2],guest)
      await see(c=>c.trial.points[1].carrier===selfId && c.trial.points[2].carrier===party[1].welcome.selfId)
      move(points[3])
      move(points[0],guest)
      const one = (await see(c=>c.trial.progress===1)).campaign
      assert.equal(one.trial.points[3].carrier,undefined)
      move(points[0])
      await see(c=>c.trial.progress===2)
      move(points[3])
      await see(c=>c.trial.points[3].carrier===selfId)
      move(points[0])
    } else if (kind === 'escort') {
      move(points[0])
      let current = 0
      while (current < 99) {
        const {campaign:c} = await see(s=>s.trial.progress>current)
        current = c.trial.progress
        move(c.trial.points[0])
      }
    } else {
      if (kind === 'shade' || kind === 'tiles' || kind === 'tide' || kind === 'beam') {
        const center = {x:world.width*16, y:world.height*16}
        move(kind==='tiles' ? {x:320,y:320} : kind==='beam' ? {x:center.x+220,y:center.y} :
          kind==='tide' ? {...center, y:center.y+200} : center)
        await host.take('damaged',m=>m.id===selfId && m.by==='field',8000)
      } else if (kind === 'whirlpool') {
        await see(c=>c.trial.cycle===1)
      } else if (kind === 'turrets') {
        move(points[0])
        await host.take('bulletFired',m=>m.bullet.ownerId===selfId,15000)
      } else if (kind === 'mirror') {
        move(points[0])
        // 没有攻击指令，己方子弹一定来自镜阵。
        await host.take('bulletFired',m=>m.bullet.ownerId===selfId,23000)
      } else if (kind === 'bounty') assert.ok(start.trial.marked)
      let i = 0
      sweep = setInterval(()=>{
        move({x:(i%3+0.5)*world.width*32/3,y:(Math.floor(i/3)+0.5)*world.height*32/3})
        i = (i+1)%9
        host.send('attack',{dirX:1,dirY:0})
      },125)
      if (kind==='chain') await see(c=>c.trial.cycle>0)
      if (kind==='buds') await see(c=>c.trial.points.length>0)
      for (let wave=2;wave<=start.waveCount;wave++) {
        const {campaign:c} = await see(c=>c.wave===wave && c.phase==='fighting',8500)
        if (level===40) assert.equal(c.trial.kind,wave===2?'mirror':'beam')
      }
      if (level===40) await host.take('monsterSpawned',m=>m.monster.type==='astrarch' && m.monster.boss)
    }
    const {campaign:done} = await see(c=>c.phase==='cleared',8500)
    assert.equal(done.runs[0].shards,done.shards)
    if (level===40) {
      clearInterval(sweep)
      await see(c=>c.phase==='complete')
      host.send('restart')
      const {campaign:again}=await host.take('levelStart')
      assert.equal(again.level,40)
      assert.deepEqual(again.runs,initial.runs)
    }
    console.log('第 '+level+' 关 '+start.levelName+' 目标、战斗和结算通过')
  } catch (error) {
    throw new Error('第 '+level+' 关 '+kind,{cause:error})
  } finally {
    clearInterval(sweep)
    for (const p of party) p.lobby.close()
  }
}

try {
  await serverReady(server, port)
  assert.equal(server.exitCode,null)
  assert.equal(new Set(trials.slice(0,-1)).size,12)
  await Promise.all(trials.map(expedition))
  await Promise.all([
    match(2),match(3),campaignGrowth(),soloRevive(),eclipseBoss(),lightBeacons(),bloodMoon(),
    newMonster(2,'charger'),newMonster(4,'bloom'),newMonster(5,'splitter'),newMonster(10,'prism'),
  ])

  // 红队森语者受伤后命中对手，第一发回血，紧接的技能命中不能重复回血。
  const red = await player('heal-red'), blue = await player('heal-blue')
  for (const p of [red,blue]) {
    p.lobby.send('join',{mode:'team',team:p===red?'red':'blue',token:p.token,role:'druid'})
    const welcome = await p.lobby.take('welcome')
    assert.equal(welcome.players.at(-1).role,'druid')
    p.id = welcome.selfId
    p.lobby.send('move',{x:p===red?960:1000,y:960})
  }
  await red.lobby.take('positions',m=>m.players.some(p=>p.x===1000))
  blue.lobby.send('skill',{slot:1,dirX:-1,dirY:0})
  await red.lobby.take('damaged',m=>m.id===red.id)
  red.lobby.send('attack',{dirX:1,dirY:0})
  assert.equal((await red.lobby.take('healed',m=>m.id===red.id)).amount,config.roles.druid.healAmount)
  red.lobby.send('skill',{slot:1,dirX:1,dirY:0})
  await red.lobby.take('skillUsed',m=>m.id===red.id)
  await delay(250)
  assert.equal(red.lobby.count('healed',m=>m.id===red.id),0)
  red.lobby.close()
  blue.lobby.close()
  console.log('森语者命中治疗与冷却通过')
  for(const level of [17,18,19,20,21,22]){
    const {lobby,token} = await player('level'+level)
    const skill = level===17?'nova':'vortex'
    lobby.send('buy',{kind:'skill',id:skill})
    assert.ok((await lobby.take('shopResult')).ok)
    lobby.send('setLoadout',{skills:[skill]})
    assert.ok((await lobby.take('shopResult')).ok)
    lobby.send('createRoom')
    const {room}=await lobby.take('room')
    assert.equal(room.levels.length,40)
    lobby.send('setRoomLevel',{level})
    lobby.send('startRoom')
    await lobby.take('roomStarted')
    lobby.send('join',{mode:'campaign',party:room.id,token})
    assert.equal((await lobby.take('welcome')).campaign.level,level)
    lobby.send('skill',{slot:0,dirX:1,dirY:0})
    assert.equal((await lobby.take('skillUsed')).skill,skill)
    await lobby.take(level===17?'bulletFired':'explosion')
    lobby.close()
    console.log(level+' 关和 '+skill+' 技能通过')
  }
} finally {
  for(const ws of sockets) ws.close()
  if(server.exitCode===null) {
    server.kill()
    await once(server,'exit')
  }
  rmSync(dir,{recursive:true,force:true})
}
