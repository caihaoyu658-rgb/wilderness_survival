import test from 'node:test'
import assert from 'node:assert/strict'
import { BLOCKING_TILES, Tile, generateMap, REGIONS } from '../../shared/map.ts'
import { createTrail } from '../src/game/trail.ts'
import { rescueTarget } from '../src/game/compass.ts'

const at = (x,y) => ({x:x*32+16,y:y*32+16})
const trailFor = map => createTrail(map,32,14,BLOCKING_TILES)
const {Grass:G, Water:W, Tree:T, Bridge:B, Rock:R} = Tile

test('隔水救援引到桥头，近岸有伤员时走较短的路，指定伤员仍可优先',()=>{
  const trail=trailFor([[G,G,W,G,G],[G,G,W,G,G],[G,G,W,G,G],[G,G,B,G,G]])
  const from=at(1,0), across=at(3,0), near=at(0,3)
  const down=new Map([['across',across],['near',near]])
  trail.from(from)
  assert.equal(trail.steps(across),8)
  assert.equal(trail.clear(from,across),false)
  assert.deepEqual(trail.to(across),[at(1,3),at(3,3),across])
  assert.equal(rescueTarget(from,down,'me','',trail.steps),'near')
  assert.equal(rescueTarget(from,down,'me','across',trail.steps),'across')
  trail.from(at(1,3))
  assert.deepEqual(trail.to(across),[at(3,3),across])
})

test('夹角不能斜穿，不把阻挡、地图外或与自身隔绝的格子当作通路',()=>{
  const trail=trailFor([[G,T,G],[R,G,G],[G,G,G]])
  const from=at(0,0)
  trail.from(from)
  for (const p of [at(-1,1),at(3,0),at(1,0),at(0,1),at(1,1)]) {
    assert.equal(trail.steps(p),Infinity)
    assert.deepEqual(trail.to(p),[])
  }
  assert.equal(trail.steps(from),0)
  assert.deepEqual(trail.to(from),[])
  trail.from(at(1,1))
  assert.deepEqual(trail.to(at(2,2)),[at(2,2)])
  trail.from(at(0,1))
  assert.deepEqual(trail.to(at(2,2)),[])
})

test('复用格内移动的路线；开放地形拉直，指引最多向前八步',()=>{
  const trail=trailFor(Array.from({length:12},()=>Array(18).fill(G)))
  trail.from(at(0,0))
  const end=at(6,3), path=trail.to(end)
  assert.deepEqual(path,[end])
  for (let i=0;i<240;i++) {
    trail.from({x:16+i%8,y:14})
    assert.equal(trail.to({x:end.x+2,y:end.y}),path)
  }
  assert.deepEqual(trail.to(at(17,0)),[at(8,0)])
  trail.from(at(1,0))
  assert.deepEqual(trail.to(at(17,0)),[at(9,0)])
})

test('溪桥、龙巢与五个区域的生成地图：逐段采样验证角色半径不碰障碍',()=>{
  let checked=0
  for (const seed of ['campaign-brook','dragon-caldera',...REGIONS.flatMap(r=>[1,2,3,4].map(i=>'campaign-'+r+'-'+i))]) {
    const map=generateMap(35,31,seed)
    const trail=trailFor(map)
    const from=at(17,15)
    trail.from(from)
    for (let y=1;y<30;y+=3) for (let x=1;x<34;x+=3) {
      const goal=at(x,y)
      if (!Number.isFinite(trail.steps(goal))) continue
      let a=from
      for (const b of trail.to(goal)) {
        for(let n=0;n<=64;n++) {
          const px=a.x+(b.x-a.x)*n/64, py=a.y+(b.y-a.y)*n/64
          for(const dx of [-14,14]) for(const dy of [-14,14]) {
            const cell=map[Math.floor((py+dy)/32)]?.[Math.floor((px+dx)/32)]
            assert.ok(cell!==undefined && !BLOCKING_TILES.includes(cell),seed)
          }
        }
        checked++
        a=b
      }
    }
  }
  assert.ok(checked>1000)
})
