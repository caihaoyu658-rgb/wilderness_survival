#include "accounts.hpp"

#include <algorithm>
#include <ctime>
#include <fstream>
#include <sstream>
#include <type_traits>

#include "../util/crypto.hpp"
#include "../util/log.hpp"
#include "config.hpp"

namespace game {

namespace {

namespace fs = std::filesystem;

/** 密码至少几个字符 */
constexpr size_t kMinPasswordLength = 4;
/** 每个账号保留最近几次登录的令牌（几个浏览器标签页、几台设备同时登录） */
constexpr size_t kMaxTokens = 8;
/** 一次最多买几个道具、每种道具最多存多少个 */
constexpr int kMaxBuyCount = 99;
constexpr int kMaxItemStack = 999;
/** 密码哈希的迭代次数：让暴力猜密码变慢，一次登录的耗时仍然只有几毫秒 */
constexpr int kHashRounds = 10000;

constexpr size_t kItemCount = std::extent_v<decltype(GameConfig::items)>;

AccountStore g_accounts;

/** 盐 + 密码哈希一次，再把结果反复哈希 kHashRounds 次 */
std::string hashPassword(const std::string& salt, const std::string& password) {
  auto digest = util::sha256(salt + password);
  for (int i = 0; i < kHashRounds; i++) {
    std::string input(reinterpret_cast<const char*>(digest.data()), digest.size());
    digest = util::sha256(input + salt);
  }
  return util::toHex(digest.data(), digest.size());
}

/** 服务端本地时间的今天，YYYY-MM-DD */
std::string today() {
  std::time_t t = std::time(nullptr);
  std::tm tm{};
#ifdef _WIN32
  localtime_s(&tm, &t);
#else
  localtime_r(&t, &tm);
#endif
  char buf[16];
  std::strftime(buf, sizeof buf, "%Y-%m-%d", &tm);
  return buf;
}

std::string str(const json::Value* v) {
  return v && v->string() ? *v->string() : std::string();
}

long long integer(const json::Value* v) {
  auto n = v ? v->number() : std::nullopt;
  return n ? static_cast<long long>(*n) : 0;
}

/** 数组里的字符串，按键名转成枚举，不认识的跳过 */
template <typename T, typename F>
std::vector<T> keysOf(const json::Value* v, F byKey) {
  std::vector<T> out;
  const auto* list = v ? v->array() : nullptr;
  if (!list) return out;
  for (const json::Value& item : *list) {
    const std::string* key = item.string();
    if (!key) continue;
    auto e = byKey(*key);
    if (e && std::find(out.begin(), out.end(), *e) == out.end()) out.push_back(*e);
  }
  return out;
}

/** 付得起就扣钱并返回空，否则返回原因 */
std::optional<std::string> pay(Account& account, const Price& price, int count) {
  const long long gold = static_cast<long long>(price.gold) * count;
  const long long diamonds = static_cast<long long>(price.diamonds) * count;
  if (account.gold < gold) return "金币不够（还差 " + std::to_string(gold - account.gold) + "）";
  if (account.diamonds < diamonds) return "钻石不够（还差 " + std::to_string(diamonds - account.diamonds) + "）";
  account.gold -= gold;
  account.diamonds -= diamonds;
  return std::nullopt;
}

}  // namespace

AccountStore& accounts() {
  return g_accounts;
}

bool Account::ownsRole(Role role) const {
  return !roleConfig(role).special || std::find(roles.begin(), roles.end(), role) != roles.end();
}

bool Account::ownsSkill(SkillType skill) const {
  return std::find(skills.begin(), skills.end(), skill) != skills.end();
}

int Account::itemCount(ItemType item) const {
  const auto i = static_cast<size_t>(item);
  return i < items.size() ? items[i] : 0;
}

bool AccountStore::load(const fs::path& file, std::string& error) {
  file_ = file;
  accounts_.clear();
  std::error_code ec;
  if (!fs::exists(file, ec)) return true;

  std::ifstream in(file, std::ios::binary);
  if (!in) {
    error = "无法打开文件";
    return false;
  }
  std::ostringstream buffer;
  buffer << in.rdbuf();
  auto root = json::parse(buffer.str());
  const auto* list = root ? root->get("accounts") : nullptr;
  if (!list || !list->array()) {
    error = "不是合法的账号存档（可以先把它改名备份，服务端会从空白开始）";
    return false;
  }

  for (const json::Value& v : *list->array()) {
    auto a = std::make_unique<Account>();
    a->username = str(v.get("username"));
    a->salt = str(v.get("salt"));
    a->passwordHash = str(v.get("hash"));
    if (a->username.empty() || a->salt.empty() || a->passwordHash.empty()) continue;
    a->gold = std::max(0LL, integer(v.get("gold")));
    a->diamonds = std::max(0LL, integer(v.get("diamonds")));
    if (auto list = v.get("relics"); list && list->array()) {
      for (const auto& value : *list->array()) {
        auto id = str(&value);
        if (relicByKey(id) && !a->ownsRelic(id)) a->relics.push_back(id);
      }
    }
    auto selected = str(v.get("equippedRelic"));
    if (a->ownsRelic(selected)) a->equippedRelic = selected;
    a->roles = keysOf<Role>(v.get("roles"), roleByKey);
    a->skills = keysOf<SkillType>(v.get("skills"), skillByKey);
    a->items.assign(kItemCount, 0);
    if (const json::Value* items = v.get("items")) {
      for (size_t i = 0; i < kItemCount; i++) {
        const std::string& key = itemConfig(static_cast<ItemType>(i)).key;
        a->items[i] = static_cast<int>(std::clamp<long long>(integer(items->get(key)), 0, kMaxItemStack));
      }
    }
    if (const json::Value* loadout = v.get("loadout")) {
      a->loadoutSkills = keysOf<SkillType>(loadout->get("skills"), skillByKey);
      if (a->loadoutSkills.size() > rules::kMaxLoadoutSkills) a->loadoutSkills.resize(rules::kMaxLoadoutSkills);
      a->loadoutItem = itemByKey(str(loadout->get("item")));
    }
    a->dailyBonusDate = str(v.get("dailyBonus"));
    if (const auto* tokens = v.get("tokens") ? v.get("tokens")->array() : nullptr) {
      for (const json::Value& t : *tokens) {
        if (t.string()) a->tokens.push_back(*t.string());
      }
    }
    accounts_.push_back(std::move(a));
  }
  return true;
}

static void writeRelics(json::Writer& w, const Account& a) {
  w.key("equippedRelic").string(a.equippedRelic).key("relics").beginArray();
  for (const auto& id : a.relics) w.string(id);
  w.endArray();
}

bool Account::ownsRelic(std::string_view id) const {
  return std::find(relics.begin(), relics.end(), id) != relics.end();
}

bool AccountStore::grantRelic(Account& a, const std::string& id) {
  if (!relicByKey(id) || a.ownsRelic(id)) return false;
  a.relics.push_back(id);
  markDirty();
  return true;
}

std::optional<std::string> AccountStore::equipRelic(Account& a, const std::string& id) {
  if (!id.empty() && !a.ownsRelic(id)) return "尚未获得这件装备";
  a.equippedRelic = id;
  markDirty();
  return std::nullopt;
}

void AccountStore::writeBalances(json::Writer& w) const {
  w.beginArray();
  for (const auto& a : accounts_) {
    w.beginObject().key("id").string(a->username).key("gold").integer(a->gold)
        .key("diamonds").integer(a->diamonds).endObject();
  }
  w.endArray();
}

bool AccountStore::setWallet(Account& a, long long gold, long long diamonds) {
  auto oldGold = a.gold, oldDiamonds = a.diamonds;
  a.gold = gold;
  a.diamonds = diamonds;
  std::string error;
  if (save(error)) return true;
  a.gold = oldGold;
  a.diamonds = oldDiamonds;
  return false;
}

bool AccountStore::save(std::string& error) const {
  json::Writer w;
  w.beginObject().key("version").integer(1).key("accounts").beginArray();
  for (const auto& a : accounts_) {
    w.beginObject();
    w.key("username").string(a->username).key("salt").string(a->salt).key("hash").string(a->passwordHash);
    writeRelics(w, *a);
    w.key("gold").integer(a->gold).key("diamonds").integer(a->diamonds);
    w.key("roles").beginArray();
    for (Role r : a->roles) w.string(roleConfig(r).key);
    w.endArray().key("skills").beginArray();
    for (SkillType s : a->skills) w.string(skillConfig(s).key);
    w.endArray().key("items").beginObject();
    for (size_t i = 0; i < a->items.size(); i++) w.key(itemConfig(static_cast<ItemType>(i)).key).integer(a->items[i]);
    w.endObject().key("loadout").beginObject().key("skills").beginArray();
    for (SkillType s : a->loadoutSkills) w.string(skillConfig(s).key);
    w.endArray();
    if (a->loadoutItem) w.key("item").string(itemConfig(*a->loadoutItem).key);
    w.endObject();
    w.key("dailyBonus").string(a->dailyBonusDate);
    w.key("tokens").beginArray();
    for (const std::string& t : a->tokens) w.string(t);
    w.endArray().endObject();
  }
  w.endArray().endObject();

  // 先写临时文件，写完再替换正式文件：写到一半出问题，原来的存档还在
  std::error_code ec;
  fs::create_directories(file_.parent_path(), ec);
  fs::path tmp = file_;
  tmp += ".tmp";
  {
    std::ofstream out(tmp, std::ios::binary | std::ios::trunc);
    out << w.str();
    if (!out) {
      error = "写入临时文件失败";
      return false;
    }
  }
  fs::rename(tmp, file_, ec);
  if (ec) {
    error = "替换存档失败：" + ec.message();
    return false;
  }
  return true;
}

void AccountStore::flush(net::Clock::time_point now, bool force) {
  if (!dirty_ || (!force && now - lastSave_ < std::chrono::seconds(1))) return;
  std::string error;
  if (save(error)) {
    dirty_ = false;
    lastSave_ = now;
  } else {
    // 下次再试；只在失败时打日志，避免刷屏
    lastSave_ = now;
    util::log("[账号] 保存失败：" + error);
  }
}

std::string AccountStore::newToken(Account& account) {
  std::string token = util::randomHex(16);
  account.tokens.push_back(token);
  if (account.tokens.size() > kMaxTokens) account.tokens.erase(account.tokens.begin());
  markDirty();
  return token;
}

std::optional<std::string> AccountStore::registerUser(const std::string& username, const std::string& password,
                                                      std::string& token) {
  if (username.empty()) return "请输入账号";
  if (password.size() < kMinPasswordLength) return "密码至少 " + std::to_string(kMinPasswordLength) + " 位";
  if (find(username)) return "这个账号名已经被注册了，换一个吧";
  auto a = std::make_unique<Account>();
  a->username = username;
  a->salt = util::randomHex(16);
  a->passwordHash = hashPassword(a->salt, password);
  // 新账号送一些货币，进来就能去商店逛逛
  a->gold = gameConfig().rewards.startingGold;
  a->diamonds = gameConfig().rewards.startingDiamonds;
  a->items.assign(kItemCount, 0);
  a->skills = a->loadoutSkills = {SkillType::Dash, SkillType::Star};
  token = newToken(*a);
  accounts_.push_back(std::move(a));
  util::log("[账号] 注册：" + username);
  return std::nullopt;
}

std::optional<std::string> AccountStore::login(const std::string& username, const std::string& password,
                                               std::string& token) {
  Account* a = find(username);
  // 不区分"账号不存在"和"密码错误"，免得别人试出哪些账号名存在
  if (!a || hashPassword(a->salt, password) != a->passwordHash) return "账号或密码不对";
  token = newToken(*a);
  return std::nullopt;
}

Account* AccountStore::byToken(std::string_view token) {
  if (token.empty()) return nullptr;
  for (auto& a : accounts_) {
    if (std::find(a->tokens.begin(), a->tokens.end(), token) != a->tokens.end()) return a.get();
  }
  return nullptr;
}

Account* AccountStore::find(std::string_view username) {
  for (auto& a : accounts_) {
    if (a->username == username) return a.get();
  }
  return nullptr;
}

void AccountStore::addCurrency(Account& account, long long gold, long long diamonds) {
  account.gold = std::max(0LL, account.gold + gold);
  account.diamonds = std::max(0LL, account.diamonds + diamonds);
  markDirty();
}

bool AccountStore::consumeItem(Account& account, ItemType item) {
  const auto i = static_cast<size_t>(item);
  if (i >= account.items.size() || account.items[i] <= 0) return false;
  account.items[i]--;
  markDirty();
  return true;
}

std::optional<std::string> AccountStore::buy(Account& account, std::string_view kind, std::string_view key, int count) {
  if (kind == "relic") {
    auto item = relicByKey(key);
    if (!item || count != 1) return "请选择一件有效装备";
    if (account.ownsRelic(key)) return "已经拥有这件装备";
    if (auto error = pay(account, Price{0, item->diamonds}, 1)) return error;
    grantRelic(account, item->id);
  } else if (kind == "role") {
    auto role = roleByKey(key);
    if (!role || !roleConfig(*role).special) return "没有这个角色";
    if (account.ownsRole(*role)) return "你已经有这个角色了";
    if (auto error = pay(account, roleConfig(*role).price, 1)) return error;
    account.roles.push_back(*role);
  } else if (kind == "skill") {
    auto skill = skillByKey(key);
    if (!skill) return "没有这个技能";
    if (account.ownsSkill(*skill)) return "你已经学会这个技能了";
    if (auto error = pay(account, skillConfig(*skill).price, 1)) return error;
    account.skills.push_back(*skill);
  } else if (kind == "item") {
    auto item = itemByKey(key);
    if (!item) return "没有这个道具";
    if (count < 1 || count > kMaxBuyCount) return "一次最多买 " + std::to_string(kMaxBuyCount) + " 个";
    if (account.itemCount(*item) + count > kMaxItemStack) return "背包里放不下了（每种最多 " + std::to_string(kMaxItemStack) + " 个）";
    if (auto error = pay(account, itemConfig(*item).price, count)) return error;
    account.items[static_cast<size_t>(*item)] += count;
  } else {
    return "不认识的商品";
  }
  markDirty();
  util::log("[商店] " + account.username + " 买了 " + std::string(key) + (kind == "item" ? " ×" + std::to_string(count) : ""));
  return std::nullopt;
}

std::optional<std::string> AccountStore::setLoadout(Account& account, const std::vector<std::string>& skills,
                                                    const std::string& item) {
  if (skills.size() > rules::kMaxLoadoutSkills) return "最多带 " + std::to_string(rules::kMaxLoadoutSkills) + " 个技能";
  std::vector<SkillType> chosen;
  for (const std::string& key : skills) {
    auto skill = skillByKey(key);
    if (!skill || !account.ownsSkill(*skill)) return "还没有学会这个技能";
    if (std::find(chosen.begin(), chosen.end(), *skill) != chosen.end()) return "同一个技能不能带两次";
    chosen.push_back(*skill);
  }
  std::optional<ItemType> chosenItem;
  if (!item.empty()) {
    chosenItem = itemByKey(item);
    if (!chosenItem || account.itemCount(*chosenItem) <= 0) return "背包里没有这个道具";
  }
  account.loadoutSkills = std::move(chosen);
  account.loadoutItem = chosenItem;
  markDirty();
  return std::nullopt;
}

bool AccountStore::claimDailyBonus(Account& account) {
  const std::string date = today();
  if (account.dailyBonusDate == date) return false;
  account.dailyBonusDate = date;
  markDirty();
  return true;
}

void AccountStore::writeAccount(json::Writer& w, const Account& a) {
  w.beginObject();
  writeRelics(w, a);
  w.key("username").string(a.username).key("gold").integer(a.gold).key("diamonds").integer(a.diamonds);
  w.key("roles").beginArray();
  for (Role r : a.roles) w.string(roleConfig(r).key);
  w.endArray().key("skills").beginArray();
  for (SkillType s : a.skills) w.string(skillConfig(s).key);
  w.endArray().key("items").beginObject();
  for (size_t i = 0; i < a.items.size(); i++) w.key(itemConfig(static_cast<ItemType>(i)).key).integer(a.items[i]);
  w.endObject().key("loadout").beginObject().key("skills").beginArray();
  for (SkillType s : a.loadoutSkills) w.string(skillConfig(s).key);
  w.endArray();
  if (a.loadoutItem) w.key("item").string(itemConfig(*a.loadoutItem).key);
  w.endObject().endObject();
}

}  // namespace game
