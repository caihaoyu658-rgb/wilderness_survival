import test from 'node:test'
import assert from 'node:assert/strict'
import { bestGuard, createDecoder, historyFor, qualityMeter, refreshProbe, describeResult, recordBook } from '../src/game/siege/stream.ts'

test('采集点只与初始化表比较，掉帧、回生和秘藏结束后恢复默认值',()=>{
  const grove=[{x:1,y:2,yield:22,progress:0,readyMs:0},{x:11,y:20,yield:44,progress:0,readyMs:0}]
  const decode=createDecoder(grove)
  const key={frame:5,base:5,units:[],nodes:[]}
  assert.deepEqual(decode(key).trees,grove)
  const bonus=decode({...key,frame:6,nodes:[[0,0,.3,44],[1,1200,0,44]]})
  assert.equal(bonus.trees[0].yield,44)
  assert.equal(bonus.trees[1].readyMs,1200)
  assert.equal(decode({...key,frame:8,nodes:[[8,0,0,22]]}),undefined)
  const clean=decode({...key,frame:11})
  assert.deepEqual(clean.trees,grove)
  assert.equal(clean.trees[0].yield,22)
  assert.equal(bonus.trees[0].progress,.3)
  assert.equal(createDecoder()(key),undefined)
})
test('挂机、托管未归队与中断不进 MVP 和历史，在线队员保留有效战绩',()=>{
  const me={name:'甲',hits:12,harvest:0,spells:0,eligible:true}
  const mate={...me,name:'乙',hits:999,eligible:false}
  const match={map:1,variant:5,night:2,self:'甲',attacker:'敌'}
  const s={phase:'finished',concluded:true,participated:true,winner:'defend',hp:120,wave:6,contributions:[me,mate]}
  assert.equal(bestGuard(s.contributions,'敌'),'')
  assert.equal(describeResult({...s,participated:false},match,5),undefined)
  assert.equal(describeResult(s,{...match,self:'乙'},5),undefined)
  assert.equal(describeResult({...s,concluded:false},match,5),undefined)
  const kept=describeResult(s,match,5)
  assert.ok(kept.win && kept.map===5 && !kept.mate && !kept.mvp)
})
test('按难度记录波次，无尽不计入限时胜率，搭档按合作胜场排名',()=>{
  const book=recordBook([{mate:'A',night:2,wave:8,win:true,mvp:true},{mate:'B',night:3,wave:9,win:false},
    {mate:'A',night:0,wave:10,win:true,combos:4}])
  assert.deepEqual(book.best,[10,0,8,9])
  assert.equal(book.timed,2)
  assert.equal(book.wins,2)
  assert.deepEqual(book.partners.map(t=>t.name),['A','B'])
  assert.ok(book.marks.includes('冰火共鸣'))
})

const unit={ id:'p', name:'守', kind:'hero', x:13, y:14, hp:42, maxHp:60 }
test('差量以可靠帧为准，不重放消失单位、不修改之前帧',()=>{
  const decode=createDecoder()
  const original={ base:5, frame:5, units:[unit,{...unit,id:'q'}] }
  assert.equal(decode(original),original)
  const mid=decode({ base:5, frame:6, units:[{...unit,maxHp:100}] })
  assert.equal(mid.units[0].maxHp,100)
  const next=decode({ base:5, frame:10, units:[['p',20,21,10]] })
  assert.deepEqual(next.units,[{...unit,x:20,y:21,hp:10}])
  assert.equal(original.units[0].x,13)
})
test('缺基准或单位时等待关键帧，旧服务端的全量消息直接可读',()=>{
  const decode=createDecoder()
  const old={ units:[unit] }
  assert.equal(decode(old),old)
  assert.equal(decode({ base:1, frame:2, units:[] }),undefined)
  assert.equal(decode({ base:1, frame:1, units:[['p',2,2,3]] }),undefined)
  decode({ base:5, frame:5, units:[unit] })
  assert.equal(decode({ base:5, frame:6, units:[['unknown',1,1,1]] }),undefined)
  decode({ base:8, frame:8, units:[unit] })
  assert.equal(decode({ base:5, frame:7, units:[unit] }),undefined)
  assert.equal(decode({ base:8, frame:10, units:[['p',2,3,4]] }).units[0].hp,4)
})
test('V6 跨过中间包只减基准战斗时间，完整对象不重复扣，救援进度保持',()=>{
  const decode=createDecoder()
  const hero={...unit,artMs:4500,dashMs:1750,respawnMs:900,rescueMs:105}
  const mob={...unit,id:'q',skillMs:1300,shieldMs:900,slowMs:500}
  decode({base:4,frame:4,cooldownAge:0,units:[hero,mob]})
  const units=[['p',15,10,9],['q',19,20,3]]
  const a=decode({base:4,frame:5,cooldownAge:100,units})
  const b=decode({base:4,frame:11,cooldownAge:700,units})
  assert.deepEqual(b.units[0],{...hero,x:15,y:10,hp:9,artMs:3800,dashMs:1050,respawnMs:200})
  assert.equal(b.units[1].skillMs,600)
  assert.equal(b.units[1].shieldMs,200)
  assert.equal('slowMs' in b.units[1],false)
  assert.equal(a.units[0].artMs,4400)
  assert.equal(a.units[1].slowMs,400)
  assert.equal(mob.shieldMs,900)
  assert.equal(hero.respawnMs,900)
  const cast={...hero,dashMs:5000}
  const c=decode({base:4,frame:12,cooldownAge:800,units:[cast]})
  assert.deepEqual(c.units,[cast])
  assert.equal(decode({base:4,frame:13,cooldownAge:900,units}).units[0].respawnMs,0)
})

