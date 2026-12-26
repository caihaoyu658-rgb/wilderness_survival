/**
 * 角色和怪物的配置。数据在同目录的 game-config.json：客户端打包时读取，C++ 服务端启动时读取，
 * 两端用的是同一份文件，改数值只需要改那一个文件（改完重启服务端、刷新页面）。
 * 字段含义见 scripts/README.md 的「配置文件」一节。
 */
import raw from './game-config.json'
import type { ItemId, MonsterType, Role, SkillId } from './protocol'

/** 商店价格，没写的货币就是不需要 */
export interface Price {
  gold?: number
  diamonds?: number
}

interface RoleBase {
  campaignHp?: number
  campaignHaste?: number
  name: string
  description: string
  /** 特殊角色：要在商店用 price 买下才能选 */
  special?: boolean
  price?: Price
  maxHp: number
  healRadius?: number
  healAmount?: number
  healCooldown?: number
  /** 移动速度倍率（乘以 player.speed） */
  speed: number
  damage: number
  /** 两次攻击的最小间隔（毫秒） */
  cooldown: number
}

export interface MeleeRoleConfig extends RoleBase {
  attack: 'melee'
  /** 攻击距离：从自身边缘算到目标边缘（像素） */
  range: number
  /** 攻击扇形的角度（度），以瞄准方向为中心 */
  arc: number
  /** 把命中的目标推开多远（像素） */
  knockback: number
  /** 出手时向前突进多远（像素），0 表示不突进 */
  lunge: number
}

export interface RangedRoleConfig extends RoleBase {
  attack: 'ranged'
  /** 子弹速度（像素/秒）和最远飞行距离（像素） */
  bulletSpeed: number
  bulletRange: number
  /** 法球（法师）：命中或撞到障碍物时的爆炸半径，以及把敌人推开多远（像素）；没有就是普通子弹 */
  blastRadius?: number
  knockback?: number
}

export type RoleConfig = MeleeRoleConfig | RangedRoleConfig

export interface MonsterConfig {
  name: string
  boss: boolean
  maxHp: number
  speed: number
  radius: number
  bodyRadius: number
  /** 受到击退的倍率，0 表示推不动 */
  knockbackTaken: number
  /** 穿墙：移动时无视树木、岩石和水面（幽灵） */
  phasing?: boolean
  attack: 'melee' | 'ranged'
  damage: number
  cooldown: number
  range?: number
  arc?: number
  knockback?: number
  shootRange?: number
  keepDistance?: number
  bulletSpeed?: number
  bulletRange?: number
  warningMs?: number
  chargeSpeed?: number
  innerRadius?: number
  splitCount?: number
  mend?: { amount: number; radius: number; interval: number }
  burst?: { interval: number; count: number; damage: number; speed: number; range: number }
  /** 自爆：靠近玩家后点燃引信，fuse 毫秒后爆炸 */
  explode?: { fuse: number; radius: number; damage: number; knockback: number }
  /** 召唤：每隔 interval 毫秒召唤 count 只 type，最多同时存在 max 只 */
  summon?: { interval: number; type: MonsterType; count: number; max: number }
}

/** 技能：每个技能只用到一部分字段 */
export interface SkillConfig {
  campaignBonus?: number
  count?: number
  spread?: number
  speed?: number
  range?: number
  pull?: number
  name: string
  description: string
  price: Price
  /** 冷却（毫秒） */
  cooldown: number
  /** 冲刺距离（像素） */
  distance?: number
  /** 治疗量 */
  amount?: number
  /** 治疗范围 / 冲击波半径 */
  radius?: number
  /** 冲击波伤害和击退 */
  damage?: number
  knockback?: number
  /** 护盾、狂热的持续时间，冰霜新星的减速时间（毫秒） */
  duration?: number
}

export interface ItemConfig {
  name: string
  description: string
  price: Price
  /** 药水回复量 */
  heal?: number
  /** 炸弹：最远扔多远、爆炸半径、伤害、击退 */
  range?: number
  radius?: number
  damage?: number
  knockback?: number
  /** 疾风药剂：持续时间（毫秒）和移动速度倍率 */
  duration?: number
  speed?: number
}

/** 奖励：除了写明钻石的都是金币 */
export interface RewardsConfig {
  startingGold: number
  startingDiamonds: number
  monsterKill: number
  bossKill: number
  playerKill: number
  levelClear: number
  bossLevelDiamonds: number
  campaignCompleteDiamonds: number
  dailyFirstClearDiamonds: number
}

export interface GameConfig {
  relics: typeof raw.relics
  bossLoot: typeof raw.bossLoot
  campaign: typeof raw.campaign
  arena: typeof raw.arena
  siege: typeof raw.siege
  player: { radius: number; speed: number }
  bullet: { radius: number }
  roles: Record<Role, RoleConfig>
  monsters: Record<MonsterType, MonsterConfig>
  skills: Record<SkillId, SkillConfig>
  items: Record<ItemId, ItemConfig>
  rewards: RewardsConfig
}

// 三个外观使用同一组战斗参数，仍保留独立角色编号供账号存档与配装。
export const GAME_CONFIG = {
  ...raw,
  roles: {
    ...raw.roles,
    tide: { ...raw.roles.ember, name: raw.roles.tide.name },
    kestrel: { ...raw.roles.ember, name: raw.roles.kestrel.name },
  },
} as GameConfig
