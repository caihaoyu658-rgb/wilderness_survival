import test from 'node:test'
import assert from 'node:assert/strict'
import { SiegeCamera } from '../src/game/siege/camera.ts'
import { createFiringArc } from '../src/game/siege/sight.ts'

const init={attacker:'a',self:'d',bounds:{x:-480,y:-300,w:2560,h:1600}}
const view=c=>[c.following,c.left,c.top,c.zoom]
const ally={x:1700,y:900}, front={x:77,y:0}

test('短按定位，长按松手恢复手动镜头、原缩放和全景，不串指针',()=>{
  const c=new SiegeCamera({...init,self:'a'})
  const original=view(c)
  c.scout(ally,25,10)
  assert.notDeepEqual(view(c),original)
  c.releaseScout(24,false,400)
  assert.notDeepEqual(view(c),original)
  c.releaseScout(25,false,410)
  assert.deepEqual(view(c),original)
  c.scout(front,'g',500)
  c.releaseScout('g',false,600)
  const locked=view(c)
  assert.notDeepEqual(locked,original)
  c.scout(ally,12,700)
  c.releaseScout(12,false,980)
  assert.deepEqual(view(c),locked)
})

test('侦察中角色移动，松手跟回当前位置；切换目标和失焦能恢复且不会被旧按键打断',()=>{
  const c=new SiegeCamera(init)
  c.zoomBy(1.4)
  const original=view(c)
  c.scout(ally,'v',10)
  c.scout(front,'g',100)
  c.releaseScout('v',false,400)
  assert.equal(c.following,false)
  const locked=view(c)
  c.followScout({x:920,y:510},225)
  assert.deepEqual(view(c),locked)
  c.followScout({x:920,y:510},420)
  assert.deepEqual(c.target({x:800,y:500}),{x:920,y:510})
  c.track({x:1010,y:440},200)
  c.releaseScout(undefined,true,440)
  assert.equal(c.following,true)
  assert.equal(c.zoom,original[3])
  assert.deepEqual(c.target({x:800,y:500}),{x:1010,y:440})
  c.scout(ally,1,700)
  c.releaseScout(1,true,730)
  assert.equal(c.following,true)
})

test('新落牌、平移、缩放、小地图或 Home 优先，迟到的抬键不得移动准星',()=>{
  for(const action of [c=>c.keepView(),c=>c.pan(180,170),c=>c.zoomBy(1.3),c=>c.jump(.4,.4),c=>c.fit(),c=>c.reset()]) {
    const c=new SiegeCamera(init)
    c.scout(ally,'v',10)
    action(c)
    const before=view(c)
    c.releaseScout('v',false,800)
    assert.deepEqual(view(c),before)
  }
})

test('射界复用静止路径但每帧着色；墙体遮挡，坐标、射程或障碍快照改变会重算',t=>{
  const old=globalThis.Path2D
  t.after(()=>{if(old)globalThis.Path2D=old;else delete globalThis.Path2D})
  let rays=0
  globalThis.Path2D=class {
    pts=[]
    lineTo(x,y){rays++;this.pts.push([x,y])}
    closePath(){}
  }
  const draw=createFiringArc()
  const walls=[{x:5,y:-3,w:2,h:6}]
  const p={x:0,y:0}
  const c={fill(path){this.last=path},stroke(path){assert.equal(path,this.last)}}
  for(let i=0;i<120;i++) draw(c,p,10,walls,i===119?'#ffe588':'#def012')
  assert.equal(rays,192)
  assert.equal(c.strokeStyle,'#ffe588')
  assert.deepEqual(c.last.pts[0],[5,0])
  p.y=5
  draw(c,p,10,walls,'#aaaaaa')
  assert.deepEqual(c.last.pts[0],[10,5])
  draw(c,p,12,walls,'#aaaaaa')
  assert.deepEqual(c.last.pts[0],[12,5])
  draw(c,p,12,[{x:3,y:4,w:2,h:2}],'#aaaaaa')
  assert.deepEqual(c.last.pts[0],[3,5])
  assert.equal(rays,4*192)
})
