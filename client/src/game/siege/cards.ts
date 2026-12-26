import type { CardKind, Point, SiegeCard, SiegeConfig, SiegeInit, SiegeSpell, SiegeState } from '../../../../shared/siege'
import { isSwordHero } from '../animeHeroes'
import { renderHero } from '../heroes'
import { isRole } from '../roles'

export const monsters: CardKind[] = ['imp','wolf','moth','ram','brute','witch','drake','wisp']
export const buildings: CardKind[] = ['bolt','frost','flare','wall','spring','bloom']
export const tips: Record<string,string> = {
  imp: '低费抢坛，分路躲开溅射', wolf: '高速追猎，拦截采集中的守卫', moth: '飞行远射，越过浅水和熔岩',
  ram: '绕开守卫，突袭无塔侧翼', brute: '前排吸引集火，挨打前开岩甲', witch: '躲在前排身后，靠近塔群施法',
  drake: '飞越险地，贴近水晶再爆发', wisp: '跟随重甲推进，受伤后群体治疗',
  bolt: '持续单点，配合减速集火重甲', frost: '减速快攻怪，延长受击时间', flare: '溅射伤害，清理密集敌群',
  wall: '放在塔前，吸引攻城怪火力', spring: '治疗附近守卫和其他建筑', bloom: '持续产出生命源，远离前线建造',
}
export const skills: Record<string,string> = {brute:'岩甲', witch:'雾蚀', drake:'焚风', wisp:'月华'}
export function skillText(kind: string, c: SiegeCard): string {
  if (kind === 'brute') return '减伤 ' + c.skillPower + '%，持续 ' + (c.skillDurationMs ?? 0)/1000 + ' 秒'
  return '半径 ' + c.skillRadius + (kind === 'wisp' ? ' 内友军回血 ' : ' 内造成 ') + c.skillPower + (kind === 'wisp' ? '' : ' 伤害')
}

export function spellsFor(attacking:boolean):SiegeSpell[] {
  return attacking ? ['drum','meteor','veil'] : ['ice','ward','heal']
}

export function spellInfo(spell:SiegeSpell, {tactics:t,spells:s}:SiegeConfig) {
  const common={cost:t.orderCost,radius:t.orderRadius,ms:t.orderMs}
  switch (spell) {
    case 'drum': return {...common,name:'战鼓',color:'#ffab51',
      text:`怪物移速和攻速提高 ${t.hastePct}%，持续 ${t.orderMs/1000} 秒`}
    case 'ice': return {...common,name:'冰封',color:'#76eaff',
      text:`怪物移速和攻速降低 ${t.chillPct}%，持续 ${t.orderMs/1000} 秒`}
    case 'meteor': return {name:'陨星',cost:s.meteorCost,radius:s.meteorRadius,ms:s.meteorMs,color:'#ff7854',
      text:`${s.meteorMs/1000} 秒后对英雄和建筑造成 ${s.meteorPower} 伤害，不伤水晶`}
    case 'veil': return {name:'暗幕',cost:s.veilCost,radius:s.veilRadius,ms:s.veilMs,color:'#dc93ff',
      text:`暂停范围内建筑的攻击、治疗和产出 ${s.veilMs/1000} 秒`}
    case 'ward': return {name:'守护',cost:s.wardCost,radius:s.wardRadius,ms:s.wardMs,color:'#ffe184',
      text:`水晶、守卫和建筑减伤 ${s.wardPower}%，持续 ${s.wardMs/1000} 秒`}
    case 'heal': return {name:'复苏',cost:s.healCost,radius:s.healRadius,ms:0,color:'#88ff9b',
      text:`立即为守卫和建筑回复 ${s.healPower} 生命，水晶除外`}
  }
}

