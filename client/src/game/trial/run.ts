// 试玩与正式对局隔离：不读账号、不连接服务器、不产出货币、装备或排行榜成绩。
export const side = 540
export const upgrades = {
  volley: ['双翼齐射', '额外射出两支扇形箭'],
  lightning: ['连锁雷霆', '命中时向附近另一只怪物传递 3 点伤害'],
  frost: ['霜羽', '箭矢伤害 +2，命中减速 60%'],
  rapid: ['疾风弦', '射击间隔缩短 35%'],
  heart: ['月露', '回满生命，每击败 4 只怪物再回 1 点'],
  power: ['破阵', '每支箭伤害 +4'],
} as const
export type Perk = keyof typeof upgrades
export const events = {
  swarm: ['兽潮', '增援加快，击败小怪多得 5 分'],
  mist: ['寒雾', '所有敌人移动速度降低 20%'],
  wind: ['顺风', '移动速度提升 25%'],
  moon: ['月辉', '每支箭伤害提升 2 点'],
} as const
export type Weather = keyof typeof events
export type Point = { x:number; y:number }
export type Enemy = Point & {
  kind:'slime' | 'wolf' | 'golem'; hp:number; max:number; slow:number; flash:number
}
type Arrow = Point & { vx:number; vy:number; damage:number }
type Phase = 'playing' | 'pick' | 'won' | 'lost'

export function dateKey(d = new Date()) {
  return d.getFullYear() * 10000 + (d.getMonth() + 1) * 100 + d.getDate()
}

// 每日固定事件与三选一，刷怪使用独立序列，选择速度、画质和帧率都不会改变选项。
function random(seed: number) {
  let state = seed >>> 0
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0
    return state / 4294967296
  }
}
function shuffle<T>(items:T[], rng:()=>number) {
  for (let i=items.length-1; i>0; i--) {
    const j=Math.floor(rng()*(i+1))
    ;[items[i],items[j]]=[items[j],items[i]]
  }
  return items
}
const dist = (a:Point,b:Point) => Math.hypot(a.x-b.x, a.y-b.y)
const clamp = (n:number) => Math.min(side-18, Math.max(18,n))
const radius = (mob:Enemy) => mob.kind === 'golem' ? 30 : 15
export const blastRadius = 64
export const maxHp = 9

