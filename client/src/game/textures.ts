import Phaser from 'phaser'
import { Tile, type Region } from '../../../shared/map'
import type { WorldConfig } from '../../../shared/protocol'
import { BULLET_RADIUS, PLAYER_RADIUS } from '../../../shared/rules'
import { HERO_FRAMES, heroKey, heroSheet } from './heroes'
import { isSwordHero } from './animeHeroes'
import { MONSTER_TYPES, WING_FRAMES, hasWings, monsterTextureKey, renderFaust, renderMonster } from './monsters'
import { ROLES } from './roles'

/** 地块的一套配色：底色和撒在上面的小色点 */
interface TilePalette {
  grass: number
  grassSpeckle: number[]
  dirt: number
  dirtSpeckle: number[]
  sand: number
  sandSpeckle: number[]
  /** 水面和水波（火山关卡是熔岩） */
  water: number
  ripple: number
  trunk: number
  leaves: number
  /** 树冠上的高光（冰原关卡是积雪） */
  leavesLight: number
  rock: number
  rockLight: number
}

// 新远征区域使用独立图集，进入对应地图时才创建。
type TileTheme = Exclude<NonNullable<WorldConfig['theme']>, Region> | 'forest'

/** 各关卡主题的配色：默认森林、火山（焦土和熔岩）、冰原（雪地和冰湖） */
const PALETTES: Record<TileTheme, TilePalette> = {
  forest: {
    grass: 0x61a974,
    grassSpeckle: [0x529967, 0x88c875, 0x5ba06c],
    dirt: 0xc9905f,
    dirtSpeckle: [0xaf7856, 0xe2ae74, 0xbd8354],
    sand: 0xf0cf87,
    sandSpeckle: [0xe4b474, 0xffdf99],
    water: 0x328cb9,
    ripple: 0x8be7e6,
    trunk: 0x654449,
    leaves: 0x166456,
    leavesLight: 0x48aa6b,
    rock: 0x596481,
    rockLight: 0xa2bace,
  },
  volcano: {
    grass: 0x4a403a,
    grassSpeckle: [0x3d3430, 0x5a4c44, 0x2f2826],
    dirt: 0x3a2e2a,
    dirtSpeckle: [0x2c2220, 0x4a3a34, 0x6a3a22],
    sand: 0x7a4a2c,
    sandSpeckle: [0x8f5a34, 0x5e3820, 0xa8642c],
    water: 0xe2571e,
    ripple: 0xffc04a,
    trunk: 0x2a1e18,
    leaves: 0x3a2f2a,
    leavesLight: 0x5a3a2a,
    rock: 0x55504c,
    rockLight: 0x77706a,
  },
  frost: {
    grass: 0xdfe9ef,
    grassSpeckle: [0xc9d8e2, 0xf4f9fc, 0xd2e0ea],
    dirt: 0xa9b8c4,
    dirtSpeckle: [0x95a6b4, 0xc0ccd6],
    sand: 0xc6dbe8,
    sandSpeckle: [0xb5ccdb, 0xe0edf5],
    water: 0x4f8fc0,
    ripple: 0xbfe6ff,
    trunk: 0x5b3b22,
    leaves: 0x2f5a4a,
    leavesLight: 0xe8f2f8,
    rock: 0x8c96a0,
    rockLight: 0xd8e4ec,
  },
  toxic: {
    grass: 0x46593a,
    grassSpeckle: [0x3a4d2f, 0x5a6e3e, 0x6a7a2e],
    dirt: 0x4a4430,
    dirtSpeckle: [0x3c3626, 0x5a5238],
    sand: 0x6e6a3a,
    sandSpeckle: [0x7e7a42, 0x5e5a32],
    water: 0x5c8a2a,
    ripple: 0xb8ff6a,
    trunk: 0x3a2e22,
    leaves: 0x2e4426,
    leavesLight: 0x4e6a2a,
    rock: 0x5e5e52,
    rockLight: 0x7e7e6a,
  },
  blood: {
    grass: 0x4a2a2e,
    grassSpeckle: [0x3e2226, 0x5a3238, 0x6a2a2a],
    dirt: 0x3a2224,
    dirtSpeckle: [0x2e1a1c, 0x4a2a2c],
    sand: 0x5e3a34,
    sandSpeckle: [0x6e4440, 0x4e302c],
    water: 0x7a1a22,
    ripple: 0xd04a4a,
    trunk: 0x2a1a18,
    leaves: 0x3a1e22,
    leavesLight: 0x5e2a2e,
    rock: 0x4e4448,
    rockLight: 0x6e6064,
  },
  desert: {
    grass: 0xd8b878,
    grassSpeckle: [0xc9a866, 0xe6c88a, 0xbf9c5a],
    dirt: 0xb08a52,
    dirtSpeckle: [0x9c7844, 0xc49c62],
    sand: 0xe8d29a,
    sandSpeckle: [0xd8c288, 0xf4e2b0],
    water: 0x3a9ab0,
    ripple: 0x8ad8e8,
    trunk: 0x6a4a2a,
    leaves: 0x5a7a3a,
    leavesLight: 0x7a9a4a,
    rock: 0x9a7a5a,
    rockLight: 0xbfa07a,
  },
}

