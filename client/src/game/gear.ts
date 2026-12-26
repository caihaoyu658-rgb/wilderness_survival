import raw from '../../../shared/gear.json'
import type { AccountState, GearItem, GearSlot, GearStat, Role } from '../../../shared/protocol'

export const GEAR_SLOTS: Record<GearSlot, string> = {
  helmet: '头盔', chest: '胸甲', weapon: '武器', pants: '裤子', boots: '鞋子',
}
export const GEAR_STATS: Record<GearStat, string> = {
  hp: '生命', damage: '普攻', crit: '暴击率', critDamage: '暴击伤害',
  haste: '普攻间隔', skillHaste: '技能冷却', guard: '格挡率', drain: '汲取率',
}
// 关卡编号从 1 开始。龙巢保底晨曦系列，前三关也有概率掉落。
export const BOSS_NAMES = ['', '怒潮猎场', '蚀日镜宫', '星陨熔炉', '烬翼龙巢']
export const GEAR_SOURCES = ['初始赠送', ...BOSS_NAMES.slice(1,4), '龙巢必掉，其他关随机']
export const GEAR_COLORS = ['#b2db98', '#67e4eb', '#d5adff', '#ff9672', '#ffda73']

type Effect = { stat: GearStat; value: number }
type GearDef = Effect & { id: string; name: string; tier: number; slot: GearSlot }
export const GEAR = raw as GearDef[]
const catalog = new Map(GEAR.map(def => [def.id, def]))

export function gearInfo(id: string) {
  return catalog.get(id)!
}

export function statText(stat: GearStat, value: number, delta = false) {
  const reduction = stat === 'haste' || stat === 'skillHaste'
  const amount = reduction ? -value : value
  const sign = amount < 0 ? '−' : delta && amount > 0 ? '+' : ''
  return sign + Math.abs(value) + (stat === 'damage' || stat === 'hp' ? '' : '%')
}

export function effectText({ stat, value }: Effect) {
  return GEAR_STATS[stat] + ' ' + statText(stat, value, true)
}

export function describeGear(item: GearItem) {
  return [gearInfo(item.id), ...item.affixes].map(effectText).join(' · ')
}

export type GearStats = Record<GearStat, number>

/** 基础属性和随机词条均可参与换装预览。先计算总和，再施加上限。 */
export function addItem(stats: GearStats, item: GearItem, sign = 1) {
  for (const { stat, value } of [gearInfo(item.id), ...item.affixes]) stats[stat] += sign * value
}

export function gearBonuses(account: AccountState, role: Role): GearStats {
  const stats = { hp: 0, damage: 0, haste: 0, skillHaste: 0, crit: 0, critDamage: 0, guard: 0, drain: 0 }
  const worn = new Set(Object.values(account.builds?.[role]?.slots ?? {}))
  for (const item of account.gear ?? []) {
    if (worn.has(item.uid)) addItem(stats, item)
  }
  return stats
}
