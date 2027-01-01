import type Phaser from 'phaser'
import type { TrialState } from '../../../shared/protocol'
import { fillRing } from './encounterEffects'

type G = Phaser.GameObjects.Graphics
type Position = { x: number; y: number }
type Marker = TrialState['points'][number]
type Cast = NonNullable<TrialState['dragon']>
const TAU = Math.PI * 2
const ICE = 0x59faff, FROST = 0xe1ffff, GOLD = 0xffe293, FLAME = 0xff6c24, RED = 0xff3040

export function dragonHint(t: TrialState, left: number, self: string) {
  const wait = ' · ' + (Math.ceil(left / 100) / 10).toFixed(1) + '秒'
  switch (t.dragon?.action) {
    case 'breath': return '龙息 · 横移出扇区' + wait
    case 'blaze': return '火种将至 · 准备移动'
    case 'cinder': return '火种锁定 · 跑出红圈' + wait
    case 'tail': return '扫尾 · 贴身或远离' + wait
    case 'sweep': return '龙尾横扫'
    case 'aim':
      if (t.marked !== self) return '队友被锁定 · 让开路线'
      return (t.progress ? '对准冰晶 · 稳住' : '引龙撞向蓝晶') + wait
    case 'dive': return '路线锁定 · 快侧闪' + wait
    case 'flight': return '避开冲撞'
    case 'stunned': return '魔龙眩晕 · 全力进攻' + wait
    case 'nova': return '灭世炎爆 · 进蓝圈' + wait
    case 'eruption': return '坚守冰阵'
    default: return t.points.some(p => p.carrier === 'fire') ? '绕开地火' : '留意龙的起手'
  }
}

function embers(g: G, x: number, y: number, r: number, time: number) {
  for (let i = 0; i < 9; ++i) {
    const rise = (time * .0016 + i * .37) % 1
    const dx = Math.sin(i * 9.3 + rise) * r * .77
    const dy = (Math.cos(i * 3) * .4 - rise * .9) * r
    const size = 2 + 3 * (1 - rise)
    g.fillStyle(i % 2 ? GOLD : FLAME, 1 - rise).fillRect(x + dx, y + dy, size, size)
  }
}

// 外缘固定在判定半径，内圈涨满时引爆。站在任一火种内时强调向外的箭头。
function cinder(g: G, p: Marker, player: Position, progress: number) {
  const { x, y, radius: r } = p
  const danger = Math.hypot(player.x-x, player.y-y) <= r
  const front = r * progress
  g.save().translateCanvas(x,y)
  g.fillStyle(0x5c061c,.38).fillCircle(0,0,r)
  g.fillStyle(RED,.24 + progress*.32).fillCircle(0,0,front)
  g.lineStyle(3,FLAME,.95).strokeCircle(0,0,front)
  g.lineStyle(7,RED,.88).strokeCircle(0,0,r)
  g.lineStyle(2,danger ? 0xfff9ce : GOLD).strokeCircle(0,0,r)
  for (let i = 0; i < 8; ++i) {
    g.rotateCanvas(TAU/8)
    const tip = r - 6 - (danger ? 10 * (1 - (progress*3)%1) : 0)
    g.fillStyle(GOLD,danger ? 1 : .55).fillTriangle(tip-11,-6,tip,0,tip-11,6)
  }
  g.restore()
}

function fire(g: G, p: Marker, time: number, left: number) {
  if (left <= 0) return
  const { x, y, radius: r } = p
  const fade = Math.min(1, left / 500)
  g.fillStyle(0x60091d,.7 * fade).fillCircle(x,y,r)
  g.lineStyle(5,RED,.65 * fade).strokeCircle(x,y,r-3)
  g.lineStyle(2,0xffb356,.9).strokeCircle(x,y,r)
  for (let i = -2; i <= 2; ++i) {
    const px = x + r * i * .28
    const py = y + r * (.42 - Math.abs(i) * .11)
    const h = r * (1.06 - Math.abs(i) * .21 + .15 * Math.sin(time * .015 + i * 4))
    const tip = px + Math.cos(i + time * .007) * 7
    g.fillStyle(FLAME,.85 * fade).fillTriangle(px-10,py,tip,py-h,px+10,py)
    g.fillStyle(GOLD,.96 * fade).fillTriangle(px-6,py,tip,py-h*.56,px+6,py)
  }
  embers(g,x,y,r,time)
}

