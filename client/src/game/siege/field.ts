import type { CardKind, Point, SiegeCard, SiegeEffect, SiegeInit, SiegeSpell, SiegeState, SiegeUnit } from '../../../../shared/siege'
import { blocked, buildings, core, distance, extraGuardian, flying, gateIndex, gateRadius, landing, onTerrain, price, region, spellInfo } from './cards'
import { gateName, lensBox, placementLimit } from './aim'
import { SWORD_FEET, SWORD_SIZE, isSwordHero, poseUrl, type SwordHero } from '../animeHeroes'
import { miniInvalidation, type scanFront } from '../compass'
import { SiegeCamera } from './camera'
import { march, towerFocus } from './preview'
import { createFiringArc } from './sight'
import { paintTerrain } from './terrain'
import { weather } from './weather'
import { loadSiegeArt, type ArtProgress } from './art'
import { hitTotals, meteorInTime, meteorWindow, type skillWindow } from './resonance'
import { beaconMark, impactSpark, brackets, crystalImpact, crystalScars, ferryGauge, swallowKnot, footDust, rubble, seal, shot, slash } from './sigils'
import { attackPush, fractureLevel, impactAngle, impactMs, keepRuins, recoil, ruinLifetime, strikeStyle, type Pulse, type Ruin } from './impact'
import { counterPhase, crest, ledger, lords } from './pact'
import { calls } from './stream'
import { feedback, lightEffects } from '../feedback'
import { battleTier, presets, renderSize } from '../quality'
import { lowFrameRate } from '../../net/lagMonitor'

type Motion = Point & {
  face:number; strike:number; hurt:number; moved:number; hp:number
  aimX:number; aimY:number; travel:number; step?:Point & {at:number}
}
type Burst = SiegeEffect & { at: number; source: string; total?: number }
function minor(e:SiegeEffect) {
  return e.kind==='attack' || e.kind==='arc' || e.kind==='art' || e.kind==='income'
}
type Aim = { screen?:Point; gate?:Point; touch:boolean }
const colors: Record<string,string> = {
  bolt:'#ffda62', frost:'#68deff', flare:'#ff812e', spring:'#58ffb2', hero:'#fff099',
  brute:'#ffcb5a', witch:'#d184ff', moth:'#e46cff', drake:'#ff743b', wisp:'#6fffdc',
}
const sizes: Record<string,number> = {
  bolt:86, frost:85, flare:90, wall:75, spring:74, bloom:68,
  imp:56, wolf:68, brute:85, witch:69, ram:74, moth:62, drake:76, wisp:65, hero:79,
}
const pi2 = Math.PI * 2
const loadImage = async (url: string) => {
  const img = new Image()
  img.src = url
  await img.decode()
  return img
}

/** 服务器负责碰撞和攻击。只插值画面，不用预测位置提交移动或判定扣血。 */
export class SiegeField {
  limited=false
  private quiet() { return this.limited || lightEffects() }
  readonly camera: SiegeCamera
  private art: Record<string,HTMLImageElement> = {}
  private c: CanvasRenderingContext2D
  private terrain = document.createElement('canvas')
  private overview = document.createElement('canvas')
  private markers = document.createElement('canvas')
  private markerState?:SiegeState
  private miniAt=-Infinity
  private depleted?:HTMLCanvasElement
  private readonly labels=new Map<string,HTMLCanvasElement>()
  private actors = new Map<string,Motion>()
  private drawOrder: SiegeUnit[] = []
  private bursts: Burst[] = []
  private spare: Burst[] = []
  private present = new Map<string,SiegeUnit>()
  private previous = new Map<string,SiegeUnit>()
  private ruins:Ruin[]=[]
  private readonly refreshMini = miniInvalidation()
  private readonly firingArc = createFiringArc()
  private readonly halos = new Map<string,HTMLCanvasElement>()
  private readonly poses = new Map<SwordHero,HTMLImageElement | null>()
  private front?: ReturnType<typeof scanFront>
  private mark?: {id:string; at:number; ally:boolean}
  private last = 0
  private corePulse?: Pulse & {at:number}
  private state?: SiegeState
  private readonly halo:string
  private quality = feedback.quality
  private tier = feedback.quality
  private adaptive = lowFrameRate.value
  private pixel=1 // 一个 CSS 像素对应的世界长度

  constructor(canvas: HTMLCanvasElement, public init: SiegeInit) {
    this.c = canvas.getContext('2d', {alpha:false})!
    this.halo=init.survival?crest(ledger(init.self)).color:'#ffed79'
    this.camera=new SiegeCamera(init)
    this.resize()
  }

  private resize() {
    this.quality=feedback.quality
    this.tier=battleTier(this.quality,this.limited)
    this.adaptive=lowFrameRate.value
    const size=renderSize(1600,1000,this.tier,this.adaptive)
    this.c.canvas.width=size.width
    this.c.canvas.height=size.height
  }

  async prepare(report: (progress: ArtProgress) => void) {
    const isles=this.init.map===1
    const map=this.init.zones ? (isles?'isles':'caldera') : 'map'+this.init.map
    this.art = await loadSiegeArt(map, report)
    paintTerrain(this.terrain,this.init,this.art)
    if (!isles && this.init.zones) {
      const r=region('ore',0)
      const tile=this.depleted=document.createElement('canvas')
      tile.width=tile.height=118
      const c=tile.getContext('2d')!
      c.filter='brightness(.58) saturate(.2)'
      c.drawImage(this.art[r.file]!,r.x,r.y,r.w,r.h,0,0,118,118)
    }
    // 小地图的地形只缩放一次；单位和法术按快照更新，视口跟随镜头。
    this.overview.width=320
    this.overview.height=200
    const overview=this.overview.getContext('2d',{alpha:false})!
    overview.imageSmoothingQuality='high'
    overview.drawImage(this.terrain,0,0,320,200)
    overview.fillStyle='#09152885'
    overview.fillRect(0,0,320,200)
  }

  // 守卫角色在首份快照才确定，不让无关皮肤拖住双方 ready。解码前/失败时用基础剑盾帧。
  private preparePose(role:SwordHero) {
    if (this.poses.has(role)) return
    this.poses.set(role,null)
    void loadImage(poseUrl(role)).then(sheet => this.poses.set(role,sheet)).catch(()=>{})
  }

  spotlight(id:string,ally:boolean) {
    this.mark={id,ally,at:performance.now()}
  }

  private effectBudget() { return this.quiet()?20:this.tier==='ultra'?64:42 }

  update(state: SiegeState, pulse?: Pulse, front?: ReturnType<typeof scanFront>) {
    this.front=front
    const now=performance.now()
    this.state=state
    // 纵坐标来自快照，帧间只插值显示位置，无需每帧复制并排序。
    this.drawOrder.length=0
    this.drawOrder.push(...state.units)
    this.drawOrder.sort((a,b)=>a.y-b.y)
    if (state.phase!=='playing' || state.tides?.offers?.length) this.corePulse=undefined
    else if (pulse) {
      const old=this.corePulse
      // 同批小怪的连击不覆盖首破和守护的起势。
      if (!old || now-old.at>=220 || old.kind==='tap' || (pulse.kind!=='tap' && old.kind!=='first'))
        this.corePulse={...pulse,at:now}
    }
    const prev=this.present, present=this.previous
    this.previous=prev
    this.present=present
    present.clear()
    for (const u of state.units) {
      if (!u.hp) continue
      if (u.role && isSwordHero(u.role)) this.preparePose(u.role)
      present.set(u.id,u)
      let a=this.actors.get(u.id)
      if (!a) {
        a={x:u.x,y:u.y,face:u.x>800?-1:1,strike:0,hurt:0,moved:0,hp:u.hp,aimX:0,aimY:0,travel:0}
        this.actors.set(u.id,a)
      }
      if (u.hp<a.hp) a.hurt=now
      a.hp=u.hp
    }
    for (const id of this.actors.keys()) if (!present.has(id)) this.actors.delete(id)
    const totals=state.effects.length?hitTotals(state.effects):undefined
    let budget=this.effectBudget()
    for (const fx of state.effects) {
      const actor=this.actors.get(fx.id)
      if (actor && (fx.kind==='attack' || fx.kind==='art' || fx.kind==='skill' || fx.kind==='heal' || fx.kind==='harvest')) {
        actor.strike=now
        const dx=fx.tx-fx.x, dy=fx.ty-fx.y
        const d=Math.hypot(dx,dy)
        if (Math.abs(dx)>5) actor.face=Math.sign(dx)
        actor.aimX=d?dx/d:0
        actor.aimY=d?dy/d:0
      }
      // 即便单包齐射超过显示预算，也先更新朝向、动作和合并伤害，只省略多余弹道。
      if (minor(fx) && budget--<=0) continue
      const source=present.get(fx.id)?.kind || prev.get(fx.id)?.kind || ''
      if (fx.kind==='death' && buildings.some(k=>k===source) && !this.quiet()) {
        this.ruins.push({x:fx.tx,y:fx.ty,kind:source,at:now})
      }
      const burst=this.spare.pop()
      if (burst) {
        // armor 是可选字段，复用对象时不要把上一座塔的重甲标记带到下一次强化。
        burst.armor=undefined
        Object.assign(burst,fx)
        burst.at=now
        burst.source=source
        burst.total=totals?.get(fx)
        this.bursts.push(burst)
      } else this.bursts.push({...fx,at:now,source,total:totals?.get(fx)})
    }
    if (this.ruins.length) {
      const occupied=state.units.filter(u=>u.hp && u.kind!=='hero' && buildings.includes(u.kind))
      this.ruins=keepRuins(this.ruins,now,occupied)
    }
  }

