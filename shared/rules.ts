/**
 * 玩法规则。角色和怪物的数值在 game-config.json（见 config.ts），这里只放模式规则；
 * C++ 服务端的同名常量在 server/src/game/rules.hpp，修改时两边需同步。
 */
import { GAME_CONFIG } from './config'

/** 角色碰撞半径（像素） */
export const PLAYER_RADIUS = GAME_CONFIG.player.radius
/** 子弹碰撞半径（像素） */
export const BULLET_RADIUS = GAME_CONFIG.bullet.radius
/** 基础移动速度（像素/秒），各职业再乘以自己的倍率；移动由客户端计算，服务端不使用 */
export const PLAYER_SPEED = GAME_CONFIG.player.speed
/** 各职业的数值 */
export const ROLE_STATS = GAME_CONFIG.roles

/** 团队对战：被击败后多久复活（毫秒） */
export const RESPAWN_DELAY = 3000
/**
 * 闯关模式：倒下后多久在队友身边复活（毫秒），随房间人数变化：
 * 基础时间 + 每多一名队友增加的时间，2 人 10 秒、3 人 12 秒、4 人 14 秒
 */
export const CAMPAIGN_RESPAWN_BASE = 8000
export const CAMPAIGN_RESPAWN_PER_MATE = 2000
export function campaignRespawnDelay(partySize: number): number {
  return CAMPAIGN_RESPAWN_BASE + CAMPAIGN_RESPAWN_PER_MATE * Math.max(0, partySize - 1)
}
/** 闯关模式：活着的队友站在倒下的人身边（这个距离内）持续 RESCUE_MS 毫秒，就能把他原地救起 */
export const RESCUE_RADIUS = 48
export const RESCUE_MS = 2000
/** 怪物的索敌范围（像素）：玩家进入这个距离之前，怪物只在原地游荡。手机上的视野至少要能看到这么远 */
export const MONSTER_AGGRO_RANGE = 320
/** 爱心的拾取距离（角色中心到爱心中心，像素） */
export const PICKUP_RADIUS = 26
/** 闯关房间人数上限 */
export const PARTY_MAX_PLAYERS = 4
/** 房间名最多几个字符 */
export const ROOM_NAME_MAX_CHARS = 16
/** 被冰霜新星减速时的移动速度倍率；狂热期间攻击间隔的倍率 */
export const SLOW_FACTOR = 0.5
export const RAGE_COOLDOWN_SCALE = 0.5
/** 毒圈扣血时的攻击者 id（damaged.by、playerKilled.killerId） */
export const ZONE_ID = 'zone'
/** 陨石在消息里的攻击者 id（explosion、telegraph、playerKilled 的 killerId） */
export const METEOR_ID = 'meteor'
/** 出战栏最多带几个技能（道具只能带一种） */
export const MAX_LOADOUT_SKILLS = 2
/** 两次使用道具之间至少隔多久（毫秒） */
export const ITEM_COOLDOWN = 800
/** 技能、道具的数值和价格 */
export const SKILL_STATS = GAME_CONFIG.skills
export const ITEM_STATS = GAME_CONFIG.items
export const REWARDS = GAME_CONFIG.rewards
