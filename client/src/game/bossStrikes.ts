import type Phaser from 'phaser'
import type { BossStrike } from '../../../shared/protocol'
import { fillRing } from './encounterEffects'

type G = Phaser.GameObjects.Graphics
type Position = { x: number; y: number }
const TAU = Math.PI * 2
const RED = 0xff354f, GOLD = 0xffdf86, ICE = 0x68ffe1, INK = 0x320c28

export function strikeHint(s: BossStrike, self: string) {
  const mine = s.points.some(p => p.carrier === self)
  switch (s.kind) {
    case 'zLane': return s.name + ' · 走出红线'
    case 'zCircle': return s.name + ' · 躲开红圈'
    case 'zRing': return s.name + ' · 避开红环'
    case 'pack': return mine ? '狼影点名 · 跑出交叉线' : '狼影 · 避开交叉线'
    case 'eclipse': return mine ? '蚀印点名 · 先出红圈' : '蚀印 · 避开红圈'
    case 'echo': return '回爆 · 进青圈或跑远'
    case 'chains': return mine ? '星链 · 跑出金圈拉断' : ''
  }
}

// 两条狼影贯穿全场。箭头向交点移动，齿尖在命中时合拢。
function pack(g: G, s: BossStrike, progress: number, length: number) {
  const { x, y } = s.points[0]
  const r = s.radius
  g.save().translateCanvas(x, y).rotateCanvas(s.angle)
  for (let i = 0; i < 4; i++) {
    g.rotateCanvas(TAU / 4)
    g.fillStyle(INK, .38).fillRect(0, -r, length, 2*r)
    g.fillStyle(RED, .2 + .36*progress).fillRect(0, -r, length, 2*r)
    for (const side of [-r, r]) {
      g.lineStyle(5, RED, .86).lineBetween(r, side, length, side)
      g.lineStyle(1.6, GOLD).lineBetween(r, side, length, side)
    }
    for (let d = r + 54*(1-progress); d < length; d += 68) {
      g.lineStyle(3, GOLD, .8).beginPath().moveTo(d+9, -8).lineTo(d, 0).lineTo(d+9, 8).strokePath()
    }
    const tip = 150 * (1-progress)
    g.fillStyle(0xfff4da).fillTriangle(tip, 0, tip+18, -12, tip+18, 12)
  }
  g.restore()
}

function eclipse(g: G, s: BossStrike, progress: number) {
  const { x, y } = s.points[0]
  const { inner, radius: r } = s
  g.save().translateCanvas(x, y)
  if (inner) {
    fillRing(g.fillStyle(INK, .38), 0, 0, inner, r)
    fillRing(g.fillStyle(RED, .19 + progress*.25), 0, 0, inner, r)
    g.fillStyle(ICE, .19).fillCircle(0, 0, inner)
    g.lineStyle(4, ICE).strokeCircle(0, 0, inner)
  } else {
    g.fillStyle(INK, .52).fillCircle(0, 0, r)
    g.fillStyle(RED, .42).fillCircle(0, 0, progress*r)
  }
  g.lineStyle(6, RED, .86).strokeCircle(0, 0, r)
  g.lineStyle(2, GOLD).strokeCircle(0, 0, r)
  const front = inner ? r - (r-inner)*progress : r*progress
  g.lineStyle(3, 0xfff5ce).strokeCircle(0, 0, front)
  for (let i = 0; i < 12; i++) {
    g.rotateCanvas(TAU / 12)
    const base = inner ? inner + 21 : r - 21
    g.fillStyle(inner ? ICE : GOLD).fillTriangle(base, -6, base, 6, base+(inner ? -15 : 15), 0)
  }
  g.restore()
}

