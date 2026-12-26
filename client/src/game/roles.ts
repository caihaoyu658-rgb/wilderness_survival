import type { Role } from '../../../shared/protocol'
import { ROLE_STATS } from '../../../shared/rules'

/** 职业的展示信息：名字和介绍来自配置文件 shared/game-config.json，图标和颜色在这里 */
export interface RoleInfo {
  id: Role
  name: string
  /** 大厅里的一句话介绍 */
  desc: string
  /** AppIcon 的图标名 */
  icon: 'shield' | 'target' | 'dagger' | 'wand' | 'scope' | 'axe' | 'hammer' | 'spear' | 'cannon' | 'heart' | 'feather' | 'thunder' | 'solar'
    | 'flame' | 'waves' | 'wind'
  /** 特殊角色：要在商店买下才能选 */
  special: boolean
  /** 职业主色：徽章、挥砍特效、选中边框 */
  color: number
  css: string
}

const role = (id: Role, icon: RoleInfo['icon'], color: number): RoleInfo => ({
  id,
  name: ROLE_STATS[id].name,
  desc: ROLE_STATS[id].description,
  icon,
  special: !!ROLE_STATS[id].special,
  color,
  css: `#${color.toString(16).padStart(6, '0')}`,
})

export const ROLES: RoleInfo[] = [
  role('tank', 'shield', 0x9fb4c8),
  role('shooter', 'target', 0xeaa944),
  role('assassin', 'dagger', 0xb987ea),
  role('mage', 'wand', 0x5cc8f0),
  role('ember', 'flame', 0xff7982),
  role('tide', 'waves', 0x8ac9ff),
  role('kestrel', 'wind', 0x71f0bd),
  role('druid', 'heart', 0x6debc3),
  role('fox', 'feather', 0xff86a7),
  role('smith', 'thunder', 0x68e4ff),
  role('sol', 'solar', 0xffcd62),
  role('sniper', 'scope', 0x8fd18a),
  role('berserker', 'axe', 0xe86a4a),
  role('paladin', 'hammer', 0xf2d36b),
  role('lancer', 'spear', 0x6fa8ff),
  role('gunner', 'cannon', 0xd08a4a),
]

export const DEFAULT_ROLE: Role = 'shooter'

export function roleInfo(role: Role): RoleInfo {
  return ROLES.find((r) => r.id === role) ?? ROLES[1]
}

export function isRole(value: unknown): value is Role {
  return ROLES.some((r) => r.id === value)
}

/** 法师：远程，但子弹是会爆炸的法球 */
export function isCaster(role: Role): boolean {
  const stats = ROLE_STATS[role]
  return stats.attack === 'ranged' && (stats.blastRadius ?? 0) > 0
}

/** 攻击方式，决定触屏攻击摇杆上的图标 */
export function attackKind(role: Role): 'melee' | 'magic' | 'ranged' {
  if (ROLE_STATS[role].attack === 'melee') return 'melee'
  return isCaster(role) ? 'magic' : 'ranged'
}

/** 攻击键的说明文字：射手是「射击」，法师是「施法」，近战职业是「攻击」 */
export function attackLabel(role: Role): string {
  if (role === 'gunner') return '开炮'
  return { melee: '攻击', magic: '施法', ranged: '射击' }[attackKind(role)]
}
