import type Phaser from 'phaser'
import type { ServerMessage } from '../../../shared/protocol'

type Strike = Extract<ServerMessage, { type: 'strikePath' }>
type Point = { x: number; y: number }
const tau = Math.PI * 2

function glint(g: Phaser.GameObjects.Graphics, { x, y }: Point, size: number, color: number) {
  g.fillStyle(color, .24).fillCircle(x, y, size * .8)
  g.fillStyle(0xfffee4, .96)
  for (const sign of [-1, 1]) {
    g.fillTriangle(x - 3, y, x + 3, y, x, y + sign * size)
    g.fillTriangle(x, y - 3, x, y + 3, x + sign * size, y)
  }
}

/** 服务端同时发出跳跃顺序和光束终点，避免在怪物插值位置上重新寻敌。 */
export function drawStrike(scene: Phaser.Scene, { skill, path, radius }: Strike) {
  const start = path[0]
  if (!start) return
  const g = scene.add.graphics().setDepth(12.4)
  if (skill === 'beam' && path[1]) {
    const end = path[1]
    const angle = Math.atan2(end.y - start.y, end.x - start.x)
    const length = Math.hypot(end.x - start.x, end.y - start.y)
    g.save().translateCanvas(start.x, start.y).rotateCanvas(angle)
    g.fillStyle(0xff653f, .24).fillRect(0, -radius, length, radius * 2)
    g.fillStyle(0xffba55, .75).fillRect(0, -6, length, 12)
    g.fillStyle(0xfff9c9, 1).fillRect(0, -2.5, length, 5)
    for (const sign of [-1, 1]) {
      g.lineStyle(1.5, 0xffda70, .84).lineBetween(0, radius * sign, length, radius * sign)
      for (let d = 20; d < length - 18; d += 48)
        g.fillTriangle(d, sign * 6, d + 18, sign * radius, d + 10, sign * 6)
    }
    g.restore()
    glint(g, start, 26, 0xff923e)
    glint(g, end, 32, 0xff923e)
  } else {
    glint(g, start, 18, 0x74e4ff)
    for (let i = 1; i < path.length; ++i) {
      const a = path[i - 1]!, b = path[i]!
      const dx = b.x - a.x, dy = b.y - a.y
      const d = Math.max(1, Math.hypot(dx, dy))
      const count = Math.ceil(d / 15)
      const points = [a]
      for (let j = 1; j < count; ++j) {
        const offset = (j % 2 ? 1 : -1) * (5 + Math.sin(j * 7 + i) * 4)
        points.push({ x: a.x + dx * j / count - dy / d * offset, y: a.y + dy * j / count + dx / d * offset })
      }
      points.push(b)
      g.lineStyle(13, 0x5137dc, .42).strokePoints(points)
      g.lineStyle(6, 0x53cfff, .8).strokePoints(points)
      g.lineStyle(2, 0xf5ffff, 1).strokePoints(points)
      glint(g, b, 17, 0x7edaff)
    }
  }
  scene.tweens.add({ targets: g, alpha: 0, duration: 345, ease: 'Quad.easeIn', onComplete: () => g.destroy() })
}

/** 清弹瞬间的六芒星阵；实际保护时间用角色身上的光环表现。 */
export function drawAegis(scene: Phaser.Scene, x: number, y: number, radius: number) {
  const g = scene.add.graphics().setPosition(x, y).setDepth(7).setScale(.22)
  g.fillStyle(0x48dfd8, .12).fillCircle(0, 0, radius)
  g.lineStyle(3, 0x8ffff2, .95).strokeCircle(0, 0, radius)
  const vertices = Array.from({ length: 6 }, (_, i) => ({
    x: Math.cos(i * tau / 6) * radius, y: Math.sin(i * tau / 6) * radius,
  }))
  for (const parity of [0, 1]) {
    g.lineStyle(2, 0x96fbe9, .74).strokePoints(vertices.filter((_, i) => i % 2 === parity), true)
  }
  for (const v of vertices) glint(g, v, 17, 0x80fff4)
  scene.tweens.add({
    targets: g, scale: 1, rotation: .72, alpha: 0, duration: 540, ease: 'Quad.easeOut', onComplete: () => g.destroy(),
  })
}
