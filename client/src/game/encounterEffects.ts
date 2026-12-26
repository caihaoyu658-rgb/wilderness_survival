import type Phaser from 'phaser'
import { blocksBullet, type TileMap } from '../../../shared/map'
import type { CampaignState, MonsterWarning } from '../../../shared/protocol'

type Graphics = Phaser.GameObjects.Graphics
const TAU = Math.PI * 2

/** 分成两个半环填色，避免 WebGL 超宽描边在接缝处重叠、遮住安全区。 */
export function fillRing(g: Graphics, x: number, y: number, inner: number, outer: number) {
  for (const a of [0, Math.PI]) {
    g.beginPath().arc(x, y, outer, a, a + Math.PI)
      .arc(x, y, inner, a + Math.PI, a, true).closePath().fillPath()
  }
}

/** 橙红色为震区，青线内为安全区。只有收到服务端结算消息才播放冲击。 */
function warnPulse(scene: Phaser.Scene, image: Phaser.GameObjects.Image, msg: Extract<MonsterWarning, { type: 'monsterPulse' }>) {
  const { x, y, inner, outer, ms } = msg
  const g = scene.add.graphics().setDepth(6.7).setPosition(x, y)
  const impact = ms === 0
  const state = { t: 0 }
  const color = inner ? 0xff7841 : 0xff4071
  scene.tweens.add({
    targets: state, t: 1, duration: ms || 360,
    onUpdate: tween => {
      if (!impact && !image.active) {
        g.destroy()
        tween.stop()
        return
      }
      const { t } = state
      const r = inner + (outer - inner) * t
      g.clear()
      if (impact) {
        g.setAlpha((1 - t) ** 2)
        g.lineStyle(10, color, .85).strokeCircle(0, 0, r)
        g.lineStyle(3, 0xfff3de, 1).strokeCircle(0, 0, r)
        g.lineStyle(3, 0xffecad, 1).strokeCircle(0, 0, outer)
      } else {
        if (inner) {
          g.fillStyle(0x48ecce, .12).fillCircle(0, 0, inner)
          g.lineStyle(3, 0x6affe3, .95).strokeCircle(0, 0, inner)
        }
        if (inner) fillRing(g.fillStyle(0xe12e35, .22 + .16 * t), 0, 0, inner, outer)
        else g.fillStyle(0xe12e42, .27 + .16 * t).fillCircle(0, 0, outer)
        g.lineStyle(2, color, .95).strokeCircle(0, 0, outer)
        g.lineStyle(2, color, .65).strokeCircle(0, 0, r)
        g.lineStyle(4, 0xffefa2, .95).beginPath().arc(0, 0, outer - 4, -TAU / 4, TAU * (t - .25)).strokePath()
      }
      const n = inner ? 16 : 10
      for (let i = 0; i < n; i++) {
        const d = impact ? r : outer - 12
        g.save().rotateCanvas(i / n * TAU + (impact ? 0 : t * .3))
        g.fillStyle(0xffedc9, .95).fillTriangle(d, -4, d, 4, d - (impact ? 25 : 9), 0)
        g.restore()
      }
    },
    onComplete: () => g.destroy(),
  })
}

