import type { CardKind, Point, SiegeInit, SiegeObstacle, SiegeState } from '../../../../shared/siege'
import { buildings, core, distance, monsters } from './cards'

// 射线上从起点到第一块障碍物的比例。移动预留怪物半径，攻击只检查视线。
function fraction(a:Point, dx:number, dy:number, walls:SiegeObstacle[], pad=0) {
  let reach=1
  for(const wall of walls) {
    const left=wall.x-pad-a.x, right=wall.x+wall.w+pad-a.x
    const top=wall.y-pad-a.y, bottom=wall.y+wall.h+pad-a.y
    if(!dx && (left>0 || right<0)) continue
    if(!dy && (top>0 || bottom<0)) continue
    const start=Math.max(0,dx?(dx>0?left:right)/dx:0,dy?(dy>0?top:bottom)/dy:0)
    const end=Math.min(reach,dx?(dx>0?right:left)/dx:1,dy?(dy>0?bottom:top)/dy:1)
    if(start<=end) reach=start
  }
  return reach
}

/** 模拟落地第一刻的索敌。此后敌人移动、建筑被拆或转火时路线还会变化。 */
export function march(origin:Point, kind:CardKind, init:SiegeInit, state:SiegeState) {
  const rules=init.config[kind]
  if(!('sight' in rules)) return []
  const point=init.points?.[state.objective?.index]
  if(point && !state.objective.owner && distance(origin,point)<=init.config.tactics.pointRadius) return []
  const clear=(p:Point,pad=14)=>fraction(origin,p.x-origin.x,p.y-origin.y,init.obstacles,pad)===1
  let target:Point|undefined
  let best=rules.sight
  for(const u of state.units) {
    if(!u.hp || (u.kind==='hero'?rules.buildingsOnly:!buildings.includes(u.kind))) continue
    const d=distance(u,origin)
    if(d<=best && clear(u,d<=rules.range?0:14)) { target=u; best=d }
  }
  if(target) return [target]
  if(clear(core)) return [core]
  const path:Point[]=[], guide=init.approach
  if(!guide) return path
  best=Infinity
  let next=-1
  for(const [i,p] of guide.entries()) {
    const d=distance(origin,p)
    if(p.cost>=0 && d>.01 && d+p.cost<best && clear(p)) { next=i; best=d+p.cost }
  }
  while(next>=0 && path.length<guide.length) {
    const p=guide[next]
    if(!p) break
    path.push(p)
    next=p.next
  }
  return path
}

// 标出新塔在本次快照中能打到的最近目标。移动后仍由主机重新索敌。
export function towerFocus(p:Point,range:number,init:SiegeInit,s:SiegeState) {
  let best=range, target:Point|undefined
  for (const u of s.units) {
    if (u.hp<=0 || u.kind==='hero' || !monsters.includes(u.kind)) continue
    const d=distance(p,u)
    if (d<=best && fraction(p,u.x-p.x,u.y-p.y,init.obstacles)===1) {
      target=u
      best=d
    }
  }
  return target
}

/** 箭塔和炮塔不能隔墙瞄准。治疗泉、范围技能不受这里的视线阻挡。 */
export function firingArc(c:CanvasRenderingContext2D, p:Point, radius:number, walls:SiegeObstacle[], color:string) {
  c.beginPath()
  for(let i=0;i<192;i++) {
    const a=i*Math.PI/96, dx=Math.cos(a)*radius, dy=Math.sin(a)*radius
    const reach=fraction(p,dx,dy,walls)
    c.lineTo(p.x+reach*dx,p.y+reach*dy)
  }
  c.closePath()
  c.fillStyle=color+'2e'
  c.fill()
  c.strokeStyle=color
  c.lineWidth=2.5
  c.stroke()
}
