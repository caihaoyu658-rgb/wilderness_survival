import type Phaser from 'phaser'
import type { TrialState } from '../../../shared/protocol'
import { fillRing } from './encounterEffects'
import { dragonHint, paintDragon } from './dragonFx'

type G = Phaser.GameObjects.Graphics
type Position = { x: number; y: number }
type Marker = TrialState['points'][number]
const AQUA = 0x65ffe3, GOLD = 0xffcd59, CORAL = 0xff5551
const TAU = Math.PI * 2

/** 机关时钟只做预告与插值，伤害、载物、计数一律等服务端。 */
export function trialHint(t: TrialState, left: number, self: string, bossMode = false) {
  const wait = Math.ceil(left / 1000) + '秒'
  switch (t.kind) {
    case 'zodiac': return t.strike?.name ?? (left > 0 ? '反击窗口 · ' + wait : '留意首领蓄力')
    case 'dragon': return dragonHint(t,left,self)
    case 'pearls':
      return (t.points.some(p => p.carrier === self) ? '携珠返回中央' : '拾取珍珠') + ' · ' + t.progress + '/3'
    case 'escort': return '伴行护送 ' + t.progress + '%'
    case 'tide': return (t.cycle % 2 ? '←' : '→') + ' 穿青色浪口'
    case 'whirlpool': return '引怪入涡 · ' + wait
    case 'tiles': return '离开橙格 · ' + wait
    case 'shade': return (bossMode ? '入绿洲反击 · ' : '入青圈避暑 · ') + wait
    case 'beam': return left > 7000 ? '光束预热' : '避光束 · 圈内安全'
    case 'mirror': return t.period ? '镜阵反弹 · ' + wait + '后换位' : '入阵反弹敌弹'
    case 'bounty': return '击杀金冠回血'
    case 'buds': return '踩花回血 · 躲开爆裂'
    case 'chain': return '团队雷击 ' + t.progress + '/4' + (t.progress ? ' · 剩 ' + (left/1000).toFixed(1) + ' 秒' : ' · 5 秒内')
    case 'turrets': return '驻守炮台开火'
  }
}

function ring(g: G, p: Marker, color: number, time: number, progress = 0) {
  const {x,y,radius:r} = p
  g.fillStyle(0x092034, .23).fillCircle(x,y,r)
  g.fillStyle(color,.1).fillCircle(x,y,r)
  g.lineStyle(8,color,.16).strokeCircle(x,y,r)
  g.lineStyle(2,color,.95).strokeCircle(x,y,r)
  if (progress > 0) g.lineStyle(4,0xfff4b8).beginPath().arc(x,y,r-5,-TAU/4,TAU*(progress-.25)).strokePath()
  for (let i=0;i<4;i++) {
    const a = i*TAU/4 + time*.00055
    g.save().translateCanvas(x,y).rotateCanvas(a)
    g.fillStyle(color,.98).fillTriangle(r-11,0,r-2,-5,r-2,5)
    g.lineStyle(1.5,0xfffef0,.8).lineBetween(r+2,0,r+7,0)
    g.restore()
  }
}

function pearl(g:G, x:number, y:number, r:number) {
  g.fillStyle(0xbafff5,.28).fillCircle(x,y,r*1.6)
  g.fillStyle(0x144457).fillCircle(x,y,r+2)
  g.fillStyle(0xc3a2ff).fillCircle(x,y,r)
  g.fillStyle(0x90fff6).fillCircle(x,y-r*.14,r*.85)
  g.fillStyle(0xfffafb).fillCircle(x-r*.24,y-r*.37,r*.46)
}