  private sprite(kind:string,x:number,y:number,size:number,frame=0,face=1,stretch=1) {
    const c=this.c
    const sheet=isSwordHero(kind)?this.poses.get(kind):undefined
    if (isSwordHero(kind) && !sheet) { kind='tank'; frame=frame>=8?1:0 }
    const guardian=extraGuardian(kind,frame)
    c.save()
    // 脚底固定：待机呼吸和塔身压缩不改变实际坐标。
    c.translate(x,y+(1-stretch)*size*.22)
    c.scale(face,stretch)
    if (sheet) {
      const s = sheet.naturalHeight
      c.drawImage(sheet, frame*s, 0, s, s, -SWORD_SIZE/2, -SWORD_SIZE*SWORD_FEET+4, SWORD_SIZE, SWORD_SIZE)
    } else if (guardian) {
      c.imageSmoothingEnabled=false
      c.drawImage(guardian,-size/2,-size*.78,size,size)
    } else {
      const r=region(kind,frame)
      c.drawImage(this.art[r.file]!,r.x,r.y,r.w,r.h,-size/2,-size*.78,size,size)
    }
    c.restore()
  }

  private ellipse(x:number,y:number,r:number,fill:string,stroke='',width=2,h=r) {
    const c=this.c
    c.beginPath()
    c.ellipse(x,y,Math.max(0,r),Math.max(0,h),0,0,pi2)
    if (fill) {c.fillStyle=fill; c.fill()}
    if (stroke) {c.lineWidth=width; c.strokeStyle=stroke; c.stroke()}
  }

  private glow(x:number,y:number,r:number,color:string) {
    if (!(r>0)) return
    // 缓存颜色而不是世界坐标；镜头缩放、透明度和混合模式仍由主画布处理。
    let tile=this.halos.get(color)
    if (!tile && this.halos.size>=32) {
      // 长局遇到额外色调时直接画渐变，不再反复创建临时画布。
      const halo=this.c.createRadialGradient(x,y,0,x,y,r)
      halo.addColorStop(0,color)
      halo.addColorStop(1,color.slice(0,7)+'00')
      this.c.fillStyle=halo
      this.c.fillRect(x-r,y-r,r*2,r*2)
      return
    }
    if (!tile) {
      tile=document.createElement('canvas')
      tile.width=tile.height=128
      const ctx=tile.getContext('2d')!
      const halo=ctx.createRadialGradient(64,64,0,64,64,64)
      halo.addColorStop(0,color)
      halo.addColorStop(1,color.slice(0,7)+'00')
      ctx.fillStyle=halo
      ctx.fillRect(0,0,128,128)
      this.halos.set(color,tile)
    }
    this.c.drawImage(tile,x-r,y-r,r*2,r*2)
  }

  private label(text:string,x:number,y:number,color:string,size=18) {
    this.paintLabel(this.c,text,x,y,color,size,Math.max(1,1/this.camera.zoom))
  }

  // 仅缓存少量重复的地标、状态和倒计时。跳字与连续变大的警告直接画，避免缓存抖动。
  private stamp(text:string,x:number,y:number,color:string,size=18) {
    const zoom=this.camera.zoom, scale=Math.max(1,1/zoom)
    if (zoom*this.c.canvas.width/1600>2) return this.label(text,x,y,color,size)
    const key=size+'|'+color+'|'+text
    let tile=this.labels.get(key)
    if (!tile) {
      if (this.labels.size>=32) {
        const oldest=this.labels.keys().next().value!
        tile=this.labels.get(oldest)!
        this.labels.delete(oldest)
      } else tile=document.createElement('canvas')
      const c=tile.getContext('2d')!
      c.font='bold '+size+'px "Microsoft YaHei", sans-serif'
      const width=Math.min(215,Math.ceil(c.measureText(text).width))+12
      tile.width=width*2
      tile.height=96
      c.scale(2,2)
      this.paintLabel(c,text,width/2,32,color,size,1)
      this.labels.set(key,tile)
    }
    const w=tile.width*.5*scale
    this.c.drawImage(tile,x-w/2,y-32*scale,w,48*scale)
  }

  private paintLabel(c:CanvasRenderingContext2D,text:string,x:number,y:number,color:string,size:number,scale:number) {
    c.font='bold '+Math.round(size*scale)+'px "Microsoft YaHei", sans-serif'
    c.textAlign='center'
    c.lineJoin='round'
    c.lineWidth=5*scale
    c.strokeStyle='#091630dc'
    c.strokeText(text,x,y,215*scale)
    c.fillStyle=color
    c.fillText(text,x,y,215*scale)
  }

  private bar(x:number,y:number,w:number,ratio:number,color:string) {
    const c=this.c
    const height=Math.max(6,2.4*this.pixel)
    w=Math.max(w,12*this.pixel)
    c.fillStyle='#0c172be6'
    c.beginPath()
    c.roundRect(x-w/2-2,y-2,w+4,height+4,4)
    c.fill()
    c.fillStyle=color
    c.fillRect(x-w/2,y,ratio*w,height)
    c.fillStyle='#ffffff73'
    c.fillRect(x-w/2,y,ratio*w,2)
  }

  private arc(p:Point,r:number,angle:number,sweep:number,color:string,width:number) {
    if (!(r>0)) return
    const c=this.c
    c.strokeStyle=color
    c.lineWidth=width
    c.beginPath()
    c.arc(p.x,p.y,r,angle,angle+sweep)
    c.stroke()
  }

  // 动画和判定共用服务端地表分段。桥面不放水光或喷发粒子。
  private landscape(now:number, s:SiegeState) {
    const c=this.c
    const water=this.init.map===1
    const lava=s.lavaMs<0
    const warn=!water && !lava && s.lavaMs<=this.init.config.tactics.lavaWarnMs
    const pulse=.5+.5*Math.sin(now/100)
    c.save()
    const cam=this.camera, simple=this.quiet()
    for (const z of this.init.zones) {
      if (z.x>cam.left+cam.width+40 || z.x+z.w<cam.left-40 ||
          z.y>cam.top+cam.height+80 || z.y+z.h<cam.top-40) continue
      if (simple) {
        // 低特效不逐点叠加渐变，仍明确区分预警、喷发和可通行的桥面。
        if (warn || lava) {
          c.fillStyle=warn?'#ffe87366':'#ff542b99'
          c.fillRect(z.x,z.y,z.w,z.h)
          c.strokeStyle=warn?'#ffe992':'#ffb668'
          c.lineWidth=2*this.pixel
          c.strokeRect(z.x,z.y,z.w,z.h)
        }
        continue
      }
      const n=water?Math.round(z.h/14):Math.ceil(z.w/11)
      for(let j=0;j<n;j++) {
        const seed=(j*37+z.x+z.y)*.375
        const t=((seed+now/(water?1950:690))%1+1)%1
        const x=z.x+z.w*(water ? .5+.36*Math.sin(seed*5.4) : (j+.5)/n)
        const y=z.y+z.h*(water?t:.5+.28*Math.cos(seed))
        if (water) {
          c.globalAlpha=.76*Math.sin(Math.PI*t)
          this.ellipse(x+3*Math.sin(t*pi2),y,4+3*Math.cos(seed),'#bafaff','',0,1.4)
        } else {
          c.globalAlpha=lava ? .34+.13*pulse : warn ? .2+.38*pulse : .52
          this.glow(x,y,lava?34:30,lava?'#ffb317':warn?'#fff461':'#470f28')
          c.globalAlpha=Math.sin(Math.PI*t)
          if (lava || warn || j%3===0) {
            const h=lava?54:warn?24:11
            this.ellipse(x+Math.sin(t*6+seed)*6,y-h*t,lava?3:2,'#fff7a7','',0,lava?5:2)
          }
        }
      }
    }
    c.restore()
    // 用飘落的樱花和向上漂浮的火星区分两处外场，粒子只作环境提示。
    const b=this.camera.bounds
    const count=simple?0:presets[this.quality].particles*(this.pixel>3?1:3)
    for(let i=0;i<count;i++) {
      const offset=now/(water?9100:5700)+i*.618
      const t=offset%1, j=Math.floor(offset)
      const x=b.x+(i*163+j*71)%b.w + 35*Math.sin(i+4*t)
      const y=b.y+i*119%b.h + (water?1:-1)*210*(t-.5)
      if (x<cam.left-18 || x>cam.left+cam.width+18 || y<cam.top-18 || y>cam.top+cam.height+18) continue
      c.save()
      c.globalAlpha=Math.sin(t*Math.PI)*.83
      c.translate(x,y)
      const scale=Math.min(1.8,Math.max(1,this.pixel*.64))
      c.scale(scale,scale)
      if (water) {
        // 缺口与淡色折面使花瓣在翻转时保持轮廓，避开亮白的技能标记。
        c.rotate(t*5+i)
        c.scale(1,.64+.36*Math.cos(i+t*pi2))
        c.beginPath()
        c.moveTo(-7,0)
        c.quadraticCurveTo(1,-8,7,-2)
        c.lineTo(4,0)
        c.lineTo(7,2)
        c.quadraticCurveTo(1,8,-7,0)
        c.fillStyle=i%2?'#ffc3d5':'#ffe0ed'
        c.fill()
        c.beginPath()
        c.moveTo(-6,0)
        c.quadraticCurveTo(0,5,4,0)
        c.fillStyle='#ef8fbb'
        c.fill()
      } else {
        c.rotate(Math.sin(4*t+i)*.42)
        c.beginPath()
        c.moveTo(0,8); c.lineTo(-2.5,-1); c.lineTo(0,-6); c.lineTo(2.5,-1)
        c.fillStyle='#ff9b39'
        c.fill()
        this.ellipse(0,-2,1.5,'#fff4b6','',0,3)
      }
      c.restore()
    }
    if (warn) {
      let last=-Infinity
      for(const z of this.init.zones) {
        if(z.x-last<170) continue
        last=z.x
        this.label('!',z.x+z.w/2,z.y+z.h/2+10,'#fff1a2',24+5*pulse)
      }
    }
  }

