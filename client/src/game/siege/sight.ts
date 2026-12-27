import type { Point, SiegeObstacle } from '../../../../shared/siege'

// 射线上从起点到第一块障碍物的比例。移动预留怪物半径，攻击只检查视线。
export function fraction(a:Point, dx:number, dy:number, walls:SiegeObstacle[], pad=0) {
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

const rays = Array.from({length:192}, (_,i) => {
  const a = i*Math.PI/96
  return {x:Math.cos(a),y:Math.sin(a)}
})

/** 每个战场只缓存最后一个射界，避免拖动鼠标留下无限量的路径。
 * 障碍物来自不可变的 siegeInit。重配、移动或升级射程时才重算，颜色与相机变换不影响世界坐标。 */
export function createFiringArc() {
  let last: { x:number; y:number; radius:number; walls:SiegeObstacle[]; path:Path2D } | undefined
  return (c:CanvasRenderingContext2D, p:Point, radius:number, walls:SiegeObstacle[], color:string) => {
    if (!last || last.x!==p.x || last.y!==p.y || last.radius!==radius || last.walls!==walls) {
      const path=new Path2D()
      for (const ray of rays) {
        const dx=ray.x*radius, dy=ray.y*radius
        const reach=fraction(p,dx,dy,walls)
        path.lineTo(p.x+reach*dx,p.y+reach*dy)
      }
      path.closePath()
      last={x:p.x,y:p.y,radius,walls,path}
    }
    c.fillStyle=color+'2e'
    c.fill(last.path)
    c.strokeStyle=color
    c.lineWidth=2.5
    c.stroke(last.path)
  }
}
