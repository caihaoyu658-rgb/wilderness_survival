import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { skillWindow, spellCycle, spendPreview, hitTotals, meteorWindow, meteorHint, meteorInTime, wardWindow } from '../src/game/siege/resonance.ts'
import { debrief } from '../src/game/siege/tides.ts'

const config=JSON.parse(readFileSync(new URL('../../shared/game-config.json',import.meta.url),'utf8')).siege
const core={x:800,y:500}
test('渡灯护晶：同刻失效、范围外、阵亡、冷却、生命源不足时不误导',()=>{
  const rules={wardMs:4500,wardCost:14,wardRadius:155,wardPower:65}
  const active={...core,x:955,spell:'ward',ms:2501,cooldownMs:6000}
  const ready={cooldownMs:0,ms:0}
  const window=(defend,alive=true,funds=14,delay=2500,spells=rules)=>wardWindow({
    phase:'playing',defendSource:funds,orders:{defend},
  },spells,alive,delay,core)
  assert.equal(window(active,false,0),'covered')
  assert.equal(window({...active,ms:2500}),undefined)
  assert.equal(window({...active,x:956}),undefined)
  assert.equal(window({...active,spell:'heal'}),undefined)
  assert.equal(window(ready),'ready')
  assert.equal(window({...ready,cooldownMs:1}),undefined)
  assert.equal(window(ready,false),undefined)
  assert.equal(window(ready,true,13),undefined)
  assert.equal(window(ready,true,14,4500),undefined)
  assert.equal(window(active,true,14,2500,{...rules,wardPower:0}),undefined)
})

const monsters=['drake','wisp','brute','wolf','imp','witch']
const make=(kind,x,hp=100)=>({kind,x,y:500,hp,maxHp:100})
const forecast=(caster,units)=>skillWindow(caster,config[caster.kind],units,core,monsters)

test('焚风：在射程边界可覆盖晨晶，不把同阵营和阵亡目标算进去',()=>{
  const r=config.drake.skillRadius
  const caster=make('drake',800+r)
  const guard=make('hero',820), tower=make('bolt',800+2*r)
  const result=forecast(caster,[caster,make('wolf',815),guard,tower,make('spring',810,0)])
  assert.deepEqual(result.targets,[guard,tower,core])
  assert.equal(result.label,'晨晶 +2')
  assert.equal(forecast(make('drake',801+r),[]).useful,false)
  assert.deepEqual(forecast(make('witch',800),[]).targets,[core])
})

test('月华：逐个限制在实际缺血量以内，含施法者，不治疗守方或阵亡怪物',()=>{
  const caster=make('wisp',810,95), wolf=make('wolf',890,10)
  const result=forecast(caster,[caster,wolf,make('wolf',820,0),make('imp',815),
    make('hero',805,12),make('bolt',820,45),make('wolf',1400,3)])
  assert.deepEqual(result.targets,[caster,wolf])
  assert.equal(result.label,'预计 +'+(config.wisp.skillPower+5))
  assert.equal(forecast(caster,[make('imp',812)]).useful,false)
})

test('岩甲只展示自身护盾，已有护盾时不再突出施法按钮',()=>{
  const caster=make('brute',800)
  assert.deepEqual(forecast(caster,[caster,make('hero',810)]).targets,[])
  assert.equal(forecast(caster,[]).useful,true)
  assert.equal(forecast({...caster,shieldMs:500},[]).label,'护甲 1 秒')
})

test('陨星可在终局同帧落地，迟一帧则来不及；已施法用剩余预警而非原始时长',()=>{
  const delay=config.spells.meteorMs
  assert.equal(meteorInTime(delay-50,delay),false)
  assert.equal(meteorInTime(delay,delay),true)
  assert.equal(meteorInTime(delay+50,delay),true)
  assert.equal(meteorInTime(250,200),true)
})