  private altars(now:number, s:SiegeState) {
    const c=this.c, o=s.objective, r=this.init.config.tactics.pointRadius
    const stone=region(this.init.map===1?'altar':'anvil')
    for(const [i,p] of this.init.points.entries()) {
      const active=i===o.index
      const taken=!!o.owner
      const color=o.contested?'#fff1a6':o.progress<0?'#ff775c':o.progress>0?'#62f5ff':'#ffe577'
      const d=active?Math.min(130,r*1.5):93
      c.save()
      if(!active) c.globalAlpha=.72
      this.ellipse(p.x,p.y+6,d*.47,'#20132976','',0,d*.43)
      c.drawImage(this.art.tactics!,stone.x,stone.y,stone.w,stone.h,p.x-d/2,p.y-d/2,d,d)
      c.restore()
      if (!active) {
        if(taken) this.stamp('下轮 '+Math.ceil(o.ms/1000)+'s',p.x,p.y+65,'#ffedc8',19)
        continue
      }
      const pulse=.5+.5*Math.sin(now/340)
      if (!taken || o.boostMs) this.glow(p.x,p.y,r+24*pulse,color+'71')
      this.ellipse(p.x,p.y,r,color+'20','#22213bce',7)
      this.ellipse(p.x,p.y,r,'',color,2)
      c.save()
      c.lineCap='round'
      for(let j=0;j<12;j++) this.arc(p,r-6,now/2200+j*pi2/12,.17,color,3)
      if(o.progress) {
        this.arc(p,r,-Math.PI/2,pi2*Math.abs(o.progress),o.progress<0?'#ff6649':'#48f2ff',8)
      }
      c.restore()
      const title=taken?(o.owner==='attack'?'攻方占领':'守方占领'):o.contested?'争夺中':(p.x<800?'西圣坛':'东圣坛')
      const extra=taken?(o.boostMs?' · '+Math.ceil(o.boostMs/1000)+'s':''):o.progress?' '+Math.floor(Math.abs(o.progress)*100)+'%':''
      this.stamp(title+extra,p.x,p.y+r+29,color,23)
    }
  }

  // 舟沿中路行驶，不参与碰撞。圈半径和位置全由快照给出，避免视觉与占领脱节。
  private ferry(now:number, f:NonNullable<SiegeState['ferry']>) {
    const c=this.c, {x,y,endX,radius:r}=f
    const light=f.leader==='attack'?'#ff9766':f.leader==='defend'?'#65f5f2':'#ffe39a'
    const still=this.quiet()
    const motion=still?0:now
    c.save()
    c.lineCap='round'
    c.strokeStyle=light
    c.lineWidth=4
    c.setLineDash([12,13])
    c.lineDashOffset=-motion/50
    c.beginPath()
    c.moveTo(x,y)
    c.lineTo(f.phase==='result' && f.leader==='attack'?core.x:endX,y)
    c.stroke()
    c.setLineDash([])
    this.ellipse(endX,y,14,'#16182e',light,3)
    if (f.phase!=='result') {
      this.ellipse(x,y,r,light+'21','#122234aa',8)
      this.ellipse(x,y,r,'',light,3)
      ferryGauge(c,f)
    }
    // 黄铜船骨、双燕结和一盏随阵营变色的灯。
    c.translate(x,y+Math.sin(motion/340)*3)
    c.scale(x<core.x?1:-1,1)
    if(!still) this.glow(0,-20,75,light+'9c')
    c.fillStyle='#40233b'
    c.strokeStyle='#ffe2a0'
    c.lineWidth=3
    c.beginPath()
    c.moveTo(-44,-6); c.quadraticCurveTo(0,9,48,-12); c.lineTo(25,13); c.lineTo(-26,13)
    c.closePath(); c.fill(); c.stroke()
    c.beginPath()
    c.moveTo(-18,1); c.lineTo(-18,-42); c.lineTo(14,-42); c.moveTo(0,-42); c.lineTo(0,-34)
    c.stroke()
    c.fillStyle=light
    c.beginPath()
    c.moveTo(0,-39); c.lineTo(14,-23); c.lineTo(0,-6); c.lineTo(-14,-23)
    c.closePath(); c.fill(); c.stroke()
    this.ellipse(0,-23,5,'#ffffe7')
    swallowKnot(c,-18,-42,light)
    c.restore()
  }

  private landmarks(now:number,hover:number) {
    const water=this.init.map===1, c=this.c
    const cam=this.camera, pad=Math.max(180,120/cam.zoom,gateRadius+36*this.pixel)
    const visible=(p:Point)=>p.x>=cam.left-pad && p.x<=cam.left+cam.width+pad &&
      p.y>=cam.top-pad && p.y<=cam.top+cam.height+pad
    for(const [i,g] of (this.init.gates??[]).entries()) {
      const exit=water ? this.init.exits?.[i] : undefined
      const color=water?'#87fff4':'#ffbd56'
      const focus=hover===i
      const showGate=focus || visible(g)
      // 高亮时引导线可能横跨视野，不能仅凭两个端点都在画外就跳过。
      if (!showGate && (!exit || !visible(exit))) continue
      c.save()
      if(exit && (focus || visible(exit))) {
        this.ellipse(exit.x,exit.y+12,64,'#06173699','',0,39)
        this.sprite('whirlpool',exit.x,exit.y+39,142)
        for(let j=0;j<3;j++) this.arc(exit,52+j*6,now/330+j*2,1.8,color,3)
        this.stamp((i?'南':'北')+'桥出口',exit.x,exit.y+98,color,19)
        if(focus) {
          c.beginPath()
          c.moveTo(g.x,g.y)
          c.quadraticCurveTo(800,i?1320:-320,exit.x,exit.y)
          c.strokeStyle='#124266d6'
          c.lineWidth=10
          c.stroke()
          c.setLineDash([22,15])
          c.lineDashOffset=-now/14
          c.strokeStyle=color
          c.lineWidth=5
          c.stroke()
          c.setLineDash([])
          this.ellipse(exit.x,exit.y,gateRadius,color+'33',color,3)
        }
      }
      if (!showGate) { c.restore(); continue }
      const r=gateRadius
      this.ellipse(g.x,g.y,r,focus?color+'80':'#12204647','#14213fbe',8)
      this.ellipse(g.x,g.y,r,'',color,3)
      for(let j=0;j<6;j++) this.arc(g,r-6,now/1800+j*pi2/6,.53,'#fffab4',4)
      this.sprite(water?'portal':'furnace',g.x,g.y+41,174)
      this.glow(g.x,g.y-16,60+10*Math.sin(now/250),color+'9a')
      if (!this.quiet()) for(let j=0;j<15;j++){
        const t=(now/1700+.23*j)%1
        this.ellipse(g.x+Math.sin(j*4.3+t)*53,g.y-110*t,3*Math.sin(t*Math.PI),water?'#ecffff':'#ffef94')
      }
      if (this.pixel>2) {
        const px=this.pixel
        c.translate(g.x,g.y+r+11*px)
        c.scale(px,px)
        c.fillStyle=focus?'#603816':'#08172de8'
        c.strokeStyle=color
        c.lineWidth=1
        c.beginPath()
        c.roundRect(-30,-9,60,18,8)
        c.fill()
        c.stroke()
        c.font='bold 11px "Microsoft YaHei", sans-serif'
        c.textAlign='center'
        c.fillStyle='#fff5cf'
        c.fillText(gateName(this.init.map,i)+' · 八折',0,4)
      } else {
        this.stamp(water?(i?'水门 → 南桥':'水门 → 北桥'):'熔炉 · 生命 +35%',g.x,g.y+82,water?'#b9ffff':'#fff4aa',22)
        this.stamp('召唤八折',g.x,g.y+122,'#ffeda5',19)
      }
      c.restore()
    }
  }

  private orderArea(p:Point, spell:SiegeSpell, now:number, ms?:number) {
    const c=this.c, info=spellInfo(spell,this.init.config)
    const {radius:r,color}=info
    const attack=spell==='drum'||spell==='meteor'||spell==='veil'
    const simple=this.quiet()
    const t=simple?0:now/850
    c.save()
    this.ellipse(p.x,p.y,r,color+'31','#15163692',6)
    this.ellipse(p.x,p.y,r,'',color,3)
    for(let j=0;j<8;j++) {
      const a=(attack?t:-t)+j*pi2/8
      this.arc(p,r-7,a,.45,color,4)
      this.ellipse(p.x+Math.cos(a)*r,p.y+Math.sin(a)*r,4,'#ffffd2')
    }
    if (ms!==undefined) {
      const motes=simple?0:this.pixel>3?8:22
      for (let i=0;i<motes;i++) {
        const u=(t+i*.26)%1, a=i*2.4, radius=r*(.4+.5*Math.sin(i+1)**2)
        const x=p.x+Math.cos(a)*radius, y=p.y+Math.sin(a)*radius
        c.globalAlpha=Math.sin(u*Math.PI)
        this.ellipse(x,y+(attack?-1:1)*30*u,3,color,'',0,attack?7:3)
      }
      c.globalAlpha=1
      if(spell==='meteor') {
        const remaining=Math.min(1,ms/Math.max(1,info.ms))
        this.ellipse(p.x,p.y,r*remaining,'#ff3c2642','#fff7bc',4)
        this.glow(p.x,p.y,simple?88:88+22*Math.sin(now/72),'#ff672995')
        if (feedback.reduced) this.sprite(spell,p.x,p.y+20,70)
        else this.sprite(spell,p.x+104*remaining,p.y-204*remaining+20,100)
      }
      const y=p.y-r<this.camera.top+48?p.y+r-9:p.y-r+3
      this.sprite(spell,p.x-58,y,38)
      const time=spell==='meteor'?(ms/1000).toFixed(1):Math.ceil(ms/1000)
      this.label(info.name+' '+time+'s',p.x+16,y,color,21)
    } else {
      this.glow(p.x,p.y,85,color+'88')
      this.sprite(spell,p.x,p.y+18,58)
    }
    c.restore()
  }

