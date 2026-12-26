import test from 'node:test'
import assert from 'node:assert/strict'
import { attackPush, BattleRhythm, closingLights, closingPressure, impactAngle, recoil, fractureLevel, keepRuins, ruinLifetime, strikeStyle } from '../src/game/siege/impact.ts'
import { crystalImpact, crystalScars, ferryGauge, footDust, rubble, shot, swallowKnot } from '../src/game/siege/sigils.ts'

test('决战强度只看对局快照，发牌和结算不继续倒计时',()=>{
  const playing={phase:'playing',ms:30000}
  assert.equal(closingPressure(),0)
  assert.equal(closingPressure({...playing,ms:30001}),0)
  assert.equal(closingPressure(playing),.2)
  assert.ok(closingPressure({...playing,ms:5000})>closingPressure({...playing,ms:12000}))
  assert.equal(closingPressure({...playing,ms:0}),1)
  assert.equal(closingPressure({...playing,ms:-10}),1)
  for (const phase of ['loading','countdown','finished']) assert.equal(closingPressure({...playing,phase}),0)
  assert.equal(closingPressure({...playing,tides:{offers:['spell']}}),0)
})

test('晨晶每个序号只反馈一次，完全抵挡不提前消耗首破，恢复生命也不重置',()=>{
  const rhythm=new BattleRhythm()
  let prev={phase:'playing',hp:420,ms:95000}
  const read=(hp,seq,amount,extra={})=>{
    const now={...prev,hp,coreHit:{seq,amount,kind:'imp',side:'west',prevented:0,...extra}}
    const {pulse}=rhythm.read(prev,now)
    prev=now
    return pulse
  }
  assert.deepEqual(read(420,1,0,{prevented:7}),{kind:'ward',side:'west'})
  assert.equal(read(420,1,0,{prevented:7}),undefined)
  assert.equal(read(413,2,7).kind,'first')
  assert.equal(read(413,2,7),undefined)
  assert.equal(read(420,2,7),undefined)
  assert.equal(read(413,3,7).kind,'tap')
  assert.equal(read(401,4,12).kind,'heavy')
  assert.equal(read(397,5,4,{skill:true}).kind,'heavy')
  assert.equal(read(393,6,4,{kind:'ferry'}).kind,'heavy')
  assert.equal(read(391,7,2,{prevented:5}).kind,'ward')
  assert.equal(read(391,8,0,{prevented:9}).kind,'ward')
  assert.equal(read(391,9,0,{prevented:9}).kind,'ward')
  assert.equal(read(391,7,2,{prevented:5}),undefined)
})

test('老服按实扣和全挡出现沿回退，暂停的伤害不会在恢复时重播',()=>{
  const rhythm=new BattleRhythm()
  const s={phase:'playing',hp:420,ms:45000}
  const guard={...s,coreHit:{amount:0,prevented:5,side:'north'}}
  assert.equal(rhythm.read({...s,phase:'countdown',hp:500},s).pulse,undefined)
  assert.equal(rhythm.read(s,guard).pulse.kind,'ward')
  assert.equal(rhythm.read(guard,guard).pulse,undefined)
  assert.equal(rhythm.read(guard,{...s,hp:419}).pulse.kind,'first')
  const paused={...s,tides:{offers:['shell']},hp:400,coreHit:{seq:3,amount:19,side:'west'}}
  assert.equal(rhythm.read(s,paused).pulse,undefined)
  assert.equal(rhythm.read(paused,{...paused,tides:undefined}).pulse,undefined)
  assert.equal(rhythm.read(s,{...s,phase:'finished',hp:0}).pulse,undefined)
})

test('十灯三声：跨秒才响，跳帧不补，暂停、时间回跳、终局不重播',()=>{
  const live=ms=>({phase:'playing',hp:420,ms})
  assert.deepEqual([10001,10000,9300,9000,3001,3000,1,0,-30].map(ms=>closingLights(live(ms))),[0,10,10,9,4,3,1,0,0])
  const bells=(frames)=>{
    const r=new BattleRhythm()
    return frames.map((s,i)=>r.read(frames[i-1],s).bell)
  }
  assert.deepEqual(bells([10100,4000,3100,3000,3000,2999,2000,2500,2000,899,0].map(live)),
    [false,false,false,true,false,false,true,false,false,true,false])
  const paused={...live(2800),tides:{offers:['stride']}}
  const end={...live(1000),phase:'finished'}
  assert.equal(closingLights(paused),0)
  assert.equal(closingLights(end),0)
  assert.deepEqual(bells([live(3300),paused,live(2800),live(1800),end]),[false,false,false,true,false])
  assert.deepEqual(bells([live(8100),live(1200),live(1100)]),[false,true,false])
})

