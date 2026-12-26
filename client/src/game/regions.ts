import Phaser from 'phaser'
import { REGIONS, Tile, type Region, type TileMap } from '../../../shared/map'

export function regionOf(theme?: string) {
  return REGIONS.find(id => id === theme)
}

// 水域也用来表现工厂下方的雷云和天穹之下的深空。所有可通行地面保持中等明度。
const colors = {
  reef:   { ground: '#60b591', road: '#dfac76', bank: '#f3d18e', deep: '#126487', rim: '#8ff8ec', metal: '#ffe4a2', ink: '#183558' },
  ruins:  { ground: '#cc8057', road: '#e6ac6a', bank: '#f2c682', deep: '#116573', rim: '#77f6d1', metal: '#ffe387', ink: '#502e46' },
  bloom:  { ground: '#416c69', road: '#777091', bank: '#61a49b', deep: '#283467', rim: '#92ffed', metal: '#ffd5ed', ink: '#261e48' },
  forge:  { ground: '#465271', road: '#7f6261', bank: '#b07451', deep: '#151e3f', rim: '#70eaff', metal: '#ffcd78', ink: '#14132e' },
  astral: { ground: '#44457d', road: '#685c91', bank: '#706fb6', deep: '#141238', rim: '#a19aff', metal: '#ffe1a6', ink: '#0e0c2b' },
}

type Ctx = CanvasRenderingContext2D
type Box = (x: number, y: number, w: number, h: number, color: string) => void

function polygon(c: Ctx, color: string, ...coords: number[]) {
  c.fillStyle = color
  c.beginPath()
  c.moveTo(coords[0], coords[1])
  for (let i = 2; i < coords.length; i += 2) c.lineTo(coords[i], coords[i + 1])
  c.closePath()
  c.fill()
}

function disc(c: Ctx, x: number, y: number, r: number, color: string) {
  c.fillStyle = color
  c.beginPath()
  c.arc(x, y, r, 0, Math.PI * 2)
  c.fill()
}

function glint(c: Ctx, x: number, y: number, r: number, color: string) {
  polygon(c, color, x, y-r, x+r/4, y-r/4, x+r, y, x+r/4, y+r/4, x, y+r, x-r/4, y+r/4, x-r, y, x-r/4, y-r/4)
}

function aura(c: Ctx, x: number, y: number, r: number, color: string) {
  const gradient = c.createRadialGradient(x,y,0,x,y,r)
  gradient.addColorStop(0,color+'50')
  gradient.addColorStop(.4,color+'26')
  gradient.addColorStop(1,color+'00')
  c.fillStyle = gradient
  c.fillRect(x-r,y-r,2*r,2*r)
}

