#pragma once

#include <cstddef>

// 玩法规则。角色和怪物的数值在 shared/game-config.json（见 config.hpp），这里只放模式规则，
// 与 shared/rules.ts 保持一致（客户端直接引用那份 TS 文件）。

namespace game {

/** 职业：顺序与 config.cpp 的 kRoleKeys 一致，是否需要购买由 special 决定 */
enum class Role {
  Tank, Shooter, Assassin, Mage, Sniper, Berserker, Paladin, Lancer, Gunner, Druid, Fox, Smith, Sol,
  Ember, Tide, Kestrel, Count
};
/** 技能：在商店买下后放进出战栏（最多两个），战斗中按 Q / E 释放 */
enum class SkillType { Dash, Heal, Shockwave, Shield, Frost, Rage, Star, Nova, Vortex, Chain, Beam, Aegis, Taunt, Count };
/** 道具：在商店买的消耗品，出战栏只能带一种，战斗中按 F 使用，用一次少一个 */
enum class ItemType { Potion, Bomb, Revive, Haste, Mine };
enum class MonsterType {
  Slime, Wolf, Archer, Golem, Bat, Bomber, WolfKing, Lich, Ghost, Charger, Bloom, Splitter, Prism,
  Moth, Bell, Astrarch, Dragon, Count
};

namespace rules {

/** 团队对战：被击败后多久复活（毫秒） */
inline constexpr int kRespawnDelayMs = 3000;
/**
 * 闯关模式：倒下后多久在队友身边复活（毫秒），随房间人数变化：
 * 基础时间 + 每多一名队友增加的时间，2 人 10 秒、3 人 12 秒、4 人 14 秒。
 * 等得久，队友把倒下的人原地救起来就更有价值（单人倒下就是全灭，用不到这个时间）
 */
inline constexpr int kCampaignRespawnBaseMs = 8000;
inline constexpr int kCampaignRespawnPerMateMs = 2000;
inline constexpr int campaignRespawnDelayMs(size_t partySize) {
  return kCampaignRespawnBaseMs + kCampaignRespawnPerMateMs * static_cast<int>(partySize > 1 ? partySize - 1 : 0);
}
/** 闯关模式：活着的队友站在倒下的人身边（这个距离内）持续 kRescueMs 毫秒，就能把他原地救起 */
inline constexpr double kRescueRadius = 48;
inline constexpr int kRescueMs = 2000;
/** 怪物的索敌范围（像素）：玩家进入这个距离之前，怪物只在原地游荡。手机上的视野至少要能看到这么远 */
inline constexpr double kMonsterAggroRange = 320;
/** 闯关房间人数上限 */
inline constexpr int kPartyMaxPlayers = 4;
/** 房间名最多几个字符 */
inline constexpr size_t kRoomNameMaxChars = 16;
/**
 * 已经开始的房间里没人之后，再保留多久才删除（毫秒）：
 * 房主点开始后，大家要从大厅跳到游戏页面重新连接，这段时间房间是空的；刷新页面也能回到原来的房间
 */
inline constexpr int kRoomEmptyGraceMs = 20000;
/**
 * 攻击时客户端上报的出手位置，与服务端记录的位置最多相差多少像素（服务端记录的位置最多落后一次上报）。
 * 超过这个距离就不采信，改用服务端记录的位置，防止改过的客户端"隔空出手"
 */
inline constexpr double kMaxAttackOriginDrift = 80;
/** 出战栏最多带几个技能 */
inline constexpr size_t kMaxLoadoutSkills = 2;
/** 射手专属回身箭，冷却只受击杀减免影响。 */
inline constexpr int kBackshotTiles = 2;
inline constexpr int kBackshotCooldownMs = 4000;
inline constexpr int kBackshotKillReductionMs = 500;
/** 两次使用道具之间至少隔多久（毫秒），防止连按一下子用掉好几个 */
inline constexpr int kItemCooldownMs = 800;
/** 被冰霜新星减速时的移动速度倍率 */
inline constexpr double kSlowFactor = 0.5;
/** 狂热期间攻击间隔乘以这个倍率 */
inline constexpr double kRageCooldownScale = 0.5;
/** 地雷：放下后多久才会被踩响（毫秒）、敌人离它多近会踩响（像素，算上敌人的半径）、存在多久、每人同时最多几颗 */
inline constexpr int kMineArmMs = 600;
inline constexpr double kMineTriggerRadius = 18;
inline constexpr int kMineLifetimeMs = 60000;
inline constexpr size_t kMaxMinesPerPlayer = 3;

// ---------------------------------------------------------------- 闯关节奏

/** 每关开场的倒计时（毫秒） */
inline constexpr int kLevelIntroMs = 3000;
/** 两波怪物之间的间隔（毫秒） */
inline constexpr int kWaveBreakMs = 2500;
/** 关卡完成后进入下一关前的停顿（毫秒） */
inline constexpr int kLevelClearedMs = 4000;
/** 全队倒下后重新开始本关前的停顿（毫秒） */
inline constexpr int kLevelFailedMs = 4000;
/** 小队每多一名队员，普通怪数量、首领生命值增加的比例 */
inline constexpr double kPartyScaling = 0.5;

// ---------------------------------------------------------------- 怪物行为

/** 一只怪物发现玩家时，这个距离内还在游荡的同伴也会被惊动（像素） */
inline constexpr double kAggroAlertRange = 160;
/** 每波开始这么久之后，还在游荡的怪物全部朝玩家扑过来，避免躲在角落拖时间（毫秒） */
inline constexpr int kWaveAggroAllMs = 15000;
/** 游荡时的速度倍率，以及离出生点最远几格 */
inline constexpr double kWanderSpeedScale = 0.35;
inline constexpr int kWanderRadiusTiles = 2;
/** 首领生命值低于这个比例时狂暴：攻击间隔、弹幕和召唤间隔乘 kEnrageCooldownScale，移动速度乘 kEnrageSpeedScale */
inline constexpr double kEnrageHpRatio = 0.5;
inline constexpr double kEnrageCooldownScale = 0.7;
inline constexpr double kEnrageSpeedScale = 1.25;

// ---------------------------------------------------------------- 关卡特色

/** 陨石雨：平均每隔多久落下一颗（毫秒），小队每多一人间隔按 kPartyScaling 缩短 */
inline constexpr int kMeteorIntervalMs = 1600;
/** 陨石落点在目标玩家周围多远内随机（像素）：站着不动会被砸中，跑起来就能躲开 */
inline constexpr double kMeteorSpread = 90;
/** 地面预警多久之后砸下（毫秒）、爆炸半径、伤害和击退 */
inline constexpr int kMeteorFuseMs = 1500;
inline constexpr double kMeteorRadius = 56;
inline constexpr int kMeteorDamage = 2;
inline constexpr double kMeteorKnockback = 30;
/** 陨石在消息里的攻击者 id：它不属于任何一方，玩家和怪物都会被砸到 */
inline constexpr const char* kMeteorId = "meteor";
/** 守护水晶：单人时的生命值（小队每多一人按 kPartyScaling 增加）、受击半径，每波之间回复最大生命值的比例 */
inline constexpr int kCrystalHp = 30;
inline constexpr double kCrystalRadius = 22;
inline constexpr double kCrystalRegenRatio = 0.2;
/** 守护关卡里，玩家离怪物这么近时怪物会转而攻击玩家，否则一路冲向水晶（像素） */
inline constexpr double kCrystalDistractRange = 90;
/** 毒圈：每隔多久扣一次圈外玩家的血、扣多少；攻击者 id（客户端显示成"毒雾"）。每波开始时缩小，缩到下一档用多久 */
inline constexpr int kZoneTickMs = 1000;
inline constexpr int kZoneDamage = 1;
inline constexpr const char* kZoneId = "zone";
inline constexpr int kZoneShrinkMs = 18000;
/** 毒圈每一波缩到地图短边一半的这么多倍（第 1 波、第 2 波、第 3 波及以后） */
inline constexpr double kZoneSteps[] = {0.8, 0.55, 0.35};
/** 坚守关卡：每隔多久刷一只怪（小队每多一人按 kPartyScaling 加快），场上最多同时有几只（单人时，人多按比例增加） */
inline constexpr int kSurviveSpawnMs = 1400;
inline constexpr int kSurviveMaxAlive = 10;
/** 寻宝关卡：每隔多久冒出一枚金币、场上最多几枚、一枚多少金币（直接加到账号上）、多久消失 */
inline constexpr int kCoinIntervalMs = 2500;
inline constexpr size_t kMaxCoins = 8;
inline constexpr int kCoinGold = 5;
inline constexpr int kCoinLifetimeMs = 15000;
/** 精英关卡：精英怪的生命值、移动速度倍率，击败的金币倍率 */
inline constexpr double kEliteHpScale = 2;
inline constexpr double kEliteSpeedScale = 1.15;
inline constexpr int kEliteGoldScale = 2;
/** 炸药桶：每关摆几个、受击半径、爆炸半径、伤害、击退 */
inline constexpr int kBarrelCount = 12;
inline constexpr double kBarrelRadius = 14;
inline constexpr double kBarrelBlastRadius = 80;
inline constexpr int kBarrelDamage = 4;
inline constexpr double kBarrelKnockback = 45;

// ---------------------------------------------------------------- 掉落

/** 普通怪被玩家击败时掉落爱心的概率；首领必定掉落 kBossHeartDrops 个 */
inline constexpr double kHeartDropChance = 0.12;
inline constexpr int kBossHeartDrops = 3;
/** 爱心回复的生命值、拾取距离（角色中心到爱心中心）和存在时间 */
inline constexpr int kHeartHeal = 2;
inline constexpr double kPickupRadius = 26;
inline constexpr int kPickupLifetimeMs = 20000;

}  // namespace rules
}  // namespace game