/** 预警与服务端锁定同一条轨迹。射线在树木、岩石处停止。 */
export function warnAttack(scene: Phaser.Scene, image: Phaser.GameObjects.Image, msg: MonsterWarning, map: TileMap, tile: number) {
  if (msg.type === 'monsterPulse') return warnPulse(scene, image, msg)
  const { x, y, ms } = msg
  const g = scene.add.graphics().setDepth(6.6).setPosition(x, y)
  const charge = msg.type === 'monsterCharge'
  const angle = charge ? Math.atan2(msg.toY - y, msg.toX - x) : msg.angle
  const step = charge ? 0 : msg.step
  const lengths: number[] = []
  if (charge) {
    lengths.push(Math.hypot(msg.toX - x, msg.toY - y))
  } else {
    if (msg.rays === 4)
      scene.tweens.add({ targets: image, rotation: msg.angle, duration: Math.min(ms / 2, 230), ease: 'Quad.easeOut' })
    for (let i = 0; i < msg.rays; i++) {
      const a = angle + i * step
      let d = 0
      while (d < msg.range && !blocksBullet(map, x + Math.cos(a) * d, y + Math.sin(a) * d, tile)) d += 5
      lengths.push(d)
    }
  }
  const color = charge ? 0xff7235 : msg.rays === 4 ? 0xffcb44 : msg.rays === 3 ? 0xff78d2 : 0xff5478
  const state = { t: 0 }
  scene.tweens.add({
    targets: state, t: 1, duration: ms,
    onUpdate: tween => {
      if (!image.active) {
        g.destroy()
        tween.stop()
        return
      }
      g.clear()
      const pulse = 0.7 + 0.25 * Math.sin(state.t * TAU * 3)
      const r = charge ? msg.radius : 4
      for (const [i, length] of lengths.entries()) {
        g.save().rotateCanvas(angle + i * step)
        g.fillStyle(0x41121c, 0.44).fillRect(0, -r, length, 2 * r)
        g.fillStyle(color, 0.24 + state.t * 0.3).fillRect(0, -r, length * state.t, 2 * r)
        g.lineStyle(2, color, pulse).strokeRect(0, -r, length, r * 2)
        if (charge) {
          g.lineStyle(2.5, 0xffedaf, 0.9)
          for (let d = 20 + (state.t * 72) % 30; d < length; d += 30)
            g.beginPath().moveTo(d - 8, -8).lineTo(d, 0).lineTo(d - 8, 8).strokePath()
        } else {
          g.lineStyle(1.5, 0xfffae3, pulse).lineBetween(0, 0, length * state.t, 0)
        }
        g.restore()
      }
      const rim = Math.max(21, image.displayWidth * .54)
      g.lineStyle(3, 0xffecab, 1).beginPath().arc(0, 0, rim, -Math.PI / 2, TAU * state.t - Math.PI / 2).strokePath()
    },
    onComplete: () => g.destroy(),
  })
}

/** 首领星盘与精英光点共享同一画层。狂暴时外圈加速并变成绯红。 */
export function drawMonsterHalo(g: Graphics, x: number, y: number, size: number, time: number, color: number, boss: boolean, enraged: boolean) {
  const a = time * (enraged ? .0026 : .0012)
  const r = size * (boss ? .56 : .49)
  const tint = enraged ? 0xff6246 : boss ? color : 0xffce61
  g.save().translateCanvas(x, y + (boss ? 0 : size * .35)).scaleCanvas(1, boss ? 1 : .4)
  if (boss) {
    g.fillStyle(0x180d24, .26).fillCircle(0, 0, r)
    g.lineStyle(1.4, tint, .7).strokeCircle(0, 0, r)
    for (let i = 0; i < 3; ++i) {
      const start = i * TAU / 3 - a
      g.lineStyle(3, tint, .85).beginPath().arc(0, 0, r + 5, start, start + 1.35).strokePath()
    }
  }
  for (let i = 0; i < 6; ++i) {
    g.save().rotateCanvas(a + i * TAU / 6)
    g.fillStyle(tint, .95).fillTriangle(r - 4, -4, r - 4, 4, r + 7, 0)
    g.fillStyle(0xfff6c9, 1).fillCircle(r, 0, 1.7)
    g.restore()
  }
  g.restore()
}

/** 只缩放装饰层，不暂停物理、怪物行动或网络收包。 */
export function encounterSeal(scene: Phaser.Scene, x: number, y: number, event: 'arrival' | 'defeat' | 'legend') {
  const rising = event === 'arrival'
  const legendary = event === 'legend'
  const color = rising ? 0xff7660 : 0xffce58
  const g = scene.add.graphics().setDepth(5).setPosition(x, y)
  const r = legendary ? 32 : 62
  g.lineStyle(2, color, .95).strokeEllipse(0, 0, r * 2, r * .86)
  g.lineStyle(1, 0xfff4b9, .82).strokeEllipse(0, 0, r * 1.75, r * .72)
  for (let i = 0; i < 10; i++) {
    const a = i * TAU / 10
    const u = r * Math.cos(a), v = r * .43 * Math.sin(a)
    g.fillStyle(color, .75).fillTriangle(u - 3, v, u + 3, v, u, v - (i % 2 ? 11 : 22))
  }
  if (legendary) {
    for (const w of [18, 8, 3]) g.fillStyle(0xffe383, .22).fillTriangle(-w, -168, w, -168, 0, 0)
  }
  g.setScale(rising ? 1.6 : .55)
  scene.tweens.add({
    targets: g, scale: rising ? .55 : 1.45, alpha: 0, duration: legendary ? 1050 : 680,
    ease: 'Sine.easeInOut', onComplete: () => g.destroy(),
  })
}

