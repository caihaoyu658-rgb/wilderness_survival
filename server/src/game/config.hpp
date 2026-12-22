#pragma once

#include <filesystem>
#include <optional>
#include <vector>
#include <string>
#include <string_view>

#include "rules.hpp"

namespace json { class Writer; }

// 角色和怪物的数值配置：服务端启动时从 shared/game-config.json 读取（客户端打包时读取同一个文件）。
// 字段含义和允许的范围见 docs/game-config.md。

namespace game {

/** 商店价格：金币和钻石，0 表示不需要这种货币 */
struct Price {
  int gold = 0;
  int diamonds = 0;
};

/** 职业（配置文件的 roles） */
struct RoleConfig {
  /** 协议中的职业名：tank / shooter / assassin / mage / sniper / berserker / paladin */
  std::string key;
  std::string name;
  /** 特殊角色：要在商店买下才能选 */
  bool special = false;
  Price price;
  int maxHp = 1;
  /** 移动速度倍率：移动由客户端计算，服务端只是读进来校验 */
  double speed = 1;
  bool ranged = false;
  int damage = 1;
  int cooldownMs = 500;
  int campaignHp = 0, campaignHaste = 0;
  int healAmount = 0, healCooldown = 0;
  double healRadius = 0;
  // 近战
  double range = 0;
  double arcDeg = 0;
  double knockback = 0;
  double lunge = 0;
  // 远程
  double bulletSpeed = 0;
  double bulletRange = 0;
  /** 大于 0 时子弹是法球：命中或撞到障碍物时爆炸，伤害半径内所有敌人，并把它们推开 knockback 像素（法师） */
  double blastRadius = 0;
};

/** 怪物（配置文件的 monsters） */
struct MonsterConfig {
  std::string key;
  std::string name;
  /** 首领：生命值随小队人数增加，客户端在顶部显示血条 */
  bool boss = false;
  int maxHp = 1;
  double speed = 0;
  /** 受击半径（像素），也决定显示大小 */
  double radius = 12;
  /** 与地形碰撞的半径：不超过 15，保证能穿过一格宽（32 像素）的通道 */
  double bodyRadius = 12;
  /** 受到击退的倍率，0 表示推不动 */
  double knockbackTaken = 1;
  /** 穿墙：移动时无视树木、岩石和水面（幽灵） */
  bool phasing = false;
  bool ranged = false;
  int damage = 1;
  int cooldownMs = 1000;
  // 近战
  double range = 0;
  double arcDeg = 120;
  double knockback = 0;
  // 远程：在视线内、距离不超过 shootRange 时开火，太近时后退到 keepDistance
  double shootRange = 0;
  double keepDistance = 0;
  double bulletSpeed = 0;
  double bulletRange = 0;
  // 冲锋、定向弹幕与环震先预警，再结算
  int warningMs = 0;
  double chargeSpeed = 0;
  double innerRadius = 0;
  int mendIntervalMs = 0, mendAmount = 0, splitCount = 0;
  double mendRadius = 0;
  // 范围弹幕：每隔 burstIntervalMs 向四周均匀发射 burstBullets 颗子弹；0 表示没有弹幕
  int burstIntervalMs = 0;
  int burstBullets = 0;
  int burstDamage = 0;
  double burstSpeed = 0;
  double burstRange = 0;
  // 自爆：靠近玩家后原地点燃引信，explodeFuseMs 后爆炸并消失，伤害 explodeRadius 内的玩家；0 表示不会自爆。
  // 会自爆的怪物不使用普通攻击
  int explodeFuseMs = 0;
  double explodeRadius = 0;
  int explodeDamage = 0;
  double explodeKnockback = 0;
  // 召唤：每隔 summonIntervalMs 在身边召唤 summonCount 只 summonType，自己召唤的手下最多同时存在 summonMax 只；
  // 召唤者被击败时手下一起消失。0 表示不会召唤
  int summonIntervalMs = 0;
  MonsterType summonType = MonsterType::Slime;
  int summonCount = 0;
  int summonMax = 0;
};

/** 技能（配置文件的 skills）。每个技能只用到其中几个字段，见 docs/game-config.md */
struct SkillConfig {
  int campaignBonus = 0;
  int count = 0;
  double speed = 0, range = 0, spread = 0;
  std::string key;
  std::string name;
  Price price;
  int cooldownMs = 1000;
  /** 冲刺的距离（像素）；移动由客户端计算，服务端只是读进来校验 */
  double distance = 0;
  /** 治疗量 / 冲击波伤害 */
  int amount = 0;
  /** 治疗范围 / 冲击波半径 */
  double radius = 0;
  double knockback = 0;
  /** 护盾、狂热的持续时间；冰霜新星的减速时间 */
  int durationMs = 0;
};

/** 道具（配置文件的 items） */
struct ItemConfig {
  std::string key;
  std::string name;
  Price price;
  /** 药水的回复量 */
  int heal = 0;
  /** 炸弹：最远扔多远、爆炸半径、伤害、击退 */
  double range = 0;
  double radius = 0;
  int damage = 0;
  double knockback = 0;
  /** 疾风药剂：持续时间和移动速度倍率（移动由客户端计算） */
  int durationMs = 0;
  double speedScale = 1;
};

/** 奖励（配置文件的 rewards）：除了写明钻石的，都是金币 */
struct RewardsConfig {
  int startingGold = 0;
  int startingDiamonds = 0;
  int monsterKill = 0;
  int bossKill = 0;
  int playerKill = 0;
  int levelClear = 0;
  int bossLevelDiamonds = 0;
  int campaignCompleteDiamonds = 0;
  int dailyFirstClearDiamonds = 0;
};

struct RelicConfig {
  std::string id, name;
  int tier, diamonds, hp, damage, haste, skillHaste;
  int thirdDamage = 0, skillHeal = 0, harvestHeal = 0;
};
struct DropTable {
  std::string boss;
  int chance, epic, legend;
};

/** 水晶攻防各卡牌参数不同，启动时校验与实时编辑器复用同一份取值范围。 */
struct SiegeConfig {
  struct Stat {
    std::string key, label;
    int min, max, value;
  };
  std::string key, name;
  std::vector<Stat> stats;
};

struct GameConfig {
  std::vector<SiegeConfig> siege;
  std::vector<RelicConfig> relics;
  std::vector<DropTable> bossLoot;
  double playerRadius = 14;
  double playerSpeed = 180;
  double bulletRadius = 4;
  /** 按 Role 枚举的顺序 */
  RoleConfig roles[static_cast<int>(Role::Count)];
  /** 按 MonsterType 枚举的顺序 */
  MonsterConfig monsters[static_cast<int>(MonsterType::Count)];
  /** 按 SkillType、ItemType 枚举的顺序 */
  SkillConfig skills[static_cast<int>(SkillType::Count)];
  struct Campaign {
    int goldStep = 6;
    int shards = 6;
    int shardStepLevels = 6;
    int gearCost = 6;
    int upgradeStep = 3;
    int maxRank = 7;
    int armorHp = 1;
    int windHaste = 3;
    int focusHaste = 4;
    int runeCost = 12;
    int pulseDamage = 2;
    int bloomHeal = 1;
    int tonicCost = 4;
    int tonicHeal = 4;
    int featherCost = 10;
    int protectionMs = 2000;
    int hpStepPct = 3;
    int lateHpStepPct = 4;
    double speedStepPct = 0.55;
    int faustHpPct = 145;
    int beaconHoldMs = 2000, beaconRadius = 70, beaconDamage = 4;
    int bloodmoonKillMs = 1000, bloodmoonMaxSavedMs = 40000;
  } campaign{};
  struct Arena {
    int target, bonusHp, respawnMs, protectionMs, roundSeconds;
    int heartIntervalMs = 15000, heartHeal = 2;
  } arena{};
  ItemConfig items[5];
  RewardsConfig rewards;
};

/** 读取并校验配置文件；失败时返回 false，error 中写明哪个字段有什么问题 */
bool loadGameConfig(const std::filesystem::path& path, std::string& error);

/** 当前配置（loadGameConfig 成功之前是默认值）。角色和怪物元素地址保持稳定 */
const GameConfig& gameConfig();
int siegeValue(const std::string& id, const std::string& field);
void writeSiegeConfig(json::Writer& w);
const RelicConfig* relicByKey(std::string_view id);
void applyBalance(const GameConfig& cfg);
const RoleConfig& roleConfig(Role role);
const MonsterConfig& monsterConfig(MonsterType type);
const SkillConfig& skillConfig(SkillType type);
const ItemConfig& itemConfig(ItemType type);

/** 按协议里的键名（如 "mage"、"dash"、"potion"）查找；不认识的键名返回空 */
std::optional<Role> roleByKey(std::string_view key);
std::optional<SkillType> skillByKey(std::string_view key);
std::optional<ItemType> itemByKey(std::string_view key);

}  // namespace game
