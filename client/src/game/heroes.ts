import type { Role } from '../../../shared/protocol'
import type { SwordHero } from './animeHeroes'

type PixelHero = Exclude<Role, SwordHero>

// 每位英雄用独立的头饰、服装和手持物。按动作拆分绘制，预生成后战斗中只切帧。
export const HERO_SIZE = 32
export const HERO_FRAMES = 12
export const heroKey = (role: Role) => 'hero-' + role
const ink = '#15152c'
const gold = '#ffc258'
const ivory = '#fff5ce'
const steel = '#a4c8df'
const leather = '#743e36'
const skin = '#ffbb84'
const palette: Record<PixelHero, [string,string,string,string]> = {
  tank: ['#34416c','#6287bc','#b7d8ed','#ff634b'],
  shooter: ['#9c4029','#ee762c','#ffc24b','#23cebc'],
  assassin: ['#36235d','#7449ad','#bc84f7','#fa6790'],
  mage: ['#33205e','#7556ca','#b1aeff','#64fff0'],
  druid: ['#14504b','#2a9d64','#96db66','#ffcf67'],
  fox: ['#782348','#db3754','#ff9273','#94ffec'],
  smith: ['#202e5c','#506399','#99b9fc','#4cfff7'],
  sol: ['#632446','#d05947','#ffcf63','#fff8a1'],
  sniper: ['#233b45','#376064','#74a398','#acff83'],
  berserker: ['#702137','#ce4034','#ff8350','#ffd78a'],
  paladin: ['#926035','#eaa44d','#fff2b2','#64efff'],
  lancer: ['#243187','#485be0','#81bbff','#ed4678'],
  gunner: ['#6e3644','#b26039','#ffaa57','#59e5ed'],
}