// 星链按人独立判定，只显示自己的安全边界，避免队友的圈盖住地刺和陨石。
function chains(g: G, s: BossStrike, progress: number, self: string, player: Position) {
  const anchor = s.points.find(p => p.carrier === self)
  if (!anchor) return
  const { x, y } = anchor
  const r = s.radius
  g.save().translateCanvas(x, y)
  g.fillStyle(INK, .14).fillCircle(0, 0, r)
  g.lineStyle(6, INK, .78).strokeCircle(0, 0, r)
  g.lineStyle(3, GOLD).strokeCircle(0, 0, r)
  g.lineStyle(5, RED).beginPath().arc(0, 0, r-6, -TAU/4, TAU*(progress-.25)).strokePath()
  for (let i = 0; i < 8; i++) {
    g.rotateCanvas(TAU / 8)
    g.fillStyle(GOLD).fillTriangle(r+4, -6, r+4, 6, r+16, 0)
  }
  const dx = player.x-x, dy = player.y-y
  const distance = Math.min(r, Math.hypot(dx, dy))
  g.rotateCanvas(Math.atan2(dy, dx))
  g.lineStyle(6, INK).lineBetween(0, 0, distance, 0)
  for (let d = 8; d < distance; d += 12) {
    g.lineStyle(2, GOLD).strokeRoundedRect(d-7, -4, 14, 8, 4)
  }
  g.rotateCanvas(TAU/8)
  g.fillStyle(INK).fillRect(-9, -9, 18, 18)
  g.lineStyle(3, GOLD).strokeRect(-9, -9, 18, 18)
  g.restore()
}

// 每对坐标构成一条圆头冲刺路线，宽度和两端都匹配服务端的点到线段判定。
function zodiacLanes(g: G, s: BossStrike, progress: number) {
  const r = s.radius
  for (let i = 1; i < s.points.length; i += 2) {
    const a = s.points[i - 1], b = s.points[i]
    const length = Math.hypot(b.x - a.x, b.y - a.y)
    g.save().translateCanvas(a.x, a.y).rotateCanvas(Math.atan2(b.y - a.y, b.x - a.x))
    g.fillStyle(INK, .58).fillRoundedRect(-r, -r, length + 2*r, 2*r, r)
    g.fillStyle(RED, .29 + .35*progress).fillRoundedRect(-r, -r, length + 2*r, 2*r, r)
    g.lineStyle(4, RED).strokeRoundedRect(-r, -r, length + 2*r, 2*r, r)
    g.lineStyle(1.4, GOLD).strokeRoundedRect(-r, -r, length + 2*r, 2*r, r)
    const wing = Math.min(10, r*.6)
    for (let x = 80*progress; x < length; x += 80) {
      g.lineStyle(2.5,GOLD,.92).beginPath().moveTo(x-wing,-wing).lineTo(x,0).lineTo(x-wing,wing).strokePath()
    }
    g.fillStyle(0xfff5ce,.95).fillRect(progress*length-1,-r,2,r*2)
    g.restore()
  }
}

function zodiacCircles(g: G, s: BossStrike, progress: number) {
  const r = s.radius, inner = s.inner
  for (const { x, y } of s.points) {
    if (inner > 0) {
      fillRing(g.fillStyle(0xcc183d,.44 + progress*.27), x, y, inner, r)
      g.lineStyle(3,ICE).strokeCircle(x,y,inner)
    } else {
      g.fillStyle(INK,.52).fillCircle(x,y,r)
      g.fillStyle(RED,.22 + progress*.25).fillCircle(x,y,r)
    }
    g.lineStyle(5,RED).strokeCircle(x,y,r)
    g.lineStyle(1.5,GOLD).strokeCircle(x,y,r)
    const front = inner + (r-inner)*progress
    if (front > 1) g.lineStyle(2,0xfff7d4,.95).strokeCircle(x,y,front)
    for (let i = 0; i < 4; ++i) {
      const angle = i*TAU/4, dx = Math.cos(angle), dy = Math.sin(angle)
      g.fillStyle(GOLD).fillTriangle(x+dx*(r-9),y+dy*(r-9),x+dx*r+dy*5,y+dy*r-dx*5,x+dx*r-dy*5,y+dy*r+dx*5)
    }
  }
}

export function paintBossStrike(g: G, s: BossStrike, age: number, self: string, player: Position, length: number) {
  const progress = 1 - Math.max(0, s.left-age) / s.period
  switch (s.kind) {
    case 'zLane': return zodiacLanes(g,s,progress)
    case 'zCircle': case 'zRing': return zodiacCircles(g,s,progress)
    case 'pack': return pack(g, s, progress, length)
    case 'eclipse': case 'echo': return eclipse(g, s, progress)
    case 'chains': return chains(g, s, progress, self, player)
  }
}
