import type { MonsterType } from '../../../shared/protocol'
import { drawDragon } from './dragonArt'

/**
 * 闯关模式的怪物外观：和预设角色一样用 Canvas 代码绘制，不需要美术素材。
 * 怪物的数值（生命、速度、攻击）只在服务端，客户端从消息中获得。
 */

/** 怪物纹理的边长（像素），游戏中按受击半径缩放显示 */
export const MONSTER_TEXTURE_SIZE = 96
export const WING_FRAMES = 5

export function hasWings(type: MonsterType) {
  return type === 'moth' || type === 'bat' || type === 'astrarch' || type === 'dragon'
}

/** 怪物主色：被击败时的碎片、受击特效 */
export const MONSTER_COLORS: Record<MonsterType, number> = {
  slime: 0x7cc85a,
  wolf: 0x9aa3ad,
  archer: 0xd9d2c0,
  golem: 0x8d877c,
  bat: 0x7a5aa0,
  bomber: 0xe0574a,
  wolfking: 0x6c7682,
  lich: 0x8f63d8,
  ghost: 0xcfe6f2,
  charger: 0xff9a27,
  bloom: 0x55f4bb,
  splitter: 0xc184ff,
  prism: 0xff563c,
  moth: 0xff79cd,
  bell: 0xffb84a,
  astrarch: 0x70e6ff,
  dragon: 0xff542c,
}

type Ctx = CanvasRenderingContext2D

const fill = (ctx: Ctx, color: string, path: () => void) => {
  ctx.fillStyle = color
  ctx.beginPath()
  path()
  ctx.fill()
}
const circle = (ctx: Ctx, x: number, y: number, r: number, color: string) =>
  fill(ctx, color, () => ctx.arc(x, y, r, 0, Math.PI * 2))
const ellipse = (ctx: Ctx, x: number, y: number, rx: number, ry: number, color: string) =>
  fill(ctx, color, () => ctx.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2))
const polygon = (ctx: Ctx, points: number[], color: string) =>
  fill(ctx, color, () => {
    ctx.moveTo(points[0], points[1])
    for (let i = 2; i < points.length; i += 2) ctx.lineTo(points[i], points[i + 1])
    ctx.closePath()
  })
const line = (ctx: Ctx, points: number[], color: string, width: number) => {
  ctx.strokeStyle = color
  ctx.lineWidth = width
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'
  ctx.beginPath()
  ctx.moveTo(points[0], points[1])
  for (let i = 2; i < points.length; i += 2) ctx.lineTo(points[i], points[i + 1])
  ctx.stroke()
}

/** 以纹理中线为轴，将左侧细节镜像到右侧。 */
function mirrored(ctx: Ctx, draw: () => void) {
  ctx.save()
  draw()
  ctx.translate(64, 0)
  ctx.scale(-1, 1)
  draw()
  ctx.restore()
}

