// 从仓库根目录运行 node scripts/test-siege-bots.mjs（Node 22+）。只使用独立测试服和临时存档。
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
// 提高水晶生命，确保观察完整的自动行动和计时结束。各房间并行进行。
Object.assign(config.siege.core, { durationMs: 10000, maxHp: 100000 })
Object.assign(config.siege.economy, { attackStart: 96, defendStart: 96, harvestMs: 900 })
const ferryTest = process.argv.includes('--ferry')
if (ferryTest) {
  config.siege.core.durationMs = 42000
  config.siege.economy.income = 40
}
const guard = process.argv.includes('--guard')
const beacons = process.argv.includes('--v7')
const clocks = beacons || process.argv.includes('--v6')
if (beacons) {
  config.siege.core.durationMs=52000
  for (const kind of ['imp','wolf','moth','brute','ram']) config.siege[kind].power=1
}
const pact = process.argv.includes('--pact')
if (pact) {
  config.siege.core.durationMs = 93000
  // 将测试怪物伤害调低，双人不操作也能保持存活、确认合击。
  for (const kind of ['imp','wolf','moth','brute','ram']) config.siege[kind].power=1
}
const watch = process.argv.includes('--watch')
const links = process.argv.includes('--links')
if (links) Object.assign(config.siege.core,{durationMs:30000})
if (links) config.siege.spells.meteorPower = 400 // 仅临时测试服：稳定击倒一名守方，验证救援。
const v2 = process.argv.includes('--v2')
if (v2) config.siege.core.durationMs = 45000
const reservation = createServer()
reservation.listen(0, '127.0.0.1')
await once(reservation, 'listening')
const { port } = reservation.address()
await new Promise(resolve => reservation.close(resolve))
const dir = mkdtempSync(join(tmpdir(), 'wilderness-bots-'))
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
  throw Error('人机测试服启动失败 ' + log)
}

async function connect(name) {
  const ws = new WebSocket('ws://127.0.0.1:' + port + '/ws')
  sockets.push(ws)
  const inbox = []
  ws.onmessage = e => inbox.push(JSON.parse(e.data))
  await once(ws, 'open', { signal: AbortSignal.timeout(3000) })
  return {
    name,
    send: (type, fields = {}) => ws.send(JSON.stringify({ type, ...fields })),
    close: () => ws.close(),
    async take(type, test = () => true, timeout = 4000) {
      const until = Date.now() + timeout
      while (Date.now() < until) {
        const index = inbox.findIndex(m => m.type === type && test(m))
        if (index >= 0) return inbox.splice(index, 1)[0]
        if (ws.readyState === WebSocket.CLOSED) break
        await delay(15)
      }
      const last = inbox.findLast(m => m.type === 'siege')
      const reasons = inbox.filter(m => m.reason).map(m => m.reason)
      throw Error(name + ' 等待 ' + type + ' 超时，阶段 ' + last?.phase + '，' + reasons.join('，'))
    },
    async reject(type, fields) {
      this.send(type, fields)
      assert.ok((await this.take('roomError')).reason, type + ' 应返回失败原因')
    },
    async room() { return (await this.take('room')).room },
  }
}

async function player(name) {
  const p = await connect(name)
  p.initialLobby = await p.take('lobby')
  assert.equal(p.initialLobby.supportsSiegeBots, true, '测试服未启用攻防人机')
  p.send('register', { username: name, password: 'test-only' })
  const auth = await p.take('authResult')
  assert.ok(auth.token, auth.reason)
  p.token = auth.token
  return p
}

const bots = (botAttacker, botDefenders) => ({ botAttacker, botDefenders })
const botNames = room => room.members.filter(m => m.bot).map(m => m.name).sort()
const heroes = state => state.units.filter(u => u.kind === 'hero')
const create = (size, map, attacker, count) => ({
  role: 'shooter', siegeSize: size, siegeMap: map, attacker, ...bots(!attacker, count),
})

