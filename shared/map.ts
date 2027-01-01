/**
 * 地图生成：客户端用来渲染；C++ 服务端在 server/src/game/map.cpp 有逐行对应的移植，用来判断子弹是否被障碍物挡住。
 * 使用自带的伪随机数生成器，并且只用 sqrt 这类两种语言结果完全一致的运算，保证同一个种子在两端生成相同的地图。
 * 修改生成逻辑时必须同步修改 C++ 版本。
 */

/** 地块类型 */
export const Tile = {
  Grass: 0,
  Dirt: 1,
  Sand: 2,
  Water: 3,
  Tree: 4,
  Rock: 5,
  Bridge: 6,
} as const
export type Tile = (typeof Tile)[keyof typeof Tile]

export type TileMap = Tile[][]

/** 玩家无法穿过的地块 */
export const BLOCKING_TILES: readonly Tile[] = [Tile.Water, Tile.Tree, Tile.Rock]
/** 会挡住子弹的地块（子弹可以飞越水面） */
export const BULLET_BLOCKING_TILES: readonly Tile[] = [Tile.Tree, Tile.Rock]

/** 像素坐标所在的地块，超出地图返回 null */
export function tileAt(map: TileMap, x: number, y: number, tileSize: number): Tile | null {
  const tx = Math.floor(x / tileSize)
  const ty = Math.floor(y / tileSize)
  return map[ty]?.[tx] ?? null
}

/** 子弹在该位置是否会被挡住（含飞出地图） */
export function blocksBullet(map: TileMap, x: number, y: number, tileSize: number): boolean {
  const tile = tileAt(map, x, y, tileSize)
  return tile === null || BULLET_BLOCKING_TILES.includes(tile)
}

export function isWalkable(tile: Tile | null): boolean {
  return tile !== null && !BLOCKING_TILES.includes(tile)
}

/**
 * 以字符串为种子的伪随机数生成器（mulberry32）。
 *
 * 为什么不用 Math.random：两端必须生成同一张地图，需要"同一个种子 → 同一串随机数"，而且 C++ 要能逐位复现。
 * JS 的数字是 64 位浮点数，这里用一组写法把它当作 32 位整数来算，和 C++ 的 uint32_t 一一对应：
 * - Math.imul(a, b)：32 位整数乘法，结果对 2^32 取模（C++ 里 uint32_t 相乘自动溢出取模）；
 * - x >>> n：无符号右移；x >>> 0：把结果解释成 0 ~ 2^32-1 的无符号数；
 * - x | 0：截成 32 位（加法之后用来模拟溢出）。
 * 种子哈希按 charCodeAt（UTF-16 编码单元）计算，C++ 按 UTF-8 字节计算，只有 ASCII 种子两边结果相同。
 */
