import test from 'node:test'
import assert from 'node:assert/strict'
import { forgeAlert, gateName, gateSpot, lensBox, placementLimit } from '../src/game/siege/aim.ts'
import { SiegeCamera } from '../src/game/siege/camera.ts'

test('跟随镜头先移动再绘制准星，低帧率下预览与松手坐标相同；触屏和自由镜头不漂移',()=>{
  const camera=new SiegeCamera({attacker:'A',self:'B',bounds:{x:-480,y:-300,w:2560,h:1600}})
  const screen={x:1096.1,y:500}
  const before=camera.target(screen)
  assert.ok(before.x<=1130)
  const after=camera.frameCursor(screen,100,{x:836,y:500})
  assert.ok(after.x>1130)
  assert.deepEqual(after,camera.target(screen))
  assert.deepEqual(camera.frameCursor(screen,100),after)
  for(const dt of [50,100,16,250]) {
    const preview=camera.frameCursor(screen,dt,{x:920,y:390})
    assert.deepEqual(preview,camera.target(screen))
  }
  camera.jump(.4,.35)
  const fixed=camera.target(screen)
  assert.deepEqual(camera.frameCursor(screen,100,{x:1200,y:820}),fixed)
})

test('按服务端地图顺序命名水门出口和熔炉',()=>{
  assert.deepEqual([0,1].map(i=>gateName(1,i)),['北桥','南桥'])
  assert.deepEqual([0,1].map(i=>gateName(2,i)),['西炉','东炉'])
})

test('熔炉预警只显示活着的强化怪，近身威胁优先于左右来向',()=>{
  const core={x:800,y:500}, w={x:0,y:500,hp:1,forged:true}, e={...w,x:1700}
  assert.equal(forgeAlert([{...w,hp:0},{...e,forged:false}],core),'')
  assert.equal(forgeAlert([w],core),'西侧强化怪 × 1')
  assert.equal(forgeAlert([e],core),'东侧强化怪 × 1')
  assert.equal(forgeAlert([w,e],core),'两侧强化怪 × 2')
  assert.equal(forgeAlert([w,{...e,x:1000}],core),'晨晶附近有 1 只强化怪')
})

test('怪物和双守建筑分别限额，阵亡单位不占位，只有本人阵亡禁止建造',()=>{
  const attack={self:'A',attacker:'A'}, defend={...attack,self:'B'}
  const monsters=Array.from({length:40},()=>({kind:'imp',hp:1}))
  const towers=Array.from({length:12},(_,i)=>({kind:i%2?'bolt':'wall',hp:1,owner:i%2?'B':'C'}))
  const fallen={kind:'hero',hp:0,name:'C'}
  const cells=[...monsters,...towers,fallen]
  const check=side=>placementLimit(side,cells,['bolt','wall'])
  assert.match(check(attack),/40/)
  assert.match(check(defend),/12/)
  monsters[0].hp=0
  assert.equal(check(attack),'')
  assert.match(check(defend),/12/)
  towers[0].hp=0
  assert.equal(check(defend),'')
  fallen.name='B'
  assert.match(check(defend),/复活/)
  fallen.hp=1
  assert.equal(check(defend),'')
})

test('优先门心，阻挡时按固定顺序寻找八折圈内的合法坐标',()=>{
  const center={x:-120,y:853}
  assert.deepEqual(gateSpot(center,110,()=>true),center)
  const free=p=>Math.hypot(p.x-center.x,p.y-center.y)>55 && p.x<center.x
  const at=gateSpot(center,110,free)
  assert.ok(free(at))
  assert.deepEqual(gateSpot(center,110,free),at)
  assert.ok(Number.isInteger(at.x) && Number.isInteger(at.y))
  assert.ok(Math.hypot(at.x-center.x,at.y-center.y)<=110)
  assert.equal(gateSpot(center,110,()=>false),undefined)
})

test('放大镜在另一侧，四角裁剪后准星仍对准真实手指坐标',()=>{
  for (const width of [260,320,390,641,800,1280,1920]) {
    for (const x of [0,10,799,800,1590,1600]) for (const y of [0,17,500,985,1000]) {
      const b=lensBox({x,y},width)
      assert.ok(x<800?b.x>800:b.x+b.size<800)
      assert.ok(b.sx>=0 && b.sy>=0 && b.sx+b.sw<=1600 && b.sy+b.sh<=1000)
      assert.ok(Math.abs(b.dx+(x-b.sx)*b.zoom-b.x-b.size/2)<1e-6)
      assert.ok(Math.abs(b.dy+(y-b.sy)*b.zoom-b.y-b.size/2)<1e-6)
    }
  }
  assert.equal(lensBox({x:800,y:-1},360),undefined)
  assert.equal(lensBox({x:800,y:500},0),undefined)
})