// 两条亮边始终标记服务端的判定边界，扇区内向外推进的弧线表示蓄力进度。
function breath(g: G, c: Cast, progress: number, time: number) {
  const { from, to, radius: r, angle: a } = c
  const burning = c.action === 'blaze'
  g.save().translateCanvas(from.x,from.y).rotateCanvas(Math.atan2(to.y-from.y,to.x-from.x))
  g.fillStyle(0x6c0b23,.5).slice(0,0,r,-a,a).fillPath()
  g.fillStyle(burning ? FLAME : RED,.2 + progress*.24).slice(0,0,r,-a,a).fillPath()
  g.lineStyle(7,RED,.65).slice(0,0,r,-a,a).strokePath()
  g.lineStyle(2,GOLD,1).slice(0,0,r,-a,a).strokePath()
  if (burning) {
    // 近端是连成一片的白焰，末端分成火舌。火星只沿扇区内的方向飘。
    g.fillStyle(FLAME,.97).slice(0,0,r*.7,-a,a).fillPath()
    for (let i = -10; i <= 10; i++) {
      const length = r * (.84 + .13 * Math.sin(i * 9 + time*.023))
      const spread = r * a * (Math.abs(i) === 10 ? .052 : .08)
      const curl = Math.sin(time*.012 + i) * spread * .68
      g.save().rotateCanvas(i*a/11)
      g.fillStyle(FLAME).fillTriangle(r*.65,-spread,length,curl,r*.65,spread)
      g.fillStyle(0xffba34).fillTriangle(r*.44,-spread*.65,length*.82,-curl,r*.44,spread*.65)
      const spark = r * (.63 + (time*.0018 + i*.37 + 4)%1 * .35)
      g.fillStyle(0xfff4af,.96).fillRect(spark,curl*.7,6,6)
      g.restore()
    }
    g.fillStyle(0xffba34).slice(0,0,r*.46,-a,a).fillPath()
    g.fillStyle(GOLD).slice(0,0,r*.38,-a,a).fillPath()
    g.fillStyle(0xfffcc1).slice(0,0,r*.31,-a,a).fillPath()
  } else {
    const front = r * progress
    g.fillStyle(FLAME,.21).slice(0,0,front,-a,a).fillPath()
    g.lineStyle(3,GOLD,.96).beginPath().arc(0,0,front,-a,a).strokePath()
    for (const sign of [-1,1]) {
      g.save().rotateCanvas(a*sign)
      for (let x = 90; x < r - 10; x += 55) {
        g.fillStyle(GOLD,.96).fillTriangle(x-6,sign*6,x+6,sign*6,x,sign*16)
      }
      g.restore()
    }
  }
  g.restore()
}

function tail(g: G, c: Cast, progress: number) {
  const { inner, radius: r } = c
  const hit = c.action === 'sweep'
  g.save().translateCanvas(c.from.x,c.from.y)
  fillRing(g.fillStyle(hit ? FLAME : RED,hit ? .5 : .23 + progress*.18),0,0,inner,r)
  g.fillStyle(ICE,.16).fillCircle(0,0,inner)
  g.lineStyle(3,ICE).strokeCircle(0,0,inner)
  g.lineStyle(3,0xff9458).strokeCircle(0,0,r)
  if (hit) {
    const angle = TAU * progress
    for (let i = 0; i < 4; i++) {
      const d = inner + (r - inner) * (.2 + i*.21)
      g.lineStyle(10,FLAME,.8).beginPath().arc(0,0,d,angle-2,angle).strokePath()
      g.lineStyle(3,0xfffecc,.97).beginPath().arc(0,0,d,angle-1.8,angle).strokePath()
    }
  } else {
    g.lineStyle(3,GOLD,.88).strokeCircle(0,0,inner + (r-inner)*progress)
    for (let i = 0; i < 14; i++) {
      g.rotateCanvas(TAU/14)
      g.fillStyle(FROST,.92).fillTriangle(inner+16,-5,inner+6,0,inner+16,5)
      g.fillStyle(GOLD,.96).fillTriangle(r-16,-5,r-6,0,r-16,5)
    }
  }
  g.restore()
}

