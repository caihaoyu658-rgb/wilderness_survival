import type { CardKind, Point, SiegeCard, SiegeConfig, SiegeEffect, SiegeOrder, SiegeState, SiegeUnit } from '../../../../shared/siege'

// 只用本次快照。范围技能不检查视线，和普攻的射线规则不同；不预报实际扣血。
export function skillWindow(caster:SiegeUnit, card:SiegeCard, units:SiegeUnit[], core:Point, monsters:CardKind[]) {
  const targets:Point[]=[]
  if (caster.kind==='brute') {
    const shield=caster.shieldMs??0
    return {targets, color:'#ffdf83', useful:!shield,
      label:shield?'护甲 '+Math.ceil(shield/1000)+' 秒':'减伤 '+card.skillPower+'%'}
  }
  const healing=caster.kind==='wisp'
  const inside=(p:Point)=>Math.hypot(p.x-caster.x,p.y-caster.y)<=(card.skillRadius??0)
  let gain=0
  for (const u of units) {
    if (!u.hp || !inside(u)) continue
    const monster=u.kind!=='hero' && monsters.includes(u.kind)
    if (monster!==healing) continue
    if (healing) {
      if (u.hp>=u.maxHp) continue
      gain+=Math.min(card.skillPower??0,u.maxHp-u.hp)
    }
    targets.push(u)
  }
  if (healing) return {targets, color:'#83ffcf', useful:gain>0, label:gain?'预计 +'+gain:'暂无伤员'}
  const crystal=inside(core)
  if (crystal) targets.push(core)
  const count=targets.length
  const label=crystal?(count===1?'覆盖晨晶':'晨晶 +'+(count-1)):(count?'圈内 ×'+count:'未覆盖目标')
  return {targets, color:'#ffdf91', useful:count>0, label}
}

// 渡灯和陨星都在结算时检查范围。守护同一刻到期不减伤，和主机 covers 一致。
type ActiveOrder=Pick<SiegeOrder,'x'|'y'|'ms'|'spell'>
function wardCovers(p:Point, delay:number, rules:SiegeConfig['spells'], ward?:ActiveOrder) {
  return ward?.spell==='ward' && ward.ms>delay && rules.wardPower!==0 &&
    Math.hypot(p.x-ward.x,p.y-ward.y)<=rules.wardRadius
}

export function wardWindow(s:SiegeState, rules:SiegeConfig['spells']|undefined, alive:boolean, delay:number, target?:Point) {
  const ward=s.orders?.defend
  if (!rules || !ward || !rules.wardPower || s.phase!=='playing' || s.tides?.offers?.length) return
  if (target && wardCovers(target,delay,rules,ward)) return 'covered'
  if (alive && !ward.cooldownMs && s.defendSource>=rules.wardCost && rules.wardMs>delay) return 'ready'
}

// 以战斗时钟为准。最后一帧先判落地再判超时，不扣除本地估计的网络延迟。
export function meteorInTime(remaining:number,delay:number) {
  return remaining>=delay
}

// 陨星只结算落地时仍在圈内的守卫和建筑。这里按快照标出风险，不预报扣血或击杀。
export function meteorWindow(center:Point, delay:number, units:SiegeUnit[], buildings:CardKind[],
  rules:SiegeConfig['spells'], ward?:ActiveOrder) {
  const exposed:SiegeUnit[]=[], guarded:SiegeUnit[]=[]
  for (const u of units) {
    if (u.hp<=0 || (u.kind!=='hero' && !buildings.includes(u.kind))) continue
    if (Math.hypot(u.x-center.x,u.y-center.y)>rules.meteorRadius) continue
    if (wardCovers(u,delay,rules,ward)) guarded.push(u)
    else exposed.push(u)
  }
  const total=exposed.length+guarded.length
  const harmless=rules.meteorPower===0
  const label=harmless?'陨星伤害为零':!total?'无目标 · 不伤晨晶':
    guarded.length?'圈内 '+total+' · '+guarded.length+' 受守护':'圈内 '+total+' 个目标'
  return {exposed,guarded,total,label,harmless,urgent:!harmless && exposed.length>0}
}

export function meteorHint(risk:ReturnType<typeof meteorWindow>, canWard:boolean, self?:SiegeUnit) {
  if (risk.harmless) return risk.label
  if (!risk.total) return '圈内暂无友方目标'
  if (!risk.exposed.length) return '圈内目标已有守护'
  if (canWard) return risk.exposed.length+' 个目标 · 快开守护'
  return self && risk.exposed.some(u=>u.id===self.id)?'撤出陨星落点':'落地后再补位'
}

// 同帧、同一落点的数字合并展示，弹道仍逐发绘制。不能把抵挡、伤害和治疗混加。
export function hitTotals(effects:SiegeEffect[]) {
  const totals=new Map<SiegeEffect,number>()
  const first=new Map<string,SiegeEffect>()
  for (const effect of effects) {
    if (effect.kind!=='attack' && effect.kind!=='heal') continue
    const key=[effect.tx,effect.ty,effect.kind,!!effect.amount].join(':')
    const entry=first.get(key)??effect
    first.set(key,entry)
    totals.set(entry,(totals.get(entry)??0)+effect.amount)
  }
  return totals
}

// 与主机施法时的取整一致。陨星的预告期不会被回响缩短。
export function spellCycle(baseMs:number,echo:boolean,meteorMs=0) {
  const normal=Math.max(baseMs,meteorMs)
  return Math.max(meteorMs,echo?Math.floor(normal*3/4):normal)
}

// 预支区只是一层纹理，不提前扣除生命源或遮住余额数字。
export function spendPreview(amount:number,cap:number,cost:number) {
  if (cap<=0 || !cost) return
  return {left:100*Math.max(0,amount-cost)/cap,width:100*Math.min(amount,cost)/cap,short:Math.max(0,cost-amount)}
}
