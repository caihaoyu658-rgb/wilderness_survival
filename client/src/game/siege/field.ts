import type { CardKind, Point, SiegeCard, SiegeEffect, SiegeInit, SiegeSpell, SiegeState, SiegeUnit } from '../../../../shared/siege'
import { blocked, buildings, core, distance, extraGuardian, flying, gateIndex, gateRadius, landing, onTerrain, price, region, spellInfo } from './cards'
import { SWORD_HEROES, SWORD_FEET, SWORD_SIZE, isSwordHero, poseUrl } from '../animeHeroes'
import { SiegeCamera } from './camera'
import { firingArc, march } from './preview'
import { paintTerrain } from './terrain'

type Motion = Point & { face: number; strike: number; hurt: number; moved: number; hp: number }
type Burst = SiegeEffect & { at: number; source: string }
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
const load = (file: string) => loadImage('/siege/' + file + '.png')

/** 服务器负责碰撞和攻击。只插值画面，不用预测位置提交移动或判定扣血。 */
export class SiegeField {
  readonly camera: SiegeCamera
  private art: Record<string,HTMLImageElement> = {}
  private c: CanvasRenderingContext2D
  private terrain = document.createElement('canvas')
  private overview = document.createElement('canvas')
  private actors = new Map<string,Motion>()
  private bursts: Burst[] = []
  private last = 0
  private coreHit = 0
  private hp?: number
  private state?: SiegeState

  constructor(canvas: HTMLCanvasElement, public init: SiegeInit) {
    this.c = canvas.getContext('2d', {alpha:false})!
    this.camera=new SiegeCamera(init)
    canvas.width=1600
    canvas.height=1000
  }

  async prepare() {
    const isles=this.init.map===1
    const [map, atlas, creatures, guardians, tactics, spells, ...poses] = await Promise.all([
      load(this.init.zones ? (isles?'isles':'caldera') : 'map'+this.init.map),
      load('atlas'), load('creatures'), load('guardians'), load('tactics'), load('spells'),
      ...SWORD_HEROES.map(role => loadImage(poseUrl(role))),
    ])
    this.art = {map, atlas, creatures, guardians, tactics, spells}
    SWORD_HEROES.forEach((role, i) => this.art[role] = poses[i])
    paintTerrain(this.terrain,this.init,this.art)
    // 小地图的静态图层只缩放一次，逐帧仅更新单位、法术和视口。
    this.overview.width=320
    this.overview.height=200
    const overview=this.overview.getContext('2d',{alpha:false})!
    overview.imageSmoothingQuality='high'
    overview.drawImage(this.terrain,0,0,320,200)
    overview.fillStyle='#09152885'
    overview.fillRect(0,0,320,200)
  }

  update(state: SiegeState) {
    const now=performance.now()
    const prev=this.state
    this.state=state
    if (this.hp !== undefined && this.hp>state.hp) this.coreHit=now
    this.hp=state.hp
    const present=new Set<string>()
    for (const u of state.units) {
      if (!u.hp) continue
      present.add(u.id)
      let a=this.actors.get(u.id)
      if (!a) {
        a={x:u.x,y:u.y,face:u.x>800?-1:1,strike:0,hurt:0,moved:0,hp:u.hp}
        this.actors.set(u.id,a)
      }
      if (u.hp<a.hp) a.hurt=now
      a.hp=u.hp
    }
    for (const id of this.actors.keys()) if (!present.has(id)) this.actors.delete(id)
    for (const fx of state.effects) {
      const actor=this.actors.get(fx.id)
      if (actor && (fx.kind==='attack' || fx.kind==='skill' || fx.kind==='heal' || fx.kind==='harvest')) {
        actor.strike=now
        if (Math.abs(fx.tx-fx.x)>5) actor.face=Math.sign(fx.tx-fx.x)
      }
      const source=state.units.find(u=>u.id===fx.id)?.kind || prev?.units.find(u=>u.id===fx.id)?.kind || ''
      this.bursts.push({...fx,at:now,source})
    }
  }