/** 在 64×64 的坐标系中绘制，身体中心约在 (32, 36) */
const DRAW: Record<MonsterType, (ctx: Ctx, fold: number) => void> = {
  slime: (ctx) => {
    ellipse(ctx, 32, 56, 22, 5, 'rgba(0, 0, 0, 0.18)')
    fill(ctx, '#153936', () => {
      ctx.moveTo(4, 53)
      ctx.bezierCurveTo(1, 28, 16, 7, 32, 7)
      ctx.bezierCurveTo(48, 7, 63, 28, 60, 53)
      ctx.quadraticCurveTo(32, 66, 4, 53)
    })
    fill(ctx, '#62b443', () => {
      ctx.moveTo(6, 52)
      ctx.bezierCurveTo(4, 30, 18, 10, 32, 10)
      ctx.bezierCurveTo(46, 10, 60, 30, 58, 52)
      ctx.closePath()
    })
    ellipse(ctx, 32, 50, 24, 6, '#4f9a35')
    ellipse(ctx, 32, 31, 20, 18, '#79ca55')
    circle(ctx, 31, 18, 3, '#b9eb7d')
    circle(ctx, 40, 20, 2, '#b9eb7d')
    ellipse(ctx, 21, 24, 6, 4, 'rgba(255, 255, 255, 0.55)')
    circle(ctx, 24, 35, 6, '#ffffff')
    circle(ctx, 40, 35, 6, '#ffffff')
    circle(ctx, 25, 36, 3, '#1d2a16')
    circle(ctx, 41, 36, 3, '#1d2a16')
    line(ctx, [27, 45, 32, 47, 37, 45], '#2f5c22', 2.4)
  },
  wolf: (ctx) => {
    mirrored(ctx, () => {
      polygon(ctx, [32, 17, 12, 2, 8, 26, 13, 28, 3, 44, 12, 44, 8, 51, 28, 56], '#33344e')
      polygon(ctx, [13, 34, 8, 41, 15, 42, 13, 48, 28, 52, 25, 35], '#e3e4ef')
    })
    polygon(ctx, [10, 28, 14, 4, 28, 18], '#6f7882')
    polygon(ctx, [54, 28, 50, 4, 36, 18], '#6f7882')
    polygon(ctx, [14, 24, 16, 10, 24, 18], '#e7a1a8')
    polygon(ctx, [50, 24, 48, 10, 40, 18], '#e7a1a8')
    circle(ctx, 32, 34, 21, '#8e98a3')
    ellipse(ctx, 32, 47, 12, 9, '#d3d8dd')
    ellipse(ctx, 32, 41, 4.5, 3.2, '#1b1e22')
    line(ctx, [28, 51, 32, 53, 36, 51], '#3a3f45', 2)
    circle(ctx, 23, 31, 4.5, '#f2c94c')
    circle(ctx, 41, 31, 4.5, '#f2c94c')
    ellipse(ctx, 23, 31, 1.4, 3.4, '#1b1e22')
    ellipse(ctx, 41, 31, 1.4, 3.4, '#1b1e22')
    line(ctx, [16, 24, 27, 27], '#4a525b', 2.6)
    line(ctx, [48, 24, 37, 27], '#4a525b', 2.6)
  },
  archer: (ctx) => {
    // 兜帽 + 骷髅头，背后露出弓
    line(ctx, [52, 8, 60, 32, 52, 56], '#362037', 6)
    line(ctx, [52, 8, 60, 32, 52, 56], '#8a5a2b', 3.5)
    line(ctx, [52, 8, 52, 56], '#d9c9a3', 1.2)
    polygon(ctx, [6, 60, 8, 29, 19, 11, 32, 3, 45, 11, 56, 29, 58, 60], '#251631')
    fill(ctx, '#4b3a6b', () => {
      ctx.moveTo(8, 58)
      ctx.quadraticCurveTo(6, 8, 32, 6)
      ctx.quadraticCurveTo(58, 8, 56, 58)
      ctx.closePath()
    })
    ellipse(ctx, 32, 36, 16, 17, '#e8e2d0')
    mirrored(ctx, () => {
      line(ctx, [13, 36, 18, 24, 32, 16], '#a87ac1', 3)
      line(ctx, [12, 47, 22, 55], '#f2a756', 2)
    })
    polygon(ctx, [27, 16, 32, 9, 37, 16, 32, 22], '#ffad5b')
    ellipse(ctx, 32, 50, 10, 6, '#e8e2d0')
    circle(ctx, 25, 34, 5.2, '#2a2233')
    circle(ctx, 39, 34, 5.2, '#2a2233')
    circle(ctx, 25, 34, 1.8, '#ff5a5a')
    circle(ctx, 39, 34, 1.8, '#ff5a5a')
    polygon(ctx, [32, 39, 29.5, 44, 34.5, 44], '#2a2233')
    for (let x = 26; x <= 38; x += 4) line(ctx, [x, 48, x, 53], '#8d8676', 1.4)
  },
  golem: (ctx) => {
    polygon(ctx, [8, 24, 18, 8, 44, 5, 57, 18, 59, 44, 47, 59, 17, 59, 5, 43], '#7d776d')
    polygon(ctx, [12, 26, 20, 12, 40, 10, 50, 20, 30, 24], '#958f84')
    polygon(ctx, [10, 44, 22, 52, 14, 56], '#68635b')
    polygon(ctx, [54, 42, 46, 54, 52, 56], '#68635b')
    line(ctx, [20, 20, 26, 28, 22, 34], '#5d574f', 2)
    line(ctx, [44, 16, 40, 24, 46, 30], '#5d574f', 2)
    circle(ctx, 16, 18, 3, '#6f9a4e')
    circle(ctx, 49, 46, 2.5, '#6f9a4e')
    ctx.shadowColor = '#ffb347'
    ctx.shadowBlur = 8
    polygon(ctx, [18, 33, 28, 31, 27, 37, 19, 37], '#ffb347')
    polygon(ctx, [46, 33, 36, 31, 37, 37, 45, 37], '#ffb347')
    ctx.shadowBlur = 0
    line(ctx, [22, 47, 32, 44, 42, 47], '#3f3a33', 3.2)
    mirrored(ctx, () => {
      polygon(ctx, [5, 31, 14, 38, 17, 52, 9, 47], '#4b4141')
      polygon(ctx, [6, 34, 12, 40, 14, 47, 9, 43], '#ef783d')
      line(ctx, [17, 9, 25, 18, 23, 23, 29, 30], '#493837', 3)
      line(ctx, [17, 9, 25, 18, 23, 23, 29, 30], '#ffc266', 1.2)
      polygon(ctx, [14, 26, 30, 30, 28, 34, 18, 31], '#443938')
    })
    polygon(ctx, [26, 10, 32, 5, 38, 10, 32, 22], '#4f4542')
    polygon(ctx, [28, 10, 32, 7, 36, 10, 32, 18], '#ff7731')
    polygon(ctx, [28, 10, 32, 7, 32, 16], '#fff084')
  },
  bat: (ctx, fold) => {
    mirrored(ctx, () => {
      ctx.save()
      ctx.translate(26, 32)
      ctx.rotate(.26 - .96 * fold)
      ctx.scale(1 - fold * .3, 1)
      polygon(ctx, [4, -2, -8, -16, -21, -12, -18, -4, -24, 4, -14, 4, -10, 12, 0, 6], '#33244a')
      polygon(ctx, [1, 2, -8, -13, -18, -10, -15, -4, -20, 1, -12, 1, -9, 7], '#965cc2')
      line(ctx, [-8, -13, -12, 1], '#542c72', 2)
      line(ctx, [-18, -10, -8, -13, -3, -6], '#e6aaff', 1.6)
      ctx.restore()
    })
    polygon(ctx, [24, 22, 26, 12, 30, 22], '#6b4f8a')
    polygon(ctx, [40, 22, 38, 12, 34, 22], '#6b4f8a')
    circle(ctx, 32, 32, 11, '#7a5aa0')
    ellipse(ctx, 32, 37, 6, 4.5, '#9a7cc0')
    circle(ctx, 27.5, 29.5, 2.8, '#ffe066')
    circle(ctx, 36.5, 29.5, 2.8, '#ffe066')
    circle(ctx, 27.5, 29.5, 1.1, '#1b1426')
    circle(ctx, 36.5, 29.5, 1.1, '#1b1426')
    polygon(ctx, [29, 38, 30.5, 42, 32, 38], '#ffffff')
    polygon(ctx, [32, 38, 33.5, 42, 35, 38], '#ffffff')
  },
  bomber: (ctx) => {
    // 红底白点的蘑菇伞 + 短胖的柄 + 头顶的引信
    ellipse(ctx, 32, 56, 18, 4.5, 'rgba(0, 0, 0, 0.18)')
    fill(ctx, '#f1e2c4', () => {
      ctx.moveTo(20, 34)
      ctx.quadraticCurveTo(18, 54, 24, 56)
      ctx.lineTo(40, 56)
      ctx.quadraticCurveTo(46, 54, 44, 34)
      ctx.closePath()
    })
    fill(ctx, '#d94a3d', () => {
      ctx.moveTo(4, 36)
      ctx.bezierCurveTo(4, 14, 18, 8, 32, 8)
      ctx.bezierCurveTo(46, 8, 60, 14, 60, 36)
      ctx.quadraticCurveTo(32, 30, 4, 36)
    })
    circle(ctx, 18, 24, 4.5, '#fff3e0')
    circle(ctx, 33, 16, 3.5, '#fff3e0')
    circle(ctx, 46, 25, 5, '#fff3e0')
    circle(ctx, 28, 28, 2.5, '#fff3e0')
    circle(ctx, 27, 44, 2.6, '#2a1d14')
    circle(ctx, 37, 44, 2.6, '#2a1d14')
    line(ctx, [28, 50, 32, 48, 36, 50], '#7a4a2a', 2)
    line(ctx, [32, 8, 35, 3, 39, 4], '#4a3a2a', 2)
    ctx.shadowColor = '#ffb347'
    ctx.shadowBlur = 6
    circle(ctx, 40, 4, 2.6, '#ffcf5a')
    ctx.shadowBlur = 0
  },
  wolfking: (ctx) => {
    // 比野狼更深的毛色、伤疤和一顶金冠
    polygon(ctx, [8, 30, 12, 6, 28, 18], '#4d5560')
    polygon(ctx, [56, 30, 52, 6, 36, 18], '#4d5560')
    polygon(ctx, [13, 25, 15, 12, 23, 18], '#c9858c')
    polygon(ctx, [51, 25, 49, 12, 41, 18], '#c9858c')
    circle(ctx, 32, 36, 22, '#5d6670')
    polygon(ctx, [12, 40, 6, 50, 16, 48], '#4d5560')
    polygon(ctx, [52, 40, 58, 50, 48, 48], '#4d5560')
    ellipse(ctx, 32, 49, 13, 9, '#b9c0c8')
    ellipse(ctx, 32, 43, 5, 3.4, '#15181c')
    polygon(ctx, [26, 53, 28, 58, 30, 53], '#ffffff')
    polygon(ctx, [34, 53, 36, 58, 38, 53], '#ffffff')
    circle(ctx, 23, 33, 4.6, '#ff6b4a')
    circle(ctx, 41, 33, 4.6, '#ff6b4a')
    ellipse(ctx, 23, 33, 1.4, 3.4, '#15181c')
    ellipse(ctx, 41, 33, 1.4, 3.4, '#15181c')
    line(ctx, [15, 26, 28, 30], '#353b43', 3)
    line(ctx, [49, 26, 36, 30], '#353b43', 3)
    line(ctx, [44, 24, 40, 40], '#c9858c', 1.6)
    mirrored(ctx, () => {
      polygon(ctx, [14, 31, 3, 39, 11, 39, 5, 51, 16, 48, 14, 57, 25, 51, 19, 39], '#33344e')
      polygon(ctx, [13, 36, 10, 39, 16, 38, 10, 46, 18, 44, 17, 51, 22, 48], '#cbd1de')
      line(ctx, [10, 26, 18, 23, 28, 29], '#ffc05e', 2)
      polygon(ctx, [18, 32, 25, 32, 26, 35], '#ffdb89')
    })
    polygon(ctx, [20, 18, 22, 6, 27, 12, 32, 3, 37, 12, 42, 6, 44, 18], '#f2c94c')
    circle(ctx, 32, 13, 2.2, '#e5604f')
  },
  lich: (ctx) => {
    // 破旧的长袍、发光的眼窝，头顶悬浮着紫色魂火
    fill(ctx, '#2f2147', () => {
      ctx.moveTo(10, 60)
      ctx.lineTo(16, 24)
      ctx.quadraticCurveTo(32, 6, 48, 24)
      ctx.lineTo(54, 60)
      ctx.lineTo(46, 54)
      ctx.lineTo(39, 60)
      ctx.lineTo(32, 54)
      ctx.lineTo(25, 60)
      ctx.lineTo(18, 54)
      ctx.closePath()
    })
    line(ctx, [32, 30, 32, 58], '#4a3570', 2)
    ellipse(ctx, 32, 30, 11, 12, '#e6e0f0')
    circle(ctx, 27.5, 29, 3.6, '#1b1426')
    circle(ctx, 36.5, 29, 3.6, '#1b1426')
    ctx.shadowColor = '#b48cff'
    ctx.shadowBlur = 8
    circle(ctx, 27.5, 29, 1.6, '#c9a8ff')
    circle(ctx, 36.5, 29, 1.6, '#c9a8ff')
    for (let x = 28; x <= 36; x += 4) line(ctx, [x, 37, x, 41], '#8d8676', 1.4)
    fill(ctx, '#a274ff', () => {
      ctx.moveTo(32, 2)
      ctx.quadraticCurveTo(40, 10, 36, 16)
      ctx.quadraticCurveTo(32, 19, 28, 16)
      ctx.quadraticCurveTo(24, 10, 32, 2)
    })
    ctx.shadowBlur = 0
    line(ctx, [8, 20, 8, 58], '#6b4a2a', 3)
    circle(ctx, 8, 17, 4, '#a274ff')
    mirrored(ctx, () => {
      polygon(ctx, [10, 25, 16, 17, 21, 22, 16, 34, 8, 39], '#6f47ac')
      line(ctx, [9, 26, 17, 21, 16, 31, 11, 34], '#dfb9ff', 1.6)
      polygon(ctx, [17, 39, 31, 48, 32, 54, 14, 45], '#694396')
      line(ctx, [16, 43, 28, 49], '#ffcf7c', 1.4)
    })
    polygon(ctx, [27, 49, 32, 43, 37, 49, 32, 58], '#f6c878')
    polygon(ctx, [29, 49, 32, 46, 35, 49, 32, 54], '#b146e4')
  },
  ghost: (ctx) => {
    // 半透明的白色斗篷：圆顶、下摆呈波浪，两只空洞的眼睛和张开的嘴；不画影子（它是飘着的）
    fill(ctx, 'rgba(160, 205, 230, 0.35)', () => {
      ctx.moveTo(8, 56)
      ctx.bezierCurveTo(6, 30, 16, 8, 32, 8)
      ctx.bezierCurveTo(48, 8, 58, 30, 56, 56)
      ctx.closePath()
    })
    fill(ctx, '#e6f3fa', () => {
      ctx.moveTo(12, 54)
      ctx.bezierCurveTo(10, 30, 18, 12, 32, 12)
      ctx.bezierCurveTo(46, 12, 54, 30, 52, 54)
      // 波浪形的下摆
      ctx.quadraticCurveTo(47, 47, 42, 54)
      ctx.quadraticCurveTo(37, 47, 32, 54)
      ctx.quadraticCurveTo(27, 47, 22, 54)
      ctx.quadraticCurveTo(17, 47, 12, 54)
      ctx.closePath()
    })
    ellipse(ctx, 25, 29, 4.2, 5.6, '#1f2a3a')
    ellipse(ctx, 39, 29, 4.2, 5.6, '#1f2a3a')
    circle(ctx, 26, 27.5, 1.3, '#9fd8ff')
    circle(ctx, 40, 27.5, 1.3, '#9fd8ff')
    ellipse(ctx, 32, 40, 4, 5, '#2b3646')
    // 两只飘动的小手
    ellipse(ctx, 11, 38, 4, 3, '#d6e9f4')
    ellipse(ctx, 53, 38, 4, 3, '#d6e9f4')
  },
  charger: (ctx) => {
    // 琥珀角兽的大角向外卷起，额甲与鼻梁汇成向前突进的箭头。
    const ink = '#401f24'
    polygon(ctx, [8, 28, 18, 14, 32, 9, 46, 14, 56, 28, 52, 48, 41, 58, 23, 58, 12, 48], ink)
    mirrored(ctx, () => {
      polygon(ctx, [12, 31, 21, 15, 32, 12, 32, 46, 23, 52, 11, 45], '#bd4a1d')
      polygon(ctx, [8, 38, 17, 39, 23, 51, 11, 45], '#ff9023')
      polygon(ctx, [17, 24, 32, 34, 30, 43, 17, 39, 13, 32], ink)
      polygon(ctx, [18, 31, 27, 35, 26, 38, 20, 37], '#fff685')
      polygon(ctx, [23, 20, 12, 16, 5, 3, 2, 16, 6, 27, 17, 32], ink)
      polygon(ctx, [20, 22, 10, 18, 6, 10, 5, 17, 8, 25, 16, 29], '#ffca62')
      polygon(ctx, [20, 22, 10, 18, 6, 10, 8, 21, 18, 25], '#fff5be')
    })
    polygon(ctx, [19, 23, 25, 12, 32, 9, 39, 12, 45, 23, 32, 42], '#ff8922')
    polygon(ctx, [22, 22, 32, 12, 42, 22, 32, 34], '#ffcb43')
    polygon(ctx, [27, 21, 32, 13, 32, 31], '#fff7ae')
    ellipse(ctx, 32, 49, 13, 10, ink)
    ellipse(ctx, 32, 48, 10, 7, '#da6336')
    ellipse(ctx, 27.5, 48, 2.5, 3.5, ink)
    ellipse(ctx, 36.5, 48, 2.5, 3.5, ink)
  },
  bloom: (ctx) => {
    // 铃兰花灵，花冠下露出明亮的眼睛，胸前是治疗印记。
    const ink = '#0c4141'
    mirrored(ctx, () => {
      fill(ctx, ink, () => {
        ctx.moveTo(28, 51)
        ctx.quadraticCurveTo(4, 56, 2, 28)
        ctx.quadraticCurveTo(23, 27, 28, 51)
      })
      polygon(ctx, [6, 32, 16, 35, 24, 48, 11, 44], '#4ae9b5')
      polygon(ctx, [6, 32, 24, 48, 11, 44], '#16a787')
      fill(ctx, '#27a17c', () => {
        ctx.moveTo(32, 17)
        ctx.quadraticCurveTo(14, 16, 14, 3)
        ctx.quadraticCurveTo(30, 2, 32, 17)
      })
      line(ctx, [19, 6, 29, 13], '#a4ff9d', 2.5)
    })
    ellipse(ctx, 32, 40, 16, 21, ink)
    ellipse(ctx, 32, 43, 13, 15, '#16b791')
    ellipse(ctx, 32, 34, 16, 12, ink)
    ellipse(ctx, 25, 36, 2.6, 4, '#fff998')
    ellipse(ctx, 39, 36, 2.6, 4, '#fff998')
    fill(ctx, ink, () => {
      ctx.moveTo(5, 32)
      ctx.bezierCurveTo(13, 24, 9, 10, 32, 10)
      ctx.bezierCurveTo(55, 10, 51, 24, 59, 32)
      ctx.quadraticCurveTo(47, 37, 41, 30)
      ctx.quadraticCurveTo(32, 39, 23, 30)
      ctx.quadraticCurveTo(17, 37, 5, 32)
    })
    mirrored(ctx, () => {
      fill(ctx, '#a0ffe2', () => {
        ctx.moveTo(10, 30)
        ctx.bezierCurveTo(16, 21, 13, 12, 32, 13)
        ctx.lineTo(25, 25)
        ctx.quadraticCurveTo(20, 33, 10, 30)
      })
    })
    ellipse(ctx, 32, 22, 10, 10, '#f7fff4')
    line(ctx, [27, 51, 37, 51], '#edffdd', 4)
    line(ctx, [32, 46, 32, 56], '#edffdd', 4)
  },
  splitter: (ctx) => {
    // 两簇晶体共享一条发光裂缝。
    const ink = '#261342'
    polygon(ctx, [9, 31, 32, 20, 55, 31, 49, 51, 32, 61, 15, 51], ink)
    mirrored(ctx, () => {
      polygon(ctx, [14, 45, 3, 33, 2, 17, 15, 24, 21, 41], ink)
      polygon(ctx, [14, 40, 6, 31, 5, 22, 15, 30], '#a455ea')
      polygon(ctx, [14, 40, 5, 22, 15, 30], '#eb9bff')
      polygon(ctx, [11, 24, 16, 2, 32, 15, 32, 30, 16, 36], ink)
      polygon(ctx, [14, 23, 18, 7, 29, 17, 29, 27, 18, 33], '#ac5bfb')
      polygon(ctx, [14, 23, 18, 7, 22, 18], '#ffdcff')
      polygon(ctx, [18, 7, 29, 17, 22, 18], '#ea98ff')
      polygon(ctx, [18, 33, 22, 18, 29, 27], '#7237ca')
      polygon(ctx, [13, 39, 21, 46, 30, 47, 32, 58, 17, 49], '#8542db')
      polygon(ctx, [13, 39, 21, 46, 17, 49], '#efa3ff')
      polygon(ctx, [17, 35, 28, 38, 26, 43, 20, 42], '#8cffff')
    })
    polygon(ctx, [35, 18, 26, 33, 33, 33, 29, 45, 34, 45, 31, 58, 39, 41, 34, 41, 38, 29, 32, 29], '#ebfaff')
  },
  prism: (ctx) => {
    // 日轮哨塔，四枚赤金色棱刃环绕中央的竖瞳。
    const ink = '#4a1928'
    circle(ctx, 32, 32, 24, ink)
    circle(ctx, 32, 32, 21, '#ffbe45')
    circle(ctx, 32, 32, 17, '#bb3430')
    for (let i = 0; i < 4; i++) {
      ctx.save()
      ctx.translate(32, 32)
      ctx.rotate(i * Math.PI / 2)
      polygon(ctx, [-10, -18, 0, -32, 10, -18, 0, -10], ink)
      polygon(ctx, [-7, -18, 0, -28, 7, -18, 0, -13], '#ff5536')
      polygon(ctx, [-7, -18, 0, -28, 0, -13], '#fff085')
      circle(ctx, 13.5, -13.5, 2.3, '#fffac3')
      ctx.restore()
    }
    circle(ctx, 32, 32, 14, ink)
    circle(ctx, 32, 32, 11, '#ff7131')
    polygon(ctx, [20, 32, 32, 24, 44, 32, 32, 40], '#fff79c')
    ellipse(ctx, 32, 32, 3.5, 8, ink)
    circle(ctx, 34, 28, 2, '#fff')
  },
  moth: (ctx, fold) => {
    const ink = '#291947'
    // 下翅带月牙状尾突，上翅两枚霓虹眼斑。翅根不动，收翅时眼斑一起折转。
    mirrored(ctx, () => {
      ctx.save()
      ctx.translate(29, 31)
      ctx.rotate(.04 - fold * .45)
      ctx.scale(1 - .38 * fold, 1)
      polygon(ctx, [2, 1, -12, -2, -22, 8, -19, 19, -12, 16, -15, 29, -5, 22, -1, 13], ink)
      polygon(ctx, [-2, 5, -10, 3, -19, 9, -17, 15, -8, 11, -11, 23, -5, 17], '#50dced')
      polygon(ctx, [-2, 5, -10, 3, -19, 9, -9, 8, -8, 11], '#4278dd')
      polygon(ctx, [3, 4, -8, -15, -21, -23, -28, -20, -27, -7, -22, 6, -11, 11, 0, 8], ink)
      polygon(ctx, [-1, 3, -10, -12, -22, -20, -25, -18, -23, -7, -19, 3, -9, 7], '#bd4acf')
      polygon(ctx, [-1, 3, -10, -12, -22, -20, -17, -9, -7, 3], '#ff92de')
      line(ctx, [-22, -16, -20, -12, -14, -10], '#ffef9c', 2)
      circle(ctx, -15, -3, 6.8, ink)
      circle(ctx, -15, -3, 4.7, '#ffbb6a')
      circle(ctx, -14, -4, 3.6, ink)
      circle(ctx, -13, -5, 1.8, '#fffbdb')
      ctx.restore()
      line(ctx, [29, 23, 26, 12, 22, 9], ink, 3)
      circle(ctx, 22, 9, 2.4, '#fff7b1')
    })
    ellipse(ctx, 32, 39, 6.5, 16, ink)
    polygon(ctx, [28, 43, 36, 43, 32, 51], '#ffb36b')
    circle(ctx, 32, 31, 11, ink)
    polygon(ctx, [22, 26, 27, 19, 32, 21, 37, 19, 42, 26, 32, 30], '#f7c4ff')
    mirrored(ctx, () => ellipse(ctx, 28, 33, 2.3, 3.2, '#fffaa6'))
  },
  bell: ctx => {
    // 青铜甲壳下悬着一枚朱红的钟舌。
    const ink = '#2b2032'
    mirrored(ctx, () => {
      for (let i = 0; i < 3; ++i) {
        const y = 24 + i * 10
        polygon(ctx, [18, y, 6, y + 1, 1, y + 11, 11, y + 8, 20, y + 13], ink)
        polygon(ctx, [13, y + 3, 7, y + 4, 5, y + 8, 14, y + 6], '#56d7b3')
      }
    })
    circle(ctx, 32, 10, 9, ink)
    circle(ctx, 32, 10, 6.3, '#ffe07d')
    circle(ctx, 32, 10, 3, ink)
    circle(ctx, 32, 53, 9, ink)
    circle(ctx, 32, 53, 6, '#f05447')
    circle(ctx, 30, 55, 2.3, '#ffdf72')
    polygon(ctx, [5, 46, 11, 37, 14, 20, 22, 11, 42, 11, 50, 20, 53, 37, 59, 46, 55, 52, 9, 52], ink)
    mirrored(ctx, () => {
      polygon(ctx, [14, 38, 17, 21, 23, 14, 32, 14, 32, 44, 13, 44], '#ad5229')
      polygon(ctx, [14, 38, 17, 21, 23, 14, 29, 14, 20, 35], '#ffc455')
      polygon(ctx, [16, 24, 23, 14, 26, 14, 19, 24], '#fff6b1')
      polygon(ctx, [11, 47, 14, 42, 32, 42, 32, 49, 11, 49], '#f6a33f')
      line(ctx, [14, 43, 31, 43], '#fff4a3', 2)
      polygon(ctx, [14, 25, 32, 30, 32, 40, 15, 37], ink)
      polygon(ctx, [18, 29, 28, 32, 28, 36, 20, 34], '#78ffe6')
    })
    polygon(ctx, [26, 20, 32, 12, 38, 20, 32, 29], ink)
    polygon(ctx, [29, 20, 32, 16, 35, 20, 32, 25], '#7fffe3')
  },
  astrarch: (ctx, fold) => {
    // 六片星羽、珐琅面罩与悬浮星核，周围星盘由战场特效独立旋转。
    const ink = '#19122e', gold = '#fcb863', pearl = '#fff5cb'
    circle(ctx, 32, 28, 21, gold)
    circle(ctx, 32, 28, 19.5, ink)
    circle(ctx, 32, 28, 17, '#332469')
    mirrored(ctx, () => {
      ctx.save()
      ctx.translate(24, 34)
      ctx.scale(.77 - fold * .1, 1)
      ctx.rotate(-fold * .37)
      for (let i = 0; i < 3; i++) {
        ctx.save()
        ctx.rotate(-i * .63)
        polygon(ctx, [4, 1, -10, -1, -21, -12, -19, -28 + i * 6, -13, -19 + i * 6, 1, -12], ink)
        polygon(ctx, [2, -2, -10, -4, -19, -13, -18, -23 + i * 6, -13, -16 + i * 6, 0, -10], '#6756ca')
        polygon(ctx, [2, -2, -11, -6, -18, -23 + i * 6, -13, -16 + i * 6], '#44c4f8')
        line(ctx, [-18, -21 + i * 6, -14, -14 + i * 6, -7, -10 + i * 4], '#d9fcff', 1.3)
        ctx.restore()
      }
      ctx.restore()
      polygon(ctx, [32, 26, 18, 35, 8, 59, 20, 54, 24, 60, 32, 52], ink)
      polygon(ctx, [29, 41, 21, 38, 13, 55, 22, 50, 24, 55], '#5846a8')
      polygon(ctx, [25, 41, 21, 38, 13, 55], '#40b6f6')
      polygon(ctx, [25, 31, 8, 28, 13, 38, 23, 42, 29, 35], ink)
      line(ctx, [10, 30, 22, 34, 25, 39], gold, 1.7)
      polygon(ctx, [13, 33, 21, 36, 22, 39, 15, 37], '#78ebff')
      polygon(ctx, [28, 23, 15, 15, 13, 3, 19, 9, 30, 12], ink)
      polygon(ctx, [25, 20, 17, 14, 15, 7, 20, 11, 28, 13], gold)
      polygon(ctx, [25, 20, 17, 14, 15, 7], pearl)
    })
    polygon(ctx, [17, 22, 32, 10, 47, 22, 43, 33, 32, 43, 21, 33], ink)
    mirrored(ctx, () => {
      polygon(ctx, [19, 22, 32, 13, 32, 31, 26, 27], gold)
      polygon(ctx, [19, 22, 32, 13, 25, 23], pearl)
      polygon(ctx, [21, 24, 24, 32, 32, 40, 31, 36, 25, 30], gold)
      polygon(ctx, [24, 26, 30, 29, 30, 32, 26, 31], '#82faff')
    })
    polygon(ctx, [24, 14, 32, 0, 40, 14, 32, 26], ink)
    polygon(ctx, [26, 14, 32, 3, 38, 14, 32, 23], gold)
    polygon(ctx, [28, 14, 32, 6, 36, 14, 32, 20], '#3384ec')
    polygon(ctx, [28, 14, 32, 6, 32, 18], '#e6ffff')
    polygon(ctx, [23, 47, 32, 37, 41, 47, 32, 63], ink)
    polygon(ctx, [25, 47, 32, 39, 39, 47, 32, 59], gold)
    polygon(ctx, [27, 47, 32, 41, 37, 47, 32, 55], '#de4591')
    polygon(ctx, [27, 47, 32, 41, 32, 50], '#ffecd3')
  },
  dragon: drawDragon,
}