export function renderHero(role: PixelHero, frame = 0) {
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = HERO_SIZE
  const ctx = canvas.getContext('2d')!
  const [dark,mid,light,gem] = palette[role]
  const box = (x:number,y:number,w:number,h:number,color:string) => {
    ctx.fillStyle = color
    ctx.fillRect(x,y,w,h)
  }
  const block = (x:number,y:number,w:number,h:number,color:string) => {
    box(x-1,y,w+2,h,ink)
    box(x,y-1,w,h+2,ink)
    box(x,y,w,h,color)
  }
  const pixelLine = (x:number,y:number,u:number,v:number,color:string, size=1) => {
    const steps = Math.max(1,Math.abs(x-u),Math.abs(y-v))
    for(let i=0;i<=steps;i++) box(Math.round(x+(u-x)*i/steps),Math.round(y+(v-y)*i/steps),size,size,color)
  }
  const attack = frame >= 8
  const step = frame >= 2 && !attack ? frame-2 : -1
  const stride = step < 0 ? 0 : [2,1,0,-2,-1,0][step]
  const lift = step < 0 ? 0 : [0,1,2,0,1,2][step]
  const thrust = attack ? [-2,3,2,1][frame-8] : 0
  const bob = (frame===1 || step===1 || step===4 || frame===8) ? 1 : 0
  const heavy = ['tank','paladin','gunner','berserker','smith'].includes(role)
  const helmet = ['tank','paladin','lancer'].includes(role)
  const mantle = role==='shooter' || role==='sniper' || role==='assassin'
  // 远侧披风和双脚，脚尖在接触地面时保持同一高度。
  const wind = step<0 ? bob : 2+lift
  block(9-wind,19+bob,9+wind,7-bob,dark)
  box(8-wind,23,2+wind,2,mid)
  for(const side of [-1,1]){
    const x = 14+side*3+side*stride
    const y = 26-(side*stride>0 ? lift : 0)
    block(x,y-2,3,4,dark)
    box(x,y,4,2,leather)
    box(x+1,y,3,1,light)
  }
  ctx.translate(attack ? Math.sign(thrust) : 0,bob)
  if (mantle) {
    pixelLine(11,18,4-wind,17-wind,ink,3)
    pixelLine(11,18,4-wind,17-wind,gem,2)
    pixelLine(10,19,5-wind,21-bob,gem)
  }
  if (role==='shooter') {
    block(4-wind,21,6,5,mid)
    box(3-wind,20,3,4,ivory)
    box(5-wind,24,3,1,light)
  }
  if (role==='fox') {
    // 三段轮廓的狐尾。迈步时尾尖向上卷起。
    block(5,20,7,6,mid)
    block(3,17-lift,5,7+lift,mid)
    block(2,14-lift,4,6,ivory)
    box(5,17-lift,2,4,ivory)
    box(3,20,2,3,light)
    box(5,23,4,2,light)
  }
  if (role==='sol') {
    for (const side of [-1,1]) {
      const x=15+side*9
      pixelLine(x,14,x+side*3,9,ink,3)
      pixelLine(x,14,x+side*3,9,light,2)
      pixelLine(x,12,x+side*2,4,gem,1)
    }
  }
  const width = heavy ? 14 : 10
  block(16-width/2,17,width,8,dark)
  box(17-width/2,18,width-2,5,mid)
  box(15,18,4,6,light)
  box(11,22,11,2,leather)
  box(16,22,3,2,gold)
  box(17,22,1,1,ivory)
  if(role==='mage'||role==='druid') {
    block(10,23,13,3,dark)
    box(11,24,11,1,light)
    box(16,23,2,3,gold)
  }
  // 靠镜头一侧的臂甲和手。
  const elbow = 9 - stride + (attack ? 1 : 0)
  block(elbow,18,heavy?5:4,4,mid)
  box(elbow,18,4,1,light)
  block(elbow+1,22,3,2,heavy?steel:skin)
  if(role==='tank'||role==='paladin'){
    block(5,17,8,8,role==='tank'?steel:gold)
    block(7,24,4,2,light)
    box(6,18,6,6,dark)
    box(8,18,2,7,gem)
    box(6,20,6,2,gem)
    box(8,20,2,2,ivory)
  }

  // 头部像素画。眨眼、风帽、面具、兽耳等保留在相同的视线高度。
  block(9,7,14,10,dark)
  block(11,5,10,2,mid)
  box(10,7,12,6,mid)
  box(11,6,8,2,light)
  box(10,8,2,3,light)
  const mask = helmet || role==='assassin' || role==='mage' || role==='sol'
  box(12,11,11,5,mask ? ink : skin)
  box(13,16,8,1,mask ? dark : '#db845d')
  for(const x of [14,20]){
    box(x,12,2,3,mask ? gem : ink)
    box(x,12,1,1,ivory)
  }
  if (helmet) {
    block(8,9,16,2,light)
    box(9,10,15,1,mid)
    block(16,6,2,8,light)
    box(16,7,2,2,gem)
    box(11,15,3,2,mid)
    box(21,15,2,2,mid)
    if(role==='paladin'){
      for (const side of [-1,1]) {
        const x=16+side*8
        pixelLine(x,9,x+side*4,4,ink,3)
        pixelLine(x,9,x+side*4,4,ivory,2)
        pixelLine(x,10,x+side*4,8,gold,2)
      }
    } else {
      block(11-wind,2,7+wind,3,gem)
      box(9-wind,3,4,3,gem)
      box(10-wind,5,2,2,gem)
      box(13-wind,2,4,1,ivory)
    }
  } else if(role==='fox') {
    for (const side of [-1,1]) {
      const x=15+side*6
      pixelLine(x,8,x+side*2,2,ink,3)
      pixelLine(x-side,7,x+side*2,3,mid,3)
      pixelLine(x+1,8,x+side*2+1,4,ivory)
      box(x,10,3,2,light)
      box(x,14,3,2,ivory)
      box(x+side,13,2,1,mid)
    }
    box(14,15,7,2,ivory)
    box(17,15,2,1,ink)
    box(20,12,2,3,ink)
    box(20,12,1,1,ivory)
    box(15,8,4,2,dark)
    box(16,7,2,4,gem)
  } else if(role==='smith') {
    block(8,8,16,3,steel)
    box(8,10,16,1,mid)
    block(14,6,5,5,dark)
    pixelLine(18,4,15,8,gem,2)
    pixelLine(18,8,16,11,ivory)
    block(8,12,4,5,mid)
    box(9,13,2,3,gem)
    box(13,12,10,2,dark)
    box(14,12,3,1,gem)
    box(18,12,2,1,gem)
    box(12,15,10,4,dark)
    box(13,15,3,3,steel)
    box(20,15,2,3,steel)
    box(15,18,5,3,light)
    box(16,18,2,4,steel)
  } else if(role==='sol') {
    // 日冠、面纱、两侧的流苏
    block(9,7,14,3,light)
    for (const x of [10,15,20]) {
      const y=x===15 ? 1 : 3
      block(x,y+1,3,6-y,light)
      box(x+1,y,1,6-y,gem)
    }
    box(16,6,3,4,mid)
    box(17,7,1,2,ivory)
    box(10,10,2,7,gold)
    box(12,15,11,2,mid)
    box(13,15,9,1,light)
  } else if(role==='shooter') {
    for (const x of [9,20]){
      block(x,5,3,5,mid)
      box(x+1,4,2,2,ink)
      box(x+1,6,1,3,dark)
    }
    box(11,10,12,2,light)
    box(11,12,3,2,mid)
    box(16,11,3,3,mid)
    box(11,14,3,2,ivory)
    box(21,14,3,2,ivory)
    box(13,15,9,2,ivory)
    box(17,14,2,2,ink)
  } else if(role==='mage'){
    // 镶金月冠与漂浮的星屑
    const star = step < 0 ? bob : lift
    pixelLine(10,5,6,1,ink,2)
    pixelLine(10,5,6,1,gold)
    box(4,10+star,3,1,gem)
    box(5,9+star,1,3,ivory)
    box(23,3+star,3,1,gold)
    box(24,2+star,1,3,ivory)
    block(6,9,20,2,dark)
    box(7,9,18,1,light)
    block(12,4,8,3,mid)
    box(10,7,12,2,gold)
    block(10,2,7,2,mid)
    box(9,3,3,2,light)
    box(17,7,3,2,gem)
    box(18,6,1,4,ivory)
    box(9,9,14,1,gold)
    if(attack) {
      box(24,13,5,1,gem)
      box(26,11,1,5,ivory)
    }
  } else if(role==='druid'||role==='berserker'){
    for (const side of [-1,1]){
      const x=15+side*7
      pixelLine(x,9,x+side*3,6,ink,3)
      pixelLine(x+side*3,6,x+side*3,3,ink,3)
      pixelLine(x,9,x+side*3,6,gold,2)
      pixelLine(x+side*3,6,x+side*3,3,ivory,2)
      if(role==='druid'){
        pixelLine(x+side*2,5,x,3,gold,2)
        box(x,8,3,6,mid)
        box(x-1,9,4,2,light)
      }
    }
    box(11,9,12,2,dark)
    box(16,8,3,3,gem)
    box(17,8,1,2,ivory)
    if (role==='berserker') {
      box(12,15,11,3,mid)
      box(14,17,7,2,dark)
      box(16,15,3,1,ink)
      box(14,3,4,4,gem)
    }
  } else if(role==='gunner'){
    for (const x of [11,19]){
      block(x,7,5,4,gold)
      box(x+1,8,3,3,gem)
      box(x+1,8,2,1,ivory)
    }
    box(8,11,3,5,dark)
  } else {
    block(12,4,7,2,mid)
    box(14,4,4,1,light)
    box(15,9,5,2,dark)
    box(17,8,2,3,gem)
    box(12,15,11,2,dark)
    if(role==='sniper') block(19,11,4,3,gem)
  }
  box(11,17,11,2,gem)
  box(14,19,4,1,gem)
  box(12,17,4,1,ivory)
  // 手持物沿动作轨迹前伸、上挑或回收。
  const hand=22+thrust
  const h=21-(attack ? 2 : 0)
  const top=attack ? [18,29,29,27][frame-8] : 26
  if(role==='fox'){
    const grip = frame===8 ? 21 : hand
    for (const side of [-1,1]) {
      pixelLine(grip,h+side*6,grip+3,h,ink,3)
      pixelLine(grip,h+side*6,grip+3,h,mid,2)
      pixelLine(grip,h+side*6,grip-(frame===8?7:3),h,gem)
      box(grip-1,h+side*6,3,2,ivory)
    }
    box(hand-3,h,9,1,ivory)
    box(hand+4,h-1,2,3,gem)
  } else if(role==='sol'){
    const center = Math.min(24,frame===8 ? hand+3 : hand+1)
    const cy = h-1-bob
    for (const side of [-1,1]) {
      pixelLine(center-4,cy,center,cy+side*5,ink,3)
      pixelLine(center+4,cy,center,cy+side*5,ink,3)
      pixelLine(center-4,cy,center,cy+side*5,gold,2)
      pixelLine(center+4,cy,center,cy+side*5,gem,2)
    }
    box(center,cy-1,2,4,ivory)
    box(center-2,cy,6,1,gem)
    if (attack) box(center-3,cy,10,1,ivory)
  } else if(role==='smith'){
    const tip = frame===9 ? 16 : frame===8 ? 15 : 12
    const head = Math.max(23,Math.min(25,top))
    pixelLine(hand-2,h+5,head,tip,ink,3)
    pixelLine(hand-2,h+5,head,tip,gold)
    block(head-4,tip,9,7,mid)
    box(head-4,tip,9,1,ivory)
    for (const side of [-1,1]) box(head-1+side*3,tip,2,7,steel)
    box(head-2,tip+1,4,5,dark)
    pixelLine(head+1,tip+1,head-1,tip+3,gem)
    pixelLine(head+1,tip+3,head-1,tip+5,ivory)
  } else if(role==='shooter'){
    for(const side of [-1,1]){
      pixelLine(hand-2,h+side*7,hand+4,h,ink,2)
      pixelLine(hand-2,h+side*7,hand+4,h,gold)
      pixelLine(hand-2,h+side*7,hand-(frame===8?8:3),h,ivory)
    }
    if (frame!==9) {
      box(hand-4,h,10,1,ivory)
      box(hand+4,h-1,2,3,gem)
    }
  } else if (role==='gunner'||role==='sniper'){
    const size = role==='gunner' ? 6 : 3
    block(hand-3,h-size+1,9,size,'#344257')
    box(hand-2,h-size+1,7,1,steel)
    box(hand+3,h-size,2,size+2,gold)
    if (role==='sniper') block(hand,h-5,4,2,gem)
  } else if (role==='assassin'||role==='lancer') {
    const long=role==='lancer'
    pixelLine(hand-2,h+3,top,long?5:12,ink,3)
    pixelLine(hand-2,h+3,top,long?5:12,long?gold:steel,2)
    pixelLine(hand+1,h-2,top,long?5:12,ivory)
    box(hand-1,h-2,5,2,gem)
    if (long) block(top-1,4,3,4,ivory)
    else pixelLine(elbow,22,elbow-5,17,steel,2)
  } else {
    const magic=role==='mage'||role==='druid'
    const tip=attack && frame===9 ? 16 : 10
    pixelLine(hand-1,h+5,top,tip,ink,3)
    pixelLine(hand-1,h+5,top,tip,gold,1)
    if(magic){
      block(top-2,tip-1,5,5,gem)
      box(top,tip-3,1,9,ivory)
      box(top-2,tip+1,5,1,ivory)
      if(role==='druid') box(top-4,tip+2,3,2,light)
    } else {
      block(top-3,tip,6,5,steel)
      box(top-2,tip,5,1,ivory)
      box(top-1,tip,2,5,role==='paladin'?gold:dark)
      if(role==='berserker') {
        box(top+2,tip-1,2,7,ivory)
        block(5,17,4,6,steel)
        box(7,21,2,6,gold)
      }
    }
  }
  block(hand,h,2,2,light)
  return canvas
}

export function heroSheet(role: PixelHero) {
  const canvas = document.createElement('canvas')
  canvas.width = HERO_SIZE * HERO_FRAMES
  canvas.height = HERO_SIZE
  const ctx = canvas.getContext('2d')!
  for(let i=0; i<HERO_FRAMES; i++) ctx.drawImage(renderHero(role,i),i*HERO_SIZE,0)
  return canvas
}