/** 地块种类数（Tile 的取值个数） */
const TILE_KINDS = 7

/** 每种地块绘制的变体数量，地图上随机混用以减少重复感 */
export const TILE_VARIANTS = 8
export const PLAYER_SIZE = PLAYER_RADIUS * 2

/** 地块在 tileset 中的帧索引 */
export function tileFrame(tile: Tile, variant: number): number {
  return tile * TILE_VARIANTS + variant
}

/** 关卡主题对应的 tileset 纹理 */
export function tilesetKey(theme: WorldConfig['theme']): string {
  return `tiles-${theme ?? 'forest'}`
}

/** 用 Graphics 生成色块纹理，代替美术素材 */
export function createTextures(scene: Phaser.Scene, tileSize: number) {
  if (scene.textures.exists(tilesetKey(undefined))) return

  const g = scene.make.graphics({}, false)

  // tileset：每种地块 TILE_VARIANTS 帧，横向排列；每个主题一张
  for (const [theme, palette] of Object.entries(PALETTES)) {
    const rng = new Phaser.Math.RandomDataGenerator(['tiles'])
    for (let t = 0; t < TILE_KINDS; t++) {
      for (let v = 0; v < TILE_VARIANTS; v++) {
        drawTile(g, rng, palette, t as Tile, tileFrame(t as Tile, v) * tileSize, tileSize)
      }
    }
    g.generateTexture(`tiles-${theme}`, tileSize * TILE_KINDS * TILE_VARIANTS, tileSize)
    g.clear()
  }

  // 玩家碰撞体：与碰撞半径同大的圆，本身不显示，角色外观由英雄精灵负责
  const r = PLAYER_SIZE / 2
  g.fillStyle(0xffffff).fillCircle(r, r, r)
  g.generateTexture('player', PLAYER_SIZE, PLAYER_SIZE)
  g.clear()

  // 子弹：白色光晕 + 白色弹芯，用 tint 染成射击者的队伍颜色
  const glow = BULLET_RADIUS * 2
  g.fillStyle(0xffffff, 0.4).fillCircle(glow, glow, glow)
  g.fillStyle(0xffffff).fillCircle(glow, glow, BULLET_RADIUS)
  g.generateTexture('bullet', glow * 2, glow * 2)
  g.clear()

  // 金羽箭朝右绘制，运行时按速度向量旋转
  g.fillStyle(0x392037).fillRect(3, 4, 19, 4).fillTriangle(17, 0, 28, 6, 17, 12)
  g.fillStyle(0xff9b28).fillTriangle(0, 1, 10, 5, 4, 6).fillTriangle(0, 11, 10, 7, 4, 6)
  g.fillStyle(0xfff6ae).fillRect(4, 5, 18, 2).fillTriangle(18, 2, 26, 6, 18, 10)
  g.fillStyle(0xffffff).fillRect(18, 4, 5, 2)
  g.generateTexture('arrow', 28, 12)
  g.clear()

  // 法球：大一圈的柔和光晕 + 亮核，用 tint 染色
  const orb = BULLET_RADIUS * 4
  g.fillStyle(0xffffff, 0.18).fillCircle(orb, orb, orb)
  g.fillStyle(0xffffff, 0.45).fillCircle(orb, orb, orb * 0.62)
  g.fillStyle(0xffffff).fillCircle(orb, orb, BULLET_RADIUS * 1.4)
  g.generateTexture('orb', orb * 2, orb * 2)
  g.clear()

  // 爱心（闯关模式的掉落物）：白色描边的红心
  const heart = (scale: number, color: number) => {
    g.fillStyle(color)
    g.fillCircle(12 - 4.5 * scale, 10, 5 * scale)
    g.fillCircle(12 + 4.5 * scale, 10, 5 * scale)
    g.fillTriangle(12 - 9.6 * scale, 11.5, 12 + 9.6 * scale, 11.5, 12, 11 + 10 * scale)
  }
  heart(1.18, 0xffffff)
  heart(1, 0xf0506a)
  g.fillStyle(0xffffff, 0.7).fillCircle(8.5, 8.5, 1.8)
  g.generateTexture('heart', 24, 24)
  g.clear()

  // 守护水晶：竖长的六边形宝石，左半边亮、右半边暗，中间一道高光
  g.fillStyle(0x2f86c8).fillPoints(points([24, 2, 44, 20, 36, 66, 12, 66, 4, 20]), true)
  g.fillStyle(0x7fd8ff).fillPoints(points([24, 2, 24, 66, 12, 66, 4, 20]), true)
  g.fillStyle(0xc8f1ff).fillPoints(points([24, 2, 30, 20, 24, 60, 18, 20]), true)
  g.lineStyle(2, 0xe8fbff, 0.9).strokePoints(points([24, 2, 44, 20, 36, 66, 12, 66, 4, 20]), true)
  g.generateTexture('crystal', 48, 68)
  g.clear()

  // 金币（寻宝关卡）：金色圆片 + 深色描边 + 高光
  g.fillStyle(0x9a6a1a).fillCircle(10, 10, 9.5)
  g.fillStyle(0xf2c14e).fillCircle(10, 10, 8)
  g.lineStyle(1.5, 0xc9952a).strokeCircle(10, 10, 5)
  g.fillStyle(0xfff0b0, 0.9).fillCircle(7, 7, 2)
  g.generateTexture('coin', 20, 20)
  g.clear()

  // 炸药桶：红色桶身、两道深色箍、顶上的黄色危险标志
  g.fillStyle(0x000000, 0.25).fillEllipse(14, 30, 24, 6)
  g.fillStyle(0xb5462e).fillRoundedRect(3, 4, 22, 25, 5)
  g.fillStyle(0x5a2a1a).fillRect(3, 9, 22, 3).fillRect(3, 21, 22, 3)
  g.fillStyle(0xd8634a).fillEllipse(14, 5, 22, 6)
  g.fillStyle(0xf2c14e).fillTriangle(14, 13, 9, 20, 19, 20)
  g.fillStyle(0x2a1a10).fillRect(13.2, 15, 1.6, 3)
  g.generateTexture('barrel', 28, 32)
  g.clear()

  // 地雷：深灰圆盘 + 中间的红灯
  g.fillStyle(0x1e1e1e).fillCircle(11, 11, 10)
  g.fillStyle(0x4a4a4a).fillCircle(11, 11, 8)
  g.fillStyle(0xff4a3a).fillCircle(11, 11, 3)
  g.generateTexture('mine', 22, 22)
  g.clear()

  // 朝向指示：指向右侧的小三角，旋转后表示射击方向
  g.fillStyle(0xffffff, 0.9).fillTriangle(0, 0, 8, 5, 0, 10)
  g.generateTexture('aim', 8, 10)
  g.destroy()

  for (const { id } of ROLES) {
    const key = heroKey(id)
    const hd = isSwordHero(id)
    const sheet = hd ? scene.textures.get(key)
      : scene.textures.addCanvas(key, heroSheet(id))!
    sheet.setFilter(hd ? Phaser.Textures.FilterMode.LINEAR : Phaser.Textures.FilterMode.NEAREST)
    const size = sheet.getSourceImage().height
    for (let i = 0; i < HERO_FRAMES; i++) sheet.add('pose' + i, 0, i * size, 0, size, size)
  }
  scene.textures.addCanvas('faust', renderFaust())
  for (const type of MONSTER_TYPES) {
    const canvas = renderMonster(type)
    const sheet = scene.textures.addCanvas(monsterTextureKey(type), canvas)!
    if (hasWings(type)) {
      const s = canvas.height
      for (let i = 0; i < WING_FRAMES; i++) sheet.add('wing' + i, 0, i * s, 0, s, s)
    }
  }
}