// 两种实心障碍都保留深色轮廓、投影和高光，和可以直接穿过的花纹区分开。
function obstacle(c: Ctx, box: Box, id: Region, tall: boolean, variant: number) {
  const { metal, ink, rim } = colors[id]
  box(4, 23, 26, 7, ink + '63')
  box(6, 30, 19, 2, ink + '37')
  if (id === 'reef') {
    if (tall) {
      // 分杈珊瑚。先叠加所有枝条的描边，再把内侧连起来。
      if (variant % 2) { c.translate(32, 0); c.scale(-1, 1) }
      for (const d of [2, 0]) {
        for (const [x, y, w, h] of [[13, 4, 5, 23], [6, 14, 8, 4], [4, 8, 4, 8], [17, 19, 9, 4], [23, 7, 4, 13], [26, 12, 4, 3]]) {
          box(x-d, y-d, w+2*d, h+2*d, d ? ink : '#e45a64')
        }
      }
      for (const [x,y] of [[13,4], [4,8], [23,7]]) {
        box(x,y,4,4,'#ffdeb1')
        box(x,y+4,2,4,'#ff9390')
      }
      box(7,25,17,5,ink)
      box(9,24,6,3,'#ffe0aa')
      box(15,25,7,2,'#be7e80')
    } else {
      polygon(c, ink, 2,22, 4,12, 13,7, 24,8, 30,23, 24,28, 8,28)
      polygon(c, '#346080', 4,22, 7,13, 14,9, 23,10, 28,23, 22,26, 9,26)
      polygon(c, '#82cbc0', 6,18, 7,13, 14,9, 23,10, 17,17)
      glint(c, 18, 17, 8, '#ff9e68')
      disc(c, 18, 17, 2, metal)
    }
  } else if (id === 'ruins') {
    if (tall) {
      polygon(c, ink, 4,29, 4,23, 8,21, 9,7, 16,0, 23,7, 24,21, 28,23, 28,29)
      polygon(c, '#804352', 10,23, 11,8, 16,3, 21,8, 22,23)
      polygon(c, '#df8154', 10,23, 11,8, 16,3, 16,23)
      box(6,23,20,2,metal)
      box(6,25,20,2,'#ae5e51')
      box(9,8,14,3,metal)
      polygon(c, ink, 16,10, 21,16, 16,22, 11,16)
      glint(c,16,16,5,rim)
    } else {
      for (let i = 0; i < 4; i++) {
        const x = 2+i*3, y = 21-i*5
        box(x,y,32-2*x,7,ink)
        box(x+2,y+1,28-2*x,4,'#925056')
        box(x+2,y+1,14-x,4,'#bd694d')
        box(x+2,y+1,28-2*x,1,metal)
      }
    }
  } else if (id === 'bloom') {
    if (tall) {
      box(10,14,10,16,ink)
      box(12,17,4,11,'#a8517f')
      for (const [x,y,r] of [[8,14,6], [22,14,7], [15,9,7]]) {
        disc(c,x,y,r+1.5,ink)
        disc(c,x,y,r,'#743e89')
        disc(c,x-1,y-2,r-1,variant % 3 ? '#cc749f' : '#b186d1')
        box(x-3,y-5,5,2,metal)
      }
      for (const x of [4,8,23,27]) {
        box(x,14,2,10,ink)
        box(x,14,2,x%3+7,'#e999ca')
        box(x,21+x%3,2,2,rim)
      }
    } else {
      for (const [x,y,w] of [[13,12,10], [23,21,6]]) {
        box(x-4,y,8,29-y,ink)
        box(x-2,y,4,27-y,'#e1acd1')
        box(x-w,y-3,2*w,8,ink)
        box(x-w+3,y-7,2*w-6,6,ink)
        box(x-w+2,y-2,2*w-4,5,'#477db2')
        box(x-w+4,y-5,2*w-8,5,rim)
        box(x-3,y-3,3,2,'#fff9fc')
      }
    }
  } else if (id === 'forge') {
    if (tall) {
      box(5,22,22,8,ink)
      box(7,23,18,3,'#cb7546')
      box(10,5,12,19,ink)
      box(14,5,4,17,rim)
      for (let i=0; i<3; i++) {
        box(6,4+i*6,20,5,ink)
        box(8,5+i*6,16,2,'#c56945')
        box(8,5+i*6,8,1,metal)
      }
      glint(c,16,5,5,'#ffffff')
    } else {
      c.translate(16,17)
      for (let i=0; i<8; i++) {
        c.rotate(Math.PI/4)
        box(-4,-14,8,9,ink)
        box(-2,-12,4,7,metal)
      }
      disc(c,0,0,10,ink)
      disc(c,0,0,8,'#bc6746')
      disc(c,0,0,5,metal)
      disc(c,0,0,3,ink)
    }
  } else {
    for (const [x,y,r] of tall ? [[16,15,15]] : [[10,19,10], [21,15,13]]) {
      polygon(c, ink, x,y-r, x+r*.8,y, x,y+r, x-r*.8,y)
      polygon(c, '#775bd3', x,y-r+3, x+r*.62,y, x,y+r-3, x-r*.62,y)
      polygon(c, '#b5a6ff', x,y-r+3, x,y+r-3, x-r*.62,y)
      polygon(c, '#77f2ff', x,y-r+3, x+r*.62,y, x-r*.62,y)
      glint(c, x-2, y-3, r*.42, '#fffaff')
    }
  }
}

