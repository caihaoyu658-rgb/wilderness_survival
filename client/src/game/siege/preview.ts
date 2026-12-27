import type { CardKind, Point, SiegeInit, SiegeState } from '../../../../shared/siege'
import { buildings, core, distance, monsters } from './cards'
import { fraction } from './sight'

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