  // 只标出现在能命中的单位。陨星结算前可以走出范围，守护也可以在预警中补上。
  private spellPreview(p:Point,spell:SiegeSpell,s:SiegeState,now:number) {
    const init=this.init, rules=init.config.spells
    const {radius,color}=spellInfo(spell,init.config)
    this.orderArea(p,spell,now)
    const monsterAura=spell==='drum'||spell==='ice'
    let count=0, healing=0
    const mark=(at:Point,tone=color)=>{
      this.ellipse(at.x,at.y+3,40,tone+'60','#0a152f',5,17)
      this.ellipse(at.x,at.y+3,40,'',tone,3,17)
      count++
    }
    const strike=spell==='meteor'?meteorWindow(p,rules.meteorMs,s.units,buildings,rules,s.orders?.defend):undefined
    if (strike) {
      for (const u of strike.exposed) mark(u)
      for (const u of strike.guarded) mark(u,'#7af6ff')
    } else for(const u of s.units) {
      if(!u.hp || distance(u,p)>radius) continue
      const building=u.kind!=='hero' && buildings.includes(u.kind)
      if(monsterAura !== (!building && u.kind!=='hero')) continue
      if(spell==='veil' && (!building || u.kind==='wall')) continue
      if(spell==='heal') {
        if(u.hp===u.maxHp) continue
        healing+=Math.min(rules.healPower,u.maxHp-u.hp)
      }
      mark(u)
    }
    const crystal=spell==='ward' && distance(core,p)<=radius
    if(crystal) mark(core)
    let caption=strike?.label ?? (spell==='heal'?'预计回复 '+healing:spell==='veil'?'可停用 '+count+' 座':
      (crystal?'含水晶 · ':'')+'覆盖 '+count+' 个目标')
    const incoming=s.orders?.attack
    if (spell==='ward' && incoming?.spell==='meteor' && incoming.ms>0 && meteorInTime(s.ms,incoming.ms)) {
      const risk=meteorWindow(incoming,incoming.ms,s.units,buildings,rules,{...p,spell:'ward',ms:rules.wardMs})
      if (risk.total && !risk.harmless) {
        caption=rules.wardMs<=incoming.ms?'守护会提前失效':'落点内减伤 '+risk.guarded.length+'/'+risk.total
        for (const u of risk.exposed) brackets(this.c,u,Math.max(35,7*this.pixel),'#ff9958',Math.max(3,1.5*this.pixel))
      }
    }
    const cam=this.camera, pad=128/cam.zoom
    const x=Math.max(cam.left+pad,Math.min(cam.left+cam.width-pad,p.x))
    this.label(caption,x,p.y-cam.top<radius+38?p.y+radius+24:p.y-radius-16,'#fffcde',20)
    return caption
  }

  private gates(attack:boolean) {
    const c=this.c
    const r=attack?this.init.banRadius:this.init.buildRadius
    const color=attack?'#ffdfa2':'#8ffff7'
    c.beginPath()
    const b=this.camera.bounds
    if (!attack) c.rect(b.x,b.y,b.w,b.h)
    c.moveTo(core.x+r,core.y)
    c.arc(core.x,core.y,r,0,pi2)
    if (!attack) {c.moveTo(875,500);c.arc(800,500,75,0,pi2)}
    c.fillStyle=attack?'#61172e61':'#0914336e'
    c.fill('evenodd')
    c.setLineDash([14,8])
    this.ellipse(800,500,r,'',color,4)
    if (!attack) this.ellipse(800,500,75,'',color,3)
    c.setLineDash([])
    this.label(attack?'保护区外召唤':'光环内建造',800,500-r-12,color,21)
  }

  private forecast(origin:Point,kind:CardKind,now:number) {
    const c=this.c, s=this.state!
    const path=march(origin,kind,this.init,s)
    if (!path.length) {
      if(s.objective && !s.objective.owner && distance(origin,this.init.points[s.objective.index]!)<=this.init.config.tactics.pointRadius)
        this.label('驻守争夺圣坛',origin.x,origin.y-79,'#ffe49c',21)
      return
    }
    c.save()
    c.beginPath()
    c.moveTo(origin.x,origin.y)
    for(const p of path) c.lineTo(p.x,p.y)
    c.lineJoin='round'
    const width=Math.max(4,1.5*this.pixel)
    c.strokeStyle='#182441aa'
    c.lineWidth=width*2
    c.stroke()
    c.strokeStyle='#ffe7a4'
    c.lineWidth=width
    c.setLineDash([width*3,width*2])
    c.lineDashOffset=feedback.reduced?0:-now/30
    c.stroke()
    c.restore()
    let prev=origin
    const ignore=flying(kind)
    for(const p of path) {
      const n=Math.floor(distance(prev,p)/28)
      for(let j=1;j<n;j++) {
        const x=prev.x+(p.x-prev.x)*j/n, y=prev.y+(p.y-prev.y)*j/n
        if(!ignore && onTerrain({x,y},this.init))
          this.ellipse(x,y,7,this.init.map===1?'#5dddff':'#ff6438','#fff4af',2)
      }
      prev=p
    }
    brackets(c,prev,prev===core?72:Math.max(35,7*this.pixel),'#ffefad',Math.max(3,1.5*this.pixel))
  }

  /** 晨晶外侧的八片琥珀刻度分别对应八个方向。色彩之外，弧长和星钉也提示压力。 */
  private watchRing(now:number) {
    const front=this.front
    if (!front?.count) return
    const c=this.c
    const pulse=this.quiet()?0:Math.sin(now/180)
    const hue=front.urgent?'#ff7055':'#ffc976'
    c.save()
    c.translate(core.x,core.y)
    c.lineCap='round'
    for (const n of front.sectors) {
      if (n>0) {
        const spread=Math.min(.32,.14+n*.05)
        c.beginPath()
        c.arc(0,0,92,-spread,spread)
        c.lineWidth=12
        c.strokeStyle='#201831bd'
        c.stroke()
        c.lineWidth=5
        c.strokeStyle=hue
        c.stroke()
        const x=103+3*pulse
        c.fillStyle='#fff2bd'
        c.beginPath()
        c.moveTo(x-6,0); c.lineTo(x+5,-7); c.lineTo(x+3,0); c.lineTo(x+5,7)
        c.closePath(); c.fill()
      }
      c.rotate(Math.PI/4)
    }
    c.restore()
  }

  private crystal(now:number) {
    const c=this.c
    const hit=this.corePulse, sinceHit=hit?Math.max(0,now-hit.at):0
    const active=hit && sinceHit<impactMs[hit.kind]
    const tone=hit?.kind==='ward'?'#69fdef':hit?.kind==='first'?'#ffe59b':'#ff9965'
    const level=fractureLevel(this.state!.hp,this.init.config.core.maxHp)
    const critical=level===3
    const hue=critical?'#ff977f':'#8cffff'
    const reduced=this.quiet()
    const pulse=reduced ? 0 : Math.sin(now/460)
    if (this.state!.tides?.surgeMs) {
      const attack=this.init.self===this.init.attacker
      const hue=attack?'#ff9456':'#8affec'
      this.ellipse(800,500,96+5*pulse,hue+'24',hue,4,54)
      this.ellipse(800,500,116+7*pulse,'transparent',hue+'90',2,66)
    }
    this.glow(800,462,104,active && sinceHit<150 && !reduced?tone+'c4':hue+'95')
    this.watchRing(now)
    this.ellipse(800,500,60,'#00517055',hue,3,29)
    seal(c,core,73+2*pulse,hue,reduced?0:now/7100,Math.max(2.6,this.pixel))
    c.save()
    if(this.state!.units.some(u=>u.hp && Math.abs(u.x-800)<48 && u.y>=405 && u.y<500)) c.globalAlpha=.52
    const shift=active && !reduced?recoil(hit.kind,sinceHit):0
    const angle=active?impactAngle[hit.side]:0
    const x=800-shift*Math.cos(angle), y=486+4*pulse-shift*Math.sin(angle)
    this.sprite('core',x,y,137)
    crystalScars(c,x,y,level)
    c.restore()
    const motes=reduced?0:10
    for (let i=0;i<motes;i++) {
      const t=(i*.3+now/2100)%1
      this.ellipse(800+56*Math.cos(i*4.8+now/1130),507-130*t,1+2*Math.sin(t*Math.PI),'#e9ffff')
    }
    if (active) {
      crystalImpact(c,core,hit.kind,angle,sinceHit/impactMs[hit.kind],tone,reduced)
      if (hit.kind==='first') this.label('首破',800,347,tone,23)
    }
    this.bar(800,365,110,this.state!.hp/this.init.config.core.maxHp,active?tone:critical?'#ff8968':'#4decff')
  }