function crystal(g: G, p: Marker, time: number, aligned: boolean) {
  const { x, y, radius: r } = p
  g.fillStyle(0x063681,.75).fillCircle(x,y,r)
  g.lineStyle(8,ICE,aligned ? .6 : .24).strokeCircle(x,y,r)
  g.lineStyle(3,aligned ? GOLD : ICE).strokeCircle(x,y,r)
  g.save().translateCanvas(x,y-8+Math.sin(time*.005)*3)
  const w = r*.58
  g.lineStyle(4,0x0c1448).beginPath().moveTo(0,-r*1.3).lineTo(w,0).lineTo(0,r*.83).lineTo(-w,0).closePath().strokePath()
  g.fillStyle(0x4195ff).fillTriangle(-w,0,0,-r*1.3,w,0)
  g.fillStyle(FROST).fillTriangle(-w,0,0,-r*1.3,0,-r*.22)
  g.fillStyle(ICE).fillTriangle(-w,0,0,-r*.22,w,0)
  g.fillStyle(0x3684d5).fillTriangle(-w,0,0,r*.83,w,0)
  g.fillStyle(0x9efcff).fillTriangle(0,0,0,r*.83,w,0)
  if (aligned) g.lineStyle(4,GOLD).beginPath().moveTo(-8,-r*1.8).lineTo(0,-r*1.5).lineTo(8,-r*1.8).strokePath()
  g.restore()
}

/** 青色虚线指示诱导方向，实线箭头表示当前冲撞方向，两者重合时改为维持站位。 */
function guide(g: G, from: Position, p: Marker) {
  const d = Math.hypot(p.x-from.x,p.y-from.y)
  g.save().translateCanvas(from.x,from.y).rotateCanvas(Math.atan2(p.y-from.y,p.x-from.x))
  for (let x = 68; x < d-p.radius; x += 20) {
    g.lineStyle(5,0x0a2246,.88).lineBetween(x,0,x+10,0)
    g.lineStyle(2,ICE).lineBetween(x,0,x+10,0)
  }
  g.restore()
}

function charge(g: G, c: Cast, time: number, target: Position | null, aligned: boolean, progress: number) {
  const { from, to, radius: r } = c
  const d = Math.hypot(to.x-from.x,to.y-from.y)
  const tracking = c.action === 'aim'
  const tone = tracking ? 0xffa628 : RED
  g.save().translateCanvas(from.x,from.y).rotateCanvas(Math.atan2(to.y-from.y,to.x-from.x))
  // 圆头覆盖整条冲撞路径，即使在终点后侧也要躲开。
  g.fillStyle(tone,tracking ? .28 : .51).beginPath().arc(0,0,r,TAU*.25,TAU*.75)
    .arc(d,0,r,-TAU*.25,TAU*.25).closePath().fillPath()
  g.lineStyle(3,tone).beginPath().arc(0,0,r,TAU*.25,TAU*.75)
    .arc(d,0,r,-TAU*.25,TAU*.25).closePath().strokePath()
  const advance = (time * (tracking ? .08 : .25)) % 40
  for (let x = 40 + advance; x < d; x += 40) {
    g.lineStyle(3,aligned && tracking ? ICE : GOLD).beginPath().moveTo(x-11,-13).lineTo(x,0).lineTo(x-11,13).strokePath()
  }
  for (const side of [-r, r]) {
    g.lineStyle(3,0xfff7cf).lineBetween(0,side,d*progress,side)
  }
  g.restore()
  if (!target || !tracking) return
  g.lineStyle(4,0x361333).strokeCircle(target.x,target.y,34)
  g.lineStyle(2,GOLD).strokeCircle(target.x,target.y,34)
  for (let i = 0; i < 4; i++) {
    const a = i * TAU/4 + time*.002
    g.save().translateCanvas(target.x,target.y).rotateCanvas(a)
    g.fillStyle(GOLD).fillTriangle(46,-6,46,6,34,0)
    g.restore()
  }
}