export class TrialRun {
  readonly day:number
  readonly sky:Weather[]
  readonly offers:Perk[][]
  private rng:()=>number
  phase:Phase='playing'
  wave=1
  seconds=15
  elapsed=0
  hero={x:side/2,y:side/2}
  hp=maxHp
  invulnerable=0
  kills=0
  score=0
  face=1
  moving=false
  firing=0
  perks:Perk[]=[]
  enemies:Enemy[]=[]
  arrows:Arrow[]=[]
  arcs:{a:Point;b:Point;life:number}[]=[]
  blast?:Point & { left:number }
  private nextFire=0
  private nextSpawn=0
  private nextBlast=6
  private shots=0
  private sinceHeal=0
  constructor(day=dateKey()) {
    this.day=day
    const draw=random(day)
    this.sky=shuffle(Object.keys(events) as Weather[],draw).slice(0,3)
    const pool=shuffle(Object.keys(upgrades) as Perk[],draw)
    this.offers=[pool.slice(0,3),pool.slice(3)]
    this.rng=random(day+17)
  }
  get weather() { return this.sky[this.wave-1] }
  get choices() { return this.phase==='pick' ? this.offers[this.wave-1] : [] }
  get boss() { return this.enemies.find(e=>e.kind==='golem') }
  private spawn(boss=false) {
    const edge=Math.floor(this.rng()*4), offset=20+this.rng()*(side-40)
    const x=edge===0?20:edge===1?side-20:offset
    const y=edge===2?20:edge===3?side-20:offset
    const wolf=!boss && this.rng() < (this.wave===1 ? .23 : .48)
    const hp=boss?360:wolf?12:8
    const p=dist({x,y},this.hero)<130 ? {x:side-x,y:side-y} : {x,y}
    this.enemies.push({...p,kind:boss?'golem':wolf?'wolf':'slime',hp,max:hp,slow:0,flash:0})
  }
  choose(perk:Perk) {
    if (!this.choices.includes(perk)) return
    this.perks.push(perk)
    this.wave++
    this.phase='playing'
    this.seconds=this.wave===3?30:15
    this.hp=perk==='heart'?maxHp:Math.min(maxHp,this.hp+1)
    this.nextFire=this.nextSpawn=0
    this.blast=undefined
    this.nextBlast=1.5
    this.invulnerable=.75
    if (this.wave===3) this.spawn(true)
  }
  private hurt(amount:number) {
    if (this.invulnerable>0) return
    this.hp=Math.max(0,this.hp-amount)
    this.invulnerable=.85
  }
  private shoot(target:Enemy) {
    const {x,y}=this.hero
    const angle=Math.atan2(target.y-y,target.x-x)
    this.face=target.x<x?-1:1
    this.firing=.15
    this.nextFire=this.perks.includes('rapid') ? .24*.65 : .24
    // 延续正式闯关绯羽狐的第三箭齐射。
    const extra=Number(++this.shots%3===0)+Number(this.perks.includes('volley'))
    const damage=3+(this.perks.includes('power')?4:0)+(this.perks.includes('frost')?2:0)+(this.weather==='moon'?2:0)
    for(let i=-extra;i<=extra;i++) {
      const a=angle+i*.18
      this.arrows.push({x,y,vx:Math.cos(a)*485,vy:Math.sin(a)*485,damage})
    }
  }
  private hit(a:Arrow,m:Enemy) {
    m.hp-=a.damage
    m.flash=.09
    if (this.perks.includes('frost')) m.slow=1.2
    if (!this.perks.includes('lightning')) return
    const other=this.enemies.find(e=>e!==m && e.hp>0 && dist(e,m)<145)
    if (!other) return
    other.hp-=3
    other.flash=.09
    this.arcs.push({a:{x:m.x,y:m.y},b:{x:other.x,y:other.y},life:.15})
  }
  // 固定步长 1/60 秒，暂停、选择强化、结算时均不推进。
  step(dx:number,dy:number) {
    if (this.phase!=='playing') return
    const dt=1/60, h=this.hero
    this.elapsed+=dt
    this.seconds=Math.max(0,this.seconds-dt)
    this.invulnerable-=dt
    this.firing-=dt
    this.nextFire-=dt
    this.nextSpawn-=dt
    const length=Math.hypot(dx,dy)
    this.moving=length>0
    const speed=dt*(this.weather==='wind'?225:180)/Math.max(1,length)
    h.x=clamp(h.x+dx*speed)
    h.y=clamp(h.y+dy*speed)
    if (this.nextSpawn<=0) {
      this.spawn()
      this.nextSpawn=(this.wave===1 ? .72 : this.wave===2 ? .48 : .72)*(this.weather==='swarm' ? .72 : 1)
    }
    // 第一波第 6 秒先练习一次躲圈，第三波再加快节奏。
    this.nextBlast-=dt
    if (this.nextBlast<=0) {
      this.blast={...h,left:1}
      this.nextBlast=this.wave===3 ? 1.8 : this.wave===2 ? 4.2 : 16
    }
    if (this.blast && (this.blast.left-=dt)<=0) {
      if (dist(this.blast,h)<blastRadius) this.hurt(this.wave===3?3:1)
      this.blast=undefined
    }
    let nearest:Enemy|undefined
    let range=Infinity
    for (const e of this.enemies) {
      e.flash-=dt
      e.slow-=dt
      const d=dist(e,h)
      if (d<range) { nearest=e; range=d }
      const pace=e.kind==='golem'?51:e.kind==='wolf'?135:80
      const advance=Math.min(1,pace*dt*(e.slow>0 ? .4 : 1)*(this.weather==='mist' ? .8 : 1)/Math.max(1,d))
      e.x+=(h.x-e.x)*advance
      e.y+=(h.y-e.y)*advance
      if (d<radius(e)+9) this.hurt(e.kind==='golem'?2:1)
    }
    if (!this.hp) { this.phase='lost'; return }
    if (nearest && this.nextFire<=0) this.shoot(nearest)
    this.arcs=this.arcs.filter(arc=>(arc.life-=dt)>0)
    this.arrows=this.arrows.filter(a=>{
      a.x+=a.vx*dt
      a.y+=a.vy*dt
      const target=this.enemies.find(m=>m.hp>0 && dist(a,m)<radius(m)+3)
      if (target) { this.hit(a,target); return false }
      return a.x>0 && a.y>0 && a.x<side && a.y<side
    })
    this.enemies=this.enemies.filter(m=>{
      if (m.hp>0) return true
      this.kills++
      this.score+=m.kind==='golem'?300:this.weather==='swarm'?25:20
      if (this.perks.includes('heart') && ++this.sinceHeal===4) {
        this.hp=Math.min(maxHp,this.hp+1)
        this.sinceHeal=0
      }
      return false
    })
    if (this.wave===3 && !this.boss) {
      this.score+=this.hp*10+Math.floor(this.seconds)*5
      this.phase='won'
    } else if (this.seconds<1e-8) {
      this.phase=this.wave===3?'lost':'pick'
      this.blast=undefined
      this.arrows=[]
      this.arcs=[]
      if (this.phase==='pick') this.enemies=[]
    }
  }
}
