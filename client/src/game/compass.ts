import type { Point, SiegeUnit } from '../../../shared/siege'

// 屏幕向下为正 y。方位量化，走动时不会因亚像素抖动不停刷新名单。
const bearings = ['东', '东南', '南', '西南', '西', '西北', '北', '东北'] as const
export function bearing(dx: number, dy: number) {
  return (Math.round(Math.atan2(dy, dx) * 4 / Math.PI) + 8) % 8
}

export function rescueTarget(
  origin: Point, markers: ReadonlyMap<string, Point>, self: string, pinned: string,
  steps?: (p: Point) => number,
) {
  let nearest = ''
  let best = Infinity, bestSteps = Infinity
  for (const [id, p] of markers) {
    if (id === self) continue
    const n = steps ? steps(p) : 0
    if (!Number.isFinite(n)) continue
    if (id === pinned) return id
    const d = (origin.x - p.x) ** 2 + (origin.y - p.y) ** 2
    if (n < bestSteps || (n === bestSteps && d < best)) {
      nearest = id
      best = d
      bestSteps = n
    }
  }
  return nearest || pinned
}

type Nameplate = {x:number; y:number; displayWidth:number; displayHeight:number}

// 标签以下边缘为锚点。只对 1–4 人合作局使用；错位后从第一块标签重新检查。
export function freeLabelY(tag: Nameplate, placed: readonly Nameplate[], barWidth: number) {
  let y = tag.y
  // 每次只向上移，每块标签最多避让一次。用同一个上界比较和赋值，兼容小数坐标。
  for (let step = 0; step < placed.length; step++) {
    const before = y
    for (const other of placed) {
      const width = (Math.max(tag.displayWidth, barWidth) + Math.max(other.displayWidth, barWidth)) / 2 + 3
      if (Math.abs(tag.x - other.x) >= width) continue
      const limit = other.y - other.displayHeight - 10
      if (y - tag.displayHeight < other.y + 10 && y > limit) y = limit
    }
    if (before === y) break
  }
  return y
}

// 同一份主机快照决定小地图、战线按钮和晨晶外环。不推测隐藏单位或改写镜头目标。
export function scanFront(units: readonly SiegeUnit[], center: Point, self: string, monsters: readonly string[]) {
  let ally: SiegeUnit | undefined, lead: SiegeUnit | undefined
  let nearest = Infinity, count = 0
  const sectors = [0,0,0,0,0,0,0,0]
  for (const unit of units) {
    if (unit.hp <= 0) continue
    if (unit.kind === 'hero') {
      if (unit.name && unit.name !== self) ally = unit
      continue
    }
    if (!monsters.includes(unit.kind)) continue
    const dx = unit.x - center.x, dy = unit.y - center.y
    const d = dx * dx + dy * dy
    if (d < nearest) { lead = unit; nearest = d }
    if (d <= 320 * 320) {
      count++
      const sector = bearing(dx, dy)
      sectors[sector] = (sectors[sector] ?? 0) + 1
    }
  }
  const side = lead ? bearings[bearing(lead.x - center.x, lead.y - center.y)] : ''
  return { ally, lead, count, sectors, side, urgent: nearest <= 165 * 165 }
}

// 缩放或拖动时保持视口实时更新。静止时一份快照只重画一次。
export function miniInvalidation() {
  let lastState: object | undefined, lastCanvas: object | undefined
  let x = NaN, y = NaN, scale = NaN
  return (state: object, canvas: object, camera: {left:number; top:number; zoom:number}) => {
    if (state === lastState && canvas === lastCanvas && x === camera.left && y === camera.top &&
        scale === camera.zoom) return false
    lastState = state
    lastCanvas = canvas
    x = camera.left
    y = camera.top
    scale = camera.zoom
    return true
  }
}
