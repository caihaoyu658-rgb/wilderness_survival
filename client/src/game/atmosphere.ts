import type Phaser from 'phaser'
import { Tile, type TileMap } from '../../../shared/map'
import type { WorldConfig } from '../../../shared/protocol'
import { feedback, lightEffects } from './feedback'
import { presets } from './quality'

const lightKey = 'expedition-light'
const tau = Math.PI * 2
const skies = {
  forest:  ['leaf', 0xeaff96],
  frost:   ['snow', 0xe5fbff],
  volcano: ['ember', 0xffa55a],
  forge:   ['ember', 0xffc85c],
  toxic:   ['spore', 0xbafd7a],
  blood:   ['ember', 0xff7973],
  desert:  ['sand', 0xffdc9a],
  ruins:   ['sand', 0xffecad],
  bloom:   ['leaf', 0xffc7e6],
  reef:    ['rain', 0xb9f5ff],
  astral:  ['star', 0xc6baff],
} as const

/** 所有氛围都画在攻击预警、人物和迷雾下方，不改变可见范围。 */
export function createAtmosphere(scene: Phaser.Scene, world: WorldConfig, map: TileMap) {
  const [kind, color] = skies[world.theme ?? 'forest'] ?? skies.forest
  const surface = scene.add.graphics().setDepth(3)
  const ripples: { x: number; y: number }[] = []
  const tile = world.tileSize
  map.forEach((row, y) => row.forEach((type, x) => {
    if (type === Tile.Water && (x * 17 + y * 29) % 7 === 0) {
      ripples.push({ x: (x + .5) * tile, y: (y + .5) * tile })
    }
  }))
  if (!scene.textures.exists(lightKey)) {
    const texture = scene.textures.createCanvas(lightKey, 128, 128)
    if (texture) {
      const ctx = texture.context
      const gradient = ctx.createRadialGradient(64, 64, 0, 64, 64, 64)
      gradient.addColorStop(0, '#fff6b4')
      gradient.addColorStop(.45, '#ffcc6650')
      gradient.addColorStop(1, '#ffcc6600')
      ctx.fillStyle = gradient
      ctx.fillRect(0, 0, 128, 128)
      texture.refresh()
    }
  }
  const lamp = scene.textures.exists(lightKey) ? scene.add.image(0, 0, lightKey).setDepth(3.1).setVisible(false) : null
  let nextPaint = 0
  let visible = false
  return (time: number, player: { x: number; y: number }, alive: boolean) => {
    if (lightEffects()) {
      if (visible) { surface.clear(); lamp?.setVisible(false); visible = false }
      return
    }
    const t = time / 1000
    const night = (.5 - .5 * Math.cos(t * tau / 150))
    lamp?.setVisible(alive).setPosition(player.x, player.y).setAlpha(.14 + .24 * night)
      .setScale(1.36 + .055 * Math.sin(t * 3))
    if (visible && time < nextPaint) return
    visible = true
    nextPaint = time + (feedback.quality === 'ultra' ? 30 : 50)
    surface.clear()
    const view = scene.cameras.main.worldView
    if (!view.width || !view.height) return
    const left = Math.max(0, view.x - 64), top = Math.max(0, view.y - 64)
    const right = Math.min(world.width * tile, view.right + 64)
    const bottom = Math.min(world.height * tile, view.bottom + 64)
    surface.fillStyle(0x172453, night * .13).fillRect(left, top, right - left, bottom - top)
    for (const p of ripples) {
      if (!view.contains(p.x, p.y)) continue
      const phase = (t * .46 + p.x * .039 + p.y * .031) % 1
      surface.lineStyle(1, 0xc2faff, Math.sin(Math.PI * phase) * .55)
        .strokeEllipse(p.x, p.y, 4 + 23 * phase, 2 + 8 * phase, 12)
    }
    // 由时间和序号直接求位置，不为粒子分配逐帧补间或随机数。
    const count = presets[feedback.quality].particles
    const speed = kind === 'rain' ? .58 : kind === 'sand' ? .16 : .09
    for (let i = 0; i < count; i++) {
      const u = (i * .618 + t * (kind === 'sand' ? .24 : .011)) % 1
      const v = (i * .437 + speed * t * (1 + (i % 5) * .08)) % 1
      const x = view.x + u * view.width + Math.sin(t + i * 3) * 15
      const rising = kind === 'ember' || kind === 'spore'
      const y = view.y + (rising ? 1 - v : v) * view.height
      if (x < left || x > right || y < top || y > bottom) continue
      const a = .52 * Math.sin(v * Math.PI)
      surface.fillStyle(color, a)
      switch (kind) {
        case 'rain': surface.lineStyle(1, color, a).lineBetween(x, y, x - 3, y + 13); break
        case 'sand': surface.fillRect(x, y, 12 + i % 9, 1); break
        case 'snow': surface.fillCircle(x, y, 1 + i % 3); break
        case 'leaf': surface.fillEllipse(x, y, 6, 1 + 3 * Math.abs(Math.sin(t * 2 + i)), 8); break
        case 'star': surface.fillRect(x - 3, y, 7, 1).fillRect(x, y - 3, 1, 7); break
        default: surface.fillCircle(x, y, 1.6).fillStyle(color, a * .2).fillCircle(x, y, 4)
      }
    }
  }
}