  private unit(u:SiegeUnit,a:Motion,now:number,selected:boolean) {
    const c=this.c
    const {x,y}=a, kind=u.kind, hero=kind==='hero'
    const tower=!hero && buildings.includes(kind)
    const mine=hero && u.name===this.init.self
    const size=sizes[kind]!*(u.boss?1.38:1)
    const attacking=a.strike && now-a.strike<260
    const moving=now-a.moved<130 && a.moved>0
    const airborne=flying(kind)
    const heavy=kind==='ram' || kind==='brute'
    const seed=Number(u.id.slice(1))||0
    const beat=feedback.reduced?0:airborne?now/90+seed:a.travel/(heavy?26:18)
    const stride=moving||airborne?Math.floor(beat)%2:0
    const lift=airborne?10+6*Math.sin(beat*1.5):moving?Math.abs(Math.sin(beat*Math.PI))*6:0
    const sword = u.role && isSwordHero(u.role)
    let frame = hero && attacking ? 1 : stride
    if (sword) {
      frame = attacking ? 8 + Math.floor(Math.max(0, now-a.strike) / 65)
        : moving ? 2 + Math.floor(now/65)%6 : Math.floor(now/490)%2
    }
    const color=mine?'#ffef77':hero || tower?'#63eaff':'#ff8062'
    if (selected) {
      const card:SiegeCard|undefined=hero?undefined:this.init.config[kind]
      const range=u.stats?.range ?? card?.range
      if (range && kind!=='spring') this.firingArc(c,a,range,this.init.obstacles,'#ffea8d')
      else if (range) this.ellipse(x,y,range,'#ffdb6b20','#ffea8d',2.5)
      if (card?.sight) {
        c.setLineDash([9,6])
        this.ellipse(x,y,card.sight,'','#ff9f7b',2.5)
        c.setLineDash([])
      }
      if (card?.skillRadius) this.ellipse(x,y,card.skillRadius,'#d473f522','#e3acff',3)
    }
    if (u.boss) {
      const lord=u.lord?lords[u.lord]:undefined
      const tone=lord?.color??'#ffbd67'
      if (!this.quiet()) this.glow(x,y-24,92,tone+'79')
      brackets(c,a,64,tone,u.stage===3?7:4)
      this.stamp(lord?.name??'夜巡首领',x,y+58,tone,21)
    } else if (u.mutation) {
      const gold=u.mutation==='gold'
      const tone=gold?'#ffdc66':u.mutation==='swift'?'#72ffe6':'#9ebdff'
      this.ellipse(x,y+5,size*.48,'',tone,3,size*.22)
      this.stamp(gold?'赏金':u.mutation==='swift'?'疾行':'坚壳',x,y+38,tone,17)
    }
    if (u.elite || u.armored) this.stamp(u.elite?'精英':'重甲',x,y+40,u.elite?'#ffe688':'#b2efff',17)
    if (a.step && !this.quiet()) {
      const t=Math.max(0,now-a.step.at)/335
      if (t<1) footDust(c,a.step,t)
    }
    this.ellipse(x,y+5,size*.39,'#1f142663',selected||mine?'#ffec78':color,selected?5:2,size*.16)
    if (mine) {
      this.ellipse(x,y+5,size*.51,'','#142035',9,size*.23)
      this.ellipse(x,y+5,size*.51,'',this.halo,5,size*.23)
    }
    if (this.init.map===1 && !airborne && onTerrain(a,this.init)) {
      const ripple=feedback.reduced ? .35 : now%820/820
      this.ellipse(x,y,24+ripple*24,'','#d0ffffcc',2,8+9*ripple)
    }
    if (u.slowMs) this.ellipse(x,y,32,'#97fbff7f','#aaffff',3,13)
    if (u.frozen || u.warded || u.evading) {
      const tone=u.frozen?'#9beaff':u.evading?'#a6ffef':'#ffe085'
      this.ellipse(x,y-size*.3,size*.51,tone+'30',tone,3,size*.58)
    }
    if (u.quick) this.arc(a,size*.5,Math.PI*.25,Math.PI*.5,'#ffb763',4)
    const push=attacking && !feedback.reduced && kind!=='spring'?attackPush(kind,now-a.strike):0
    const idle=!moving && !airborne && !tower && !attacking && !this.quiet()
    const stretch=idle?1+.023*Math.sin(now/(heavy?490:360)+seed*1.73):1+Math.min(0,push)*.011
    c.save()
    if (!this.quiet() && a.hurt>0 && now-a.hurt<135) c.filter='brightness(1.55)'
    this.sprite(u.role??kind,x+push*a.aimX,y-lift+push*a.aimY,size,frame,tower?1:a.face,stretch)
    c.restore()
    if (u.shieldMs) this.ellipse(x,y-24,51,'#ffe47d44','#ffdf6b',4)
    if (u.stats?.suppressed) {
      this.sprite('veil',x,y,59)
      this.stamp('停用',x,y+29,'#e6b4ff',17)
    }
    if (u.forged) {
      this.ellipse(x,y+2,size*.45,'','#ffd659',4,size*.2)
      this.sprite('furnace',x-size*.37,y+5,30)
    }
    if (tower && attacking) this.glow(x,y-size*.55,35,colors[kind]||'#fff8ad')
    const top=Math.max(this.camera.bounds.y+5,y-(sword ? 75 : size*.8)-lift-6)
    if (u.level===2) {
      const tone=u.path===1?'#7dffeb':u.path===2?'#edacff':u.armored?'#9edfff':'#ffce65'
      if (!this.quiet()) this.glow(x,y-size*.38,size*.64,tone+'55')
      // 披甲为冰蓝护板，强化为金色双翼；即使精简特效也保留轮廓。
      for (const side of [-1,1]) {
        const edge=x+side*size*.39
        c.beginPath()
        c.moveTo(edge,y-4)
        c.lineTo(edge+side*12,y-(u.armored?28:39))
        c.lineTo(edge-side*9,y-19)
        c.closePath()
        c.fillStyle=u.armored?'#275f8c':'#aa531f'
        c.fill()
        c.strokeStyle=tone
        c.lineWidth=2
        c.stroke()
      }
      this.ellipse(x+size*.31,y-4,13,'#162339',tone,2)
      this.stamp(u.path===1?'◆':u.path===2?'✧':u.armored?'盾':'Ⅱ',x+size*.31,y+2,tone,16)
    }
    if (hero || u.hp<u.maxHp || selected) this.bar(x,top,hero?70:54,u.hp/u.maxHp,color)
    if (hero) {
      const name=mine?'我':u.name || ''
      const b=this.camera.bounds
      this.stamp(name,Math.max(b.x+70,Math.min(b.x+b.w-70,x)),top<this.camera.top+27?y+36:top-9,color,20)
    }
    if (u.skillMs!==undefined && this.init.attacker===this.init.self) {
      if (!u.skillMs) this.stamp('ϟ',x+size*.36,top+19,'#fff474',26)
      else this.stamp(Math.ceil(u.skillMs/1000)+'',x+size*.36,top+19,'#e4e7ff',17)
    }
  }

