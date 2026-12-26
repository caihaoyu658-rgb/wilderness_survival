import assert from 'node:assert/strict'
import test from 'node:test'
import { bearing, freeLabelY, miniInvalidation, rescueTarget, scanFront } from '../src/game/compass.ts'

const origin = {x:0,y:0}
const monsters = ['imp','ram']
const minion = (x,y,extra={}) => ({kind:'imp',hp:5,x,y,...extra})

test('罗盘使用屏幕坐标，从东沿顺时针走八个方向',()=>{
  const ring=[[1,0],[1,1],[0,1],[-1,1],[-1,0],[-1,-1],[0,-1],[1,-1]]
  assert.deepEqual(ring.map(([x,y])=>bearing(x,y)),[0,1,2,3,4,5,6,7])
  assert.equal(bearing(120,-2),0)
})

test('倒地救援优先，尊重手动选定的伤员，复活后恢复带路目标',()=>{
  const markers = new Map([['self',origin],['far',{x:-60,y:4}],['near',{x:10,y:15}]])
  assert.equal(rescueTarget(origin,markers,'self','ally'),'near')
  assert.equal(rescueTarget(origin,markers,'self','far'),'far')
  markers.delete('near')
  assert.equal(rescueTarget(origin,markers,'self',''),'far')
  markers.delete('far')
  assert.equal(rescueTarget(origin,markers,'self','ally'),'ally')
  assert.equal(rescueTarget(origin,markers,'self',''),'')
})

test('四名队员重合时错开姓名与生命条，已分开时不改变位置',()=>{
  const tag={x:40,y:70,displayWidth:20,displayHeight:16}
  const placed=[]
  for (let i=0; i<4;i++) {
    const y=freeLabelY(tag,placed,46)
    assert.equal(y,70-26*i)
    placed.push({...tag,y})
  }
  assert.equal(freeLabelY({...tag,x:100},placed,46),70)
  assert.equal(freeLabelY({...tag,x:75},placed,46),70-26*4)
  assert.equal(freeLabelY({...tag,y:82},placed.slice().reverse(),46),70-26*4)
  const scaled = {...tag,y:23.8,displayHeight:17.3}
  assert.equal(freeLabelY(scaled,[scaled],46),scaled.y-scaled.displayHeight-10)
  assert.equal(tag.y,70)
})

test('围城八向刻度只计入活着的攻城单位，排除塔、守卫、残骸，边界含等号',()=>{
  const ally = minion(5,5,{kind:'hero',name:'友'})
  const lead = minion(-165,0,{kind:'ram'})
  const units = [minion(0,1,{hp:0}),minion(1,0,{kind:'wall'}),minion(0,5,{kind:'hero',name:'我'}),
    minion(1,1,{kind:'hero',name:'亡',hp:0}),ally,lead,minion(-300,3),minion(0,320),minion(0,-321)]
  const f = scanFront(units,origin,'我',monsters)
  assert.equal(f.ally,ally)
  assert.equal(f.lead,lead)
  assert.equal(f.urgent,true)
  assert.equal(f.side,'西')
  assert.deepEqual(f.sectors,[0,0,1,0,2,0,0,0])
  assert.equal(f.count,3)
  assert.equal(scanFront([],origin,'我',monsters).lead,undefined)
})

test('推线时距真实晶心最近的单位可定位，尚未进入近晶圈则不亮预警',()=>{
  const u=minion(500,120)
  const f=scanFront([minion(0,32),u],{x:800,y:500},'我',monsters)
  assert.equal(f.lead,u)
  assert.equal(f.count,0)
  assert.equal(f.urgent,false)
  assert.equal(f.side,'西北')
})

test('小地图同一快照静止不重复绘制，镜头移动、缩放、新画布与新快照立即刷新',()=>{
  const paint=miniInvalidation()
  const cam={left:-500,top:0,zoom:1}, canvas={}, state={}
  assert.equal(paint(state,canvas,cam),true)
  for (let n=0;n<120;n++) assert.equal(paint(state,canvas,cam),false)
  for(const k of ['left','top','zoom']) {
    cam[k]+=.1
    assert.equal(paint(state,canvas,cam),true)
    assert.equal(paint(state,canvas,cam),false)
  }
  assert.equal(paint({},canvas,cam),true)
  const fresh=miniInvalidation()
  assert.equal(fresh(state,canvas,cam),true)
  assert.equal(fresh(state,{},cam),true)
})