async function battle(room, people, outsider) {
  const names = room.members.map(m => m.name).sort()
  const ai = botNames(room)
  assert.ok(room.siege && !room.arena)
  assert.equal(names.length, room.maxPlayers)
  assert.equal(new Set(names).size, names.length)
  assert.equal(new Set(room.members.map(m => m.id)).size, names.length)
  assert.equal(ai.length, names.length - people.length)
  assert.ok(names.includes(room.attacker))
  const { id } = room
  // 新连接的首个快照可能已包含满员房间，大厅无变化时服务端不会重复推送。
  const hasRoom = m => m.rooms.some(r => r.id === id && r.host === people[0].name &&
    r.attacker === room.attacker && r.members.length === room.maxPlayers)
  const listing = hasRoom(outsider.initialLobby) ? outsider.initialLobby : await outsider.take('lobby', hasRoom)
  const listed = listing.rooms.find(r => r.id === id)
  assert.equal(listed.botCount, ai.length)
  assert.deepEqual(listed.members.sort(), names)
  await outsider.reject('joinRoom', { room: id, role: 'tank' })

  people[0].send('startRoom')
  const clients = await Promise.all(people.map(async p => {
    await p.take('roomStarted', m => m.id === id)
    p.close()
    const game = await connect(p.name)
    game.send('join', { mode: 'siege', party: id, token: p.token, role: 'tank' })
    const init = await game.take('siegeInit')
    assert.equal(init.self, p.name)
    assert.equal(init.attacker, room.attacker)
    assert.equal(init.map, room.startLevel)
    assert.deepEqual(init.bots.slice().sort(), ai)
    game.init = init
    return game
  }))
  // 即便真人账号恰好和人机同名，仍不能在 loading 时认领人机席位。
  outsider.send('join', { mode: 'siege', party: id, token: outsider.token, role: 'tank' })
  await outsider.take('joinFailed')
  for (const client of clients) client.send('ready')
  const [game] = clients
  await game.take('siege', m => m.phase === 'countdown')
  const first = await game.take('siege', m => m.phase === 'playing', 5000)
  assert.deepEqual(heroes(first).map(u => u.name).sort(), names.filter(name => name !== room.attacker))

  // 真人全程不发送操作，战场上的出牌和采集只能来自人机。
  const guards = heroes(first).filter(u => ai.includes(u.name))
  const cards = []
  async function verifyDeployment(attacking) {
    const isCard = u => attacking ? config.siege[u.kind]?.speed > 0 : ['bolt','frost','flare'].includes(u.kind)
    const findCard = m => m.effects.find(e => e.kind === 'spawn' && m.units.some(u => u.id === e.id && isCard(u)))
    const deployed = await game.take('siege', findCard, 8500)
    const effect = findCard(deployed)
    const card = deployed.units.find(u => u.id === effect.id)
    cards.push(card.kind)
    const gate = deployed.effects.find(e => e.kind === 'gate' && e.id === card.id)
    const cost = config.siege[card.kind].cost
    assert.equal(effect.amount, gate ? Math.ceil(cost * 0.8) : cost)
    if (gate) {
      assert.ok(attacking && game.init.gates.some(p => Math.hypot(gate.x - p.x, gate.y - p.y) <= 111))
      assert.equal(gate.tx, effect.x)
      assert.equal(gate.ty, effect.y)
    }
    const distance = Math.hypot(effect.x - 800, effect.y - 500)
    if (attacking) assert.ok(distance >= game.init.banRadius - 1)
    else {
      assert.ok(distance >= 74 && distance <= game.init.buildRadius + 1)
      if (guards.length < heroes(first).length) assert.ok(deployed.defendSource >= config.siege.flare.cost)
    }
  }
  if (ai.includes(room.attacker)) {
    await verifyDeployment(true)
    await game.take('siege', m => m.effects.some(e => e.kind === 'skill' &&
      m.units.some(u => u.id === e.id && u.skillMs > 0)), 9000)
  }
  if (guards.length) {
    await verifyDeployment(false)
    await game.take('siege', m => m.effects.some(e => e.kind === 'harvest' &&
      guards.some(u => u.id === e.id)), 8500)
  }
  for (const client of clients) {
    const end = await client.take('siege', m => m.phase === 'finished', config.siege.core.durationMs + 2000)
    assert.equal(end.winner, 'defend')
    assert.equal(end.concluded, true)
    assert.equal(end.crossings.length, ferryTest ? 2 : 0)
    if (ferryTest) {
      // 真人不操作，单边人机必须实际产生护灯进度，而非直接获得脚本奖励。
      const aiAttacks = ai.includes(room.attacker)
      const active = await client.take('siege', m => m.ferry?.phase === 'crossing' &&
        (aiAttacks ? m.ferry.charge > 0 : m.ferry.charge < 0))
      assert.ok(aiAttacks ? active.ferry.charge > 0 : active.ferry.charge < 0)
    }
    client.close()
  }
  console.log('地图', room.startLevel, '·', people.length, '名真人和', ai.length, '名人机通过，自动出牌', cards.join('、'))
}

