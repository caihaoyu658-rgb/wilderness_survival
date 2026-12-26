import type { CardKind, Point, SiegeInit, SiegeUnit } from '../../../../shared/siege'

export function gateName(map:number,index:number) {
  return map===1 ? (index?'南桥':'北桥') : (index?'东炉':'西炉')
}

// 来向以当前快照为准，不把出生点当成当前所在侧，也不预测必然命中。
export function forgeAlert(units:SiegeUnit[],core:Point) {
  let west=0,east=0,near=0
  for (const u of units) {
    if (!u.forged || u.hp<=0) continue
    if (u.x<core.x) west++
    else east++
    if (Math.hypot(u.x-core.x,u.y-core.y)<=200) near++
  }
  if (near) return '晨晶附近有 '+near+' 只强化怪'
  if (west || east) return (west && east?'两侧':west?'西侧':'东侧')+'强化怪 × '+(west+east)
  return ''
}

// 和主机一样，只计算同阵营存活单位；双守共用建筑上限。与落点分开，避免把满员误报为堵门。
export function placementLimit(match:Pick<SiegeInit,'self'|'attacker'>,units:SiegeUnit[],buildings:CardKind[]) {
  const attack=match.self===match.attacker
  let count=0
  for (const u of units) {
    if (u.kind==='hero') {
      if (!attack && u.name===match.self && !u.hp) return '复活后才能建造'
    } else if (u.hp>0 && buildings.includes(u.kind)!==attack) count++
  }
  if (attack && count>=40) return '怪物已达40只'
  if (!attack && count>=12) return '建筑已达12座'
  return ''
}

// 只在预览时找空位；确认时必须沿用看到的坐标，包括水门出口偏移。
export function gateSpot(center:Point,radius:number,free:(p:Point)=>boolean) {
  for (let ring=0;ring<=2;ring++) {
    const count=ring===0?1:ring*8
    for (let i=0;i<count;i++) {
      const angle=i*Math.PI*2/count
      const r=radius*.45*ring
      const p={x:Math.round(center.x+r*Math.cos(angle)),y:Math.round(center.y+r*Math.sin(angle))}
      if (free(p)) return p
    }
  }
}

// 在 1600×1000 逻辑画布上裁剪。靠边时保留准星在中心，缺失部分不拉伸地图。
export function lensBox(p:Point,cssWidth:number) {
  if (!(cssWidth>0) || p.x<0 || p.x>1600 || p.y<0 || p.y>1000) return
  const px=1600/cssWidth
  const size=Math.min(400,108*px)
  const zoom=2.5
  const x=p.x<800 ? 1600-size-32 : 32
  const y=(1000-size)/2
  const half=size/zoom/2
  const sx=Math.max(0,p.x-half), sy=Math.max(0,p.y-half)
  const sw=Math.min(1600,p.x+half)-sx, sh=Math.min(1000,p.y+half)-sy
  const dx=x+size/2+(sx-p.x)*zoom, dy=y+size/2+(sy-p.y)*zoom
  return {x,y,size,sx,sy,sw,sh,dx,dy,zoom}
}
