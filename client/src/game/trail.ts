import type { Point } from '../../../shared/siege'
import type { TileMap, Tile } from '../../../shared/map'

const dirs = [[1,0],[0,1],[-1,0],[0,-1],[1,1],[-1,1],[-1,-1],[1,-1]] as const

/** 地形只在换关时更换。一次从玩家位置展开的距离场供所有伤员共用，不修改移动或救援判定。 */
export function createTrail(map: TileMap, size: number, radius: number, blocked: readonly Tile[]) {
  const width = map[0]!.length
  const height = map.length
  const count = width * height
  const pass = new Uint8Array(count)
  const cost = new Int32Array(count).fill(-1)
  const parent = new Int32Array(count)
  const queue = new Int32Array(count)
  for (let i=0; i<count; i++) pass[i] = +!blocked.includes(map[Math.floor(i/width)]![i%width]!)

  function cell(x: number, y: number) {
    return x >= 0 && x < width && y >= 0 && y < height ? y*width+x : -1
  }
  const index = (p: Point) => cell(Math.floor(p.x/size),Math.floor(p.y/size))
  const center = (i: number) => ({ x: (i%width+.5)*size, y: (Math.floor(i/width)+.5)*size })
  let start = -1, end = -1
  let route: Point[] = []

  function from(origin: Point) {
    const at = index(origin)
    if (at === start) return
    start = at
    end = -1
    route = []
    cost.fill(-1)
    if (!pass[at]) return
    queue[0] = at
    cost[at] = 0
    let tail = 1
    for (let head=0; head<tail; head++) {
      const i = queue[head]!
      const x = i%width, y = Math.floor(i/width)
      for (const [dx,dy] of dirs) {
        const n = cell(x+dx,y+dy)
        if (!pass[n] || cost[n] !== -1) continue
        // 斜走要两侧都能走，不能从相邻树木的夹角钻过去。
        if (dx && dy && (!pass[i+dx] || !pass[i+dy*width])) continue
        parent[n] = i
        cost[n] = cost[i]! + 1
        queue[tail++] = n
      }
    }
  }

  function steps(p: Point) {
    const n = cost[index(p)] ?? -1
    return n < 0 ? Infinity : n
  }

  // 拉直空地上的折线。将障碍格按角色半径扩张，检查线段在 x、y 和法线上的投影。
  function clear(a: Point, b: Point) {
    const half = size/2 + radius
    const dx = b.x-a.x, dy = b.y-a.y
    const reach = half*(Math.abs(dx)+Math.abs(dy))
    const x0 = Math.floor((Math.min(a.x,b.x)-radius)/size)
    const x1 = Math.floor((Math.max(a.x,b.x)+radius)/size)
    const y0 = Math.floor((Math.min(a.y,b.y)-radius)/size)
    const y1 = Math.floor((Math.max(a.y,b.y)+radius)/size)
    for (let y=y0; y<=y1; y++) for (let x=x0; x<=x1; x++) {
      if (pass[cell(x,y)]) continue
      const cross = ((x+.5)*size-a.x)*dy - ((y+.5)*size-a.y)*dx
      if (Math.abs(cross) <= reach) return false
    }
    return true
  }

  function to(target: Point): readonly Point[] {
    const at = index(target)
    if (at === end) return route
    end = at
    route = []
    if (!Number.isFinite(steps(target))) return route
    // 此时队列已用完，按步数写回正向路线。只画身边八格，不预绘整张图。
    for (let i=at; i!==start; i=parent[i]!) queue[cost[i]!] = i
    let anchor = center(start)
    const last = Math.min(8,cost[at]!)
    for (let i=1; i<=last;) {
      let j = last
      while (j>i && !clear(anchor,center(queue[j]!))) j--
      anchor = center(queue[j]!)
      route.push(anchor)
      i = j+1
    }
    return route
  }
  return { from, steps, to, clear }
}