async function soloDefense() {
  const host = await player('soloGuard')
  const options = create(2, 1, false, 0)
  for (const invalid of [bots(true, -1), bots(true, 0.5), bots(true, 1), bots(1, 0), bots(true, '0'), { attacker: true }]) {
    await host.reject('createRoom', { ...options, ...invalid })
  }
  host.send('createRoom', options)
  const room = await host.room()
  assert.equal(room.startLevel, 1)
  assert.equal(room.maxPlayers, 2)
  assert.deepEqual(botNames(room), [room.attacker])
  const impostor = await player(room.attacker)
  await battle(room, [host], impostor)
}

async function dualDefense(botAlly) {
  const host = await player(botAlly ? 'withBot' : 'withFriend')
  host.send('createRoom', create(3, 2, false, Number(botAlly)))
  let room = await host.room()
  const people = [host]
  if (!botAlly) {
    const friend = await player('friend')
    friend.send('joinRoom', { room: room.id, role: 'mage' })
    room = await host.room()
    people.push(friend)
  }
  assert.ok(botNames(room).includes(room.attacker))
  await battle(room, people, await player('extra' + host.name))
}

async function soloAttack(count) {
  const host = await player('soloAttack' + count)
  host.send('createRoom', create(1 + count, 2, true, count))
  const room = await host.room()
  assert.equal(room.startLevel, 2)
  assert.equal(room.maxPlayers, 1 + count)
  assert.equal(room.attacker, host.name)
  assert.equal(botNames(room).length, count)
  await battle(room, [host], await player('extra' + count))
}

async function mixed() {
  const original = await player('firstHost')
  const next = await player('人机·射手')
  original.send('createRoom', create(3, 1, false, 0))
  const pending = await original.room()
  await original.reject('startRoom')
  next.send('joinRoom', { room: pending.id, role: 'mage' })
  const full = await next.room()
  assert.equal(full.attacker, pending.attacker)
  await next.reject('setSiegeBots', bots(false, 0))
  await original.reject('setAttacker', { id: full.selfId })
  await original.reject('setSiegeBots', bots(true, 1))
  original.send('leaveRoom')
  const inherited = await next.room()
  assert.equal(inherited.hostId, full.selfId)
  assert.equal(inherited.attacker, pending.attacker)
  assert.equal(inherited.members.length, 2)
  next.send('setSiegeBots', bots(false, 0))
  const clear = await next.room()
  assert.equal(clear.members.length, 1)
  assert.equal(clear.attacker, '')
  next.send('setAttacker', { id: clear.selfId })
  assert.equal((await next.room()).attacker, next.name)
  await next.reject('setSiegeBots', bots(true, 0))
  await next.reject('setSiegeBots', bots(false, 3))
  await next.reject('setSiegeBots', bots(false, 1.5))
  next.send('setSiegeBots', bots(false, 2))
  const filled = await next.room()
  assert.equal(botNames(filled).length, 2)
  assert.equal(new Set(filled.members.map(m => m.name)).size, 3)
  await original.reject('joinRoom', { room: pending.id, role: 'tank' })
  next.send('setSiegeBots', bots(false, 1))
  assert.equal((await next.room()).members.length, 2)
  original.send('joinRoom', { room: pending.id, role: 'tank' })
  const final = await next.room()
  assert.equal(final.attacker, next.name)
  assert.equal(final.members.find(m => m.name === original.name)?.role, 'tank')
  await battle(final, [next, original], await player('extraMixed'))
}