  private sprite(kind:string,x:number,y:number,size:number,frame=0,face=1) {
    const c=this.c
    const guardian=extraGuardian(kind,frame)
    c.save()
    c.translate(x,y)
    c.scale(face,1)
    if (isSwordHero(kind)) {
      const sheet = this.art[kind], s = sheet.naturalHeight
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
    const g=this.c.createRadialGradient(x,y,0,x,y,r)
    g.addColorStop(0,color)
    g.addColorStop(1,color.slice(0,7)+'00')
    this.c.fillStyle=g
    this.c.fillRect(x-r,y-r,r*2,r*2)
  }

  private label(text:string,x:number,y:number,color:string,size=18) {
    const c=this.c
    const scale=Math.max(1,1/this.camera.zoom)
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
    c.fillStyle='#0c172be6'
    c.beginPath()
    c.roundRect(x-w/2-2,y-2,w+4,10,4)
    c.fill()
    c.fillStyle=color
    c.fillRect(x-w/2,y,ratio*w,6)
    c.fillStyle='#ffffff73'
    c.fillRect(x-w/2,y,ratio*w,2)
  }

  private arc(p:Point,r:number,angle:number,sweep:number,color:string,width:number) {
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
    for (const z of this.init.zones) {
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
    for(let i=0;i<72;i++) {
      const offset=now/(water?9100:5700)+i*.618
      const t=offset%1, j=Math.floor(offset)
      const x=b.x+(i*163+j*71)%b.w + 35*Math.sin(i+4*t)
      const y=b.y+i*119%b.h + (water?1:-1)*210*(t-.5)
      c.save()
      c.globalAlpha=Math.sin(t*Math.PI)*.84
      c.translate(x,y)
      c.rotate(t*6+i)
      if(water) this.ellipse(0,0,5,'#ffd2e2','',0,2.4)
      else this.ellipse(0,0,2.2,'#ffcf64','',0,4.3)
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
        if(taken) this.label('下轮 '+Math.ceil(o.ms/1000)+'s',p.x,p.y+65,'#ffedc8',19)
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
      this.label(title+extra,p.x,p.y+r+29,color,23)
    }
  }

  private landmarks(now:number,hover:number) {
    const water=this.init.map===1, c=this.c
    for(const [i,g] of (this.init.gates??[]).entries()) {
      const exit=water ? this.init.exits?.[i] : undefined
      const color=water?'#87fff4':'#ffbd56'
      const focus=hover===i
      c.save()
      if(exit) {
        this.ellipse(exit.x,exit.y+12,64,'#06173699','',0,39)
        this.sprite('whirlpool',exit.x,exit.y+39,142)
        for(let j=0;j<3;j++) this.arc(exit,52+j*6,now/330+j*2,1.8,color,3)
        this.label((i?'南':'北')+'桥出口',exit.x,exit.y+98,color,19)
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
      const r=gateRadius
      this.ellipse(g.x,g.y,r,focus?color+'80':'#12204647','#14213fbe',8)
      this.ellipse(g.x,g.y,r,'',color,3)
      for(let j=0;j<6;j++) this.arc(g,r-6,now/1800+j*pi2/6,.53,'#fffab4',4)
      this.sprite(water?'portal':'furnace',g.x,g.y+41,174)
      this.glow(g.x,g.y-16,60+10*Math.sin(now/250),color+'9a')
      for(let j=0;j<15;j++){
        const t=(now/1700+.23*j)%1
        this.ellipse(g.x+Math.sin(j*4.3+t)*53,g.y-110*t,3*Math.sin(t*Math.PI),water?'#ecffff':'#ffef94')
      }
      this.label(water?(i?'水门 → 南桥':'水门 → 北桥'):'熔炉 · 生命 +35%',g.x,g.y+82,water?'#b9ffff':'#fff4aa',22)
      this.label('召唤八折',g.x,g.y+122,'#ffeda5',19)
      c.restore()
    }
  }

  private orderArea(p:Point, spell:SiegeSpell, now:number, ms?:number) {
    const c=this.c, info=spellInfo(spell,this.init.config)
    const {radius:r,color}=info
    const attack=spell==='drum'||spell==='meteor'||spell==='veil'
    const t=now/850
    c.save()
    this.ellipse(p.x,p.y,r,color+'31','#15163692',6)
    this.ellipse(p.x,p.y,r,'',color,3)
    for(let j=0;j<8;j++) {
      const a=(attack?t:-t)+j*pi2/8
      this.arc(p,r-7,a,.45,color,4)
      this.ellipse(p.x+Math.cos(a)*r,p.y+Math.sin(a)*r,4,'#ffffd2')
    }
    if (ms!==undefined) {
      for (let i=0;i<22;i++) {
        const u=(t+i*.26)%1, a=i*2.4, radius=r*(.4+.5*Math.sin(i+1)**2)
        const x=p.x+Math.cos(a)*radius, y=p.y+Math.sin(a)*radius
        c.globalAlpha=Math.sin(u*Math.PI)
        this.ellipse(x,y+(attack?-1:1)*30*u,3,color,'',0,attack?7:3)
      }
      c.globalAlpha=1
      if(spell==='meteor') {
        const remaining=ms/info.ms
        this.ellipse(p.x,p.y,r*remaining,'#ff3c2642','#fff7bc',4)
        this.glow(p.x,p.y,88+22*Math.sin(now/72),'#ff672995')
        this.sprite(spell,p.x+104*remaining,p.y-204*remaining+20,100)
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
    const mark=(at:Point)=>{
      this.ellipse(at.x,at.y+3,40,color+'60','#0a152f',5,17)
      this.ellipse(at.x,at.y+3,40,'',color,3,17)
      count++
    }
    for(const u of s.units) {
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
    const caption=spell==='heal'?'预计回复 '+healing:spell==='veil'?'可停用 '+count+' 座':
      spell==='meteor'?'圈内 '+count+' 个目标':(crystal?'含水晶 · ':'')+'覆盖 '+count+' 个目标'
    const cam=this.camera, pad=128/cam.zoom
    const x=Math.max(cam.left+pad,Math.min(cam.left+cam.width-pad,p.x))
    this.label(caption,x,p.y-cam.top<radius+38?p.y+radius+24:p.y-radius-16,'#fffcde',20)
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
    c.strokeStyle='#182441aa'
    c.lineWidth=8
    c.stroke()
    c.strokeStyle='#ffe7a4'
    c.lineWidth=4
    c.setLineDash([12,9])
    c.lineDashOffset=-now/30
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
    this.ellipse(prev.x,prev.y,15,'','#ffefad',4)
  }

  private crystal(now:number) {
    const c=this.c
    const flash=this.coreHit>0 && now-this.coreHit<180
    const pulse=Math.sin(now/460)
    this.glow(800,462,104,flash?'#ff6655':'#85fffe95')
    this.ellipse(800,500,60,'#00517055','#beffff',3,29)
    c.save()
    if(this.state!.units.some(u=>u.hp && Math.abs(u.x-800)<48 && u.y>=405 && u.y<500)) c.globalAlpha=.52
    this.sprite('core',800+(flash?Math.sin(now/11)*5:0),486+4*pulse,137)
    c.restore()
    for (let i=0;i<10;i++) {
      const t=(i*.3+now/2100)%1
      this.ellipse(800+56*Math.cos(i*4.8+now/1130),507-130*t,1+2*Math.sin(t*Math.PI),'#e9ffff')
    }
    this.bar(800,365,110,this.state!.hp/this.init.config.core.maxHp,flash?'#ff8968':'#4decff')
  }

  private unit(u:SiegeUnit,a:Motion,now:number,selected:boolean) {
    const c=this.c
    const {x,y}=a, kind=u.kind, hero=kind==='hero'
    const tower=!hero && buildings.includes(kind)
    const mine=hero && u.name===this.init.self
    const size=sizes[kind]!
    const attacking=a.strike && now-a.strike<260
    const moving=now-a.moved<130 && a.moved>0
    const airborne=flying(kind)
    const beat=now/(airborne?90:125)+Number(u.id.slice(1))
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
      if (range && kind!=='spring') firingArc(c,a,range,this.init.obstacles,'#ffea8d')
      else if (range) this.ellipse(x,y,range,'#ffdb6b20','#ffea8d',2.5)
      if (card?.sight) {
        c.setLineDash([9,6])
        this.ellipse(x,y,card.sight,'','#ff9f7b',2.5)
        c.setLineDash([])
      }
      if (card?.skillRadius) this.ellipse(x,y,card.skillRadius,'#d473f522','#e3acff',3)
    }
    this.ellipse(x,y+5,size*.39,'#1f142663',selected||mine?'#ffec78':color,selected?5:2,size*.16)
    if (this.init.map===1 && !airborne && onTerrain(a,this.init)) {
      const ripple=now%820/820
      this.ellipse(x,y,24+ripple*24,'','#d0ffffcc',2,8+9*ripple)
    }
    if (u.slowMs) this.ellipse(x,y,32,'#97fbff7f','#aaffff',3,13)
    const recoil=attacking?Math.sin((now-a.strike)/260*Math.PI):0
    c.save()
    if (a.hurt>0 && now-a.hurt<135) c.filter='brightness(1.8)'
    this.sprite(u.role??kind,x+(tower?0:recoil*9*a.face),y-lift-(tower?recoil*6:0),size,frame,tower?1:a.face)
    c.restore()
    if (u.shieldMs) this.ellipse(x,y-24,51,'#ffe47d44','#ffdf6b',4)
    if (u.stats?.suppressed) {
      this.sprite('veil',x,y,59)
      this.label('停用',x,y+29,'#e6b4ff',17)
    }
    if (u.forged) {
      this.ellipse(x,y+2,size*.45,'','#ffd659',4,size*.2)
      this.sprite('furnace',x-size*.37,y+5,30)
    }
    if (tower && attacking) this.glow(x,y-size*.55,35,colors[kind]||'#fff8ad')
    const top=Math.max(this.camera.bounds.y+5,y-(sword ? 75 : size*.8)-lift-6)
    if (u.level===2) {
      this.ellipse(x+size*.31,y-4,13,'#3c2750','#ffc957',2)
      this.label('Ⅱ',x+size*.31,y+2,'#ffe16a',16)
    }
    if (hero || u.hp<u.maxHp || selected) this.bar(x,top,hero?70:54,u.hp/u.maxHp,color)
    if (hero) {
      const name=mine?'我':u.name || ''
      const b=this.camera.bounds
      this.label(name,Math.max(b.x+70,Math.min(b.x+b.w-70,x)),top<this.camera.top+27?y+36:top-9,color,20)
    }
    if (u.skillMs!==undefined && this.init.attacker===this.init.self) {
      if (!u.skillMs) this.label('ϟ',x+size*.36,top+19,'#fff474',26)
      else this.label(Math.ceil(u.skillMs/1000)+'',x+size*.36,top+19,'#e4e7ff',17)
    }
  }

  private effect(e:Burst,now:number) {
    const c=this.c
    const t=(now-e.at)/640
    const heal=e.kind==='heal'
    const color=heal?'#70ffb6':colors[e.source] || '#ff8958'
    const {tx,ty}=e
    c.save()
    c.globalAlpha=Math.min(1,(1-t)*2)
    if(e.kind==='life') {
      this.label((e.amount>0?'+':'')+e.amount,tx,ty-36-52*t,e.amount>0?'#95ffba':'#ffac7a',24)
    } else if (e.kind==='lava' || e.kind==='upgrade' || e.kind==='sell' || e.kind==='capture') {
      const lava=e.kind==='lava'
      const shade=lava?'#ff814d':e.kind==='upgrade'?'#ffda70':'#8effdf'
      const text=lava?'−'+e.amount:e.kind==='upgrade'?'强化 Ⅱ':(e.kind==='capture'?'占领':'回收')+' +'+e.amount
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
      for(let j=0;j<24;j++) {
        const a=j*2.4, d=r*(.4+.6*Math.sin(j)**2)*(meteor?Math.sqrt(t):1)
        this.ellipse(tx+d*Math.cos(a),ty+d*Math.sin(a)-t*48,5*(1-t),'#fffbee','',0,8*(1-t))
      }
      this.label(meteor?'陨星':gate?(this.init.map===1?'越海突袭':'熔炉强化'):'复苏',tx,ty-70-t*55,'#fff6bc',25)
    } else if (e.kind==='order') {
      this.ellipse(tx,ty,e.radius*Math.min(1,t*1.35),'',e.id==='attack'?'#ffcc68':'#b7ffff',5)
    } else if (e.kind==='attack'||heal) {
      const p=Math.min(1,t*3)
      const h=buildings.some(k=>k===e.source)?50:26
      const x=e.x+(tx-e.x)*p, y=e.y-h+(ty-22-e.y+h)*p - 31*Math.sin(p*Math.PI)
      if (p<1) {
        c.strokeStyle=color
        c.lineWidth=5
        c.lineCap='round'
        c.beginPath()
        c.moveTo(x-(tx-e.x)*.14,y-(ty-e.y)*.14)
        c.lineTo(x,y)
        c.stroke()
        this.glow(x,y,24,color)
        this.ellipse(x,y,6,'#fffbe2')
      } else {
        this.glow(tx,ty-22,33,color)
        if (e.radius) this.ellipse(tx,ty,e.radius*(p+t)/2,color+'35',color,3)
        this.label(e.amount?(heal?'+':'−')+e.amount:'抵挡',tx,ty-42-t*55,heal?'#83ffb5':'#fff0c3',22)
      }
    } else if (e.kind==='income'||e.kind==='harvest') {
      this.label('+'+e.amount+' 生命源',e.x,e.y-50-t*55,'#90ffcb',24)
      if(e.kind==='harvest') this.sprite('source',e.x+(tx-e.x)*t,e.y+(ty-e.y)*t-30*Math.sin(t*Math.PI),30)
    } else {
      const r=(e.radius||54)*Math.sin(Math.min(t*1.6,1)*Math.PI/2)
      const shade=e.kind==='death'?'#ffbe8c':e.kind==='spawn'?'#fff0a5':color
      this.ellipse(tx,ty,r,shade+'32',shade,4)
      for(let i=0;i<13;i++){
        const a=pi2*i/13+t*.5
        this.ellipse(tx+Math.cos(a)*r,ty+Math.sin(a)*r-t*29,5*(1-t),'#fffac8')
      }
    }
    c.restore()
  }

  drawMini(canvas:HTMLCanvasElement) {
    const s=this.state
    if(!s || !this.art.atlas) return
    const ctx=canvas.getContext('2d',{alpha:false})!
    const cam=this.camera,b=cam.bounds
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
      else dot(u,24,'#ff664d')
    }
    dot(core,41,'#36e9ff','#e9ffff')
    if(s.orders) for(const [i,o] of [s.orders.attack,s.orders.defend].entries()) {
      if(!o.ms) continue
      const {radius,color}=spellInfo(o.spell||(i?'ice':'drum'),this.init.config)
      dot(o,radius,color+'55',color)
    }
    ctx.strokeStyle='#ffffffef'
    ctx.lineWidth=2.5/scale
    ctx.strokeRect(cam.left,cam.top,cam.width,cam.height)
    ctx.restore()
  }

  draw(now:number,card:CardKind|undefined,cursor:Point|undefined,focus:string,aiming:SiegeSpell|''='') {
    const s=this.state
    if (!s || !this.art.atlas) return
    const c=this.c
    const dt=Math.max(0,now-this.last)
    const rate=1-Math.exp(-dt/48)
    this.last=now
    const cam=this.camera,b=cam.bounds
    const attack=this.init.self===this.init.attacker
    if(!attack) {
      const hero=s.units.find(u=>u.kind==='hero'&&u.name===this.init.self)
      if(hero) cam.track(hero.hp?hero:core,dt)
    }
    c.setTransform(cam.zoom,0,0,cam.zoom,-cam.left*cam.zoom,-cam.top*cam.zoom)
    c.drawImage(this.terrain,b.x,b.y)
    if (s.objective) {
      this.landscape(now,s)
      this.landmarks(now,card && attack && cursor?gateIndex(cursor,this.init):-1)
      this.altars(now,s)
    }
    if (card) this.gates(attack)
    if (s.orders) {
      if(s.orders.attack.ms) this.orderArea(s.orders.attack,s.orders.attack.spell||'drum',now,s.orders.attack.ms)
      if(s.orders.defend.ms) this.orderArea(s.orders.defend,s.orders.defend.spell||'ice',now,s.orders.defend.ms)
    }
    for(const tree of s.trees) {
      const {x,y,readyMs,progress}=tree
      this.ellipse(x,y+2,32,'#14291475','',0,13)
      if (this.init.map===2 && this.init.zones) {
        if (readyMs) c.filter='brightness(.58) saturate(.2)'
        this.sprite('ore',x,y,readyMs?47:80)
        c.filter='none'
      } else this.sprite(readyMs?'stump':'tree',x,y,readyMs?61:93)
      if (progress) {
        this.bar(x,y+29,70,progress,'#ffdf6e')
        this.label('采集',x,y+58,'#ffedab')
      } else if (readyMs && !attack) this.label(Math.ceil(readyMs/1000)+'s',x,y-37,'#fff9df')
      else if (!readyMs) {
        if(!attack) this.sprite('source',x+27,y-57,29)
        if((tree.yield??0)>this.init.config.economy.harvest) this.label('双倍 +'+tree.yield,x,y+37,'#b0ff8d',20)
      }
    }
    let crystalDrawn=false
    for (const u of [...s.units].sort((a,b)=>a.y-b.y)) {
      if(!crystalDrawn && u.y>=core.y) {
        this.crystal(now)
        crystalDrawn=true
      }
      const a=this.actors.get(u.id)
      if (!a) continue
      if (distance(u,a)>2) {
        a.moved=now
        if (Math.abs(u.x-a.x)>2 && now-a.strike>250) a.face=Math.sign(u.x-a.x)
      }
      a.x+=(u.x-a.x)*rate
      a.y+=(u.y-a.y)*rate
      this.unit(u,a,now,u.id===focus && !card)
    }
    if(!crystalDrawn) this.crystal(now)
    this.bursts=this.bursts.filter(e=>now-e.at<640)
    for(const e of this.bursts) this.effect(e,now)
    if(aiming && cursor) this.spellPreview(cursor,aiming,s,now)
    if (card && cursor) {
      const reason=blocked(cursor,this.init,s)
      const color=reason?'#ff725d':'#aeffe1'
      const stats: SiegeCard=this.init.config[card]
      const range=attack?stats.sight:stats.range
      const spawn=attack?landing(cursor,this.init):cursor
      if(range && !attack && !reason && card!=='spring') firingArc(c,cursor,range,this.init.obstacles,color)
      else if(range) this.ellipse(spawn.x,spawn.y,range,color+'24',color)
      if(attack && !reason) this.forecast(spawn,card,now)
      this.ellipse(cursor.x,cursor.y,29,color+'77',color,4,15)
      c.globalAlpha=.79
      this.sprite(card,spawn.x,spawn.y,sizes[card]!)
      c.globalAlpha=1
      const remote=attack && gateIndex(cursor,this.init)>=0
      if(reason || remote) {
        const pad=135/cam.zoom
        this.label(reason || ('八折 · '+price(card,cursor,this.init)+' 生命源'),
          Math.max(cam.left+pad,Math.min(cam.left+cam.width-pad,cursor.x)),
          cursor.y<cam.top+100?cursor.y+52:cursor.y-88,reason?'#ffcac3':'#fff18d',20)
      }
    }
  }
}