/** 碎晶沿着不同抛物线下坠。每次击败只创建一张画布和一个补间。 */
export function shatterMonster(scene: Phaser.Scene, x: number, y: number, color: number, boss: boolean) {
  const g = scene.add.graphics().setDepth(13).setPosition(x, y)
  const n = boss ? 24 : 9
  const radius = boss ? 108 : 42
  const state = { t: 0 }
  scene.tweens.add({
    targets: state, t: 1, duration: boss ? 780 : 455,
    onUpdate: () => {
      const t = state.t
      const d = radius * (1 - (1 - t) ** 3)
      g.clear()
      if (t < .55) {
        const alpha = 1 - t / .55
        g.fillStyle(color, alpha * .5).fillCircle(0, 0, d * .9)
        g.lineStyle(3, 0xffedc7, alpha).strokeCircle(0, 0, d)
        if (boss) g.fillStyle(0xfffcd6, .74 * alpha).fillRect(-12 * alpha, -250, 24 * alpha, 264)
      }
      for (let i = 0; i < n; ++i) {
        const a = i * TAU / n
        const reach = d * (.6 + (i * 7 % 11) * .048)
        const h = (boss ? 12 : 6) * (1 - t * .7)
        g.save().translateCanvas(Math.cos(a) * reach, Math.sin(a) * reach + radius * t * (t - .42))
        g.rotateCanvas(a + 3 * t)
        g.fillStyle(color, 1 - t * t).fillTriangle(-h, 0, 0, -h / 2, h, 0)
        g.fillStyle(0xfff7ce, 1 - t * t).fillTriangle(-h, 0, h, 0, 0, h / 2)
        g.restore()
      }
    },
    onComplete: () => g.destroy(),
  })
}

/** 同一张画布重绘所有灯圈，内层圆弧显示小队的实际蓄能进度。 */
export function drawBeacons(g: Graphics, beacons: NonNullable<CampaignState['beacons']>, time: number) {
  g.clear()
  for (const [index, {x, y, radius: r, progress}] of beacons.entries()) {
    const on = progress === 100
    const color = on ? 0xffd26c : 0x57ffed
    const phase = time * .003 + index * 2
    const wave = Math.sin(phase)
    g.fillStyle(0x092238, .4).fillCircle(x, y, r)
    g.fillStyle(color, .11 + wave * .04).fillCircle(x, y, r - 2)
    g.lineStyle(2, color, .7).strokeCircle(x, y, r)
    g.lineStyle(1, color, .5).strokeCircle(x, y, r + 5 + wave * 2)
    for (let i = 0; i < 8; ++i) {
      const a = i * Math.PI / 4 + phase * .1
      g.fillStyle(color, .94).fillCircle(x + Math.cos(a) * r, y + Math.sin(a) * r, 3)
    }
    if (progress > 0)
      g.lineStyle(5, 0xffe598, 1).beginPath().arc(x, y, r - 6, -Math.PI / 2, TAU * progress / 100 - Math.PI / 2).strokePath()

    // 切面灯芯悬在石座上，点亮后留下金色光柱。
    g.fillStyle(0x091929, .8).fillEllipse(x, y + 10, 42, 15)
    g.fillStyle(0x4b6773, 1).fillRoundedRect(x - 15, y, 30, 11, 3)
    g.fillStyle(0x162b38, 1).fillEllipse(x, y + 1, 32, 9)
    const cy = y - 16 + wave * 2
    if (on) {
      g.fillStyle(color, .16).fillRect(x - 9, y - 94, 18, 94)
      g.fillStyle(0xfff5cf, .45).fillRect(x - 2, y - 94, 4, 94)
    }
    g.fillStyle(color, .2).fillCircle(x, cy, 21 + wave * 3)
    g.fillStyle(color, 1).fillTriangle(x, cy - 16, x - 11, cy, x, cy + 15)
    g.fillStyle(on ? 0xe28034 : 0x199cba, 1).fillTriangle(x, cy - 16, x + 11, cy, x, cy + 15)
    g.fillStyle(0xf1fff8, .94).fillTriangle(x, cy - 16, x - 11, cy, x + 3, cy - 4)
    g.fillStyle(0xffffff, 1).fillCircle(x, cy, 3)
  }
}