async function upgradedRoom(map, humans, legacy = false, tag = '') {
  const team = await Promise.all(Array.from({ length: humans }, (_,i) => player('map' + map + tag + 'p' + i)))
  const [host] = team
  assert.equal(host.initialLobby.supportsSiegeV2, true)
  host.send('createRoom', { ...create(3,map,humans===3,0), ...(guard?{role:'tank'}:{}), siegeNight:pact && !legacy ? 4 : watch && map===5 ? 3 : 0 })
  const { id } = await host.room()
  for (const member of team.slice(1)) {
    member.send('joinRoom', { room:id, role:guard?'tank':'mage' })
    await host.room()
  }
  host.send('startRoom')
  async function enter(p, modern=true, resume=false) {
    const game = await connect(p.name)
    game.send('join',{ mode:'siege', party:id, token:p.token, role:'tank', siegeV2:modern, siegeV3:(watch || links || pact || guard) && modern, siegeV4:(pact || guard) && modern, siegeV5:guard && (tag!=='old' || p!==host),
      siegeV6:guard && clocks && (tag==='new' || tag==='v6' || p!==host), siegeV7:guard && beacons && (tag==='new' || p!==host), resume })
    const init = await game.take('siegeInit')
    assert.equal(init.siegeV2,modern)
    assert.equal(init.variant,map)
    assert.equal(init.map,map===2 || map===4 ? 2 : 1)
    assert.equal(init.survival,map===5 && humans===2)
    game.init=init
    return game
  }
  const clients = await Promise.all(team.map(async (p,i)=>{
    await p.take('roomStarted',m=>m.id===id)
    p.close()
    const g = await enter(p,!legacy || i!==0)
    g.send('ready',{tides:links})
    return g
  }))
  const phase = m=>m.phase==='playing'
  const active = await Promise.all(clients.map(g=>g.take('siege',phase,6500)))
  const [g,h,k] = clients
  if (guard) {
    const v6=clocks && (tag==='new' || tag==='v6')
    const v7=beacons && tag==='new'
    assert.equal(!!active[0].pact?.beacons,v7)
    assert.equal(active[0].cooldownAge,v6?0:undefined)
    if (tag==='v6') {
      assert.equal(active[0].guard.form,'haste')
      return h.send('siegeQuit')
    }
    if (tag==='v5') {
      assert.equal(active[0].guard.form,'haste')
      const delta=await g.take('siege',s=>s.base===active[0].frame && s.frame!==s.base)
      assert.equal(delta.cooldownAge,undefined)
      return h.send('siegeQuit')
    }
    if (tag==='old') {
      assert.ok(active[0].pact && !active[0].guard)
      return h.send('siegeQuit')
    }
    assert.equal(active[0].guard.form,'haste')
    g.send('siegeArt')
    const start=await h.take('siege',s=>s.guard?.by===g.name)
    assert.equal(start.guard.near,true)
    h.send('siegeArt')
    h.send('siegeDash')
    await g.take('siege',s=>s.guard?.links===1)
    g.send('siegePlace',{kind:'bolt',x:800,y:590})
    const tower=(await g.take('siege',s=>s.units.some(u=>u.kind==='bolt'))).units.find(u=>u.kind==='bolt')
    g.send('siegeBuilding',{id:tower.id,action:'pathB'})
    const before=await g.take('siege',s=>s.units.some(u=>u.path===2))
    h.close()
    await g.take('siege',s=>s.substitute===h.name)
    const old=await connect(h.name)
    old.send('join',{mode:'siege',party:id,token:team[1].token,role:'tank',siegeV2:true,siegeV3:true,siegeV4:true,siegeV5:v7,siegeV6:v7,resume:true})
    await old.take('joinFailed')
    old.close()
    await delay(650)
    const back=await enter(team[1],true,true)
    const restored=await back.take('siege',phase)
    assert.equal(restored.defendSource,before.defendSource)
    assert.equal(restored.guard.links,1)
    assert.equal(restored.units.find(u=>u.id===tower.id).path,2)
    const mate=restored.units.find(u=>u.name===h.name)
    assert.ok(mate.artMs>0 && mate.dashMs>0)
    if (v6) {
      const {createDecoder}=await import('../client/src/game/siege/stream.ts')
      const decode=createDecoder(back.init.grove)
      assert.equal(restored.cooldownAge,0)
      assert.ok(decode(restored))
      // 不消费中间快照来还原技能时间，模拟发送队列丢弃旧帧。
      const delta=await back.take('siege',s=>s.base===restored.frame && s.cooldownAge>=200 &&
        s.units.some(u=>Array.isArray(u) && u[0]===mate.id))
      const current=decode(delta).units.find(u=>u.id===mate.id)
      assert.equal(current.artMs,mate.artMs-delta.cooldownAge)
      assert.equal(current.dashMs,mate.dashMs-delta.cooldownAge)
      console.log('V6 重连基准和跨帧冷却还原通过')
    }
    if (v7) {
      const first=await back.take('siege',s=>s.pact?.beacons?.wave===3,39000)
      const info=first.pact.beacons
      assert.equal(info.size,4)
      assert.equal(info.pads.length,2)
      assert.ok(info.ms>6000 && info.ms<=7000)
      const ids=[g,back].map(p=>restored.units.find(u=>u.name===p.name).id)
      let latest=first
      while (!latest.pact.beacons.armed) {
        assert.equal(latest.pact.beacons.wave,3)
        for (const [i,p] of [g,back].entries()) {
          const raw=latest.units.find(u=>(u.id??u[0])===ids[i])
          const pad=info.pads[i]
          const dx=pad.x-(raw.x??raw[1]), dy=pad.y-(raw.y??raw[2])
          const d=Math.max(60,Math.hypot(dx,dy))
          p.send('siegeMove',{dx:dx/d,dy:dy/d})
        }
        latest=await back.take('siege',s=>s.frame>latest.frame)
      }
      assert.equal(latest.pact.beacons.pairs,1)
      assert.deepEqual(latest.pact.beacons.pads.map(p=>p.by),[g.name,back.name])
      const wave=await back.take('siege',s=>s.wave===3,8000)
      assert.equal(wave.pact.beacons.blocked,2)
      assert.equal(wave.pact.beacons.pads,undefined)
      assert.equal(wave.pact.beacons.armed,true)
      console.log('V7 双守分路、截潮、破势保留和旧版续接拦截通过')
    }
    console.log('双守共鸣、闪避、进化、版本回退与保留冷却重连通过')
    return g.send('siegeQuit')
  }
  if (pact) {
    assert.equal(host.initialLobby.supportsSiegeV4,true)
    if (legacy) {
      assert.equal(active[0].pact,undefined)
      return h.send('siegeQuit')
    }
    return verifyPact(clients,active[0],tag)
  }
  if (links) return verifyLinks(map,clients,active[0])
  if (watch) return verifyWatch(map,clients,active[0])
  if (legacy) {
    const full = await h.take('siege',phase)
    assert.equal(full.base,undefined)
    assert.ok(full.units.every(u=>u.id))
    g.send('siegeQuit')
    assert.equal((await h.take('siege',m=>m.phase==='finished')).concluded,false)
    console.log('混合客户端回退到全量帧通过')
    return
  }
  const first=active[0]
  assert.ok(first.frame>0 && first.base===first.frame)
  const delta=await g.take('siege',m=>m.base===first.frame && m.units.some(Array.isArray))
  assert.ok(JSON.stringify(delta.units).length<JSON.stringify(first.units).length)
  const point={ kind:'bolt', x:920, y:520 }
  if (map===1) {
    const start=Date.now()
    h.close()
    await g.take('siege',m=>m.substitute===h.name)
    const end=await g.take('siege',m=>m.phase==='finished',35000)
    assert.ok(Date.now()-start>=29500)
    assert.ok(!end.concluded && end.winner==='attack' && end.reason.includes('30'))
    console.log('断线保留超过 30 秒才判离场，不发完赛奖励')
    return
  }
  if (map===2) {
    h.send('siegeProbe',{stamp:123})
    await h.take('siegePong')
    const duplicate=await connect(h.name)
    duplicate.send('join',{mode:'siege',party:id,token:team[1].token,role:'tank',siegeV2:true,resume:true})
    await duplicate.take('joinFailed')
    duplicate.close()
    await delay(8300)
    const reclaimed=await enter(team[1],true,true)
    const fresh=await reclaimed.take('siege',phase)
    assert.ok(!fresh.substitute && fresh.frame===fresh.base)
    await delay(300)
    reclaimed.send('siegeCall',{kind:'help'})
    await k.take('siege',m=>m.call?.by===h.name)
    reclaimed.send('siegeQuit')
    await g.take('siege',m=>m.phase==='finished')
    console.log('拒绝重复连接、半开续接和原连接清理通过')
    return
  }
  if (k) {
    h.send('siegeCall',{kind:'help'})
    h.send('siegeGhost',point)
    const privateFrame=await k.take('siege',m=>m.call && m.ghost)
    assert.equal(privateFrame.call.by,h.name)
    const publicFrame=await g.take('siege',m=>m.frame>=privateFrame.frame)
    assert.ok(!publicFrame.call && !publicFrame.ghost)
    g.send('siegeQuit')
    const result=await k.take('siege',m=>m.phase==='finished')
    assert.ok(!result.concluded && !result.contributions)
    console.log('攻守信号、预建隐私、主动离开通过')
    return
  }
  g.send('siegeProbe',{stamp:123})
  assert.equal((await g.take('siegePong')).stamp,123)
  g.send('siegePlace',point)
  const tower=(await g.take('siege',m=>m.units.some(u=>u.kind==='bolt'))).units.find(u=>u.kind==='bolt')
  g.send('siegeBuilding',{id:tower.id,action:'armor'})
  const armor=(await g.take('siege',m=>m.units.some(u=>u.armored))).units.find(u=>u.armored)
  assert.equal(armor.maxHp,2*tower.maxHp)
  assert.equal(armor.stats.power,tower.stats.power)
  h.close()
  const held=await g.take('siege',m=>m.substitute===h.name)
  await delay(900)
  const back=await enter(team[1],true,true)
  const resumed=await back.take('siege',phase)
  assert.ok(!resumed.substitute && resumed.frame>held.frame && resumed.frame===resumed.base)
  assert.equal(resumed.units.filter(u=>u.name===h.name).length,1)
  await back.take('siege',m=>m.frame>resumed.frame && m.frame===m.base)
  await g.take('siege',m=>m.wave===1 && m.units.some(u=>u.kind==='imp'),7000)
  await g.take('siege',m=>m.cache>=0 && m.cacheMs>0,24000)
  await g.take('siege',m=>m.wave===3 && m.units.some(u=>u.elite),20000)
  const end=await g.take('siege',m=>m.phase==='finished',8000)
  assert.ok(end.concluded)
  assert.equal(end.contributions.find(p=>p.name===g.name).built,1)
  assert.equal(end.contributions.length,2)
  console.log('差量、重甲、重连、补给、精英波次和结算通过，首帧/差量单位字节',
    JSON.stringify(first.units).length,JSON.stringify(delta.units).length)
}