function drawTide(g:G, t:TrialState, width:number, height:number, elapsed:number, time:number) {
  const {y,radius:r} = t.points[0]
  const sign = t.cycle%2 ? -1 : 1
  const x = (sign === 1 ? 0 : width) + sign * width * Math.max(0,elapsed-1600)/6000
  g.fillStyle(0x13d4c8,.13).fillRect(0,y-r,width,2*r)
  for (const edge of [y-r,y+r]) {
    g.lineStyle(2,AQUA,.8).lineBetween(0,edge,width,edge)
    for (let px=0;px<width;px+=46) {
      g.fillStyle(0xdcfff9,.82).fillTriangle(px,edge-5,px+10*sign,edge,px,edge+5)
    }
  }
  for (const [top,bottom] of [[0,y-r],[y+r,height]]) {
    g.fillStyle(0x00679d,.68).fillRect(x-25,top,50,bottom-top)
    g.lineStyle(4,CORAL).lineBetween(x+25*sign,top,x+25*sign,bottom)
    for (let py=top+8;py<bottom;py+=18) {
      const px = x+Math.sin(py*.078+time*.007)*7
      g.fillStyle(0x61ddff,.75).fillCircle(px,py,12)
      g.fillStyle(0xedfffa,.9).fillCircle(px+8*sign,py,5)
      g.fillStyle(0xa7ecff,.9).fillCircle(px-14*sign,py+6,2.5)
    }
  }
}

function drawTiles(g:G, t:TrialState, width:number, height:number, left:number) {
  const size = t.points[0].radius
  const danger = left < 1000
  const color = danger ? CORAL : 0xff922e
  const flash = t.cycle && left > t.period-300
  for (let i=0; i*size<width; i++) for (let j=0; j*size<height; j++) {
    const x=i*size,y=j*size
    if ((i+j+t.cycle)%2) {
      if (flash) {
        for (let k=1;k<4;k++) {
          const sx=x+k*32,sy=y+80
          g.fillStyle(0xfff7bd,.9).fillTriangle(sx-9,sy,sx,sy-32,sx+9,sy)
          g.fillStyle(0xd75341,.95).fillTriangle(sx,sy,sx,sy-32,sx+9,sy)
        }
      }
      continue
    }
    g.fillStyle(danger ? 0xf43532 : 0xdb4a12,danger ? .34 : .22).fillRect(x,y,size,size)
    g.lineStyle(2,color,.92).strokeRect(x+2,y+2,size-4,size-4)
    g.fillStyle(0xffef93,.9).fillRect(x+3,y+size-6,(size-6)*(1-left/t.period),3)
    for (let k=-1;k<=1;k++) {
      const sx=x+size/2+k*15,sy=y+size/2+6
      g.fillStyle(0x631c12,.8).fillTriangle(sx-7,sy,sx,sy-17,sx+7,sy)
      g.fillStyle(color).fillTriangle(sx-4,sy-1,sx,sy-13,sx+4,sy-1)
    }
  }
}

function drawBeam(g:G, core:Marker, elapsed:number, time:number) {
  const warm = elapsed<2000
  const angle = Math.max(0,elapsed-2000)*Math.PI/7000
  g.save().translateCanvas(core.x,core.y).rotateCanvas(angle)
  for (const sign of [-1,1]) {
    const from = sign*core.radius
    g.lineStyle(40,CORAL,warm ? .16 : .29).lineBetween(from,0,sign*1100,0)
    g.lineStyle(warm?2:10,warm?GOLD:0xff305d,.95).lineBetween(from,0,sign*1100,0)
    if (!warm) g.lineStyle(3,0xfff4ec).lineBetween(from,0,sign*1100,0)
    // 箭头指向下一刻将扫过的方向
    for (let k=145;k<1000;k+=98) {
      g.fillStyle(0xffdc9d,.95).fillTriangle(sign*k-6,sign*12,sign*k+6,sign*12,sign*k,sign*23)
    }
  }
  g.restore()
  ring(g,core,AQUA,time,warm?elapsed/2000:0)
}