function createRng(seed: string) {
  // 把种子字符串哈希成一个 32 位初始状态：逐个字符混入，再循环左移 13 位打散
  let h = 1779033703 ^ seed.length
  for (let i = 0; i < seed.length; i++) {
    h = Math.imul(h ^ seed.charCodeAt(i), 3432918353)
    h = (h << 13) | (h >>> 19)
  }
  let state = h >>> 0
  // 每次调用：状态加一个固定的奇数，再经过几轮乘法和异或移位把位打乱，最后除以 2^32 得到 [0, 1) 的小数
  const frac = () => {
    state = (state + 0x6d2b79f5) | 0
    let t = Math.imul(state ^ (state >>> 15), 1 | state)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
  return {
    frac,
    /** [min, max] 内的整数 */
    between: (min: number, max: number) => min + Math.floor(frac() * (max - min + 1)),
    realInRange: (min: number, max: number) => min + frac() * (max - min),
  }
}

// 手绘地图只存左半边，两张上下对称的地图只需存左上角。
// . 草地  : 土路  , 沙地  ~ 水面  T 树  ^ 岩石  = 木桥
// 两翼绕过长池，横向木桥连接中央空地。
const LANTERN = [
  'TTTTTTTTTTTTTTTTT',
  'TTTTT...TTT...T..',
  'TTT....::::......',
  'TT..::::::::..^..',
  'T..::::...:::..,,',
  'T..::..TT..::.,~~',
  'TT.::.^T^..::.,~~',
  'T..::..,,,..::.,,',
  'T..::.,~~~,..::..',
  'T.::.,~~~~~,..:::',
  'T.::..,~~~~,..:::',
  'T.::.T.,~~,.^...:',
  'T.::...,~~,....,,',
  'T.:::::====:::,::',
  'T..::::====:::,::',
]

// 北面两座灯塔之间有桥，沿两侧小径可绕向南塔。
const BEACONS = [
  'TTTTTTTTTTTTTTTTTTT',
  'TTTTT...T..T....T..',
  'TTT...^......T....,',
  'TT.......T...T..,,~',
  'T......,,,....^,~~~',
  'T..T..,:::,....,~~~',
  'T....,:::::,....,~~',
  'T...^,:::::,::::===',
  'TT...,::::::::::===',
  'T....,:::::,::::===',
  'T..T.,,:::::,..,~~~',
  'T.....,::::::,.,~~~',
  'T......,::,:::..,~~',
  'TT.^..,,::,,:::..,,',
  'T....,~,::.^,:::...',
  'T...,~~,::...::::..',
  'T..,~~~,::..T.:::::',
  'T..,~~~,::.....::::',
  'T...,~~,::..T..::::',
  'TT...,~,::...^..:::',
  'T.....,,:::..T...::',
  'T.......:::::....::',
  'T..^..T...:::::..::',
  'T.....T......::::,:',
  'TT...,,,..T...:,:::',
  'T...,~~~,..T..,::::',
  'T..,~~~~,...^.,::::',
  'T..,~~~,......,::::',
  'T...,~,...T....,:::',
  'T....,...^.....,:::',
  'T......T....T....,,',
  'TT..T........T.....',
  'TTT...T..T......TT.',
  'TTTTTTTTTTTTTTTTTTT',
]

// 弧形血池隔开四个扇区，留出十字主路和外环。
const BLOODMOON = [
  'TTTTTTTTTTTTTTTTTTTT',
  'TTTTTTTTTTTTTTT...::',
  'TTTTTTTTT.........::',
  'TTTTTTT.....,,..,,::',
  'TTTTT...,,..,,,,..::',
  'TTTT...,,..^......::',
  'TTTT..,,...^^.TT..::',
  'TTT..,,.......T...::',
  'TTT.,,...:........::',
  'TT..,...:::...,,..::',
  'TT.......:..,,~~,.::',
  'TT...^^....,~~~~,.::',
  'TT.,,.^...,~~~,..:::',
  'TT.,,.....,~~,...:::',
  'TT..,.TT.,~~,..,::::',
  'T...,.T..,~~..,:::::',
  'T..,......,,..:::,,,',
  'T..,........::::,:::',
  'T:::::::::::::::,:::',
  'T:::::::::::::::,:::',
]

function layoutFor(seed: string) {
  if (seed === 'campaign-lantern') return { rows: LANTERN, mirrorY: true }
  if (seed === 'campaign-beacons') return { rows: BEACONS, mirrorY: false }
  if (seed === 'campaign-bloodmoon') return { rows: BLOODMOON, mirrorY: true }
  return undefined
}

const terrainTiles: Record<string, Tile> = {
  '.': Tile.Grass, ':': Tile.Dirt, ',': Tile.Sand, '~': Tile.Water, T: Tile.Tree, '^': Tile.Rock, '=': Tile.Bridge,
}

export const REGIONS = ['reef', 'ruins', 'bloom', 'forge', 'astral'] as const
export type Region = (typeof REGIONS)[number]

// 远征地图用 campaign-区域-序号 作种子。保留 11 格见方的出生区及三格宽的十字主路，
// 确保任务点和桥面可达。所有地形只用整数运算，与 map.cpp 保持逐格一致。
function regionMap(width: number, height: number, region: Region, n: number): TileMap {
  const cx = Math.floor(width / 2), cy = Math.floor(height / 2)
  const terrain = (x: number, y: number): Tile => {
    const dx = x - cx, dy = y - cy
    const a = Math.abs(dx), b = Math.abs(dy)
    const r2 = a * a + b * b
    const axis = a <= 1 || b <= 1
    const outer = (cx - a) + (cy - b)
    if (x === 0 || y === 0 || x === width - 1 || y === height - 1 || outer < (region === 'reef' ? 4 : 6)) {
      if (region === 'reef' || region === 'astral' || region === 'forge') return Tile.Water
      return region === 'ruins' ? Tile.Rock : Tile.Tree
    }
    if (a <= 5 && b <= 5) return r2 <= 16 || axis ? Tile.Dirt : Tile.Grass

    // 潮沟：南北向和东西向交替，弯道由三条木栈桥连接。
    if (region === 'reef') {
      const u = n % 2 ? a : b, v = n % 2 ? b : a
      const bend = Math.floor(Math.abs((v + 3 * n) % 16 - 8) / 2)
      const bank = Math.abs(u - 7 - bend)
      const crossing = Math.abs(v - 7 - n) <= 1
      if (bank <= 1) return axis || crossing ? Tile.Bridge : Tile.Water
      if (axis || (crossing && u < 15)) return Tile.Dirt
      if (bank === 2 || outer <= 8) return Tile.Sand
      if (u === 3 && v === 5 + n) return Tile.Rock
      if (u === 14 && (v === 4 || v === 13)) return Tile.Tree
    }

    // 遗都：错落的菱形绿洲、阶梯和两道石柱廊。
    if (region === 'ruins') {
      const shift = dx * dy > 0 ? n - 2 : 2 - n
      const pool = Math.abs(a - 9 - shift) + Math.abs(b - 9 + shift)
      const span = n === 3 ? a - 9 - shift : b - 9 + shift
      if (pool <= 3) return n >= 3 && Math.abs(span) <= 1 ? Tile.Bridge : Tile.Water
      if (pool === 4) return Tile.Sand
      if (pool === 5 || Math.abs(a - b) <= 1) return Tile.Dirt
      if ((a === 3 && b % 5 === n) || (b === 3 && a % 5 === n)) return Tile.Tree
      if ((a === 14 && b === 7) || (a === 7 && b === 14)) return Tile.Rock
    }

    // 萤梦花庭：长短两瓣环抱中央花台，花间小路接向四方。
    if (region === 'bloom') {
      const u = (n === 2 || n === 4) ? b : a, v = (n === 2 || n === 4) ? a : b
      const lobe = (u - 10) * (u - 10) + 3 * (v - 5) * (v - 5)
      const bud = (v - 11) * (v - 11) + 2 * (u - 5) * (u - 5)
      if (lobe <= 16) return n >= 3 && Math.abs(u - 10) <= 1 ? Tile.Bridge : Tile.Water
      if (bud <= 5 + n) return Tile.Water
      if (lobe <= 24 || bud <= 13 + n) return Tile.Sand
      if (Math.abs(a - b) <= 1 || (r2 > 205 && r2 < 246)) return Tile.Dirt
      if ((u === 13 && v === 10) || (v === 14 && u === 9)) return Tile.Tree
      if ((u === 6 && v === 2) || (u === 10 && v === 13)) return Tile.Rock
    }

    // 天工：悬空回廊的四道折角，转接栈道按序号改变位置和朝向。
    if (region === 'forge') {
      const u = n === 2 ? b : a, v = n === 2 ? a : b
      const elbow = Math.max(u, v), inner = Math.min(u, v)
      if (elbow >= 8 && elbow <= 10) {
        if (axis || Math.abs(u - 4 - n) <= 1 || (n === 3 && v === 5)) return Tile.Bridge
        return Tile.Water
      }
      if (elbow === 7 || elbow === 11) return Tile.Sand
      if (inner === 4 && (elbow === 6 || elbow === 14)) return Tile.Tree
      if (inner >= 12 && elbow === 13) return Tile.Rock
      if (inner === 6 || elbow === 13) return Tile.Dirt
    }

    // 群星穹顶：两道同心星轨，外环和内环在不同方向上开缺口。
    if (region === 'astral') {
      const diagonal = Math.abs(a - b) <= 1
      const inner = r2 >= 64 && r2 < 100
      if (inner || (r2 >= 196 && r2 < 256)) {
        if (axis || (diagonal && (n === 3 || inner === (n === 1)))) return Tile.Bridge
        return Tile.Water
      }
      if ((a === 4 && b === 11) || (a === 11 && b === 4)) return Tile.Tree
      if ((a === 6 && b === 3) || (b === 6 && a === 3)) return Tile.Rock
      if (diagonal || axis) return Tile.Dirt
      if (r2 > 120 && r2 < 145) return Tile.Sand
    }
    return axis ? Tile.Dirt : Tile.Grass
  }
  return Array.from({ length: height }, (_, y) => Array.from({ length: width }, (_, x) => terrain(x, y)))
}

/**
 * 程序化生成地图：草地为底，随机分布湖泊（带沙滩）、泥地、树木和岩石。
 * 地图中心保留一块空地作为出生点。
 */
function baseMap(width: number, height: number, seed: string): TileMap {
  const region = REGIONS.find(id => seed.slice(0, -1) === `campaign-${id}-` && /[1-4]$/.test(seed))
  if (region) return regionMap(width, height, region, Number(seed.slice(-1)))
  const layout = layoutFor(seed)
  if (layout && width === layout.rows[0].length * 2 && height === layout.rows.length * (layout.mirrorY ? 2 : 1)) {
    return Array.from({ length: height }, (_, y) => {
      const row = layout.rows[layout.mirrorY ? Math.min(y, height - y - 1) : y]
      return Array.from({ length: width }, (_, x) => terrainTiles[row[Math.min(x, width - x - 1)]])
    })
  }

  if (seed === 'dragon-caldera') {
    const radius = Math.floor(Math.min(width,height)/2) - 2
    const corner = Math.floor((radius+1)*3/8)
    return Array.from({ length: height }, (_, y) => Array.from({ length: width }, (_, x) => {
      const a = Math.abs(x - Math.floor(width/2)), b = Math.abs(y - Math.floor(height/2))
      const edge = Math.max(a, b, a + b - corner)
      if (edge > radius) return Math.max(a,b) === radius+1 && Math.min(a,b) === corner+1 ? Tile.Rock : Tile.Water
      if (edge === radius || (a*a + b*b >= 47 && a*a + b*b <= 55)) return Tile.Sand
      if (a === b || !a || !b || edge === radius-1 || a*a + b*b <= 9) return Tile.Dirt
      return Tile.Grass
    }))
  }

  if (seed === 'arena-tides' || seed === 'campaign-brook') {
    return Array.from({ length: height }, (_, y) => Array.from({ length: width }, (_, x): Tile => {
      const a = Math.abs(x - Math.floor(width / 2)), b = Math.abs(y - Math.floor(height / 2))
      if (x === 0 || y === 0 || x === width-1 || y === height-1) return Tile.Tree
      if (seed === 'arena-tides') {
        if (a + b >= 23) return Tile.Tree
        if (a >= 5 && a <= 7) return b <= 1 || (b >= 6 && b <= 8) ? Tile.Bridge : Tile.Water
        if ((a === 3 && b === 4) || (a === 10 && b === 2)) return Tile.Rock
        if ((a === 12 && b === 7) || (a === 2 && b === 9)) return Tile.Tree
        if (a*a + b*b <= 9 || b <= 1 || (b === 7 && a >= 3) || (a === 0 && b >= 3)) return Tile.Dirt
        if (a === 4 || a === 8) return Tile.Sand
        return Tile.Grass
      }
      // 两条曲流夹着花谷，北、中、南三条路线均可过河。
      const bend = Math.abs(y % 16 - 8)
      const shore = Math.abs(a - (6 + Math.floor(bend / 3)))
      if (shore <= 1) return b <= 1 || (b >= 9 && b <= 11) ? Tile.Bridge : Tile.Water
      if (b <= 1 || b === 10 || a*a + b*b < 13 || (a <= 1 && b < 11)) return Tile.Dirt
      if (shore === 2) return Tile.Sand
      if ((a === 3 && b === 6) || (a === 12 && b === 4) || (a === 14 && b === 12)) return Tile.Rock
      if ((a >= 14 && b >= 14) || (a === 4 && b === 13) || (a === 13 && b === 6) ||
          (a > 2 && (x * 13 + y * 7 + x*y) % 23 === 0)) return Tile.Tree
      return Tile.Grass
    }))
  }
  if (seed === 'arena-grove') {
    return Array.from({ length: height }, (_, y) => Array.from({ length: width }, (_, x): Tile => {
      const a = Math.abs(x - 15), b = Math.abs(y - 11)
      if (a >= 15 || b >= 11 || a + b >= 23) return Tile.Tree
      if ((a === 6 && b <= 1) || (a <= 1 && b === 5) || (a === 10 && b === 6)) return Tile.Rock
      if (a === 9 && b === 3) return Tile.Tree
      if (a >= 4 && a <= 6 && b >= 5 && b <= 7 && a + b <= 12) return Tile.Water
      if (a >= 3 && a <= 7 && b >= 4 && b <= 8 && a + b <= 13) return Tile.Sand
      if (a * a + b * b <= 12 || (a >= 7 && b <= 1) || (b >= 6 && a <= 1)) return Tile.Dirt
      return Tile.Grass
    }))
  }
  const rng = createRng(seed)
  const map: TileMap = Array.from({ length: height }, () => Array<Tile>(width).fill(Tile.Grass))

  const inBounds = (x: number, y: number) => x >= 0 && y >= 0 && x < width && y < height
  const cx = Math.floor(width / 2)
  const cy = Math.floor(height / 2)
  // 用 sqrt 而不是 Math.hypot：hypot 在 JS 与 C++ 中末位精度可能不同，会导致两端地图不一致
  const dist = (dx: number, dy: number) => Math.sqrt(dx * dx + dy * dy)
  const nearSpawn = (x: number, y: number, r: number) => dist(x - cx, y - cy) < r

  // 在 (ox, oy) 处绘制一个边缘带抖动的圆形区域
  const paintBlob = (ox: number, oy: number, radius: number, paint: (x: number, y: number, d: number) => void) => {
    const r = Math.ceil(radius) + 1
    for (let y = oy - r; y <= oy + r; y++) {
      for (let x = ox - r; x <= ox + r; x++) {
        if (!inBounds(x, y)) continue
        const d = dist(x - ox, y - oy) + rng.realInRange(-0.6, 0.6)
        paint(x, y, d)
      }
    }
  }

  // 泥地斑块
  for (let i = 0; i < 14; i++) {
    const ox = rng.between(0, width - 1)
    const oy = rng.between(0, height - 1)
    paintBlob(ox, oy, rng.realInRange(1.5, 3.5), (x, y, d) => {
      if (d < 2.5) map[y][x] = Tile.Dirt
    })
  }

  // 湖泊：外圈沙滩，内圈水
  for (let i = 0; i < 7; i++) {
    const radius = rng.realInRange(3, 6)
    const ox = rng.between(0, width - 1)
    const oy = rng.between(0, height - 1)
    if (nearSpawn(ox, oy, radius + 8)) continue
    paintBlob(ox, oy, radius + 1.5, (x, y, d) => {
      if (d < radius) map[y][x] = Tile.Water
      else if (d < radius + 1.5 && map[y][x] !== Tile.Water) map[y][x] = Tile.Sand
    })
  }

  // 树木与岩石零散分布在草地/泥地上。
  // 注意：随机数的"调用顺序"也是地图的一部分——这里逐格调用一次 rng，跳过的格子不调用，
  // C++ 版必须按完全相同的顺序调用，否则从这里开始两边的随机数就错开了
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (nearSpawn(x, y, 4)) continue
      const t = map[y][x]
      if (t !== Tile.Grass && t !== Tile.Dirt) continue
      const roll = rng.frac()
      if (t === Tile.Grass && roll < 0.07) map[y][x] = Tile.Tree
      else if (roll > 0.985) map[y][x] = Tile.Rock
    }
  }

  return map
}