// node scripts/test-siege-bots.mjs --links
async function verifyLinks(map,[g,h,k],first) {
  if (map===1) {
    const delta=await g.take('siege',f=>f.base===first.frame && f.units.some(Array.isArray))
    const bytes=m=>Buffer.byteLength(JSON.stringify(m))
    const legacy={...delta,trees:g.init.grove}
    delete legacy.nodes
    assert.ok(bytes(delta)<bytes(legacy))
    console.log('同一空闲战场差量帧字节：全树表 / 稀疏采集',bytes(legacy),bytes(delta))
    h.send('siegePlace',{kind:'frost',x:1066,y:480})
    await h.take('siege',m=>m.units.some(u=>u.kind==='frost'))
    k.send('siegePlace',{kind:'flare',x:1066,y:530})
    await h.take('siege',m=>m.units.some(u=>u.kind==='flare'))
    g.send('siegePlace',{kind:'brute',x:1200,y:500})
    const event=await g.take('siege',m=>m.effects.some(e=>e.kind==='melt'),6000)
    assert.equal(event.combos,1)
    console.log('冰火连携通过')
  } else if (map===4) {
    g.send('siegeOrder',{spell:'meteor',x:940,y:500})
    await h.take('siege',m=>m.units.some(u=>u.name===k.name && u.respawnMs>0))
    h.send('siegeMove',{dx:1,dy:0})
    await delay(210)
    h.send('siegeMove',{dx:0,dy:0})
    const event=await h.take('siege',m=>m.effects.some(e=>e.kind==='rescue'),4500)
    assert.equal(event.rescues,1)
    const revived=event.units.find(u=>u.name===k.name)
    // 若位置与基准帧外的状态相同，英雄也可能是四元组。
    if (revived) assert.equal(revived.hp,Math.floor(revived.maxHp/2))
    assert.ok(event.effects.find(e=>e.kind==='rescue').amount>0)
    console.log('倒地与原地救援通过')
  } else {
    const choice=await h.take('siege',m=>m.tides?.offers?.length,22000)
    const {offers,round}=choice.tides
    assert.equal(offers.length,3)
    g.send('siegePick',{key:offers[0],round})
    h.send('siegePick',{key:offers[1],round})
    const after=await g.take('siege',m=>m.tides?.picked?.length)
    const peer=await h.take('siege',m=>m.tides?.picked?.length)
    assert.equal(after.tides.picked.length,1)
    assert.deepEqual(peer.tides.picked,after.tides.picked)
    console.log('双守共选且不重复叠加通过')
  }
}