  private effect(e:Burst,now:number) {
    const c=this.c
    // rAF 的时间戳偶尔早于刚到的网络帧，避免第一帧出现负半径。
    const age=Math.max(0,(now-e.at)/640)
    const t=feedback.reduced ? .55 : age
    const heal=e.kind==='heal'
    const color=heal?'#70ffb6':colors[e.source] || '#ff8958'
    const {tx,ty}=e
    // 省去视野外的光晕和粒子；有起止点的弹道仍保留，避免裁断跨屏攻击。
    const cam=this.camera, margin=Math.max(200,e.radius*1.6)
    if (Math.max(tx,e.x)<cam.left-margin || Math.min(tx,e.x)>cam.left+cam.width+margin ||
        Math.max(ty,e.y)<cam.top-margin || Math.min(ty,e.y)>cam.top+cam.height+margin) return
    c.save()
    c.globalAlpha=Math.min(1,(1-age)*2)
    if (e.kind==='beacon' || e.kind==='beaconLink' || e.kind==='riposte') {
      const counter=e.kind==='riposte', link=e.kind==='beaconLink'
      const hue=counter?'#ffd26c':link?'#ffebaf':'#74ffe8'
      const at=link?core:{x:tx,y:ty}
      const radius=e.radius*(.5+.55*t)
      const quiet=this.quiet()
      if (counter || link) {
        c.beginPath()
        c.moveTo(e.x,e.y-20)
        c.quadraticCurveTo((e.x+tx)/2,(e.y+ty)/2-(link?120:55),tx,ty-20)
        c.strokeStyle=hue+'92'
        c.lineWidth=quiet?4:14*(1-t)
        c.stroke()
        c.strokeStyle='#fffce6'
        c.lineWidth=3
        c.stroke()
      }
      this.ellipse(at.x,at.y,radius,hue+'1e',hue,4)
      if (!quiet) {
        seal(c,at,radius,hue,t*1.8,3)
        impactSpark(c,at.x,at.y,Math.atan2(ty-e.y,tx-e.x),t,hue,counter || link)
      }
      const title=counter?'破势 −'+e.amount:link?(e.amount?'双守同燃 +12':'破势就绪'):'烽火 +8'
      this.label(title,at.x,at.y-(link?144:68)-t*28,hue,counter?29:23)
    } else if (e.kind==='dash' || e.kind==='art' || e.kind==='duet') {
      const joined=e.kind==='duet'
      const hue=joined?'#ffda83':e.kind==='dash'?'#79ffe9':'#d6abff'
      c.strokeStyle=hue
      c.lineCap='round'
      c.lineWidth=joined?8:4
      c.beginPath()
      c.moveTo(e.x,e.y-14)
      c.lineTo(tx,ty-14)
      c.stroke()
      if (joined) {
        const mid={x:(e.x+tx)/2,y:(e.y+ty)/2}
        this.ellipse(mid.x,mid.y,e.radius,hue+'14',hue,4)
        if (!this.quiet()) seal(c,mid,e.radius*(.65+t*.35),hue,t,3)
        if (!this.quiet()) impactSpark(c,mid.x,mid.y,Math.atan2(ty-e.y,tx-e.x),t,'#ffda82',true)
      } else if (e.kind==='art') {
        if (!this.quiet() && e.amount) impactSpark(c,tx,ty,Math.atan2(ty-e.y,tx-e.x),t,'#ebbaff',false)
        this.ellipse(tx,ty,20+t*18,'',hue,3)
        if(e.amount) this.label('−'+e.amount,tx,ty-48-t*44,'#f7dbff',20)
      }
    } else if (e.kind==='resonate') {
      this.ellipse(tx,ty,e.radius*(.72+.28*t),'#7cf9ff12','#8affed',3)
    } else if (e.kind==='arc') {
      c.beginPath()
      c.moveTo(e.x,e.y-14)
      for (let i=1;i<6;i++) {
        const bend=this.quiet()?0:(i%2?9:-9)
        c.lineTo(e.x+(tx-e.x)*i/6+bend,e.y+(ty-e.y)*i/6-14-bend)
      }
      c.lineTo(tx,ty-14)
      c.strokeStyle='#558cff'
      c.lineWidth=6
      c.stroke()
      c.strokeStyle='#dcfcff'
      c.lineWidth=2
      c.stroke()
    } else if(e.kind==='ritual' || e.kind==='hope') {
      const tone=e.kind==='hope'?'#ffd57e':'#81eeff'
      const r=e.radius*(.4+.8*t)
      this.ellipse(tx,ty,r,tone+'15',tone,4)
      if (!this.quiet()) seal(c,e,r*.82,tone,t,2)
    } else if(e.kind==='melt' || e.kind==='rescue') {
      const aid=e.kind==='rescue'
      const tone=aid?'#91ffc2':'#ffe8ac'
      this.ellipse(tx,ty,e.radius*(.5+t),'',aid?tone:'#ff8e60',4)
      if (!aid) this.ellipse(tx,ty,e.radius*(1.2-t*.5),'','#84eaff',3)
      this.label(aid?'救援 +'+e.amount:'冰火连携',tx,ty-50-t*45,tone,21)
    } else if(e.kind==='life') {
      this.label((e.amount>0?'+':'')+e.amount,tx,ty-36-52*t,e.amount>0?'#95ffba':'#ffac7a',24)
    } else if (e.kind==='lava' || e.kind==='upgrade' || e.kind==='sell' || e.kind==='capture') {
      const lava=e.kind==='lava'
      const shade=lava?'#ff814d':e.kind==='upgrade'?'#ffda70':'#8effdf'
      const text=lava?'−'+e.amount:e.kind==='upgrade'?(e.armor?'重甲 Ⅱ':'强化 Ⅱ'):(e.kind==='capture'?'占领':'回收')+' +'+e.amount
      this.glow(tx,ty-14,55,shade+'bb')
      this.ellipse(tx,ty,e.radius*(.7+t),'',shade,4)
      this.label(text,tx,ty-62-48*t,shade,25)
    } else if (e.kind==='meteor'||e.kind==='restore'||e.kind==='gate') {
      const meteor=e.kind==='meteor', gate=e.kind==='gate'
      const tone=meteor?'#ff5723':gate?(this.init.map===1?'#83ffff':'#ffce4f'):'#81ff86'
      const r=e.radius
      this.glow(tx,ty,r*1.3,tone)
      this.ellipse(tx,ty,r*Math.sqrt(t),tone+'42','#fff4d0',6)
      if(gate) this.ellipse(e.x,e.y,r*(1-t),'',tone,8)
      const sparks=this.quiet()?0:this.pixel>3?8:24
      for(let j=0;j<sparks;j++) {
        const a=j*2.4, d=r*(.4+.6*Math.sin(j)**2)*(meteor?Math.sqrt(t):1)
        this.ellipse(tx+d*Math.cos(a),ty+d*Math.sin(a)-t*48,5*(1-t),'#fffbee','',0,8*(1-t))
      }
      this.label(meteor?'陨星':gate?(this.init.map===1?'越海突袭':'熔炉强化'):'复苏',tx,ty-70-t*55,'#fff6bc',25)
    } else if (e.kind==='skill') {
      // 岩甲只作用于自身，不把光环画成群体护盾。
      const shield=e.source==='brute'
      const radius=shield?48:e.radius
      const reach=radius*(.35+.65*Math.min(1,t*2.5))
      this.ellipse(tx,ty,reach,color+'28',color,3,shield?reach*.6:reach)
      if (!this.quiet()) {
        seal(c,e,reach*.82,color,(e.source==='witch'?-1:1)*t*.78,3)
        if (!shield) {
          this.arc(e,reach,-Math.PI+t*2,.92,'#fffada',5)
          this.arc(e,reach,t*2,.92,'#fffada',5)
        }
      }
    } else if (e.kind==='spawn' && e.source!=='hero') {
      const tone=buildings.some(k=>k===e.source)?'#95fff1':'#ffd78b'
      const r=38+24*Math.sin(t*Math.PI)
      seal(c,e,r,tone,t*.6,Math.max(3,this.pixel*1.3))
      if (!this.quiet()) this.glow(tx,ty-14,60*(1-t),tone+'99')
    } else if (e.kind==='order') {
      this.ellipse(tx,ty,e.radius*Math.min(1,t*1.35),'',e.id==='attack'?'#ffcc68':'#b7ffff',5)
    } else if (e.kind==='attack'||heal) {
      const melee=!heal && (e.source==='wolf' || e.source==='imp' || e.source==='brute' || e.source==='ram')
      const style=strikeStyle(e.source)
      const p=Math.min(1,t*640/style.travel)
      const h=buildings.some(k=>k===e.source)?50:26
      const dx=tx-e.x, dy=ty-22-e.y+h
      const x=e.x+dx*p, y=e.y-h+dy*p-style.arc*Math.sin(p*Math.PI)
      if (melee && p<1) {
        slash(c,e,{x:tx,y:ty},p,color)
      } else if (p<1) {
        if (!this.quiet()) this.glow(x,y,24,color)
        if (e.source==='frost' || e.source==='bolt' || e.source==='flare') {
          shot(c,x,y,dx,dy-style.arc*Math.PI*Math.cos(p*Math.PI),e.source,color)
        } else {
          c.strokeStyle=color
          c.lineWidth=5
          c.lineCap='round'
          c.beginPath()
          c.moveTo(x-dx*.14,y-dy*.14)
          c.lineTo(x,y)
          c.stroke()
          this.ellipse(x,y,6,'#fffbe2')
        }
      } else {
        // 强调实际重击，不伪造暴击或在低动态模式中抖屏。
        const heavy=!heal && e.amount>=12
        this.glow(tx,ty-22,heavy?50:33,color)
        if(heavy && e.total!==undefined && !this.quiet()) {
          this.ellipse(tx,ty-15,14+t*38,'transparent','#ffe9aa',3)
          for(let i=0;i<6;i++) {
            const a=i*pi2/6
            this.ellipse(tx+Math.cos(a)*t*60,ty-15+Math.sin(a)*t*60,3,'#ffb659')
          }
        }
        if (e.radius) this.ellipse(tx,ty,e.radius*(p+t)/2,color+'35',color,3)
        if (e.total!==undefined) {
          const big=!heal && e.total>=12
          const size=Math.max(big?28:22,Math.min(54,10*this.pixel*this.camera.zoom))
          const lift=heal?56+size:42
          this.label(e.total?(heal?'+':'−')+e.total:'抵挡',tx,ty-lift-t*55,heal?'#83ffb5':big?'#ffb890':'#fff0c3',size)
        }
      }
    } else if (e.kind==='income'||e.kind==='harvest') {
      this.label('+'+e.amount+' 生命源',e.x,e.y-50-t*55,'#90ffcb',24)
      if(e.kind==='harvest') this.sprite('source',e.x+(tx-e.x)*t,e.y+(ty-e.y)*t-30*Math.sin(t*Math.PI),30)
    } else {
      const r=(e.radius||54)*Math.sin(Math.min(t*1.6,1)*Math.PI/2)
      const shade=e.kind==='death'?'#ffbe8c':e.kind==='spawn'?'#fff0a5':color
      this.ellipse(tx,ty,r,shade+'32',shade,4)
      if(e.kind==='death' && buildings.some(k=>k===e.source) && !this.quiet()) {
        for(let i=0;i<7;i++) {
          const a=i*pi2/7
          const x=tx+Math.cos(a)*t*74, y=ty-20+Math.sin(a)*t*30-58*Math.sin(t*Math.PI)
          c.fillStyle=i%2?'#f5c077':'#82604d'
          c.fillRect(x,y,12*(1-t),9*(1-t))
        }
      }
      const sparks=this.quiet()?0:this.pixel>3?5:13
      for(let i=0;i<sparks;i++){
        const a=pi2*i/sparks+t*.5
        this.ellipse(tx+Math.cos(a)*r,ty+Math.sin(a)*r-t*29,5*(1-t),'#fffac8')
      }
    }
    c.restore()
  }

