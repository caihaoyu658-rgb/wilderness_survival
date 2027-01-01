// node --experimental-strip-types --test client/tests/party-and-trial.test.mjs
import test from 'node:test'
import assert from 'node:assert/strict'
import {
  inviteLink, inviteQuery, joinable, lineup, locateReplay, replayAttacker, replayRoom,
  previousTeam, queueReplay, rememberRoom, takeReplay,
} from '../src/services/party.ts'
import { TrialRun, dateKey, side } from '../src/game/trial/run.ts'

test('扩展战场换边再来一局时保留地图',()=>{
  for (const map of [3,4,5]) {
    const team=lineup({...room('甲',['甲','乙'],[]),startLevel:map})
    assert.equal(team.map,map)
    const replay=replayRoom({team,swap:true},'tank')
    assert.equal(replay.siegeMap,map)
    assert.equal(replay.attacker,false)
  }
})

function room(attack, humans, bots) {
  const members = [...humans, ...bots].map((name, i) => ({
    name, id: String(i), role: 'fox', bot: i >= humans.length,
  }))
  return {
    id:'47', startLevel:2, members, hostId:'0', selfId:'0',
    maxPlayers:members.length, siege:true, arena:false, attacker:attack,
  }
}

test('只传房间和模式，不继承地址参数、身份信息或跳转目标', () => {
  const link = inviteLink('https://example.test/game?token=hidden#x',room('甲',['甲','乙'],[]))
  assert.equal(link, 'https://example.test/lobby?invite=47&kind=siege')
  assert.deepEqual(inviteQuery({ invite:'47', kind:'arena', next:'//example.test' }),{invite:'47',kind:'arena'})
  for (const invite of ['0','-9','1.2','/game','5&token=abc',['1','2'],null]) {
    assert.equal(inviteQuery({invite,kind:'campaign'}),undefined)
  }
  assert.equal(inviteQuery({invite:'12',kind:'team'}),undefined)
})

test('满员、通关、已经开始的对战不可加入，闯关可以中途加入', () => {
  const base = {status:'waiting', maxPlayers:2, members:['甲']}
  assert.ok(joinable(base))
  assert.ok(!joinable({...base,members:['甲','乙']}))
  assert.ok(!joinable({...base,status:'complete'}))
  assert.ok(!joinable({...base,status:'playing',siege:true}))
  assert.ok(!joinable({...base,status:'playing',arena:true}))
  assert.ok(joinable({...base,status:'playing'}))
})

test('遍历双人、三人、混合及全人机对手：保留地图人数，换边不增减人机', () => {
  for (const size of [2,3]) {
    for (let count=0;count<size;count++) {
      const humans=['甲','乙','丙'].slice(0,size-count)
      const bots=['机器人A','机器人B'].slice(0,count)
      for (const attacker of [...humans, ...bots.slice(0,1)]) {
        const team=lineup(room(attacker,humans,bots))
        for (const swap of [false,true]) {
          const request={team,swap}
          const msg=replayRoom(request,'fox')
          assert.equal(msg.siegeSize,size)
          assert.equal(msg.siegeMap,2)
          assert.equal(msg.attacker,swap ? attacker!=='甲' : attacker==='甲')
          assert.equal(Number(!!msg.botAttacker)+(msg.botDefenders??0),count)
          assert.ok(!(msg.attacker && msg.botAttacker))
          assert.ok((msg.botDefenders??0)+Number(!msg.attacker)<=size-1)
          if (!swap && humans.includes(attacker)) assert.equal(replayAttacker(request),attacker)
        }
      }
    }
  }
})

test('跟队再战按原房主、模式、地图和人数定位，不误入同名房或旧房', () => {
  const team=lineup(room('甲',['甲','乙','丙'],[]))
  const msg=replayRoom({team,swap:true},'fox')
  const valid={host:'甲',name:msg.roomName,id:'48',status:'waiting',siege:true,maxPlayers:3,level:2}
  const others=[{host:'丙'},{id:'47'},{name:'其他'},{level:1},{status:'playing'},{maxPlayers:2},{siege:false}]
  assert.equal(locateReplay(team,others.map(x=>({...valid,...x}))),undefined)
  assert.equal(locateReplay(team,[valid]),valid)
  assert.equal(replayAttacker({team,swap:true}),'乙')
})