// node --experimental-strip-types scripts/test-siege-bots.mjs --watch
// 正常局 10 秒，夜巡继承同一时长但开启无尽；特意跨过时限、精英和首领三条边界。
async function verifyWatch(map,[g,h,k],first) {
  const { bestGuard, createDecoder } = await import('../client/src/game/siege/stream.ts')
  assert.equal(h.init.grove.filter(t=>t.yield>config.siege.economy.harvest).length,2)
  const decode=createDecoder(g.init.grove)
  if (map===2) {
    assert.ok(first.trees && !first.nodes && !first.base)
    return g.send('siegeQuit')
  }
  assert.equal(first.trees,undefined)
  assert.deepEqual(first.nodes,[])
  assert.deepEqual(decode(first).trees,g.init.grove)
  const next=await g.take('siege',m=>m.base===first.frame && m.units.some(Array.isArray))
  assert.equal(decode(next).units.length,first.units.length)
  if (map===1 || map===4) {
    g.send('siegePlace',{kind:'wall',x:800,y:390})
    const built=await g.take('siege',m=>m.units.some(u=>u.kind==='wall'))
    const wall=built.units.find(u=>u.kind==='wall')
    g.send('siegeBuilding',{id:wall.id,action:'armor'})
    await g.take('siege',m=>m.effects.some(e=>e.kind==='upgrade' && e.armor))
    await g.take('siege',m=>m.phase==='playing' && m.ms<1500,11000)
    h.close()
    await g.take('siege',m=>m.substitute===h.name)
    const result=await g.take('siege',m=>m.phase==='finished')
    assert.ok(result.concluded && result.participated && result.winner==='defend')
    assert.equal(result.contributions.find(p=>p.name===h.name).eligible,false)
    assert.equal(bestGuard(result.contributions,g.init.attacker),'')
    console.log('地图',map,'双倍采集、重甲和托管完赛通过')
  } else if (map===3) {
    h.send('siegeMove',{dx:-1,dy:0})
    g.send('siegePlace',{kind:'imp',x:1200,y:490})
    const end=await k.take('siege',m=>m.phase==='finished',12000)
    assert.equal(end.participated,false)
    assert.equal(end.contributions.find(p=>p.name===k.name).eligible,false)
    assert.equal(bestGuard(end.contributions,g.name),'')
    console.log('挂机玩家不参与 MVP 通过')
  } else {
    assert.equal(g.init.night,3)
    const wave=await g.take('siege',m=>m.wave===1,8000)
    assert.ok(wave.units.some(u=>u.kind==='imp'))
    const bonus=await g.take('siege',m=>m.cache!==undefined && m.nodes,25000)
    assert.ok(bonus.nodes.some(node=>node[0]===bonus.cache))
    await g.take('siege',m=>m.wave===3 && m.units.some(u=>u.elite),20000)
    const fifth=await g.take('siege',m=>m.wave===5 && m.units.some(u=>u.boss),41000)
    const boss=fifth.units.find(u=>u.boss)
    assert.equal(fifth.orders.attack.spell,'meteor')
    assert.ok(fifth.orders.attack.ms>0)
    assert.equal(boss.stats.power,config.siege.brute.power*2)
    assert.ok(boss.maxHp>=config.siege.brute.maxHp*4)
    g.send('siegeQuit')
    console.log('无尽跨局时限、秘藏、精英、首领通过')
  }
}