function frost(g: G, p: Marker, player: Position, time: number, progress: number, extent: number, eruption: boolean) {
  const { x, y, radius: r } = p
  const safe = Math.hypot(x-player.x,y-player.y) <= r
  fillRing(g.fillStyle(eruption ? FLAME : RED,eruption ? .45 : .09 + progress*.22),x,y,r,extent)
  if (!eruption) {
    const d = r + (1-progress) * extent
    g.lineStyle(12,FLAME,.45).strokeCircle(x,y,d)
    g.lineStyle(3,GOLD,.9).strokeCircle(x,y,d)
  } else {
    for (let i = 0; i < 9; ++i) {
      const a = TAU*i/9
      embers(g,x+(r+56)*Math.cos(a),y+(r+56)*Math.sin(a),54,time+i*43)
    }
  }
  g.fillStyle(0x053668,.6).fillCircle(x,y,r)
  g.fillStyle(ICE,safe ? .4 : .18).fillCircle(x,y,r)
  g.lineStyle(10,ICE,.4).strokeCircle(x,y,r)
  g.lineStyle(3,FROST).strokeCircle(x,y,r)
  g.lineStyle(2,ICE,.9).strokeCircle(x,y,r-10)
  g.save().translateCanvas(x,y).rotateCanvas(time*.00036)
  for (let i = 0; i < 6; i++) {
    g.rotateCanvas(TAU/6)
    g.lineStyle(3,FROST,.76).lineBetween(0,0,r*.72,0)
    g.beginPath().moveTo(r*.59,-13).lineTo(r*.41,0).lineTo(r*.59,13).strokePath()
    g.fillStyle(FROST).fillTriangle(r+20,-7,r+7,0,r+20,7)
  }
  g.restore()
}

function stunned(g: G, dragon: Position, time: number, progress: number) {
  const { x, y } = dragon
  g.fillStyle(ICE,.27).fillCircle(x,y,96)
  g.lineStyle(3,ICE).beginPath().arc(x,y,96,TAU*(progress-.25),TAU*.75).strokePath()
  for (let i = 0; i < 6; ++i) {
    const a = TAU*i/6 + time*.004
    g.save().translateCanvas(x+Math.cos(a)*68,y-89+Math.sin(a)*12)
    g.fillStyle(GOLD).fillTriangle(-4,0,0,-12,4,0).fillTriangle(-4,0,0,12,4,0)
    g.fillStyle(0xfff9ce).fillTriangle(0,-4,-10,0,0,4).fillTriangle(0,-4,10,0,0,4)
    g.restore()
  }
}

/** 客户端仅插值蓄力进度，动作、方向、对准和命中均以服务器快照为准。 */
export function paintDragon(g: G, t: TrialState, age: number, time: number, width: number, height: number,
  player: Position, locate: (id: string) => Position | null) {
  const c = t.dragon
  if (!c) return
  const progress = t.period ? 1 - Math.max(0,t.left-age) / t.period : 0
  const dragon = locate(c.id) ?? c.from
  for (const p of t.points) {
    if (p.carrier === 'fire') fire(g,p,time,(p.left ?? 0)-age)
  }
  switch (c.action) {
    case 'hunt':
      embers(g,dragon.x,dragon.y,90,time)
      g.lineStyle(2,FLAME,.65).strokeEllipse(dragon.x,dragon.y+35,154,46)
      break
    case 'breath': case 'blaze': breath(g,c,progress,time); break
    case 'cinder':
      for (const p of t.points) if (p.carrier === 'cinder') cinder(g,p,player,progress)
      break
    case 'tail': case 'sweep': tail(g,c,progress); break
    case 'aim': case 'dive': case 'flight':
      charge(g,c,time,t.marked ? locate(t.marked) : null,!!t.progress,progress)
      break
    case 'nova': case 'eruption':
      for (const p of t.points) {
        if (p.carrier === 'shelter') frost(g,p,player,time,progress,Math.hypot(width,height),c.action === 'eruption')
      }
      break
    case 'stunned': stunned(g,dragon,time,progress); break
  }
  for (const p of t.points) {
    if (p.carrier !== 'ice') continue
    if (c.action === 'aim' && !t.progress) guide(g,c.from,p)
    crystal(g,p,time,!!t.progress)
  }
}