/** 迷雾关卡里每个队友身边能看清的半径（像素） */
export const FOG_LIGHT_RADIUS = 200

/** [x1, y1, x2, y2, …] 转成 Graphics.fillPoints 用的点列表 */
function points(coords: number[]): Phaser.Types.Math.Vector2Like[] {
  const list: Phaser.Types.Math.Vector2Like[] = []
  for (let i = 0; i < coords.length; i += 2) list.push({ x: coords[i], y: coords[i + 1] })
  return list
}

function drawTile(
  g: Phaser.GameObjects.Graphics,
  rng: Phaser.Math.RandomDataGenerator,
  pal: TilePalette,
  tile: Tile,
  x: number,
  s: number,
) {
  const fill = (color: number) => g.fillStyle(color).fillRect(x, 0, s, s)
  const variant = Math.round(x / s) % TILE_VARIANTS
  // 手绘像素图案使用 16×16 坐标，按连续色段绘制，减少贴图生成时的命令数。
  const sprite = (rows: string[], colors: number[]) => {
    rows.forEach((row, y) => {
      for (let i = 0; i < row.length;) {
        let end = i + 1
        while (row[end] === row[i]) end++
        if (row[i] !== '.') g.fillStyle(colors[Number(row[i])]).fillRect(x + i*2, y*2, (end-i)*2, 2)
        i = end
      }
    })
  }
  // 在地块内随机撒小色点，模拟草叶、沙粒、石子
  const speckle = (colors: number[], count: number, w: number, h: number) => {
    for (let i = 0; i < count; i++) {
      g.fillStyle(rng.pick(colors)).fillRect(x + rng.between(1, s - w - 1), rng.between(1, s - h - 1), w, h)
    }
  }
  const grass = () => {
    fill(pal.grass)
    speckle(pal.grassSpeckle, 4, 3, 2)
    const u = x + rng.between(4, s-12), v = rng.between(6, s-6)
    if (variant < 5) {
      g.fillStyle(pal.grassSpeckle[0]).fillRect(u, v, 6, 2).fillRect(u-2,v-2,2,2).fillRect(u+6,v-2,2,2)
      g.fillStyle(pal.grassSpeckle[1]).fillRect(u+2, v-4, 2, 4)
    }
    if (variant === 1 && pal === PALETTES.forest) {
      g.fillStyle(0xfff4bd).fillRect(u,v-4,6,2).fillRect(u+2,v-6,2,6)
      g.fillStyle(0xffad4d).fillRect(u+2,v-4,2,2)
    }
  }
  const shadow = () => g.fillStyle(0x000000, 0.22).fillEllipse(x + s / 2 + 2, s * 0.8, s * 0.72, s * 0.24)

  switch (tile) {
    case Tile.Grass:
      grass()
      break
    case Tile.Dirt:
      fill(pal.dirt)
      speckle(pal.dirtSpeckle, 5, 3, 2)
      break
    case Tile.Sand:
      fill(pal.sand)
      speckle(pal.sandSpeckle, 9, 2, 2)
      break
    case Tile.Bridge:
      fill(0x523344)
      for (let i = 0; i < 4; i++) {
        const u = x + i*8
        g.fillStyle((i + variant)%3 ? 0xc37347 : 0xb36345).fillRect(u, 0, 7, s)
        g.fillStyle(0xf7b866).fillRect(u, 0, 2, s)
        g.fillStyle(0x844337).fillRect(u+4, 5+(i+variant)%5, 1, 8)
        g.fillStyle(0x623744).fillRect(u+3, 3, 2, 2).fillRect(u+3, s-5, 2, 2)
      }
      break
    case Tile.Water:
      fill(pal.water)
      g.lineStyle(2, pal.ripple, 0.5)
      for (let i = 0; i < 2; i++) {
        const wx = x + rng.between(3, s - 14)
        const wy = rng.between(6, s - 6)
        g.lineBetween(wx, wy, wx + rng.between(6, 10), wy)
      }
      break
    case Tile.Tree:
      grass()
      shadow()
      sprite([
        '.......00.......',
        '......0330......',
        '......0320......',
        '.....033220.....',
        '....03332210....',
        '.....022110.....',
        '....03322210....',
        '...0332222110...',
        '..032221211110..',
        '....02211100....',
        '...0322222110...',
        '..032221221110..',
        '.02221111111110.',
        '..000110110000..',
        '......0440......',
        '......0000......',
      ], [0x183944, pal.leaves, variant % 2 ? pal.leavesLight : pal.leaves,
          pal === PALETTES.forest ? 0x91d774 : pal.leavesLight, pal.trunk])
      break
    case Tile.Rock:
      grass()
      shadow()
      sprite([
        '', '', '',
        '......00000.....',
        '....00333330....',
        '...0333322220...',
        '..033322222210..',
        '..032222211110..',
        '.03222211111110.',
        '.02222111111110.',
        '.01111111100110.',
        '..011100002200..',
        '...0000..01110..',
        '..........000...',
      ], [0x303756, pal.rock, pal.rockLight, 0xd8e3df])
      break
  }
}