// 图集使用实际像素边界，避免不等高的插画在相邻帧露出边缘。
const props = ['bolt','frost','flare','wall','spring','bloom','core','tree','stump','rock','redrock','source','hero']
const beasts = ['imp','wolf','moth','brute','witch','ram','drake','wisp']
const heroes = ['tank','shooter','assassin','mage','druid','sniper','berserker','paladin','lancer','gunner']
// 新英雄尚未收录到攻防图集，直接复用闯关中的待机和出手帧。
const extraFrames = new Map<string, HTMLCanvasElement>()
export function extraGuardian(kind: string, frame = 0) {
  if (heroes.includes(kind) || !isRole(kind) || isSwordHero(kind)) return
  const key = kind + frame
  if (!extraFrames.has(key)) extraFrames.set(key, renderHero(kind, frame ? 9 : 0))
  return extraFrames.get(key)
}
const tactics = ['ruin','grove','altar','basalt','forge','anvil','drum','ice','ore']
const magic = ['portal','whirlpool','furnace','meteor','veil','ward','heal','sakura','drill']
export function region(kind: string, frame = 0) {
  const icon=magic.indexOf(kind)
  if(icon>=0) {
    const cols=[[0,423,832,1254],[0,414,844,1254],[0,394,828,1254]]
    const row=Math.floor(icon/3), col=icon%3, xs=cols[row]!, ys=[0,413,802,1254]
    return { file:'spells', width:1254, height:1254, x:xs[col]!, y:ys[row]!,
      w:xs[col+1]!-xs[col]!, h:ys[row+1]!-ys[row]! }
  }
  const terrain = tactics.indexOf(kind)
  if (terrain >= 0) {
    const col = terrain%3, row = Math.floor(terrain/3)
    const xs = [0,418,832,1254], ys = [0,411,814,1254]
    return { file:'tactics', width:1254, height:1254, x:xs[col]!, y:ys[row]!,
      w:xs[col+1]!-xs[col]!, h:ys[row+1]!-ys[row]! }
  }
  const hero = heroes.indexOf(kind)
  if (hero >= 0) {
    const x = ((hero%2)*2 + frame)*280
    const y = [0,280,555,829,1095,1402]
    const row = hero >> 1
    return { file:'guardians', width:1122, height:1402, x, y:y[row]!, w:280, h:y[row+1]!-y[row]! }
  }
  const beast = beasts.indexOf(kind)
  const n = (beast >= 0 ? beast * 2 : props.indexOf(kind)) + frame
  const col = n % 4
  const row = n >> 2
  const xs = beast >= 0 ? [0,312,624,940,1254] : [0,311,630,932,1254]
  const ys = beast >= 0 ? [0,309,618,928,1254] : [0,310,631,919,1254]
  return { file: beast >= 0 ? 'creatures' : 'atlas', width:1254, height:1254, x: xs[col]!, y: ys[row]!,
    w: xs[col+1]! - xs[col]!, h: ys[row+1]! - ys[row]! }
}

export const distance = (a:Point,b:Point) => Math.hypot(a.x-b.x,a.y-b.y)
export const core = { x:800, y:500 }
export const flying = (kind:string) => ['moth','drake','wisp'].includes(kind)
export const onTerrain = (p:Point, init:SiegeInit) => init.zones?.some(z=>
  p.x>=z.x && p.x<=z.x+z.w && p.y>=z.y && p.y<=z.y+z.h)
export const boundsOf = (init:SiegeInit) => init.bounds ?? {x:0,y:0,w:1600,h:1000}
export const gateRadius=110
export const gateIndex = (p:Point,init:SiegeInit) => init.gates?.findIndex(g=>distance(p,g)<=gateRadius) ?? -1
export function price(kind:CardKind,p:Point|undefined,init:SiegeInit) {
  const base=init.config[kind].cost
  return p && monsters.includes(kind) && gateIndex(p,init)>=0 ? Math.ceil(base*4/5) : base
}
export function landing(p:Point,init:SiegeInit) {
  const i=gateIndex(p,init), g=init.gates?.[i], to=init.exits?.[i]
  return init.map===1 && g && to ? {x:to.x+(p.x-g.x),y:to.y+(p.y-g.y)} : p
}
export function blocked(p:Point, init:SiegeInit, state:SiegeState) {
  const reason=obstruction(p,init,state)
  if (reason || init.self!==init.attacker) return reason
  const exit=landing(p,init)
  return exit!==p && obstruction(exit,init,state) ? '水门出口受阻，请调整落点' : ''
}
function obstruction(p:Point, init:SiegeInit, state:SiegeState) {
  const d = distance(p, core)
  const b=boundsOf(init)
  if (p.x<b.x+40 || p.x>b.x+b.w-40 || p.y<b.y+40 || p.y>b.y+b.h-40) return '离地图边缘太近'
  if (init.self === init.attacker) {
    if (d<init.banRadius) return '请在水晶保护圈外召唤'
  } else if (d<75 || d>init.buildRadius) return '请在水晶周围的建造环内放置'
  if (init.self !== init.attacker && onTerrain(p,init)) return init.map===1?'水域不能建造':'熔岩不能建造'
  if (init.obstacles.some(o=>p.x>=o.x-25 && p.x<=o.x+o.w+25 && p.y>=o.y-25 && p.y<=o.y+o.h+25)) return '请避开障碍物'
  if (state.trees.some(t=>distance(t,p)<40)) return '请避开采集点'
  if (state.units.some(u=>u.hp>0 && distance(u,p)<42)) return '离其他单位太近'
  return ''
}