function regionTile(c: Ctx, id: Region, tile: Tile, v: number) {
  const { ground, road, bank, deep, rim, metal, ink } = colors[id]
  const box: Box = (x,y,w,h,color) => { c.fillStyle = color; c.fillRect(x,y,w,h) }
  const wet = tile === Tile.Water
  const solid = tile === Tile.Tree || tile === Tile.Rock
  const steel = id === 'forge' || id === 'astral'
  const x = 6 + v*7%17, y = 6 + v*9%17
  if (tile === Tile.Bridge) {
    box(0,0,32,32,ink)
    for (let i=0; i<4; i++) {
      const top = i*8
      box(0,top+1,32,7,steel ? road : '#ac654c')
      box(0,top+1,32,2,metal+'98')
      box(7+(i+v)*7%13,top+5,7,1,ink+'60')
      for (const edge of [3,27]) box(edge,top+4,2,2,steel ? rim : ink)
    }
    return
  }
  box(0,0,32,32,wet ? deep : tile === Tile.Dirt ? road : tile === Tile.Sand ? bank : ground)
  for (let i=0; i<6; i++) {
    box(2+(i*17+v*7)%26,2+(i*i*3+v*i+v*3)%26,2+i%3,2,i%2 ? metal+'19' : ink+'20')
  }
  if (solid) {
    obstacle(c,box,id,tile===Tile.Tree,v)
  } else if (wet) {
    if (steel) {
      if (!v) glint(c,x,y,4,rim)
      box(27-x,24-y,2,2,rim+'84')
    } else {
      box(x-3,y,8,2,rim+'70')
      box(x+4,y-2,4,2,rim+'70')
      box(x-1,y+5,5,1,rim+'50')
      if (id === 'bloom' && v > 5) {
        disc(c, x, y, 7, '#216976')
        polygon(c, deep, x,y, x+4,y-7, x+8,y-3)
        glint(c,x-2,y-1,4,metal)
      }
    }
  } else if (id === 'forge') {
    box(0,0,32,1,metal+'42')
    box(0,31,32,1,ink+'88')
    box(31,0,1,32,ink+'64')
    for (const i of [3,27]) box(i,3,2,2,ink+'80')
    if (tile === Tile.Sand) {
      for (let i=0; i<4; i++) polygon(c, ink+'5e', 4+6*i,20, 7+6*i,20, 10+6*i,12, 7+6*i,12)
    }
  } else if (tile === Tile.Dirt && (id === 'ruins' || id === 'astral')) {
    box(0,0,32,1,metal+'38')
    box(0,15,32,1,ink+'38')
    box(0,0,1,15,ink+'30')
    box(15,16,1,16,ink+'30')
  } else if (tile === Tile.Grass && (id === 'bloom' || id === 'reef')) {
    box(x,y,6,2,ink+'77')
    box(x+2,y-4,2,5,metal+'7d')
    box(x+5,y-2,2,2,metal+'7d')
    if (v === 3 || v === 6) {
      glint(c,x-2,y-4,4,id === 'bloom' ? '#ff9cce' : '#ff9e71')
      box(x-3,y-5,2,2,metal)
    }
  } else if (id === 'ruins') {
    box(x-4,y,9,2,ink+'26')
    box(x+4,y-2,5,2,ink+'26')
  } else if (id === 'astral' && v === 4) glint(c,x,y,4,rim+'90')
}

export function createRegionAtlas(scene: Phaser.Scene, id: Region, key: string, size: number, variants: number) {
  if (scene.textures.exists(key)) return
  const canvas = document.createElement('canvas')
  canvas.width = Object.keys(Tile).length * variants * size
  canvas.height = size
  const c = canvas.getContext('2d')!
  for (const tile of Object.values(Tile)) {
    for (let v=0; v<variants; v++) {
      c.save()
      c.translate((tile*variants + v)*size, 0)
      c.scale(size/32, size/32)
      regionTile(c, id, tile, v)
      c.restore()
    }
  }
  scene.textures.addCanvas(key, canvas)!.setFilter(Phaser.Textures.FilterMode.NEAREST)
}

