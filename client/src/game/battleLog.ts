import type { SiegeEffect } from '../../../shared/siege'

// 只累计入场后收到的事件，不参与积分、奖励或关卡判定。
export function newBattleLog() {
  return {
    dealt: 0, taken: 0, falls: 0, rescues: 0, kills: 0,
    best: 0, streak: 0, streakUntil: 0,
    relay: 0, bestRelay: 0, relayBy: '', relayUntil: 0,
    recent: [] as { source: string; amount: number; at: number }[],
  }
}
export type BattleLog = ReturnType<typeof newBattleLog>

export const relayWindow = 5000

/** 本机收到的不同队员击杀交替接棒，同一人连续清怪不会续时或打断队友。 */
export function passRelay(log: BattleLog, killer: string, at = Date.now()) {
  if (!killer) return
  if (at >= log.relayUntil) log.relay = 1
  else if (killer === log.relayBy) return
  else log.relay++
  log.relayBy = killer
  log.relayUntil = at + relayWindow
  if (log.relay > 1) log.bestRelay = Math.max(log.bestRelay, log.relay)
}

// 服务端的伤害值可超过剩余血量；只计实际扣掉的生命。
export function effectiveDamage(amount: number, before: number, after: number) {
  return Math.max(0, Math.min(amount, before - after))
}

export function recordHit(log: BattleLog, amount: number, source?: string, at = Date.now()) {
  if (amount <= 0) return
  if (source === undefined) {
    log.dealt += amount
    return
  }
  log.taken += amount
  log.recent = log.recent.filter(hit => at - hit.at <= 5000).slice(-2)
  log.recent.push({ source, amount, at })
}

export function recordKill(log: BattleLog, alive: boolean, at = Date.now()) {
  log.kills++
  if (!alive) return
  log.streak = at < log.streakUntil ? log.streak + 1 : 1
  log.streakUntil = at + 4000
  log.best = Math.max(log.best, log.streak)
}

export function accolade(log: BattleLog) {
  if (log.rescues >= 2) return '救援先锋'
  if (log.best >= 10) return '连破如风'
  if (log.kills && !log.taken) return '无伤猎手'
  if (log.kills >= 5 && !log.falls) return '屹立不倒'
  if (log.best >= 4) return '乘胜追击'
  return ''
}

export function newSiegeLog() {
  return { captures: 0, spells: 0, skills: 0, harvest: 0, gates: 0 }
}

// 攻防快照里的 effects 只含本次新增事件。「采集」是全体守方所得，而非个人所得。
export function recordSiege(log: ReturnType<typeof newSiegeLog>, side: 'attack' | 'defend', effects: SiegeEffect[]) {
  for (const e of effects) {
    if (e.kind === 'capture' && e.id === side) log.captures++
    if (e.kind === 'order' && e.id === side) log.spells++
    if (side === 'attack' && e.kind === 'gate') log.gates++
    if (side === 'attack' && e.kind === 'skill') log.skills++
    if (side === 'defend' && e.kind === 'harvest') log.harvest += e.amount
  }
}