export function monsterTextureKey(type: MonsterType): string {
  return `monster-${type}`
}

export function renderMonster(type: MonsterType, size = MONSTER_TEXTURE_SIZE): HTMLCanvasElement {
  const canvas = document.createElement('canvas')
  const frames = hasWings(type) ? WING_FRAMES : 1
  canvas.width = size * frames
  canvas.height = size
  const ctx = canvas.getContext('2d')!
  // 魔龙的扫描线只有一像素高，先按原图生成再缩放，避免非整数尺寸出现透底细缝。
  if (type === 'dragon' && size !== MONSTER_TEXTURE_SIZE) {
    ctx.imageSmoothingEnabled = size < MONSTER_TEXTURE_SIZE
    ctx.drawImage(renderMonster(type), 0, 0, canvas.width, canvas.height)
    return canvas
  }
  ctx.scale(size / 64, size / 64)
  for (let i = 0; i < frames; i++) {
    ctx.save()
    ctx.translate(i * 64, 0)
    ctx.beginPath()
    ctx.rect(0, 0, 64, 64)
    ctx.clip()
    DRAW[type](ctx, i / (WING_FRAMES - 1))
    ctx.restore()
  }
  // 保留透明轮廓，统一顶部暖光和底部冷色投影。
  const light = ctx.createLinearGradient(0, 0, 0, 64)
  light.addColorStop(0, 'rgba(255, 234, 189, .2)')
  light.addColorStop(.4, 'rgba(255, 245, 203, 0)')
  light.addColorStop(.62, 'rgba(37, 18, 73, 0)')
  light.addColorStop(1, 'rgba(24, 10, 60, .35)')
  ctx.globalCompositeOperation = 'source-atop'
  ctx.fillStyle = light
  ctx.fillRect(0, 0, 64 * frames, 64)
  return canvas
}