test('陨星按单位核对守护，落点边缘算入，守护同时到期不算减伤',()=>{
  const rules={meteorRadius:125,wardRadius:155}
  const p={x:800,y:500}
  const hero={...p,id:'h',kind:'hero',hp:4}
  const tower={...p,id:'t',kind:'bolt',x:925,hp:50}
  const units=[hero,tower,{...tower,x:926},{...hero,hp:0},{...hero,kind:'imp'}]
  const ward={x:955,y:500,spell:'ward',ms:1601}
  const preview=w=>meteorWindow(p,1600,units,['bolt'],rules,w)
  assert.deepEqual(preview(ward).guarded,[hero,tower])
  assert.equal(preview({...ward,ms:1600}).guarded.length,0)
  assert.equal(preview({...ward,spell:'heal'}).guarded.length,0)
  const edge=preview({...ward,x:956})
  assert.equal(edge.urgent,true,'有未受保护的目标，定位预警应优先于普通操作提示')
  assert.equal(preview(ward).urgent,false)
  assert.deepEqual(edge.exposed,[hero])
  assert.deepEqual(edge.guarded,[tower])
  assert.match(edge.label,/圈内 2 · 1 受守护/)
  assert.match(meteorHint(edge,false,hero),/撤出/)
  assert.match(meteorHint(edge,true,hero),/1 个目标 · 快开守护/)
  assert.match(meteorHint(preview(ward),true,hero),/已有守护/)
  assert.match(meteorHint(edge,false,{...hero,id:'other'}),/再补位/)
  const empty=meteorWindow(p,1600,[],['bolt'],rules)
  assert.equal(empty.urgent,false)
  assert.match(empty.label,/不伤晨晶/)
  assert.doesNotMatch(meteorHint(empty,true,hero),/守护/)
  const harmless=meteorWindow(p,1600,units,['bolt'],{...rules,meteorPower:0})
  assert.equal(harmless.urgent,false)
  assert.match(meteorHint(harmless,true,hero),/伤害为零/)
})

test('回响冷却向下取整，陨星有效时间是冷却下限',()=>{
  assert.equal(spellCycle(20000,false),20000)
  assert.equal(spellCycle(20001,true),15000)
  assert.equal(spellCycle(1200,true,1600),1600)
  assert.equal(spellCycle(800,true,690),690)
})

test('生命源预支不越界，缺费、压线、折扣、旧主机空容量',()=>{
  assert.deepEqual(spendPreview(40,200,32),{left:4,width:16,short:0})
  assert.deepEqual(spendPreview(32,200,32),{left:0,width:16,short:0})
  assert.deepEqual(spendPreview(10,200,32),{left:0,width:5,short:22})
  assert.equal(spendPreview(0,0,32),undefined)
  assert.equal(spendPreview(200,200,0),undefined)
})

test('同帧齐射只合并同落点同类数字，保留抵挡、治疗与原事件',()=>{
  const a={kind:'attack',tx:4,ty:3,amount:5}
  const b={...a,amount:8}, block={...a,amount:0}, heal={...a,kind:'heal'}, other={...a,tx:5}
  const shown=hitTotals([a,b,block,heal,other,{...a,kind:'spawn'}])
  assert.equal(shown.size,4)
  assert.equal(shown.get(a),13)
  assert.equal(shown.has(b),false)
  assert.equal(shown.get(block),0)
  assert.equal(shown.get(heal),5)
  assert.equal(shown.get(other),5)
  assert.equal(a.amount,5)
})

test('结算按时间排序，针对路线、法术或采集给出一条建议',()=>{
  const s={concluded:true,participated:true,winner:'defend',turns:{elapsed:180000,first:15000,peakAt:84000,critical:70000,peak:16,loss:320}}
  const log={spells:0,harvest:0,gates:0}
  const report=debrief(s,true,log,2)
  assert.match(report.entries[1],/告急/)
  assert.match(report.tip,/东炉/)
  const blocked={...s,turns:{...s.turns,first:-1,critical:-1,peak:0,loss:0}}
  assert.match(debrief(blocked,true,log,2).tip,/陨星不伤晨晶/)
  assert.match(debrief(blocked,true,{...log,gates:2,spells:1},2).tip,/风狼和破城甲虫/)
  assert.doesNotMatch(debrief(blocked,true,{...log,gates:2,spells:1},1).tip,/风狼和破城甲虫/)
  assert.match(debrief(s,true,log,1).tip,/水门/)
  assert.match(debrief(s,true,{...log,gates:1},2).tip,/战鼓/)
  assert.doesNotMatch(debrief({...s,participated:false},true,log,2).tip,/东炉/)
  assert.match(debrief({...s,winner:'attack'},false,log,2).tip,/采集点/)
})
