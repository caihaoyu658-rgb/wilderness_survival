#include "config.hpp"

#include <cmath>
#include <fstream>
#include <iterator>
#include <optional>
#include <sstream>
#include <type_traits>

#include "../util/json.hpp"

namespace game {

namespace {

GameConfig g_config;

/** 配置文件中的键名，顺序与 Role、MonsterType 枚举一致 */
constexpr const char* kRoleKeys[] = {"tank", "shooter", "assassin", "mage", "sniper", "berserker", "paladin",
                                   "lancer", "gunner", "druid", "fox", "smith", "sol", "ember", "tide", "kestrel"};
constexpr const char* kSkillKeys[] = {"dash", "heal", "shockwave", "shield", "frost", "rage", "star", "nova",
                                    "vortex", "chain", "beam", "aegis", "taunt"};
constexpr const char* kItemKeys[5] = {"potion", "bomb", "revive", "haste", "mine"};
constexpr const char* kMonsterKeys[] = {"slime", "wolf", "archer", "golem", "bat", "bomber", "wolfking", "lich",
                                       "ghost", "charger", "bloom", "splitter", "prism", "moth", "bell", "astrarch", "dragon"};
constexpr int kRoleCount = std::size(kRoleKeys);
constexpr int kMonsterCount = std::size(kMonsterKeys);
static_assert(kRoleCount == std::extent_v<decltype(GameConfig::roles)>, "kRoleKeys 和 GameConfig::roles 的长度要一致");
static_assert(kMonsterCount == std::extent_v<decltype(GameConfig::monsters)>, "kMonsterKeys 和 GameConfig::monsters 的长度要一致");
static_assert(std::size(kSkillKeys) == std::extent_v<decltype(GameConfig::skills)>, "kSkillKeys 和 GameConfig::skills 的长度要一致");
static_assert(std::size(kItemKeys) == std::extent_v<decltype(GameConfig::items)>, "kItemKeys 和 GameConfig::items 的长度要一致");

/** 逐个字段读取并检查范围；出错时只记下第一个错误，带上字段路径（如 roles.tank.maxHp） */
class Reader {
 public:
  explicit Reader(std::string& error) : error_(error) {}

  bool ok() const { return error_.empty(); }
  bool has(const json::Value& obj, const char* key) const { return obj.get(key) != nullptr; }

  const json::Value* object(const json::Value& parent, const std::string& key, const std::string& path) {
    const json::Value* v = parent.get(key);
    if (!v || !v->isObject()) {
      fail(join(path, key) + " 缺失或不是对象 {...}");
      return nullptr;
    }
    return v;
  }

  double number(const json::Value& obj, const char* key, const std::string& path, double min, double max) {
    const json::Value* v = obj.get(key);
    std::optional<double> n = v ? v->number() : std::nullopt;
    if (!n) {
      fail(join(path, key) + " 缺失或不是数字");
      return min;
    }
    if (*n < min || *n > max) {
      fail(join(path, key) + " 应在 " + fmt(min) + " 到 " + fmt(max) + " 之间（现在是 " + fmt(*n) + "）");
      return min;
    }
    return *n;
  }

  int integer(const json::Value& obj, const char* key, const std::string& path, int min, int max) {
    double n = number(obj, key, path, min, max);
    if (n != std::floor(n)) fail(join(path, key) + " 应为整数（现在是 " + fmt(n) + "）");
    return static_cast<int>(n);
  }

  std::string text(const json::Value& obj, const char* key, const std::string& path) {
    const json::Value* v = obj.get(key);
    const std::string* s = v ? v->string() : nullptr;
    if (!s || s->empty()) {
      fail(join(path, key) + " 缺失或不是非空字符串");
      return "";
    }
    return *s;
  }

  bool flag(const json::Value& obj, const char* key, const std::string& path) {
    const json::Value* v = obj.get(key);
    std::optional<bool> b = v ? v->boolean() : std::nullopt;
    if (!b) fail(join(path, key) + " 缺失或不是 true / false");
    return b.value_or(false);
  }

  void fail(std::string message) {
    if (error_.empty()) error_ = std::move(message);
  }

  /** attack 字段："melee" 返回 false，"ranged" 返回 true */
  bool ranged(const json::Value& obj, const std::string& path) {
    std::string kind = text(obj, "attack", path);
    if (kind == "ranged") return true;
    if (kind != "melee" && ok()) fail(join(path, "attack") + " 只能是 \"melee\"（近战）或 \"ranged\"（远程），现在是 \"" + kind + "\"");
    return false;
  }