// 与出生点对齐的地面镶嵌画。只在地面层绘制，不与技能和任务提示争亮度。
function mosaic(c: Ctx, id: Region) {
  const { ink, metal, rim } = colors[id]
  c.save()
  c.globalAlpha = .4
  const ring = (radius: number, line: number, color: string) => {
    c.lineWidth = line
    c.strokeStyle = color
    c.beginPath()
    c.arc(0,0,radius,0,Math.PI*2)
    c.stroke()
  }
  disc(c,0,0,99,ink+'77')
  ring(98,7,ink)
  ring(98,3,metal)
  ring(89,2,metal)
  for (let i=0; i<16; i++) {
    c.rotate(Math.PI/8)
    if (i%4 === 3) glint(c,0,-98,12,metal)
    else disc(c,0,-94,2,metal)
  }
  if (id === 'reef') {
    // 扇贝和珍珠
    c.translate(0,39)
    for (let i=-4; i<=4; i++) {
      c.save()
      c.rotate(i*.26)
      const len=106-i*i*2
      polygon(c,metal, 0,0, -10,-len+3, 0,-len-5, 10,-len+3)
      polygon(c,ink+'76', 0,0, 0,-len+8, 7,-len+4)
      c.restore()
    }
    disc(c,0,-30,23,ink)
    disc(c,0,-30,19,rim)
    disc(c,-6,-37,6,metal)
  } else if (id === 'ruins') {
    // 沙日的十二道光芒
    for (let i=0; i<12; i++) {
      c.rotate(Math.PI/6)
      polygon(c,metal, -9,-43, 0,-80, 9,-43)
      polygon(c,ink, 0,-43, 0,-80, 9,-43)
    }
    ring(35,6,metal)
    polygon(c,ink, -42,0, 0,-23, 42,0, 0,23)
    glint(c,0,0,22,rim)
  } else if (id === 'bloom') {
    for (let i=0; i<8; i++) {
      c.rotate(Math.PI/4)
      c.fillStyle = i%2 ? metal : rim
      c.beginPath()
      c.moveTo(0,0)
      c.bezierCurveTo(-19,-42,-26,-54,0,-83)
      c.bezierCurveTo(26,-54,19,-42,0,0)
      c.fill()
      polygon(c,ink, 0,0, -6,-40, 0,-57, 6,-40)
    }
    disc(c,0,0,12,metal)
  } else if (id === 'forge') {
    ring(48,23,metal)
    for (let i=0; i<12; i++) {
      c.rotate(Math.PI/6)
      c.fillStyle = metal
      c.fillRect(-9,-76,18,23)
      disc(c,0,-48,5,ink)
    }
    polygon(c,rim, -4,-28, -19,5, -3,5, -9,29, 18,-7, 3,-7, 10,-28)
  } else {
    for (let i=0; i<8; i++) {
      c.rotate(Math.PI/4)
      const span = i%2 ? 85 : 54
      polygon(c,metal, -13,-7, 0,-span, 13,-7)
      polygon(c,rim, 0,-7, 0,-span, 13,-7)
      disc(c,0,-span,4,'#ffffff')
    }
    ring(61,2,metal)
    ring(69,1,rim)
    disc(c,0,0,15,ink)
    glint(c,0,0,16,metal)
  }
  c.restore()
}

// 把静态岸线、地面装饰和桥栏合成一张透明纹理，避免每帧重画几千段边。
/** 一次烘焙的林下花丛、近岸睡莲和斜向天光。俯视地图里不做伪障碍，路面只落光影。 */
export function paintWilds(c: Ctx, map: TileMap, size: number, hash: (x:number,y:number)=>number, reef = false) {
  const {width:w,height:h} = c.canvas
  const color = reef ? '#9ffef3' : '#fff0ac'
  const tint = c.createLinearGradient(0,0,w,h)
  for (const [at,tone] of [[0,'#061d4088'],[.18,'#1039593a'],[.31,color+'18'],[.55,'#05264924'],[.76,'#ffe59726'],[1,'#181b4c88']] as const)
    tint.addColorStop(at,tone)
  c.fillStyle=tint
  c.fillRect(0,0,w,h)
  for (let i=0; i<9; i++) {
    const x=(i+.5)*w/9, y=(hash(i,78)%h)
    const radius=95+hash(i,45)%110
    const pool=c.createRadialGradient(x,y,0,x,y,radius)
    const tone=i%3===1?'#073659':color
    pool.addColorStop(0,tone+'40')
    pool.addColorStop(1,tone+'00')
    c.fillStyle=pool
    c.fillRect(x-radius,y-radius,radius*2,radius*2)
  }
  const rect=(x:number,y:number,width:number,height:number,fill:string)=>{
    c.fillStyle=fill
    c.fillRect(Math.round(x),Math.round(y),width,height)
  }
  map.forEach((row,j)=>row.forEach((tile,i)=>{
    const seed=hash(i+81,j+37)
    const x=i*size+5+seed%(size-10), y=j*size+5+(seed>>>9)%(size-10)
    if (tile===Tile.Water) {
      const edge=row[i-1]===Tile.Sand || row[i+1]===Tile.Sand
      if (edge && seed%5===0) {
        // 垫底倒影比叶片低两像素，右上角留水面缺口。
        for (let k=0;k<3;k++) {
          const u=x+(k===1?-8:k===2?8:0), v=y+(k===1?5:k===2?-6:0)
          rect(u-5,v,11,5,'#10445c99')
          rect(u-4,v-3,9,6,k%2?'#379b74':'#4cb978')
          rect(u-6,v-1,3,3,'#409972')
          rect(u-4,v-3,6,1,'#b8f6a9')
          rect(u+2,v-2,3,2,'#267d8c')
        }
        rect(x-2,y-6,5,4,'#ff98bb')
        rect(x-1,y-8,2,4,'#fff2e7')
      } else if (seed%4===0) {
        rect(x-7,y+2,15,2,'#092f6355')
        rect(x-3,y-2,11,2,'#70eadd99')
        glint(c,x+6,y-3,3,'#edfff9')
      }
      return
    }
    if (tile!==Tile.Grass) return
    const grove = row[i+1]===Tile.Tree || map[j-1]?.[i]===Tile.Tree
    if (!grove && seed%7!==0) return
    const blossom = reef ? '#ff8f83' : ['#ffab9a','#fff4ae','#ffbeca'][(seed>>>7)%3]!
    for(let k=0;k<(grove?5:3);k++){
      const u=x+((seed>>>(k*3))&15)-7,v=y+((seed>>>(k*4))&15)-6
      rect(u-4,v+1,10,3,'#12405248')
      rect(u-2,v-3,3,6,'#256154')
      rect(u+1,v-2,4,3,'#39866c')
      rect(u-4,v-4,3,3,'#9dd679')
      rect(u+3,v-3,2,2,'#c4e985')
      if ((seed+k)%3!==0) continue
      rect(u-3,v-7,6,3,blossom)
      rect(u-1,v-9,3,7,blossom)
      rect(u-1,v-7,2,2,'#fffce0')
    }
  }))
  // 边缘稀疏的天光；渐变横跨格子而不是一格一格叠色。
  for(let i=0;i<6;i++) {
    const x=hash(i,28)%w
    const ray=c.createLinearGradient(x,0,x-h*.42,h)
    ray.addColorStop(0,color+'24')
    ray.addColorStop(.66,color+'00')
    c.fillStyle=ray
    c.beginPath()
    c.moveTo(x,0); c.lineTo(x+24+i*12,0); c.lineTo(x-h*.42+112,h); c.lineTo(x-h*.42,h); c.fill()
  }
}

