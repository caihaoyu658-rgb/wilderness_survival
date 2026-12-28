import test from 'node:test'
import assert from 'node:assert/strict'
import { bestGuard, createDecoder, historyFor, qualityMeter } from '../src/game/siege/stream.ts'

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