test('2v2 邀请和再战回四人等候室，不加入已经开始的对局或同名双人房', () => {
  const four = { ...room('', ['甲','乙','丙','丁'], []), siege:false, arena:true }
  assert.equal(new URL(inviteLink('http://localhost', four)).searchParams.get('kind'), 'arena')
  assert.equal(lineup({ ...four, siege:true, arena:false }), undefined)
  const team = lineup(four)
  const msg = replayRoom({team, swap:false}, 'fox')
  assert.equal(msg.arenaSize, 4)
  assert.equal(msg.type, 'createRoom')
  const open = {id:'52', arena:true, host:'甲', name:msg.roomName, maxPlayers:4, members:['甲'], status:'waiting'}
  assert.equal(locateReplay(team,[{...open,maxPlayers:2},open]), open)
  assert.ok(joinable(open))
  assert.ok(!joinable({...open, status:'playing'}))
  assert.ok(!joinable({...open, members:team.humans}))
})

test('竞技场再战不带攻防字段，重开请求只消费一次且不跨账号', () => {
  const arena={...room('', ['甲','乙'], []),siege:false,arena:true}
  rememberRoom(arena)
  const team=previousTeam(arena.id)
  assert.ok(team)
  assert.equal(previousTeam('9'),undefined)
  const msg=replayRoom({team,swap:false},'fox')
  assert.equal(msg.arenaSize,2)
  assert.equal('siegeSize' in msg,false)
  queueReplay(team,false)
  assert.equal(takeReplay('甲').team,team)
  assert.equal(takeReplay('甲'),undefined)
  queueReplay(team,false)
  assert.equal(takeReplay('乙'),undefined)
  rememberRoom(null)
  assert.equal(previousTeam(arena.id),undefined)
})

test('相同日期的事件、选项和刷怪完全一致；不同天气不重复', () => {
  const day=dateKey(new Date(2026,0,8))
  assert.equal(day,20260108)
  const a=new TrialRun(day), b=new TrialRun(day)
  assert.deepEqual(a.sky,b.sky)
  assert.equal(new Set(a.sky).size,3)
  assert.equal(new Set(a.offers.flat()).size,6)
  assert.deepEqual(a.offers,b.offers)
  for (let i=0;i<120;i++) { a.step(1,1); b.step(1,1) }
  assert.deepEqual(a.enemies,b.enemies)
  assert.ok(a.hero.x<side && a.hero.y<side)
})

test('强化选择期间不推进，拒绝非法和重复选择', () => {
  const r=new TrialRun(20260101)
  for (let i=0;i<900;i++) r.step(0,0)
  assert.equal(r.phase,'pick')
  const elapsed=r.elapsed
  r.step(1,0)
  assert.equal(r.elapsed,elapsed)
  r.choose('invalid')
  assert.equal(r.wave,1)
  const choice=r.choices[0]
  r.choose(choice)
  r.choose(choice)
  assert.equal(r.wave,2)
  assert.deepEqual(r.perks,[choice])
})

test('躲开红圈与站在圈内的判定不同，角色碰撞不会在同一帧重复扣血', () => {
  for (const move of [0,1]) {
    const r=new TrialRun(20260102)
    r.blast={...r.hero,left:.8}
    const hp=r.hp
    for(let i=0;i<50;i++) r.step(move,0)
    assert.equal(r.hp,hp-Number(!move))
  }
  const r=new TrialRun()
  const mob={...r.hero,kind:'wolf',hp:12,max:12,slow:0,flash:0}
  r.enemies.push({...mob},{...mob})
  const hp=r.hp
  r.step(0,0)
  assert.equal(r.hp,hp-1)
})

test('击败首领胜利、超时失败、生命耗尽失败，结算后分数不能变化', () => {
  for (const end of ['boss','time','hp']) {
    const r=new TrialRun(20260131)
    r.wave=3
    r.seconds=end==='time' ? .001 : 12
    r.hp=end==='hp'?0:5
    r.enemies.push({x:30,y:40,kind:'golem',hp:end==='boss'?0:100,max:360,slow:0,flash:0})
    r.step(0,0)
    assert.equal(r.phase,end==='boss'?'won':'lost')
    const score=r.score
    r.step(0,0)
    assert.equal(r.score,score)
  }
})

test('固定日完整对局：同样的强化，持续走位可击败首领，挂机无法获胜', () => {
  for (const move of [false,true]) {
    const r = new TrialRun(20260101)
    for (let frame=0;frame<3700;frame++) {
      if (r.phase==='pick') r.choose(r.choices[0])
      if (r.phase!=='playing') break
      const dx=side/2+155*Math.cos(frame/65)-r.hero.x
      const dy=side/2+155*Math.sin(frame/65)-r.hero.y
      r.step(move?dx:0, move?dy:0)
    }
    assert.equal(r.perks.length,2)
    assert.equal(r.phase,move?'won':'lost')
  }
})
