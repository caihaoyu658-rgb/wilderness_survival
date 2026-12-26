import type Phaser from 'phaser'
import { Tile, isWalkable, type TileMap } from '../../../shared/map'

/** 火山口和石台共用一张半分辨率纹理。原来的 tilemap 仍负责全部碰撞。 */
function paint(ctx: CanvasRenderingContext2D, map: TileMap, tile: number) {
  const half = map.length * tile / 2
  let seed = 7921
  const rand = () => ((seed = (Math.imul(1664525, seed) + 1013904223) >>> 0) / 4294967296)
  const tau = Math.PI * 2
  const path = (...points: number[]) => {
    ctx.beginPath()
    for (let i = 0; i < points.length; i += 2) ctx.lineTo(points[i], points[i+1])
  }
  const shape = (color: string, ...points: number[]) => {
    path(...points)
    ctx.fillStyle = color
    ctx.fill()
  }
  const line = (color: string, width: number, ...points: number[]) => {
    path(...points)
    ctx.strokeStyle = color
    ctx.lineWidth = width
    ctx.stroke()
  }
  const circle = (radius: number, color: string, width: number) => {
    ctx.beginPath()
    ctx.arc(0,0,radius,0,tau)
    ctx.strokeStyle = color
    ctx.lineWidth = width
    ctx.stroke()
  }

  // 岩浆沿岛边发亮，外缘逐渐凝结为浮动的黑岩。
  const rim = half - tile*2
  const lava = ctx.createRadialGradient(0,0,rim-12,0,0,rim+418)
  lava.addColorStop(0, '#ff9334')
  lava.addColorStop(.17, '#e0481a')
  lava.addColorStop(.38, '#9c2020')
  lava.addColorStop(.7, '#501422')
  lava.addColorStop(1, '#1a1120')
  ctx.fillStyle = lava
  ctx.fillRect(-half-640,-half-640,half*2+1280,half*2+1280)
  for (let i = 0; i < 2200; i++) {
    const a = rand()*tau, d = rim + 6 + rand()*425
    const x = Math.cos(a)*d, y = Math.sin(a)*d
    const r = 5 + rand() * (d - rim + 22) * .16
    ctx.globalAlpha = Math.min(1,(rim+438-d)/130)
    shape(rand() < .46 ? '#4415259c' : '#211421c2', x-r,y, x-r*.5,y-r*.66, x+r*.6,y-r*.4, x+r,y, x+r*.25,y+r*.64, x-r*.66,y+r*.43)
    if (i%3 === 0 && d < rim+203) line('#ffab3fba', 2, x-r,y, x-r*.5,y-r*.66, x+r*.6,y-r*.4)
  }
  ctx.globalAlpha = 1
  map.forEach((row,j) => row.forEach((t,i) => {
    if (t !== Tile.Rock) return
    const x = (i+.5)*tile-half, y = (j+.5)*tile-half
    ctx.save()
    ctx.translate(x,y)
    ctx.rotate(Math.atan2(y,x))
    for (let k=0; k<17; k++) {
      const s = 18*k
      ctx.globalAlpha = Math.min(1, (17-k)*.12)
      for (const [w,color] of [[10,'#1c101b'],[5,'#604051']] as const) {
        ctx.beginPath()
        ctx.ellipse(s,0,13,k%2 ? 2 : 8,0,0,tau)
        ctx.strokeStyle = color
        ctx.lineWidth = w
        ctx.stroke()
      }
    }
    ctx.restore()
    shape('#150e1e', x-19,y+10, x-18,y-13, x,y-23, x+19,y-12, x+19,y+11, x,y+21)
    shape('#955041', x-15,y-10, x,y-19, x+15,y-10, x+15,y+3, x,y+13, x-15,y+3)
    shape('#402737', x-12,y-8, x,y-15, x+12,y-8, x+12,y+2, x,y+9, x-12,y+2)
    shape('#ff7228',x,y-11, x-8,y-3, x,y+5,x+8,y-3)
    shape('#ffe395',x,y-9, x-4,y-3, x,y+2,x+4,y-3)
  }))

  // 石台外缘逐格描边，和可行走边界一致。
  for (const [offset, color] of [[24,'#641721'],[18,'#211323'],[9,'#442530'],[0,'#171423']] as const) {
    ctx.fillStyle = color
    map.forEach((row,j) => row.forEach((t,i) => {
      if (isWalkable(t)) ctx.fillRect(i*tile-half,j*tile-half+offset,tile,tile)
    }))
  }
  ctx.save()
  ctx.beginPath()
  map.forEach((row,j) => row.forEach((t,i) => {
    if (isWalkable(t)) ctx.rect(i*tile-half,j*tile-half,tile,tile)
  }))
  ctx.clip()
  // 倒角石板和裂纹。
  const rows = Math.ceil(half/64)
  for (let j=-rows; j<rows; j++) for (let i=-rows-1; i<=rows; i++) {
    const x = i*64 + (j%2)*32, y = j*64
    const shade = ['#383344','#353142','#403747','#3c3546'][Math.floor(rand()*4)]
    shape(shade,x+2,y+7,x+7,y+2,x+58,y+2,x+64,y+6,x+64,y+57,x+58,y+64,x+7,y+64,x+2,y+58)
    line('#675463',2,x+3,y+22,x+3,y+8,x+8,y+3,x+56,y+3)
    line('#292337',3,x+8,y+62,x+57,y+62,x+62,y+57,x+62,y+7)
    if (rand()<.33) line('#242030b5',2,x+8,y+3,x+21,y+14,x+19,y+18,x+35,y+29)
    for (let k=0;k<9;k++) {
      ctx.fillStyle = k%2 ? '#8b778839' : '#17132256'
      ctx.fillRect(x+6+rand()*48,y+5+rand()*50,rand()*5+2,2)
    }
  }
  const edge = ctx.createRadialGradient(0,0,rim*.6,0,0,rim+42)
  edge.addColorStop(0,'#100f2000')
  edge.addColorStop(.65,'#2013244d')
  edge.addColorStop(1,'#f074374f')
  ctx.fillStyle = edge
  ctx.fillRect(-half,-half,half*2,half*2)
  // 内圈刻着八方龙爪，中心是一枚双翼龙印。
  circle(225,'#231d2f',29)
  circle(225,'#56414a',22)
  circle(225,'#332839',17)
  circle(202,'#856052',2)
  circle(112,'#291d30',9)
  circle(112,'#78504c',3)
  for (let i=0;i<32;i++) {
    ctx.save()
    ctx.rotate(tau*i/32)
    if (i%4 === 0) {
      line('#806052',3, 0,-244, 0,-rim+3)
      shape('#1d1828',-22,-225,0,-264,22,-225,0,-176)
      shape('#935647',-17,-225,0,-254,17,-225,0,-188)
      shape('#392537',-13,-225,0,-247,13,-225,0,-198)
      shape('#d67947',-6,-225,0,-237,6,-225,0,-211)
      line('#78514b',3,-18,-251,0,-281,18,-251)
      line('#78514b',3,-12,-126,0,-157,12,-126)
    } else {
      line('#a46950',3,-8,-220,-8,-231,0,-224,8,-231,8,-220)
      line('#604050',3,0,-107,0,-98)
    }
    ctx.restore()
  }
  for (const side of [-1,1]) {
    ctx.save()
    ctx.scale(side,1)
    shape('#251b2c',0,-49,24,-34,53,-60,92,-51,70,-29,89,-30,54,4,77,-2,28,44,0,86)
    shape('#84504a', 20,-20,54,-50,82,-48,48,-32,26,0,67,-22,22,25,51,14,12,51)
    shape('#ac624b',0,-43,16,-31,43,-76,33,-30,12,-13,0,36)
    shape('#342334',0,-36,12,-26,27,-38,7,-9,0,16)
    shape('#d57d48',5,-9,27,-18,12,-5)
    line('#8b554c',5,0,67,22,39,0,49)
    ctx.restore()
  }
  ctx.restore()
  map.forEach((row,j) => row.forEach((t,i) => {
    if (!isWalkable(t)) return
    for (const [u,v] of [[1,0],[-1,0],[0,-1],[0,1]]) {
      if (isWalkable(map[j+v][i+u])) continue
      const x = (i+.5+.5*u)*tile-half, y = (j+.5+.5*v)*tile-half
      line('#261725',14,x-v*16,y-u*16,x+v*16,y+u*16)
      line('#dc6e3a',4,x-v*16,y-u*16,x+v*16,y+u*16)
      line('#ffb955',2,x-v*10,y-u*10,x+v*10,y+u*10)
    }
  }))
}

export function decorateDragonArena(scene: Phaser.Scene, map: TileMap, tileSize: number) {
  const size = map.length*tileSize, center = size/2
  const key = 'dragon-caldera-' + size
  scene.add.rectangle(center,center,8192,8192,0x1a1120).setDepth(.05)
  if (!scene.textures.exists(key)) {
    const texture = scene.textures.createCanvas(key, size/2+640, size/2+640)!
    const ctx = texture.context
    ctx.save()
    ctx.translate(texture.width/2,texture.height/2)
    ctx.scale(.5,.5)
    paint(ctx,map,tileSize)
    ctx.restore()
    texture.refresh()
  }
  scene.add.image(center,center,key).setScale(2).setDepth(.1)
}