/** 星蚀领主，暗日与金色日冕环绕悬浮面具。 */
export function renderFaust() {
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = 96
  const ctx = canvas.getContext('2d')!
  ctx.scale(1.5,1.5)
  const gold = '#ffcb61', fire = '#ff594d', purple = '#7748a9', ink = '#17132e'
  ctx.shadowColor = fire
  ctx.shadowBlur = 8
  circle(ctx,32,26,21,gold)
  ctx.shadowBlur = 0
  circle(ctx,32,26,19,ink)
  for(let i=0;i<12;i++) {
    ctx.save()
    ctx.translate(32,26)
    ctx.rotate(i*Math.PI/6)
    polygon(ctx,[-2,-20,0,-26,2,-20],i%2 ? fire : gold)
    ctx.restore()
  }
  polygon(ctx,[19,29,45,29,58,60,41,53,32,64,23,53,6,60],ink)
  for (const side of [-1,1]) {
    ctx.save()
    ctx.translate(32,0)
    ctx.scale(side,1)
    polygon(ctx,[4,38,11,32,21,55,10,48,5,58],purple)
    polygon(ctx,[5,31,29,27,21,42,8,40],ink)
    line(ctx,[6,32,27,29,21,36],gold,2)
    polygon(ctx,[8,27,21,8,17,23,11,30],gold)
    circle(ctx,23,45,4,fire)
    circle(ctx,23,45,2,'#fff1af')
    ctx.restore()
  }
  polygon(ctx,[19,22,32,14,45,22,41,34,32,41,23,34],'#ffeba7')
  polygon(ctx,[21,24,32,28,43,24,39,30,32,35,25,30],ink)
  line(ctx,[26,27,31,29,37,27],fire,2)
  polygon(ctx,[27,18,32,6,37,18,32,24],gold)
  polygon(ctx,[30,16,32,11,34,16,32,20],fire)
  polygon(ctx,[27,46,32,40,37,46,32,56],gold)
  polygon(ctx,[30,46,32,43,34,46,32,51],fire)
  return canvas
}

export const MONSTER_TYPES = Object.keys(DRAW) as MonsterType[]