test('弧线与攻右守左一致，刻度取主机门槛；四向冲击回位、简化模式无碎屑',()=>{
  let depth=0,fills=0
  const arcs=[],rotations=[]
  const c=new Proxy({save:()=>depth++,restore:()=>depth--,fill:()=>fills++,
    arc:(...args)=>arcs.push(args),rotate:a=>rotations.push(a)},{
    get:(t,k)=>k in t?t[k]:(...args)=>assert.ok(args.every(Number.isFinite)),
  })
  const f={x:690,y:380,radius:130,limit:2500,threshold:1000}
  for(const charge of [-1400,0,1400]){
    arcs.length=rotations.length=0
    ferryGauge(c,{...f,charge})
    assert.deepEqual(rotations,[-Math.PI*.4,Math.PI*.4])
    assert.equal(arcs.length,charge?1:0)
    if(charge) {
      const [, ,r,start,end,ccw]=arcs[0]
      assert.equal(r,f.radius)
      assert.equal(ccw,charge<0)
      assert.ok(Math.abs((end-start)/Math.PI-charge/f.limit)<1e-8)
    }
    assert.equal(depth,0)
  }
  swallowKnot(c,-18,-42,'#ff0')
  for(const kind of ['tap','ward','first','heavy']) {
    assert.equal(recoil(kind,0),0)
    assert.equal(recoil(kind,180),0)
    assert.equal(recoil(kind,30)>0,kind!=='ward')
    for (const angle of Object.values(impactAngle)) for (const quiet of [false,true]){
      fills=0
      crystalImpact(c,f,kind,angle,.27,'#ff0',quiet)
      assert.equal(fills===0,quiet)
      assert.equal(depth,0)
    }
  }
})

test('晨晶受损跨过三道阈值；恢复或换上限时按比例重算',()=>{
  assert.deepEqual([420,316,315,211,210,127,126,0,140,320].map(hp=>fractureLevel(hp,420)),[0,0,1,1,2,2,3,3,2,0])
  assert.equal(fractureLevel(210,280),1)
  assert.equal(fractureLevel(0,0),0)
})

test('塔身短后坐、重兵慢出手，动画结束必须回到原位',()=>{
  assert.ok(strikeStyle('bolt').travel<strikeStyle('frost').travel)
  assert.ok(strikeStyle('frost').arc<strikeStyle('flare').arc)
  assert.ok(strikeStyle('wolf').travel<strikeStyle('brute').travel)
  assert.ok(attackPush('flare',40)<attackPush('bolt',40))
  assert.ok(attackPush('bolt',40)<attackPush('frost',40))
  for(const kind of ['bolt','frost','flare','ram','brute','wolf','hero','']) {
    assert.equal(attackPush(kind,-1),0)
    assert.equal(Math.abs(attackPush(kind,0)),0)
    assert.equal(attackPush(kind,260),0)
    assert.equal(attackPush(kind,500),0)
    for(let t=0;t<260;t+=7) assert.ok(Math.abs(attackPush(kind,t))<=14)
  }
  assert.equal(attackPush('ram',strikeStyle('ram').travel),14)
})

test('重建移除重叠残骸、超时清除且数量有上限，不改输入快照',()=>{
  const marks=Array.from({length:16},(_,i)=>({x:100*i,y:0,at:10,kind:'flare'}))
  assert.deepEqual(keepRuins(marks,11,[]),marks.slice(-12))
  assert.deepEqual(keepRuins(marks,10+ruinLifetime,[]),[])
  const single=[marks[0]]
  assert.deepEqual(keepRuins(single,20,[{x:41,y:0}]),[])
  assert.deepEqual(keepRuins(single,20,[{x:42,y:0}]),single)
  assert.equal(marks.length,16)
})

test('三档裂纹逐级增多，碎石、塔弹与扬尘绘制后还原画布',()=>{
  let depth=0, lines=0
  const c=new Proxy({save:()=>depth++,restore:()=>depth--,lineTo:()=>lines++},{
    get:(obj,k)=>k in obj?obj[k]:(...args)=>assert.ok(args.every(Number.isFinite)),
  })
  let last=-1
  for(const level of [0,1,2,3]){
    lines=0
    crystalScars(c,800,486,level)
    assert.ok(lines>last)
    last=lines
    assert.equal(depth,0)
  }
  for(const kind of ['bolt','frost','flare']) shot(c,100,120,0,-10,kind,'#ffdd66')
  for(const t of [0,.25,.8,1]){
    footDust(c,{x:90,y:540},t)
    rubble(c,{x:36,y:500},'#ff8e60',t)
  }
  assert.equal(depth,0)
})