test('无效时间、协议混用、选牌和重连后的旧差量不可套用；V5 保留原值',()=>{
  const decode=createDecoder(), units=[['p',2,2,2]]
  const key={base:5,frame:5,units:[{...unit,artMs:1650}]}
  const delta={base:5,frame:6,units}
  assert.equal(decode({...key,cooldownAge:1}),undefined)
  decode({...key,cooldownAge:0})
  for (const cooldownAge of [undefined,-1,1.5,Infinity]) assert.equal(decode({...delta,cooldownAge}),undefined)
  assert.equal(decode({...delta,cooldownAge:0}).units[0].artMs,1650)
  decode({units:key.units,tides:{offers:[1]}})
  assert.equal(decode({...delta,cooldownAge:100}),undefined)
  decode({...key,frame:20,base:20,cooldownAge:0})
  assert.equal(decode({...delta,cooldownAge:200}),undefined)
  decode(key)
  assert.equal(decode({...delta,cooldownAge:100}),undefined)
  assert.equal(decode(delta).units[0].artMs,1650)
})

test('高刷上限按限帧前的连续回调标定，60 Hz 屏选 144 不会误降档',()=>{
  for(const hz of [60,90,120,144]) {
    const probe=refreshProbe()
    let measured
    for(let i=0;i<=48;i++) measured=probe(i*1000/hz)
    assert.equal(measured,hz)
    assert.equal(probe(2500),60)
  }
  const probe=refreshProbe()
  probe(0)
  for(let i=1;i<24;i++) probe(i*1000/60)
  assert.equal(probe(385),60)
  const run=(hz,cap)=>{
    const meter=qualityMeter()
    let sample
    for(let i=0;i<=120;i++) sample=meter(i*1000/60,cap,hz)
    return sample.limited
  }
  assert.equal(run(60,144),false)
  assert.equal(run(144,60),false)
  assert.equal(run(120,120),true)
  assert.equal(run(144,0),true)
})

test('选牌休息不累计掉帧窗口',()=>{
  const sample=qualityMeter()
  function second(s) {
    let result
    for(let i=1;i<=30;i++) result=sample(s*1000+1000*i/30,60)
    return result.limited
  }
  sample(0,60)
  assert.equal(second(0),false)
  sample(1200,60,60,true)
  sample(2000,60)
  assert.equal(second(2),false)
  assert.equal(second(3),true)
})

test('连续掉帧才简化，达到设定帧率五秒后恢复',()=>{
  const sample=qualityMeter()
  let sec=0
  sample(0,30)
  function frames(n) {
    let result
    for(let i=1;i<=n;i++) result=sample(sec*1000+1000*i/n,30)
    sec++
    return result.limited
  }
  assert.equal(frames(15),false)
  assert.equal(frames(15),true)
  for(let i=0;i<4;i++) assert.equal(frames(30),true)
  assert.equal(frames(30),false)
})
test('守方贡献只评真人守方，并列和单人不颁发',()=>{
  const p={name:'甲',hits:20,harvest:0,spells:0}
  const q={...p,name:'乙'}
  const a={...p,name:'攻',hits:500}
  assert.equal(bestGuard([a,p],a.name),'')
  assert.equal(bestGuard([a,p,q],a.name),'')
  assert.equal(bestGuard([a,p,{...q,harvest:5}],a.name),'乙')
})
test('战绩按用户隔离，只保留最近十二局，存储被禁止时不影响结算',()=>{
  const orig=Object.getOwnPropertyDescriptor(globalThis,'localStorage')
  const db=new Map()
  try {
    Object.defineProperty(globalThis,'localStorage',{configurable:true,value:{
      getItem:k=>db.get(k),setItem:(k,v)=>db.set(k,v)
    }})
    for(let time=1;time<=13;time++) historyFor('A',{time,map:5,win:true,attack:false,hp:42})
    assert.equal(historyFor('A').length,12)
    assert.equal(historyFor('A')[0].time,13)
    assert.deepEqual(historyFor('B'),[])
    db.set('siege:recent:A','not JSON')
    assert.deepEqual(historyFor('A'),[])
    delete globalThis.localStorage
    assert.deepEqual(historyFor('A'),[])
  } finally {
    if(orig) Object.defineProperty(globalThis,'localStorage',orig)
  }
})