// 当前 44 张不同种子和尺寸的地图中，按不可通行格数排序，第 22 名有 356 格，第 23 名有 352 格。
export function generateMap(width: number, height: number, seed: string): TileMap {
  const map = baseMap(width, height, seed)
  const blocked = map.flat().filter(tile => !isWalkable(tile)).length
  if (blocked < 356) return map

  // 四向对称地图只在左上角选点，再镜像到其余三个象限。保留最外圈和中轴。
  const mirror = map.every((row, y) => row.every((tile, x) =>
    tile === row[width - 1 - x] && tile === map[height - 1 - y][x]))
  const endX = mirror ? Math.floor(width / 2) : width - 1
  const endY = mirror ? Math.floor(height / 2) : height - 1
  let remaining = Math.round(blocked / (mirror ? 20 : 5))
  const rng = createRng(seed)
  // 逐层从可通行区域向外扩展，避免在湖心或密林中产生孤立空地。
  while (remaining > 0) {
    const edge: [number, number][] = []
    for (let y = 1; y < endY; y++) {
      for (let x = 1; x < endX; x++) {
        if (isWalkable(map[y][x])) continue
        if (isWalkable(map[y-1][x]) || isWalkable(map[y+1][x]) ||
            isWalkable(map[y][x-1]) || isWalkable(map[y][x+1])) edge.push([x, y])
      }
    }
    if (!edge.length) break
    for (let i = edge.length - 1; i >= 0 && remaining > 0; i--, remaining--) {
      const j = rng.between(0, i)
      const [x, y] = edge[j]
      edge[j] = edge[i]
      const tile = map[y][x] === Tile.Water ? Tile.Sand : Tile.Grass
      map[y][x] = tile
      if (mirror) {
        map[y][width-1-x] = map[height-1-y][x] = map[height-1-y][width-1-x] = tile
      }
    }
  }
  return map
}