function battery(g:G, p:Marker, time:number, mirror:boolean, powered:boolean) {
  const color = mirror ? 0xb9acff : GOLD
  ring(g,p,powered ? AQUA : color,time)
  g.save().translateCanvas(p.x,p.y)
  g.fillStyle(0x14263c,.9).fillCircle(0,0,23)
  g.lineStyle(2,color).strokeCircle(0,0,21)
  if (mirror) {
    g.rotateCanvas(Math.PI/4)
    g.fillStyle(0x7a5dd8).fillRect(-11,-11,22,22)
    g.fillStyle(0xc0faff).fillTriangle(-11,-11,11,-11,-11,11)
    g.lineStyle(2,0xfff3ff).strokeRect(-11,-11,22,22)
  } else {
    g.rotateCanvas(time*.001)
    for (let k=0;k<4;k++) {
      g.rotateCanvas(TAU/4)
      g.fillStyle(0x233459).fillRect(-7,-30,14,20)
      g.fillStyle(color).fillRect(-5,-27,10,16)
      g.fillStyle(0xfff7d0).fillRect(-5,-27,10,3)
    }
    pearl(g,0,0,powered?11:7)
  }
  g.restore()
}

/** 棋盘、水波和光束复用同一层 Graphics，点位随服务端快照更新，切关由 Scene 销毁。 */
export function paintTrial(
  g:G, t:TrialState, age:number, time:number, width:number, height:number,
  player:Position, locate:(id:string)=>Position|null, occupied:(p:Marker)=>boolean,
) {
  const left = Math.max(0,t.left-age), elapsed = t.period-left
  const a = t.points[0]
  const bob = Math.sin(time*.004)*3
  switch (t.kind) {
    case 'dragon': paintDragon(g,t,age,time,width,height,player,locate); break
    case 'pearls':
      ring(g,a,GOLD,time,t.progress/3)
      for (let i=0;i<3;i++) {
        const x=a.x+(i-1)*20
        g.fillStyle(0x224959,.9).fillCircle(x,a.y+33,9)
        if (i<t.progress) pearl(g,x,a.y+33,7)
      }
      for (const p of t.points.slice(1)) {
        if (!p.radius) continue
        if (p.carrier) {
          const unit = locate(p.carrier)
          if (unit) pearl(g,unit.x+25,unit.y-19+bob,8)
        } else {
          ring(g,p,AQUA,time)
          g.fillStyle(0x403053,.72).fillEllipse(p.x,p.y+14,36,10)
          pearl(g,p.x,p.y-1+bob,13)
        }
      }
      break
    case 'escort': {
      const end = t.points[1]
      const d = Math.hypot(end.x-a.x,end.y-a.y)
      g.save().translateCanvas(a.x,a.y).rotateCanvas(Math.atan2(end.y-a.y,end.x-a.x))
      for (let px=40+(time*.06)%40; px<d-20; px+=40) {
        g.lineStyle(3,0xffefad,.88).lineBetween(px,-6,px+7,0).lineBetween(px+7,0,px,6)
      }
      g.restore()
      ring(g,end,GOLD,time)
      ring(g,a,occupied(a)?AQUA:GOLD,time)
      g.save().translateCanvas(a.x,a.y+bob)
      g.fillStyle(0xffb940,.22).fillCircle(0,0,32)
      g.fillStyle(0x492d4d).fillRoundedRect(-16,-23,32,43,9)
      g.fillStyle(0xff9d46).fillRoundedRect(-13,-17,26,30,8)
      g.fillStyle(0xfff7b4).fillEllipse(0,-2,14,29)
      g.fillStyle(GOLD).fillRect(-10,15,20,3).fillRect(-2,20,4,7)
      g.restore()
      break
    }
    case 'tide': drawTide(g,t,width,height,elapsed,time); break
    case 'beam': drawBeam(g,a,elapsed,time); break
    case 'tiles': drawTiles(g,t,width,height,left); break
    case 'whirlpool':
      for (const p of t.points) {
        ring(g,p,AQUA,time,elapsed/t.period)
        const r = p.radius * left/t.period
        g.lineStyle(5,0xc6f8ff,.55).strokeCircle(p.x,p.y,r)
        for (let i=0;i<4;i++) {
          const angle = time*.003+i*TAU/4
          g.lineStyle(8,0x5ebfff,.54).beginPath()
          for (let j=0;j<=28;j++) {
            const x=p.x+Math.cos(angle-j*.096)*(6+j*4.6),y=p.y+Math.sin(angle-j*.096)*(6+j*4.6)
            if (j===0) g.moveTo(x,y)
            else g.lineTo(x,y)
          }
          g.strokePath()
        }
      }
      break
    case 'mirror': case 'turrets':
      for (const p of t.points) {
        battery(g,p,time,t.kind==='mirror',occupied(p))
        if (t.kind !== 'mirror' || !t.period) continue
        // 蚀日镜宫终局的两座镜阵每次旋转九十度。换位前用虚线标出下个落点。
        g.lineStyle(4,left < 1500 ? CORAL : GOLD,.95).beginPath()
          .arc(p.x,p.y,p.radius-5,-TAU/4,(.75-left/t.period)*TAU).strokePath()
        if (left > 1500) continue
        const x = width/2 - (p.y-height/2), y = height/2 + (p.x-width/2)
        g.lineStyle(3,0xb9acff,.85)
        for (let i=0;i<16;i++) {
          const angle = i*TAU/16
          g.beginPath().arc(x,y,p.radius,angle,angle+TAU/25).strokePath()
        }
      }
      break
    case 'shade':
      fillRing(g.fillStyle(0xff6a10,.1+.23*elapsed/t.period), a.x,a.y,a.radius,Math.hypot(width,height))
      ring(g,a,AQUA,time,elapsed/t.period)
      break
    case 'bounty': {
      const m = t.marked && locate(t.marked)
      if (!m) break
      g.save().translateCanvas(m.x,m.y)
      g.lineStyle(2,GOLD).strokeEllipse(0,10,65+bob,28)
      g.translateCanvas(0,-46+bob)
      g.fillStyle(0x412542,.88).fillCircle(0,0,16)
      g.fillStyle(GOLD).fillRect(-10,0,20,7)
      for (let i=-1;i<=1;i++) g.fillTriangle(i*6-4,1,i*6+4,1,i*11,i?-7:-11)
      g.fillStyle(0xff6f45).fillCircle(0,2,2.5)
      g.restore()
      break
    }
    case 'buds':
      for (const p of t.points) {
        const fraction = Math.max(0,(p.left??0)-age)/3000
        g.fillStyle(0xf23866,.15).fillCircle(p.x,p.y,p.radius)
        g.lineStyle(2,CORAL,.8).strokeCircle(p.x,p.y,p.radius)
        g.lineStyle(3,0xffc77e,.94).beginPath().arc(p.x,p.y,p.radius-4,-TAU/4,(.75-fraction)*TAU).strokePath()
        g.lineStyle(1,AQUA,.86).strokeCircle(p.x,p.y,38)
        for (let i=0;i<6;i++) {
          const angle = time*.002+i*TAU/6
          g.fillStyle(fraction<.33?CORAL:0xffb5f5).fillCircle(p.x+10*Math.cos(angle),p.y+10*Math.sin(angle),6)
        }
        g.fillStyle(0xffeb73).fillCircle(p.x,p.y,6)
      }
      break
    case 'chain':
      for (let i=0;i<t.progress;i++) {
        const angle = i*TAU/3+time*.003
        pearl(g,player.x+37*Math.cos(angle),player.y+37*Math.sin(angle),4)
      }
      break
  }
}

/** 运珠时只指向当前玩家能拾取的珠子，携带后只指向交付点。 */
export function objectives(t:TrialState,self:string,player:Position,locate:(id:string)=>Position|null) {
  const [a,...rest] = t.points
  switch (t.kind) {
    case 'dragon':
      if (t.dragon?.action === 'aim' && t.marked === self && !t.progress)
        return t.points.filter(p => p.carrier === 'ice')
      return t.points.filter(p => p.carrier === 'shelter')
    case 'pearls': return rest.some(p=>p.carrier===self) ? [a] : rest.filter(p=>p.radius && !p.carrier)
    case 'escort': case 'shade': case 'beam': return [a]
    case 'tide': return [{...a,x:player.x}]
    case 'mirror': case 'turrets': case 'whirlpool': return t.points
    case 'bounty': {
      const m = t.marked && locate(t.marked)
      return m ? [{...m,radius:34}] : []
    }
    default: return []
  }
}