// --pact：同日双房、旧客户端回退、共享能量与服务端序号。
async function verifyPact([g,h],first,tag) {
  const {day,seq}=first.pact
  assert.match(day,/^\d{4}-\d{2}-\d{2}$/)
  assert.equal(h.init.night,4)
  g.send('siegePact',{spell:'nova',seq})
  const draft=await g.take('siege',m=>m.tides?.offers,23000)
  assert.equal(draft.pact.uses,0)
  const {offers,round}=draft.tides
  assert.equal(new Set(offers).size,3)
  g.send('siegePick',{key:offers[1],round})
  const event=await g.take('siege',m=>m.pact?.event,26000)
  assert.deepEqual(event.tides.picked,[offers[1]])
  const sample={day,offers,event:event.pact.event}
  await g.take('siege',m=>m.units.some(u=>u.mutation==='shell'||u.mutation==='swift'),19000)
  const full=await g.take('siege',m=>m.pact?.energy===100 && !m.tides?.offers && heroes(m).filter(u=>u.hp).length===2,76000)
  assert.equal(full.pact.seq,seq)
  if (tag==='b') {
    g.send('siegePact',{spell:'invalid',seq})
    g.send('siegePact',{spell:'nova',seq})
    const pending=await h.take('siege',m=>m.pact?.pending==='nova')
    const expired=await h.take('siege',m=>m.pact?.seq>pending.pact.seq,18000)
    assert.equal(expired.pact.pending,undefined)
    assert.equal(expired.pact.uses,0)
    assert.equal(expired.pact.energy,100)
    h.send('siegeQuit')
    console.log('无效技能被忽略，合击超时未扣能量')
    return sample
  }
  g.send('siegePact',{spell:'time',seq})
  const confirm=await h.take('siege',m=>m.pact?.pending==='time')
  assert.equal(confirm.pact.by,g.name)
  const next=confirm.pact.seq
  assert.ok(next>seq)
  g.send('siegePact',{spell:'time',seq:next})
  h.send('siegePact',{spell:'bolt',seq:next})
  h.send('siegePact',{spell:'time',seq})
  const still=await h.take('siege',m=>m.pact?.pending && m.pact.acceptMs<5300)
  assert.equal(still.pact.energy,100)
  h.send('siegePact',{spell:'time',seq:next})
  const cast=await g.take('siege',m=>m.pact?.freezeMs>0)
  assert.equal(cast.pact.uses,1)
  assert.ok(cast.pact.energy<100)
  assert.equal(cast.pact.pending,undefined)
  const boss=await g.take('siege',m=>m.wave===5 && m.units.some(u=>u.lord && u.stage===1),90000)
  assert.ok(boss.units.some(u=>u.boss))
  const end=await h.take('siege',m=>m.phase==='finished',23000)
  assert.equal(end.pact.uses,1)
  assert.equal(end.pact.day,day)
  assert.ok(end.pact.kills>0)
  console.log('双守协同、重复/过期确认拦截、突变、首领与结算通过',end.pact.kills,'击杀')
  return sample
}