export function decorateRegion(
  scene: Phaser.Scene, map: TileMap, id: Region, size: number, hash: (x: number,y: number) => number,
) {
  const { deep, rim, metal, ink } = colors[id]
  const w = map[0].length*size, h = map.length*size
  const trim = document.createElement('canvas')
  trim.width = w
  trim.height = h
  const c = trim.getContext('2d')!
  const light = Number.parseInt(rim.slice(1),16)
  const warm = Number.parseInt(metal.slice(1),16)
  const voids = id === 'forge' || id === 'astral'
  const shimmer = scene.add.graphics().setDepth(.3)
  const drift = scene.add.graphics().setDepth(.4)
  const border = scene.add.graphics().setDepth(-1)
  border.fillStyle(Number.parseInt(deep.slice(1),16)).fillRect(-480,-480,w+960,h+960)
  for (let i=0; i<650; i++) {
    const x = hash(i,1)%(w+960)-480, y = hash(i,2)%(h+960)-480
    if (x<0 || x>=w || y<0 || y>=h) border.fillStyle(light,.25).fillRect(x,y,voids ? 2 : 6+i%12,2)
  }
  border.lineStyle(7,warm,.65).strokeRect(0,0,w,h)
  // 不同方向的晨光、落日、萤光或星云。只在切换地图时合成一次。
  const wash = c.createLinearGradient(0,0,w,h)
  wash.addColorStop(0,ink+'72')
  wash.addColorStop(.32,(voids ? rim : metal)+'1c')
  wash.addColorStop(.59,ink+'08')
  wash.addColorStop(.81,(id === 'astral' ? '#d669de' : rim)+'23')
  wash.addColorStop(1,ink+'69')
  c.fillStyle = wash
  c.fillRect(0,0,w,h)
  if (id === 'reef') paintWilds(c,map,size,hash,true)
  const neighbors = [[0,-1], [1,0], [0,1], [-1,0]]
  map.forEach((row,y) => row.forEach((tile,x) => {
    const u = (x+.5)*size, v = (y+.5)*size, seed = hash(x,y)
    if (tile === Tile.Tree || tile === Tile.Rock) {
      if (voids || (id === 'bloom' && tile === Tile.Rock)) {
        aura(c,u,v-5,42,rim)
        shimmer.fillStyle(light,.22).fillCircle(u,v-5,9)
      }
      return
    }
    if (tile === Tile.Water && seed%5 === 1) {
      aura(c,u,v,voids ? 53 : 29,id === 'astral' && seed%2 ? '#e269cf' : rim)
      if (voids) {
        shimmer.fillStyle(light,.18).fillCircle(u,v,5)
        shimmer.fillStyle(0xffffff,.8).fillRect(u-1,v-3,2,6).fillRect(u-3,v-1,6,2)
        if (id === 'forge') {
          polygon(c,rim+'99', u-12,v-6, u-2,v+2, u+1,v-4, u+12,v+6, u+2,v, u,v+6)
        }
      } else {
        shimmer.fillStyle(light,.72).fillRect(u-7,v,10,2).fillRect(u+3,v-2,5,2)
        shimmer.fillStyle(0xffffff,.5).fillRect(u-2,v+4,6,1)
      }
    }
    neighbors.forEach(([dx,dy], i) => {
      const next = map[y+dy]?.[x+dx]
      if (next === undefined || next === tile || next === Tile.Bridge) return
      const wet = tile === Tile.Water, rail = tile === Tile.Bridge && next === Tile.Water
      if (!wet && !rail && (next !== Tile.Grass || tile === Tile.Bridge)) return
      c.save()
      c.translate(u,v)
      c.rotate(i*Math.PI/2)
      c.translate(-size/2,-size/2)
      if (rail) {
        // 相邻木桥铺上完整栏杆，桥面上方的两侧缀上黄铜灯。
        c.fillStyle = ink
        c.fillRect(0,-2,size,6)
        c.fillStyle = metal
        c.fillRect(0,-1,size,2)
        c.fillStyle = ink
        c.fillRect(2,-4,8,10)
        c.fillStyle = rim
        c.fillRect(4,-2,4,5)
        if (!voids) { aura(c,6,0,18,metal); glint(c,6,0,4,'#fff4ba') }
      } else if (wet && voids) {
        c.fillStyle = ink
        c.fillRect(0,0,size,6)
        c.fillStyle = rim+'c8'
        c.fillRect(0,0,size,2)
        c.fillStyle = rim+'4b'
        c.fillRect(0,5,size,2)
      } else {
        for (let j=0; j<size; j+=4) {
          const depth = 2+((seed >>> (j/2)) & 3)*2
          c.fillStyle = wet ? rim+'65' : ink+'29'
          c.fillRect(j,0,4,depth)
          if (wet) {
            c.fillStyle = '#effff6a8'
            c.fillRect(j,depth-2,4,2)
          }
        }
      }
      c.restore()
    })
  }))
  c.save()
  c.translate(w/2,h/2)
  mosaic(c,id)
  c.restore()
  const key = 'region-inlay'
  // 静态图无需 CanvasTexture 的像素读回和缓冲副本。
  scene.textures.create(key, trim)!.add('__BASE', 0, 0, 0, w, h)
  scene.add.image(0,0,key).setOrigin(0).setDepth(.2)
  scene.events.once(Phaser.Scenes.Events.SHUTDOWN, () => scene.textures.remove(key))

  // 两组低亮度粒子分开运动：贴着水面或星轨的光斑，以及漂浮在地表的尘埃。
  for (let i=0; i<98; i++) {
    const x = hash(i,5)%w, y = hash(i,7)%h
    if (id === 'bloom' && i%2) {
      drift.fillStyle(0xffb9dc,.62).fillEllipse(x,y,5,3)
      drift.fillStyle(0xffd5f5,.55).fillEllipse(x+2,y-2,3,5)
    } else if (id === 'reef') drift.lineStyle(1,0xcffffc,.52).strokeCircle(x,y,1+i%3)
    else {
      drift.fillStyle(i%2 ? light : warm,.09).fillCircle(x,y,5)
      drift.fillStyle(i%2 ? light : warm,.83).fillRect(x-1,y-1,id === 'ruins' ? 6 : 2,2)
    }
  }
  scene.tweens.add({ targets: shimmer, alpha: .2, x: 4, duration: 1400, yoyo: true, repeat: -1, ease: 'Sine.easeInOut' })
  scene.tweens.add({ targets: drift, alpha: .25, x: id === 'ruins' ? 56 : 19, y: id === 'bloom' ? 31 : -24,
    duration: 3600, yoyo: true, repeat: -1, ease: 'Sine.easeInOut' })
}