  drawMini(canvas:HTMLCanvasElement,now:number) {
    const s=this.state
    if(!s || !this.art.atlas || !canvas.width || !canvas.height) return
    const cam=this.camera,b=cam.bounds
    const markers=this.markers
    const resize=markers.width!==canvas.width || markers.height!==canvas.height
    const dirty=resize || s!==this.markerState
    // 新快照优先，纯镜头平移时最多每秒合成 30 次。限帧前不消费末次移动。
    if (!dirty && now-this.miniAt<1000/30) return
    if (!this.refreshMini(s,canvas,cam) && !dirty) return
    this.miniAt=now
    if (dirty) {
      if (resize) { markers.width=canvas.width; markers.height=canvas.height }
      this.paintMarkers(markers,s)
      this.markerState=s
    }
    const ctx=canvas.getContext('2d',{alpha:false})!
    const scale=canvas.width/b.w
    ctx.drawImage(markers,0,0)
    ctx.save()
    ctx.scale(scale,scale)
    ctx.translate(-b.x,-b.y)
    ctx.strokeStyle='#ffffffef'
    ctx.lineWidth=2.5/scale
    ctx.strokeRect(cam.left,cam.top,cam.width,cam.height)
    ctx.restore()
  }

  private paintMarkers(canvas:HTMLCanvasElement,s:SiegeState) {
    const ctx=canvas.getContext('2d',{alpha:false})!
    const b=this.camera.bounds
    const scale=canvas.width/b.w
    ctx.save()
    ctx.drawImage(this.overview,0,0,canvas.width,canvas.height)
    ctx.scale(scale,scale)
    ctx.translate(-b.x,-b.y)
    ctx.lineWidth=8
    const dot=(p:Point,r:number,fill:string,stroke='#101930')=>{
      ctx.beginPath()
      ctx.arc(p.x,p.y,r,0,pi2)
      ctx.fillStyle=fill
      ctx.fill()
      ctx.strokeStyle=stroke
      ctx.stroke()
    }
    for(const p of this.init.gates??[]) dot(p,75,'#1d253a',this.init.map===1?'#8effff':'#ffb841')
    if(this.init.map===1) for(const p of this.init.exits??[]) dot(p,32,'#68ffe8')
    const pads=s.pact?.beacons?.pads
    if (pads) for (const pad of pads) dot(pad,54,pad.by?'#77ffdf':'#ff913e','#fff4bf')
    if (s.pact?.danger) dot(s.pact.danger,130,'#ff744553',s.pact.danger.type==='eclipse'?'#ffdb77':'#ff856f')
    if(s.objective) {
      const p=this.init.points[s.objective.index]!
      dot(p,64,s.objective.owner==='attack'?'#f45546':s.objective.owner?'#51d5ff':'#ffe174','#fff7cd')
    }
    for(const tree of s.trees) if(!tree.readyMs && (tree.yield??0)>this.init.config.economy.harvest)
      dot(tree,32,'#78ff7a')
    for(const u of s.units) {
      if(!u.hp) continue
      if(u.kind==='hero') dot(u,36,u.name===this.init.self?'#fff76b':'#aae6ff','#fff')
      else if(buildings.includes(u.kind)) dot(u,22,'#58ecff')
      else if (u.forged) {
        dot(u,42,'#ffb545','#391923')
        dot(u,23,'#b32c25','#fff1ac')
      } else dot(u,24,'#ff664d')
    }
    if (this.front?.ally && this.init.self!==this.init.attacker) {
      const ally=this.front.ally
      const shade=ally.hp*3<=ally.maxHp?'#ff855b':'#56ffdc'
      dot(ally,Math.max(42,5/scale),shade,'#18293e')
      ctx.fillStyle='#12334a'
      ctx.fillRect(ally.x-3/scale,ally.y-1/scale,6/scale,2/scale)
      ctx.fillRect(ally.x-1/scale,ally.y-3/scale,2/scale,6/scale)
    }
    if (this.front?.lead) {
      const p=this.front.lead
      ctx.strokeStyle=this.front.urgent?'#ff977d':'#ffec98'
      ctx.lineWidth=2/scale
      ctx.beginPath()
      ctx.arc(p.x,p.y,Math.max(55,7/scale),0,pi2)
      ctx.stroke()
      ctx.lineWidth=8
    }
    dot(core,41,'#36e9ff','#e9ffff')
    if (s.call) dot(s.call,36,'#ffee80','#561749')
    if (s.cache!==undefined && s.trees[s.cache]) dot(s.trees[s.cache],26,'#92ffcd')
    if(s.ferry) {
      const f=s.ferry
      ctx.strokeStyle='#ffe1a0'; ctx.lineWidth=12
      ctx.beginPath(); ctx.moveTo(f.x,f.y); ctx.lineTo(f.endX,f.y); ctx.stroke()
      dot(f,62,f.leader==='attack'?'#ff824b':f.leader?'#63fff0':'#fff1a3','#291c39')
      dot(f,25,'#fffbd1','#805125')
    }
    if(s.orders) for(const [i,o] of [s.orders.attack,s.orders.defend].entries()) {
      if(!o.ms) continue
      const {radius,color}=spellInfo(o.spell||(i?'ice':'drum'),this.init.config)
      dot(o,radius,color+'55',color)
    }
    ctx.restore()
  }

  // 在本帧绘制完成后从画布另一侧取样，不读回像素、不改变相机和实际落点。
  private lens(at:Point,caption:string,invalid:boolean) {
    const c=this.c, canvas=c.canvas
    const box=lensBox(at,canvas.clientWidth)
    if (!box) return
    const {x,y,size,sx,sy,sw,sh,dx,dy,zoom}=box
    const scale=canvas.width/1600, unit=size/100
    const color=invalid?'#ff9378':'#91ffe2'
    c.save()
    c.setTransform(scale,0,0,scale,0,0)
    c.beginPath()
    c.roundRect(x,y,size,size,12*unit)
    c.clip()
    c.fillStyle='#081629'
    c.fillRect(x,y,size,size)
    c.drawImage(canvas,sx*scale,sy*scale,sw*scale,sh*scale,dx,dy,sw*zoom,sh*zoom)
    c.strokeStyle=color
    c.lineWidth=4*unit
    c.stroke()
    c.translate(x,y)
    c.scale(unit,unit)
    c.fillStyle='#081629ec'
    c.fillRect(2,76,96,22)
    c.fillStyle=color
    c.textAlign='center'
    c.font='bold 12px "Microsoft YaHei", sans-serif'
    c.fillText(caption,50,91,90)
    c.beginPath()
    c.arc(50,50,7,0,pi2)
    c.moveTo(38,50); c.lineTo(62,50)
    c.moveTo(50,38); c.lineTo(50,62)
    c.lineWidth=4
    c.strokeStyle='#081629'
    c.stroke()
    c.lineWidth=2
    c.strokeStyle=color
    c.stroke()
    c.restore()
  }