try {
  await start()
  if (guard) {
    await Promise.all([upgradedRoom(5,2,false,'new'),upgradedRoom(5,2,false,'old')])
    if (clocks) await upgradedRoom(5,2,false,'v5')
    if (beacons) await upgradedRoom(5,2,false,'v6')
  }
  else if (pact) {
    const [a,b]=await Promise.all([upgradedRoom(5,2,false,'a'),upgradedRoom(5,2,false,'b'),upgradedRoom(5,2,true,'c')])
    assert.deepEqual(a,b)
    console.log('同日同阵容首轮选项与事件相同、混合版本回退通过')
  } else if (links) await Promise.all([upgradedRoom(1,3),upgradedRoom(4,3),upgradedRoom(5,2)])
  else if (watch) await Promise.all([upgradedRoom(1,2),upgradedRoom(2,3,true),upgradedRoom(3,3),upgradedRoom(4,2),upgradedRoom(5,2)])
  else if (v2) await Promise.all([upgradedRoom(1,3),upgradedRoom(2,3),upgradedRoom(3,3),upgradedRoom(4,3,true),upgradedRoom(5,2)])
  else if (ferryTest) await Promise.all([soloDefense(), soloAttack(1), soloAttack(2)])
  else await Promise.all([soloDefense(), soloAttack(1), soloAttack(2), mixed(), dualDefense(true), dualDefense(false)])
} finally {
  for (const ws of sockets) ws.close()
  if (server?.pid && server.exitCode === null && server.kill()) await once(server, 'exit')
  rmSync(dir, { recursive: true, force: true })
}
