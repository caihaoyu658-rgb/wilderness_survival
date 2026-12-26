import type { AccountState, ItemId, Role, ShopKind, SkillId } from '../../../shared/protocol'
import { GAME_CONFIG, type Price } from '../../../shared/config'
import { ITEM_STATS, ROLE_STATS, SKILL_STATS } from '../../../shared/rules'
import type { IconName } from '@/components/AppIcon.vue'
import { ROLES } from './roles'

/**
 * 商店和背包里的商品：名字、介绍、价格来自配置文件 shared/game-config.json，图标和颜色在这里。
 * 技能和道具的效果由服务端结算，客户端只负责显示和发送"使用"。
 */
export interface Product {
  kind: ShopKind
  id: string
  name: string
  desc: string
  price: Price
  icon: IconName
  css: string
}

export const RELICS: Product[] = GAME_CONFIG.relics.map(r => {
  const effects = [
    r.hp && '生命 +' + r.hp,
    r.damage && '普攻 +' + r.damage,
    r.haste && '攻击间隔 −' + r.haste + '%',
    r.skillHaste && '技能冷却 −' + r.skillHaste + '%',
    r.thirdDamage && '每第三次普攻伤害 +' + r.thirdDamage,
    r.skillHeal && '施放技能回复 ' + r.skillHeal + ' 生命',
    r.harvestHeal && '每击败 3 只怪回复 ' + r.harvestHeal + ' 生命',
  ].filter(Boolean)
  return {
    kind: 'relic', id: r.id, name: r.name, icon: r.icon as IconName,
    desc: ['', '稀有', '史诗', '传说'][r.tier] + ' · ' + effects.join(' / '),
    price: { diamonds: r.diamonds }, css: ['', '#70d5ff', '#cd99ff', '#ffcb70'][r.tier]!,
  }
})

const skill = (id: SkillId, icon: IconName, css: string): Product => ({
  kind: 'skill',
  id,
  name: SKILL_STATS[id].name,
  desc: SKILL_STATS[id].description,
  price: SKILL_STATS[id].price,
  icon,
  css,
})

const item = (id: ItemId, icon: IconName, css: string): Product => ({
  kind: 'item',
  id,
  name: ITEM_STATS[id].name,
  desc: ITEM_STATS[id].description,
  price: ITEM_STATS[id].price,
  icon,
  css,
})

export const SKILLS: Product[] = [
  skill('dash', 'zap', '#7fd4ff'),
  skill('heal', 'sparkle', '#7fd45a'),
  skill('shockwave', 'waves', '#ff9a5a'),
  skill('shield', 'shield', '#f2d36b'),
  skill('frost', 'snowflake', '#8fd4ff'),
  skill('star', 'sparkle', '#ffd66d'),
  skill('nova', 'scope', '#88daff'),
  skill('vortex', 'waves', '#d8a2ff'),
  skill('rage', 'flame', '#ff6b5b'),
  skill('chain', 'thunder', '#7eedff'),
  skill('beam', 'solar', '#ffce72'),
  skill('aegis', 'aegis', '#7fffe0'),
  skill('taunt', 'taunt', '#ff945a'),
]

export const ITEMS: Product[] = [
  item('potion', 'flask', '#f0506a'),
  item('bomb', 'bomb', '#ff8a3a'),
  item('revive', 'ankh', '#ffe08a'),
  item('haste', 'wind', '#9be37a'),
  item('mine', 'mine', '#c9a35a'),
]

/** 商店里卖的特殊角色（普通职业人人都有，不卖） */
export const SPECIAL_ROLES: Product[] = ROLES.filter((r) => r.special).map((r) => ({
  kind: 'role',
  id: r.id,
  name: r.name,
  desc: r.desc,
  price: ROLE_STATS[r.id].price ?? {},
  icon: r.icon,
  css: r.css,
}))

export function skillInfo(id: SkillId): Product {
  return SKILLS.find((s) => s.id === id)!
}

export function itemInfo(id: ItemId): Product {
  return ITEMS.find((i) => i.id === id)!
}

/** 价格的文字，如「300 金币」「30 钻石」 */
export function priceText(price: Price, count = 1): string {
  const parts: string[] = []
  if (price.gold) parts.push(`${price.gold * count} 金币`)
  if (price.diamonds) parts.push(`${price.diamonds * count} 钻石`)
  return parts.join(' + ') || '免费'
}

export function canAfford(account: AccountState, price: Price, count = 1): boolean {
  return account.gold >= (price.gold ?? 0) * count && account.diamonds >= (price.diamonds ?? 0) * count
}

/** 普通职业人人都有；特殊角色要买过 */
export function ownsRole(account: AccountState | null, role: Role): boolean {
  return !ROLE_STATS[role].special || !!account?.roles.includes(role)
}