  draw(now:number,card:CardKind|undefined,aim:Aim,focus:string,aiming:SiegeSpell|''='',skill?:ReturnType<typeof skillWindow>) {
    const s=this.state
    if (!s || !this.art.atlas) return
    const c=this.c
    const dt=Math.max(0,now-this.last)
    const rate=1-Math.exp(-dt/48)
    this.last=now
    const cam=this.camera,b=cam.bounds
    const attack=this.init.self===this.init.attacker
    const touchAim=aim.touch ? aim.screen : undefined
    const hero=!attack && !touchAim ? s.units.find(u=>u.kind==='hero' && u.name===this.init.self) : undefined
    // 长按盯住按下时那一名单位，不因其他单位抢先靠近晨晶而来回跳镜头。
    if (this.mark && !touchAim) {
      const actor=this.actors.get(this.mark.id)
      if (actor) cam.followScout(actor,now)
    }
    const cursor=aim.gate ?? cam.frameCursor(aim.screen,dt,hero && (hero.hp?hero:core))
    // 点击、镜头、小地图仍使用 1600 × 1000 逻辑坐标，只在最后绘制时缩放。
    const tier=battleTier(feedback.quality,this.limited)
    if (this.quality!==feedback.quality || this.tier!==tier || this.adaptive!==lowFrameRate.value) this.resize()
    this.pixel=1600/(c.canvas.clientWidth || 1600)/cam.zoom
    const scale=cam.zoom*c.canvas.width/1600
    c.setTransform(scale,0,0,scale,-cam.left*scale,-cam.top*scale)
    c.drawImage(this.terrain,b.x,b.y)
    if (s.objective) {
      const ambient=lightEffects()?0:now
      this.landscape(ambient,s)
      if (!this.quiet()) weather(c,cam,this.init.variant??this.init.map,now)
      this.landmarks(ambient,card && attack && cursor?gateIndex(cursor,this.init):-1)
      this.altars(ambient,s)
    }
    if (this.ruins.length && !this.quiet()) {
      for (const mark of this.ruins) {
        const t=(now-mark.at)/ruinLifetime
        if (t>0 && t<1) rubble(c,mark,colors[mark.kind]??'#eca86a',t)
      }
    }
    if (card) this.gates(attack)
    if (s.ferry) this.ferry(now,s.ferry)
    if (s.orders) {
      if(s.orders.attack.ms) this.orderArea(s.orders.attack,s.orders.attack.spell||'drum',now,s.orders.attack.ms)
      if(s.orders.defend.ms) this.orderArea(s.orders.defend,s.orders.defend.spell||'ice',now,s.orders.defend.ms)
    }
    const margin=120*Math.max(1,1/cam.zoom)
    const right=cam.left+cam.width+margin, bottom=cam.top+cam.height+margin
    for(const tree of s.trees) {
      const {x,y,readyMs,progress}=tree
      if (x<cam.left-margin || x>right || y<cam.top-margin || y>bottom) continue
      this.ellipse(x,y+2,32,'#14291475','',0,13)
      if (this.depleted) {
        if (readyMs) c.drawImage(this.depleted,x-23.5,y-47*.78,47,47)
        else this.sprite('ore',x,y,80)
      } else this.sprite(readyMs?'stump':'tree',x,y,readyMs?61:93)
      if (progress) {
        this.bar(x,y+29,70,progress,'#ffdf6e')
        this.stamp('采集',x,y+58,'#ffedab')
      } else if (readyMs && !attack) this.stamp(Math.ceil(readyMs/1000)+'s',x,y-37,'#fff9df')
      else if (!readyMs) {
        if(!attack) this.sprite('source',x+27,y-57,29)
        if((tree.yield??0)>this.init.config.economy.harvest) this.stamp((s.cache!==undefined && tree===s.trees[s.cache]?'秘藏 +':'双倍 +')+tree.yield,x,y+37,'#b0ff8d',20)
      }
    }
    const pact=s.pact
    if (pact) {
      const b=pact.beacons
      if (b?.pads && b.radius) {
        for (const [i,pad] of b.pads.entries()) {
          const hue=pad.by?'#89ffe4':'#ffce75'
          const phase=this.quiet()?0:now/230
          beaconMark(c,pad,b.radius,pad.progress,!!pad.by,phase,i===1)
          const title=(i?'东烽':'西烽')+(pad.by?' · 已截':pad.progress?' · 点燃中':' · 敌×'+b.size)
          this.stamp(title,pad.x,pad.y+b.radius+24,hue,20)
        }
      }
      const d=pact.danger
      if (d && counterPhase(pact,!!hero?.hp && !hero.dashMs)==='now') {
        const caster=s.units.find(u=>u.hp && u.boss && u.lord===d.type)
        if (caster && b?.windowMs) {
          this.arc(caster,80,-Math.PI/2,pi2*d.ms/b.windowMs,'#ffdf7c',7)
          this.stamp('闪避破势',caster.x,caster.y-112,'#ffef99',23)
        }
      }
      if (d && d.type!=='rift' && d.type!=='drake') {
        const hue=d.type==='eclipse'?'#ffdc75':'#ff575a'
        this.ellipse(d.x,d.y,130,hue+'44',hue,4)
        this.arc(d,123,-Math.PI/2,pi2*d.ms/2400,'#fff9ed',6)
      }
      if (pact.hopeMs) {
        this.ellipse(core.x,core.y,111,'#fff08722','#ffdc79',5)
        this.arc(core,119,-Math.PI/2,pi2*pact.hopeMs/4000,'#fff4cb',7)
      }
      if (pact.spirits) for (const v of pact.spirits) {
        const y=v.y-22+(this.quiet()?0:Math.sin(now/245)*6)
        if (!this.quiet()) this.glow(v.x,y,48,'#77edff9b')
        this.ellipse(v.x,y,11,'#dafffb','#87eaff',3,16)
        this.ellipse(v.x,y+23,18,'','#91eeff',3,6)
      }
    }
    let crystalDrawn=false
    for (const u of this.drawOrder) {
      if(!crystalDrawn && u.y>=core.y) {
        this.crystal(now)
        crystalDrawn=true
      }
      const a=this.actors.get(u.id)
      if (!a) continue
      const delta=distance(u,a)
      if (delta>2) {
        a.moved=now
        if (Math.abs(u.x-a.x)>2 && now-a.strike>250) a.face=Math.sign(u.x-a.x)
      }
      a.x+=(u.x-a.x)*rate
      a.y+=(u.y-a.y)*rate
      // 按插值后真实走过的距离换步，掉帧和重定位时不补发尘土。
      const before=a.travel
      a.travel+=delta*rate
      if ((u.kind==='brute' || u.kind==='ram') && !this.quiet() && dt<160 && delta<60 &&
          Math.floor(a.travel/26)!==Math.floor(before/26) && !onTerrain(a,this.init)) {
        a.step={x:a.x,y:a.y,at:now}
      }
      const selected=u.id===focus && !card
      // 仍插值画外单位；镜头移动时不会从旧位置瞬移。选中单位可能有射程圈跨进画面。
      if (!selected && (a.x<cam.left-170 || a.x>cam.left+cam.width+170 ||
          a.y<cam.top-120 || a.y>cam.top+cam.height+170)) continue
      this.unit(u,a,now,selected)
    }
    if(!crystalDrawn) this.crystal(now)
    if (!attack && this.init.grove) for(const u of s.units) {
      if (u.kind!=='hero' || u.hp || !u.respawnMs || u.name===this.init.self ||
          this.init.bots?.includes(u.name??'')) continue
      this.ellipse(u.x,u.y,85,'#34cc8b22','#92ffccaa',2)
      if (u.rescueMs) this.arc(u,40,-Math.PI/2,pi2*u.rescueMs/1600,'#aaffd7',7)
      this.label(u.rescueMs?'救援中':'靠近救援',u.x,u.y-16,'#baffdf',21)
    }
    const cache=s.cache===undefined?undefined:s.trees[s.cache]
    if (cache && s.cacheMs) {
      brackets(c,cache,52,'#99ffd7',Math.max(3,2*this.pixel))
      this.stamp('秘藏 '+Math.ceil(s.cacheMs/1000)+'s',cache.x,cache.y-75,'#c8ffab',19)
    }
    if (s.ghost) {
      const g=s.ghost
      c.save()
      c.globalAlpha=.48
      this.sprite(g.kind,g.x,g.y,75)
      c.restore()
      this.ellipse(g.x,g.y,43,'#baffef20','#abf7ff',3,24)
      this.label('队友拟建',g.x,g.y+42,'#abf7ff',17)
    }
    if (s.call) {
      const p=s.call
      brackets(c,p,56+(this.quiet()?0:5*Math.sin(now/160)),'#ffe789',Math.max(4,2*this.pixel))
      this.label(calls[p.kind],p.x,p.y-65,'#ffe789',21)
    }
    if (this.mark) {
      const p=this.actors.get(this.mark.id)
      const t=Math.min(1,Math.max(0,now-this.mark.at)/1450)
      if (!p || (t>=1 && !cam.isScouting(now))) this.mark=undefined
      else {
        const size=this.quiet()?52:47+24*(1-t)**4
        brackets(c,p,Math.max(size,18*this.pixel),this.mark.ally?'#87ffeb':'#ffe48b',Math.max(4,2*this.pixel))
      }
    }
    if (skill) for (const p of skill.targets) {
      brackets(c,p,p===core?72:Math.max(35,7*this.pixel),skill.color,Math.max(4,1.7*this.pixel))
    }
    // 仅预算重复的装饰与普通弹道。首领预警、法术、合击和救援独立显示。
    let retained=0, budget=this.effectBudget()
    for (const e of this.bursts) {
      if (now-e.at>=640 || (minor(e) && budget--<=0)) {
        if (this.spare.length<96) this.spare.push(e)
        continue
      }
      this.bursts[retained++]=e
      this.effect(e,now)
    }
    this.bursts.length=retained
    if(aiming && cursor) {
      const caption=this.spellPreview(cursor,aiming,s,now)
      if (touchAim) this.lens(touchAim,caption,false)
    }
    if (card && cursor) {
      const reason=placementLimit(this.init,s.units,buildings) || blocked(cursor,this.init,s)
      const cost=price(card,cursor,this.init)
      const short=cost-(attack?s.attackSource:s.defendSource)
      const warning=reason || (short>0?'还差 '+short+' 生命源':'')
      const color=warning?'#ff725d':'#aeffe1'
      const stats: SiegeCard=this.init.config[card]
      const range=attack?stats.sight:stats.range
      const spawn=attack?landing(cursor,this.init):cursor
      if (range && !attack && !reason && card!=='spring') {
        this.firingArc(c,cursor,range,this.init.obstacles,color)
        const first=towerFocus(cursor,range,this.init,s)
        if (first) brackets(c,first,Math.max(35,7*this.pixel),'#ffed9c',Math.max(3,1.5*this.pixel))
      } else if (range) this.ellipse(spawn.x,spawn.y,range,color+'24',color)
      if(attack && !reason) this.forecast(spawn,card,now)
      this.ellipse(cursor.x,cursor.y,29,color+'77',color,4,15)
      const r=Math.max(46,10*this.pixel)
      seal(c,cursor,r,color,this.quiet()?0:now/3500,Math.max(3,1.4*this.pixel))
      if (spawn!==cursor) seal(c,spawn,r,color,0,Math.max(3,1.4*this.pixel))
      c.globalAlpha=.79
      this.sprite(card,spawn.x,spawn.y,sizes[card]!)
      c.globalAlpha=1
      if (warning) {
        c.save()
        c.translate(cursor.x,cursor.y)
        const d=r*.29
        c.beginPath()
        c.moveTo(-d,-d); c.lineTo(d,d)
        c.moveTo(d,-d); c.lineTo(-d,d)
        c.lineWidth=Math.max(5,this.pixel*2)
        c.lineCap='round'
        c.strokeStyle='#ff725d'
        c.stroke()
        c.restore()
      }
      const remote=attack && gateIndex(cursor,this.init)>=0
      if (touchAim) {
        const message=reason.length>8?'落点受阻':warning
        this.lens(touchAim,message || ((remote?'八折 · ':'')+cost+' 生命源'),!!warning)
      } else if(warning || remote) {
        const pad=135/cam.zoom
        this.label(warning || ('八折 · '+cost+' 生命源'),
          Math.max(cam.left+pad,Math.min(cam.left+cam.width-pad,cursor.x)),
          cursor.y<cam.top+100?cursor.y+52:cursor.y-88,warning?'#ffcac3':'#fff18d',20)
      }
    }
    return cursor
  }
}