 private:
  static std::string join(const std::string& path, const std::string& key) { return path.empty() ? key : path + "." + key; }

  static std::string fmt(double v) {
    std::ostringstream s;
    s << v;
    return s.str();
  }

  std::string& error_;
};

/** 商店价格 {"gold": n} / {"diamonds": n}，至少要有一种 */
Price readPrice(Reader& r, const json::Value& obj, const std::string& path) {
  Price price;
  const json::Value* v = r.object(obj, "price", path);
  if (!v) return price;
  const std::string pricePath = path + ".price";
  if (r.has(*v, "gold")) price.gold = r.integer(*v, "gold", pricePath, 0, 10'000'000);
  if (r.has(*v, "diamonds")) price.diamonds = r.integer(*v, "diamonds", pricePath, 0, 10'000'000);
  if (price.gold == 0 && price.diamonds == 0 && r.ok()) r.fail(pricePath + " 至少要写 gold 或 diamonds 中的一个");
  return price;
}

void readRole(Reader& r, const json::Value& roles, const char* key, RoleConfig& out) {
  const std::string path = std::string("roles.") + key;
  const json::Value* v = r.object(roles, key, "roles");
  if (!v) return;
  out.key = key;
  out.name = r.text(*v, "name", path);
  r.text(*v, "description", path);  // 只给客户端用，这里检查一下存在
  // 可选：特殊角色要在商店里买
  if (r.has(*v, "special")) out.special = r.flag(*v, "special", path);
  if (out.special) out.price = readPrice(r, *v, path);
  out.maxHp = r.integer(*v, "maxHp", path, 1, 1000);
  if (r.has(*v, "campaignHp")) out.campaignHp = r.integer(*v, "campaignHp", path, 0, 100);
  if (r.has(*v, "campaignHaste")) out.campaignHaste = r.integer(*v, "campaignHaste", path, 0, 40);
  out.speed = r.number(*v, "speed", path, 0.1, 5);
  out.ranged = r.ranged(*v, path);
  out.damage = r.integer(*v, "damage", path, 0, 1000);
  out.cooldownMs = r.integer(*v, "cooldown", path, 50, 60000);
  if (out.key == "druid") {
    out.healRadius = r.number(*v, "healRadius", path, 0, 1000);
    out.healAmount = r.integer(*v, "healAmount", path, 1, 100);
    out.healCooldown = r.integer(*v, "healCooldown", path, 500, 120000);
  }
  if (out.ranged) {
    out.bulletSpeed = r.number(*v, "bulletSpeed", path, 50, 5000);
    out.bulletRange = r.number(*v, "bulletRange", path, 10, 5000);
    // 可选：法球爆炸（法师）
    if (r.has(*v, "blastRadius")) {
      out.blastRadius = r.number(*v, "blastRadius", path, 1, 300);
      out.knockback = r.number(*v, "knockback", path, 0, 300);
    }
  } else {
    out.range = r.number(*v, "range", path, 0, 500);
    out.arcDeg = r.number(*v, "arc", path, 1, 360);
    out.knockback = r.number(*v, "knockback", path, 0, 300);
    out.lunge = r.number(*v, "lunge", path, 0, 200);
  }
}

void readMonster(Reader& r, const json::Value& monsters, const char* key, MonsterConfig& out) {
  const std::string path = std::string("monsters.") + key;
  const json::Value* v = r.object(monsters, key, "monsters");
  if (!v) return;
  out.key = key;
  out.name = r.text(*v, "name", path);
  out.boss = r.flag(*v, "boss", path);
  out.maxHp = r.integer(*v, "maxHp", path, 1, 100000);
  out.speed = r.number(*v, "speed", path, 0, 1000);
  out.radius = r.number(*v, "radius", path, 4, 200);
  out.bodyRadius = r.number(*v, "bodyRadius", path, 4, 15);
  out.knockbackTaken = r.number(*v, "knockbackTaken", path, 0, 10);
  // 可选：穿墙
  if (r.has(*v, "phasing")) out.phasing = r.flag(*v, "phasing", path);
  out.ranged = r.ranged(*v, path);
  out.damage = r.integer(*v, "damage", path, 0, 1000);
  out.cooldownMs = r.integer(*v, "cooldown", path, 50, 60000);
  if (out.ranged) {
    out.shootRange = r.number(*v, "shootRange", path, 10, 5000);
    out.keepDistance = r.number(*v, "keepDistance", path, 0, 5000);
    out.bulletSpeed = r.number(*v, "bulletSpeed", path, 50, 5000);
    out.bulletRange = r.number(*v, "bulletRange", path, 10, 5000);
  } else {
    out.range = r.number(*v, "range", path, 0, 500);
    out.arcDeg = r.number(*v, "arc", path, 1, 360);
    out.knockback = r.number(*v, "knockback", path, 0, 300);
  }
  if (out.key == "charger" || out.key == "prism" || out.key == "moth" || out.key == "bell" || out.key == "astrarch" || out.key == "dragon") {
    out.warningMs = r.integer(*v, "warningMs", path, 250, 5000);
    const bool melee = out.key == "charger" || out.key == "bell" || out.key == "dragon";
    if (melee == out.ranged) r.fail(path + " 攻击类型不匹配");
    if (out.key == "bell" || out.key == "astrarch" || out.key == "dragon") {
      out.innerRadius = r.number(*v, "innerRadius", path, 30, 300);
      if (out.innerRadius >= (melee ? out.range : out.shootRange)) r.fail(path + ".innerRadius 必须小于攻击距离");
    }
    if (out.key == "charger") {
      out.chargeSpeed = r.number(*v, "chargeSpeed", path, 100, 1200);
      if (out.range < 40) r.fail(path + ".range 冲锋距离至少为 40");
    }
  }
  if (out.key == "bloom") {
    if (const auto* heal = r.object(*v, "mend", path)) {
      out.mendAmount = r.integer(*heal, "amount", path + ".mend", 1, 100);
      out.mendIntervalMs = r.integer(*heal, "interval", path + ".mend", 500, 60000);
      out.mendRadius = r.number(*heal, "radius", path + ".mend", 30, 600);
    }
  }
  if (out.key == "splitter") out.splitCount = r.integer(*v, "splitCount", path, 1, 5);
  // 弹幕是可选的
  if (r.has(*v, "burst")) {
    const std::string burstPath = path + ".burst";
    if (const json::Value* b = r.object(*v, "burst", path)) {
      out.burstIntervalMs = r.integer(*b, "interval", burstPath, 200, 60000);
      out.burstBullets = r.integer(*b, "count", burstPath, 1, 64);
      out.burstDamage = r.integer(*b, "damage", burstPath, 0, 1000);
      out.burstSpeed = r.number(*b, "speed", burstPath, 50, 5000);
      out.burstRange = r.number(*b, "range", burstPath, 10, 5000);
    }
  }
  // 自爆是可选的
  if (r.has(*v, "explode")) {
    const std::string explodePath = path + ".explode";
    if (const json::Value* e = r.object(*v, "explode", path)) {
      out.explodeFuseMs = r.integer(*e, "fuse", explodePath, 100, 10000);
      out.explodeRadius = r.number(*e, "radius", explodePath, 10, 500);
      out.explodeDamage = r.integer(*e, "damage", explodePath, 0, 1000);
      out.explodeKnockback = r.number(*e, "knockback", explodePath, 0, 300);
    }
  }
}

void readSkill(Reader& r, const json::Value& skills, int index, SkillConfig& out) {
  const char* key = kSkillKeys[index];
  const std::string path = std::string("skills.") + key;
  const json::Value* v = r.object(skills, key, "skills");
  if (!v) return;
  out.key = key;
  out.name = r.text(*v, "name", path);
  r.text(*v, "description", path);
  if (static_cast<SkillType>(index) != SkillType::Taunt) out.price = readPrice(r, *v, path);
  out.cooldownMs = r.integer(*v, "cooldown", path, 500, 120000);
  // 每个技能需要的字段不同
  switch (static_cast<SkillType>(index)) {
    case SkillType::Count: break;
    case SkillType::Chain:
      out.count = r.integer(*v, "count", path, 2, 16);
      [[fallthrough]];
    case SkillType::Beam:
      out.radius = r.number(*v, "radius", path, 1, 500);
      out.range = r.number(*v, "range", path, 10, 1500);
      out.amount = r.integer(*v, "damage", path, 1, 50);
      out.campaignBonus = r.integer(*v, "campaignBonus", path, 0, 100);
      break;
    case SkillType::Taunt:
    case SkillType::Aegis:
      out.radius = r.number(*v, "radius", path, 10, 500);
      out.durationMs = r.integer(*v, "duration", path, 100, 30000);
      break;
    case SkillType::Star:
      out.spread = r.number(*v, "spread", path, 1, 180);
      [[fallthrough]];
    case SkillType::Nova:
      out.count = r.integer(*v, "count", path, 2, 32);
      out.speed = r.number(*v, "speed", path, 50, 1200);
      out.range = r.number(*v, "range", path, 20, 1000);
      out.amount = r.integer(*v, "damage", path, 1, 50);
      break;
    case SkillType::Vortex:
      out.radius = r.number(*v, "radius", path, 10, 500);
      out.amount = r.integer(*v, "damage", path, 0, 1000);
      out.knockback = -r.number(*v, "pull", path, 0, 300);
      break;
    case SkillType::Dash:
      out.distance = r.number(*v, "distance", path, 10, 600);
      break;
    case SkillType::Heal:
      out.amount = r.integer(*v, "amount", path, 1, 1000);
      out.radius = r.number(*v, "radius", path, 0, 1000);
      break;
    case SkillType::Shockwave:
      out.radius = r.number(*v, "radius", path, 10, 500);
      out.amount = r.integer(*v, "damage", path, 0, 1000);
      out.knockback = r.number(*v, "knockback", path, 0, 300);
      break;
    case SkillType::Shield:
    case SkillType::Rage:
      out.durationMs = r.integer(*v, "duration", path, 100, 30000);
      break;
    case SkillType::Frost:
      out.radius = r.number(*v, "radius", path, 10, 500);
      out.amount = r.integer(*v, "damage", path, 0, 1000);
      out.durationMs = r.integer(*v, "duration", path, 100, 30000);
      break;
  }
}

void readItem(Reader& r, const json::Value& items, int index, ItemConfig& out) {
  const char* key = kItemKeys[index];
  const std::string path = std::string("items.") + key;
  const json::Value* v = r.object(items, key, "items");
  if (!v) return;
  out.key = key;
  out.name = r.text(*v, "name", path);
  r.text(*v, "description", path);
  out.price = readPrice(r, *v, path);
  switch (static_cast<ItemType>(index)) {
    case ItemType::Potion:
      out.heal = r.integer(*v, "heal", path, 1, 1000);
      break;
    case ItemType::Bomb:
      out.range = r.number(*v, "range", path, 10, 1000);
      out.radius = r.number(*v, "radius", path, 10, 500);
      out.damage = r.integer(*v, "damage", path, 0, 1000);
      out.knockback = r.number(*v, "knockback", path, 0, 300);
      break;
    case ItemType::Mine:
      out.radius = r.number(*v, "radius", path, 10, 500);
      out.damage = r.integer(*v, "damage", path, 0, 1000);
      out.knockback = r.number(*v, "knockback", path, 0, 300);
      break;
    case ItemType::Haste:
      out.durationMs = r.integer(*v, "duration", path, 100, 60000);
      out.speedScale = r.number(*v, "speed", path, 1, 3);
      break;
    case ItemType::Revive:
      break;
  }
}

void readSiege(Reader& r, const json::Value& root, std::vector<SiegeConfig>& out) {
  const auto* siege = r.object(root, "siege", "");
  if (!siege) return;
  auto read = [&](const std::string& id, bool monster = false) {
    const auto* v = r.object(*siege, id, "siege");
    if (!v) return;
    const auto path = "siege." + id;
    out.push_back({id, r.text(*v, "name", path), {}});
    auto add = [&](const char* key, const char* label, int min, int max) {
      out.back().stats.push_back({key, label, min, max, r.integer(*v, key, path, min, max)});
    };
    if (id == "core") {
      add("maxHp", "水晶生命上限", 1, 100000);
      add("durationMs", "对局时长 (ms)", 10000, 900000);
      add("regenEnabled", "自动回血", 0, 1);
      add("regenDelayMs", "受伤后等待 (ms)", 0, 300000);
      add("regenIntervalMs", "回血间隔 (ms)", 250, 120000);
      add("regenAmount", "每次回复生命", 1, 10000);
      return;
    }
    if (id == "economy") {
      add("attackStart", "进攻方初始生命源", 0, 1000);
      add("defendStart", "守护方初始生命源", 0, 1000);
      add("income", "进攻方每次收入", 1, 100);
      add("incomeMs", "收入间隔 (ms)", 500, 60000);
      add("incomeGrowth", "每阶段增加的收入", 0, 20);
      add("growthMs", "收入增长间隔 (ms)", 5000, 300000);
      add("dualPercent", "双人防守时进攻方资源倍率 (%)", 100, 300);
      add("harvest", "每次采集所得", 1, 1000);
      add("harvestMs", "采集耗时 (ms)", 250, 30000);
      add("regrowMs", "树木再生时间 (ms)", 500, 300000);
      add("respawnMs", "守护者复活时间 (ms)", 500, 60000);
      return;
    }
    if (id == "tactics") {
      add("cycleMs", "圣坛轮换间隔 (ms)", 10000, 180000);
      add("captureMs", "占领耗时 (ms)", 500, 10000);
      add("pointRadius", "占领半径 (px)", 50, 160);
      add("reward", "占领奖励生命源", 0, 500);
      add("boostMs", "攻速加成时长 (ms)", 0, 120000);
      add("boostPct", "攻速提高 (%)", 0, 150);
      add("orderCost", "施放消耗生命源", 0, 1000);
      add("orderRadius", "作用半径 (px)", 50, 400);
      add("orderCooldownMs", "阵营共享冷却 (ms)", 1000, 180000);
      add("orderMs", "持续时间 (ms)", 500, 30000);
      add("hastePct", "战鼓提高怪物移速与攻速 (%)", 0, 150);
      add("chillPct", "冰封降低怪物移速与攻速 (%)", 0, 90);
      add("waterSlowPct", "涉水减速 (%)", 0, 90);
      add("lavaDamage", "熔岩每次伤害", 0, 1000);
      add("lavaTickMs", "熔岩伤害间隔 (ms)", 250, 10000);
      add("lavaPeriodMs", "喷发周期 (ms)", 3000, 120000);
      add("lavaActiveMs", "喷发时长 (ms)", 500, 30000);
      add("lavaWarnMs", "喷发前预警 (ms)", 0, 15000);
      return;
    }
    if (id == "spells") {
      add("meteorCost", "陨星消耗生命源", 0, 1000);
      add("meteorRadius", "伤害半径 (px)", 50, 400);
      add("meteorPower", "落地伤害", 0, 1000);
      add("meteorMs", "落地前预警 (ms)", 250, 10000);
      add("veilCost", "暗幕消耗生命源", 0, 1000);
      add("veilRadius", "停用半径 (px)", 50, 400);
      add("veilMs", "停用时长 (ms)", 500, 30000);
      add("wardCost", "守护消耗生命源", 0, 1000);
      add("wardRadius", "减伤半径 (px)", 50, 400);
      add("wardPower", "减伤比例 (%)", 1, 100);
      add("wardMs", "持续时长 (ms)", 500, 30000);
      add("healCost", "复苏消耗生命源", 0, 1000);
      add("healRadius", "治疗半径 (px)", 50, 400);
      add("healPower", "瞬间治疗量", 0, 1000);
      return;
    }
    add("cost", monster ? "召唤消耗生命源" : "建造消耗生命源", 1, 1000);
    add("maxHp", "生命上限", 1, 100000);
    if (id == "wall") return;
    if (id == "bloom") {
      add("power", "每次产出生命源", 1, 100);
      add("intervalMs", "产出间隔 (ms)", 500, 120000);
      return;
    }
    const bool heal = id == "spring";
    add("power", heal ? "单次治疗量" : "普攻伤害", 0, 1000);
    add("range", heal ? "治疗半径 (px)" : "攻击距离 (px)", 15, 500);
    add("intervalMs", heal ? "治疗间隔 (ms)" : "攻击间隔 (ms)", 100, 60000);
    if (id == "flare") add("radius", "溅射半径 (px)", 10, 400);
    if (id == "frost") {
      add("slowPct", "减速比例 (%)", 0, 95);
      add("slowMs", "减速时间 (ms)", 100, 30000);
    }
    if (!monster) return;
    add("speed", "移动速度 (px/s)", 1, 400);
    add("sight", "视野半径 (px)", 0, 800);
    add("buildingsOnly", "普攻只锁定建筑和水晶", 0, 1);
    if (id == "brute" || id == "witch" || id == "drake" || id == "wisp") {
      add("skillCost", "施放消耗生命源", 1, 1000);
      add("skillCooldownMs", "技能冷却 (ms)", 500, 180000);
      if (id == "brute") {
        add("skillPower", "自身减伤比例 (%)", 1, 100);
        add("skillDurationMs", "减伤持续时间 (ms)", 100, 60000);
        add("skillRadius", "仅作用于自身", 0, 0);
      } else {
        add("skillPower", id == "wisp" ? "技能治疗量" : "技能伤害", 1, 1000);
        add("skillRadius", "技能半径 (px)", 10, 500);
      }
    }
  };
  for (auto id : {"core", "economy", "tactics", "spells", "bolt", "frost", "flare", "wall", "spring", "bloom"}) read(id);
  for (auto id : {"imp", "wolf", "moth", "brute", "witch", "ram", "drake", "wisp"}) read(id, true);
}

void readRewards(Reader& r, const json::Value& root, RewardsConfig& out) {
  const json::Value* v = r.object(root, "rewards", "");
  if (!v) return;
  auto amount = [&](const char* key) { return r.integer(*v, key, "rewards", 0, 1'000'000); };
  out.startingGold = amount("startingGold");
  out.startingDiamonds = amount("startingDiamonds");
  out.monsterKill = amount("monsterKill");
  out.bossKill = amount("bossKill");
  out.playerKill = amount("playerKill");
  out.levelClear = amount("levelClear");
  out.bossLevelDiamonds = amount("bossLevelDiamonds");
  out.campaignCompleteDiamonds = amount("campaignCompleteDiamonds");
  out.dailyFirstClearDiamonds = amount("dailyFirstClearDiamonds");
}

/** 召唤是可选的。召唤的怪物种类要在所有怪物都读完之后才能检查（它可能写在后面） */
void readSummon(Reader& r, const json::Value& monsters, int index, MonsterConfig& out) {
  const json::Value* v = monsters.get(kMonsterKeys[index]);
  if (!v || !r.has(*v, "summon")) return;
  const std::string path = std::string("monsters.") + kMonsterKeys[index];
  const std::string summonPath = path + ".summon";
  const json::Value* s = r.object(*v, "summon", path);
  if (!s) return;
  out.summonIntervalMs = r.integer(*s, "interval", summonPath, 500, 60000);
  out.summonCount = r.integer(*s, "count", summonPath, 1, 20);
  out.summonMax = r.integer(*s, "max", summonPath, 1, 50);
  const std::string type = r.text(*s, "type", summonPath);
  if (!r.ok()) return;
  for (int i = 0; i < kMonsterCount; i++) {
    if (type != kMonsterKeys[i]) continue;
    if (i == index) {
      r.fail(summonPath + ".type 不能召唤自己");
    } else {
      out.summonType = static_cast<MonsterType>(i);
    }
    return;
  }
  r.fail(summonPath + ".type 应该是一种怪物的键名（如 \"wolf\"），现在是 \"" + type + "\"");
}

}  // namespace

bool loadGameConfig(const std::filesystem::path& path, std::string& error) {
  error.clear();
  std::ifstream file(path, std::ios::binary);
  if (!file) {
    error = "无法打开文件";
    return false;
  }
  std::ostringstream buffer;
  buffer << file.rdbuf();
  std::string text = buffer.str();
  // 去掉 UTF-8 BOM：用 Windows 记事本保存时可能会加上
  if (text.rfind("\xEF\xBB\xBF", 0) == 0) text.erase(0, 3);

  auto root = json::parse(text);
  if (!root || !root->isObject()) {
    error = "不是合法的 JSON（检查是否漏了逗号或引号、多了结尾的逗号，JSON 也不支持注释）";
    return false;
  }

  GameConfig cfg;
  Reader r(error);
  if (const json::Value* player = r.object(*root, "player", "")) {
    cfg.playerRadius = r.number(*player, "radius", "player", 4, 15);
    cfg.playerSpeed = r.number(*player, "speed", "player", 20, 2000);
  }
  if (const json::Value* bullet = r.object(*root, "bullet", "")) {
    cfg.bulletRadius = r.number(*bullet, "radius", "bullet", 1, 20);
  }
  if (const json::Value* roles = r.object(*root, "roles", "")) {
    for (int i = 0; i < kRoleCount; i++) {
      const auto id = static_cast<Role>(i);
      if (id != Role::Tide && id != Role::Kestrel) {
        readRole(r, *roles, kRoleKeys[i], cfg.roles[i]);
        continue;
      }
      const auto* skin = r.object(*roles, kRoleKeys[i], "roles");
      if (!skin) continue;
      const auto path = std::string("roles.") + kRoleKeys[i];
      if (r.text(*skin, "base", path) != "ember") r.fail(path + ".base 必须为 ember");
      cfg.roles[i] = cfg.roles[static_cast<int>(Role::Ember)];
      cfg.roles[i].key = kRoleKeys[i];
      cfg.roles[i].name = r.text(*skin, "name", path);
    }
  }
  if (const json::Value* monsters = r.object(*root, "monsters", "")) {
    for (int i = 0; i < kMonsterCount; i++) readMonster(r, *monsters, kMonsterKeys[i], cfg.monsters[i]);
    for (int i = 0; i < kMonsterCount && r.ok(); i++) {
      readSummon(r, *monsters, i, cfg.monsters[i]);
      // 召唤首领会让场面失控（首领还会再召唤），不允许
      if (cfg.monsters[i].summonCount > 0 && cfg.monsters[static_cast<int>(cfg.monsters[i].summonType)].boss) {
        r.fail(std::string("monsters.") + kMonsterKeys[i] + ".summon.type 不能是首领");
      }
    }
  }
  if (const json::Value* skills = r.object(*root, "skills", "")) {
    for (int i = 0; i < static_cast<int>(std::size(kSkillKeys)); i++) readSkill(r, *skills, i, cfg.skills[i]);
  }
  if (const json::Value* items = r.object(*root, "items", "")) {
    for (int i = 0; i < static_cast<int>(std::size(kItemKeys)); i++) readItem(r, *items, i, cfg.items[i]);
  }
  if (const auto* v = r.object(*root, "arena", "")) {
    auto& a = cfg.arena;
    a.target = r.integer(*v, "target", "arena", 1, 100);
    a.bonusHp = r.integer(*v, "bonusHp", "arena", 0, 100);
    a.respawnMs = r.integer(*v, "respawnMs", "arena", 500, 15000);
    a.protectionMs = r.integer(*v, "protectionMs", "arena", 0, 5000);
    if (v->get("heartIntervalMs")) a.heartIntervalMs = r.integer(*v, "heartIntervalMs", "arena", 500, 300000);
    if (v->get("heartHeal")) a.heartHeal = r.integer(*v, "heartHeal", "arena", 0, 100);
    a.roundSeconds = r.integer(*v, "roundSeconds", "arena", 15, 1800);
  }
  if (const auto* v = r.object(*root, "campaign", "")) {
    auto& c = cfg.campaign;
    c.goldStep = r.integer(*v, "goldStep", "campaign", 0, 1000);
    c.shards = r.integer(*v, "shards", "campaign", 1, 100);
    c.shardStepLevels = r.integer(*v, "shardStepLevels", "campaign", 1, 100);
    c.gearCost = r.integer(*v, "gearCost", "campaign", 1, 100);
    c.upgradeStep = r.integer(*v, "upgradeStep", "campaign", 0, 100);
    c.maxRank = r.integer(*v, "maxRank", "campaign", 1, 8);
    c.armorHp = r.integer(*v, "armorHp", "campaign", 1, 25);
    c.windHaste = r.integer(*v, "windHaste", "campaign", 1, 10);
    c.focusHaste = r.integer(*v, "focusHaste", "campaign", 1, 10);
    c.runeCost = r.integer(*v, "runeCost", "campaign", 1, 100);
    c.pulseDamage = r.integer(*v, "pulseDamage", "campaign", 1, 100);
    c.bloomHeal = r.integer(*v, "bloomHeal", "campaign", 1, 100);
    c.tonicCost = r.integer(*v, "tonicCost", "campaign", 1, 100);
    c.tonicHeal = r.integer(*v, "tonicHeal", "campaign", 1, 100);
    c.featherCost = r.integer(*v, "featherCost", "campaign", 1, 100);
    c.protectionMs = r.integer(*v, "protectionMs", "campaign", 200, 10000);
    c.hpStepPct = r.integer(*v, "hpStepPct", "campaign", 0, 20);
    c.lateHpStepPct = r.integer(*v, "lateHpStepPct", "campaign", 0, 30);
    c.speedStepPct = r.number(*v, "speedStepPct", "campaign", 0, 2);
    c.beaconHoldMs = r.integer(*v, "beaconHoldMs", "campaign", 500, 10000);
    c.beaconRadius = r.integer(*v, "beaconRadius", "campaign", 32, 128);
    c.beaconDamage = r.integer(*v, "beaconDamage", "campaign", 0, 100);
    c.bloodmoonKillMs = r.integer(*v, "bloodmoonKillMs", "campaign", 100, 5000);
    c.bloodmoonMaxSavedMs = r.integer(*v, "bloodmoonMaxSavedMs", "campaign", 0, 75000);
    c.faustHpPct = r.integer(*v, "faustHpPct", "campaign", 100, 500);
  }
  readSiege(r, *root, cfg.siege);
  readRewards(r, *root, cfg.rewards);
  if (auto tables = r.object(*root, "bossLoot", "")) {
    for (auto boss : {"golem", "wolfking", "lich", "faust", "astrarch"}) {
      if (auto t = r.object(*tables, boss, "bossLoot")) {
        auto pct = [&](const char* key) { return r.integer(*t, key, boss, 0, 100); };
        DropTable table{boss, pct("chance"), pct("epic"), pct("legend")};
        if (table.epic + table.legend > 100) r.fail(table.boss + " 品质概率超过 100%");
        cfg.bossLoot.push_back(table);
      }
    }
  }
  bool tiers[4]{};
  auto list = root->get("relics");
  if (list && list->array()) for (const auto& row : *list->array()) {
    auto stat = [&](const char* key, int max) { return r.integer(row, key, "relics", 0, max); };
    RelicConfig gear{r.text(row, "id", "relics"), r.text(row, "name", "relics"),
                     r.integer(row, "tier", "relics", 1, 3), r.integer(row, "diamonds", "relics", 1, 1000000),
                     stat("hp", 100), stat("damage", 20), stat("haste", 50), stat("skillHaste", 55)};
    if (r.has(row, "thirdDamage")) gear.thirdDamage = stat("thirdDamage", 100);
    if (r.has(row, "skillHeal")) gear.skillHeal = stat("skillHeal", 100);
    if (r.has(row, "harvestHeal")) gear.harvestHeal = stat("harvestHeal", 100);
    for (const auto& entry : cfg.relics) if (entry.id == gear.id) r.fail("重复装备 " + gear.id);
    tiers[gear.tier] = true;
    cfg.relics.push_back(gear);
  }
  if (!tiers[1] || !tiers[2] || !tiers[3]) r.fail("relics 每种品质至少需要一件装备");
  if (!r.ok()) return false;
  g_config = std::move(cfg);
  return true;
}

const RelicConfig* relicByKey(std::string_view id) {
  for (const auto& item : g_config.relics) if (item.id == id) return &item;
  return nullptr;
}

void applyBalance(const GameConfig& cfg) {
  g_config.siege = cfg.siege;
  for (int i = 0; i < kRoleCount; ++i) {
    auto& role = g_config.roles[i];
    const auto id = static_cast<Role>(i);
    role = id == Role::Tide || id == Role::Kestrel ? cfg.roles[static_cast<int>(Role::Ember)] : cfg.roles[i];
    role.key = cfg.roles[i].key;
    role.name = cfg.roles[i].name;
  }
  for (int i = 0; i < kMonsterCount; ++i) g_config.monsters[i] = cfg.monsters[i];
}

const GameConfig& gameConfig() {
  return g_config;
}

int siegeValue(const std::string& id, const std::string& field) {
  for (const auto& u : g_config.siege) {
    if (u.key != id) continue;
    for (const auto& s : u.stats) if (s.key == field) return s.value;
    break;
  }
  // 例如普通怪物没有主动技能，坚木壁没有攻击力。
  return 0;
}

void writeSiegeConfig(json::Writer& w) {
  w.beginObject();
  for (const auto& u : g_config.siege) {
    w.key(u.key).beginObject().key("name").string(u.name);
    for (const auto& s : u.stats) w.key(s.key).integer(s.value);
    w.endObject();
  }
  w.endObject();
}

const RoleConfig& roleConfig(Role role) {
  return g_config.roles[static_cast<int>(role)];
}

const MonsterConfig& monsterConfig(MonsterType type) {
  return g_config.monsters[static_cast<int>(type)];
}

const SkillConfig& skillConfig(SkillType type) {
  return g_config.skills[static_cast<int>(type)];
}

const ItemConfig& itemConfig(ItemType type) {
  return g_config.items[static_cast<int>(type)];
}

namespace {

/** 在键名表里找 key 的下标，转成对应的枚举 */
template <typename Enum, size_t N>
std::optional<Enum> byKey(const char* const (&keys)[N], std::string_view key) {
  for (size_t i = 0; i < N; i++) {
    if (key == keys[i]) return static_cast<Enum>(i);
  }
  return std::nullopt;
}

}  // namespace

std::optional<Role> roleByKey(std::string_view key) {
  return byKey<Role>(kRoleKeys, key);
}

std::optional<SkillType> skillByKey(std::string_view key) {
  return byKey<SkillType>(kSkillKeys, key);
}

std::optional<ItemType> itemByKey(std::string_view key) {
  return byKey<ItemType>(kItemKeys, key);
}

}  // namespace game
