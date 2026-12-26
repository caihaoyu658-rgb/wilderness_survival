#include "accounts.hpp"

#include <algorithm>
#include <cmath>
#include <sqlite3.h>
#include <ctime>
#include <fstream>
#include <sstream>
#include <type_traits>
#ifdef _WIN32
#include <thread>
#endif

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
/** 每种道具最多存多少个 */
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

namespace {

using Statement = std::unique_ptr<sqlite3_stmt, decltype(&sqlite3_finalize)>;

Statement prepare(sqlite3* db, const char* sql) {
  sqlite3_stmt* stmt = nullptr;
  sqlite3_prepare_v2(db, sql, -1, &stmt, nullptr);
  return Statement(stmt, sqlite3_finalize);
}

bool execute(sqlite3* db, const char* sql, std::string& error) {
  if (sqlite3_exec(db, sql, nullptr, nullptr, nullptr) == SQLITE_OK) return true;
  error = sqlite3_errmsg(db);
  return false;
}

std::string column(sqlite3_stmt* stmt, int index) {
  const auto* text = sqlite3_column_text(stmt, index);
  return text ? std::string(reinterpret_cast<const char*>(text), sqlite3_column_bytes(stmt, index)) : "";
}

}  // namespace

AccountStore::~AccountStore() {
  if (writer_.valid()) writer_.wait();
  if (db_) sqlite3_close(db_);
}

bool AccountStore::load(const fs::path& file, std::string& error) {
  file_ = file;
  std::error_code ec;
  const bool exists = fs::exists(file, ec);
  if (ec) { error = ec.message(); return false; }
  if (file.extension() == ".json") return !exists || loadJson(file, error);
  if (file.extension() != ".sqlite3") { error = "请指定 .sqlite3 或旧版 .json 存档"; return false; }
  if (!exists) {
    auto legacy = file;
    legacy.replace_extension(".json");
    if (fs::exists(legacy, ec) || ec) {
      error = "存在旧存档或无法确认状态，请停服备份后用 --import-json <旧档> --data <新库> 离线迁移";
      return false;
    }
  }
  return openDatabase(!exists, error);
}

bool AccountStore::importJson(const fs::path& source, const fs::path& target, std::string& error) {
  std::error_code ec;
  if (source.extension() != ".json" || target.extension() != ".sqlite3" || fs::exists(target, ec) || ec) {
    error = "迁移要求源文件为 .json，目标为不存在的 .sqlite3，禁止覆盖现有库";
    return false;
  }
  if (!loadJson(source, error)) return false;
  file_ = target;
  for (const auto& a : accounts_) markDirty(*a);
  return openDatabase(true, error);
}

bool AccountStore::loadReport(const fs::path& file, std::string& error) {
  file_ = file;
  return openDatabase(false, error, true);
}

bool AccountStore::openDatabase(bool create, std::string& error, bool readOnly) {
  std::error_code ec;
  if (create) fs::create_directories(file_.parent_path(), ec);
  if (ec) { error = ec.message(); return false; }
  const auto path = file_.u8string();
  const int flags = readOnly ? SQLITE_OPEN_READONLY : (SQLITE_OPEN_READWRITE | (create ? SQLITE_OPEN_CREATE : 0));
  if (sqlite3_open_v2(reinterpret_cast<const char*>(path.c_str()), &db_, flags, nullptr) != SQLITE_OK) {
    error = sqlite3_errmsg(db_);
    return false;
  }
  // 主循环还负责战斗，写锁冲突时快速失败；flush 保留脏标记供重试。
  sqlite3_busy_timeout(db_, 4); // 写锁快速失败；批次重试，不把整个 tick 用于等锁
  if (!readOnly && !execute(db_, "PRAGMA synchronous=FULL", error)) return false;
  if (create) {
    if (!execute(db_, "BEGIN IMMEDIATE", error)) return false;
    if (!execute(db_, "CREATE TABLE accounts(username TEXT PRIMARY KEY NOT NULL, payload TEXT NOT NULL);"
                      "PRAGMA user_version=1", error) ||
        !writeRows(db_, snapshot(), error) || !execute(db_, "COMMIT", error)) {
      sqlite3_exec(db_, "ROLLBACK", nullptr, nullptr, nullptr);
      return false;
    }
    dirty_.clear();
    return true;
  }
  auto version = prepare(db_, "PRAGMA user_version");
  auto check = prepare(db_, "PRAGMA quick_check");
  if (!version || sqlite3_step(version.get()) != SQLITE_ROW || sqlite3_column_int(version.get(), 0) != 1 ||
      !check || sqlite3_step(check.get()) != SQLITE_ROW || column(check.get(), 0) != "ok") {
    error = "数据库版本错误或完整性检查失败，拒绝空档启动";
    return false;
  }
  auto rows = prepare(db_, "SELECT username,payload FROM accounts");
  if (!rows) { error = sqlite3_errmsg(db_); return false; }
  int rc;
  while ((rc = sqlite3_step(rows.get())) == SQLITE_ROW) {
    auto value = json::parse(column(rows.get(), 1));
    if (!value || str(value->get("username")) != column(rows.get(), 0)) {
      error = "账号记录损坏或主键不一致";
      return false;
    }
    if (!readRecord(*value, error)) return false;
  }
  if (rc != SQLITE_DONE) { error = sqlite3_errmsg(db_); return false; }
  return true;
}

bool AccountStore::loadJson(const fs::path& file, std::string& error) {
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
    error = "不是合法的账号存档，拒绝导入或覆盖";
    return false;
  }

  if (root->get("version") && root->get("version")->number() != 1) {
    error = "不支持的 JSON 存档版本";
    return false;
  }
  for (const auto& v : *list->array()) if (!readRecord(v, error)) return false;
  return true;
}

bool AccountStore::readRecord(const json::Value& v, std::string& error) {
  auto a = std::make_unique<Account>();
  a->username = str(v.get("username"));
  a->salt = str(v.get("salt"));
  a->passwordHash = str(v.get("hash"));
  if (a->username.empty() || a->salt.empty() || a->passwordHash.empty() || names_.contains(a->username)) {
    error = "账号名重复或必需字段缺失";
    return false;
  }
  for (const char* field : {"gold", "diamonds"}) {
    const auto* vnum = v.get(field);
    const auto n = vnum ? vnum->number() : std::nullopt;
    if (!n || *n < 0 || *n > 9007199254740991.0 || std::trunc(*n) != *n) {
      error = "账号余额无效";
      return false;
    }
  }
  a->gold = std::max(0LL, integer(v.get("gold")));
  a->diamonds = std::max(0LL, integer(v.get("diamonds")));
  if (auto list = v.get("relics"); list && list->array()) {
    for (const auto& value : *list->array()) {
      auto id = str(&value);
      if (!relicByKey(id) || a->ownsRelic(id)) {
        error = "装备不存在或重复，检查存档与配置版本";
        return false;
      }
      a->relics.push_back(id);
    }
  }
  auto selected = str(v.get("equippedRelic"));
  if (!selected.empty() && !a->ownsRelic(selected)) {
    error = "已穿戴的装备不在背包";
    return false;
  }
  if (a->ownsRelic(selected)) a->equippedRelic = selected;
  a->roles = keysOf<Role>(v.get("roles"), roleByKey);
  a->skills = keysOf<SkillType>(v.get("skills"), skillByKey);
  const auto listMatches = [](const json::Value* value, size_t size) {
    return !value || (value->array() && value->array()->size() == size);
  };
  if (!listMatches(v.get("roles"), a->roles.size()) || !listMatches(v.get("skills"), a->skills.size()) ||
      !listMatches(v.get("relics"), a->relics.size())) {
    error = "角色、技能或装备列表无效";
    return false;
  }
  a->items.assign(kItemCount, 0);
  if (const json::Value* items = v.get("items")) {
    if (!items->isObject()) { error = "背包格式无效"; return false; }
    for (size_t i = 0; i < kItemCount; i++) {
      const std::string& key = itemConfig(static_cast<ItemType>(i)).key;
      const auto* field = items->get(key);
      if (!field) continue;
      const auto count = field->number();
      if (!count || *count < 0 || *count > kMaxItemStack || std::trunc(*count) != *count) {
        error = "背包数量无效";
        return false;
      }
      a->items[i] = static_cast<int>(*count);
    }
  }
  if (const json::Value* loadout = v.get("loadout")) {
    a->loadoutSkills = keysOf<SkillType>(loadout->get("skills"), skillByKey);
    a->loadoutItem = itemByKey(str(loadout->get("item")));
    if (!loadout->isObject() || !listMatches(loadout->get("skills"), a->loadoutSkills.size()) ||
        a->loadoutSkills.size() > rules::kMaxLoadoutSkills ||
        (!str(loadout->get("item")).empty() && !a->loadoutItem)) {
      error = "出战栏配置无效";
      return false;
    }
    // 旧存档可能仍选着已耗尽的道具；否则下一次只换技能也会因库存为零而失败。
    if (a->loadoutItem && !a->itemCount(*a->loadoutItem)) a->loadoutItem.reset();
  }
  a->dailyBonusDate = str(v.get("dailyBonus"));
  if (const auto* value = v.get("journey"); value && !a->journey.load(*value)) {
    error = "任务与成就数据无效，拒绝重置已领取记录";
    return false;
  }
  if (const auto* field = v.get("tokens")) {
    const auto* tokens = field->array();
    if (!tokens || tokens->size() > kMaxTokens) { error = "账号会话列表无效"; return false; }
    for (const json::Value& t : *tokens) {
      if (!t.string() || t.string()->empty() || !tokenIndex_.emplace(*t.string(), a.get()).second) {
        error = "账号会话无效或重复";
        return false;
      }
      a->tokens.push_back(*t.string());
    }
  }
  names_.emplace(a->username, a.get());
  accounts_.push_back(std::move(a));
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

void AccountStore::queueReward(const Account& a, net::ConnId conn, long long gold, long long diamonds,
                               const std::string& reason) {
  auto& batch = receipts_[a.username];
  // 连续击杀、拾取及写锁期间的同类回执合并，不为每只小怪单独写盘。
  for (auto& r : batch) {
    if (r.conn != conn || !r.drop.empty() || r.reason != reason) continue;
    r.gold += gold;
    r.diamonds += diamonds;
    return;
  }
  batch.push_back({conn, gold, diamonds, reason, {}, {}});
  markDirty(a);
}

bool AccountStore::hasDrop(const Account& a, const std::string& id) const {
  if (a.ownsRelic(id)) return true;
  auto it = receipts_.find(a.username);
  return it != receipts_.end() && std::any_of(it->second.begin(), it->second.end(),
      [&](const Receipt& r) { return r.relic == id; });
}

void AccountStore::queueDrop(const Account& a, net::ConnId conn, const std::string& id, const std::string& text) {
  receipts_[a.username].push_back({conn, 0, 0, {}, id, text});
  markDirty(a);
}

// 只在单线程保存窗口内将奖励写入账号，失败时撤回本批增量，不覆盖同期的商店、任务等操作。
void AccountStore::settleReceipts(bool apply) {
  for (const auto& [name, batch] : receipts_) {
    auto& a = *names_.at(name);
    for (const auto& r : batch) {
      a.gold += apply ? r.gold : -r.gold;
      a.diamonds += apply ? r.diamonds : -r.diamonds;
      if (r.relic.empty()) continue;
      if (apply) a.relics.push_back(r.relic);
      else a.relics.pop_back();
    }
  }
}

void AccountStore::notifyReceipts() {
  auto committed = std::move(receipts_);
  receipts_.clear();
  if (!receiptSender_) return;
  for (const auto& [name, batch] : committed) {
    const auto& a = *names_.at(name);
    for (const auto& r : batch) {
      json::Writer w;
      if (!r.drop.empty()) {
        w.beginObject().key("type").string("relicDrop").key("text").string(r.drop);
      } else {
        // 总额取本次实际提交的最终余额，避免并发购买或领奖后又显示旧余额。
        w.beginObject().key("type").string("reward").key("gold").integer(r.gold).key("diamonds").integer(r.diamonds);
        w.key("totalGold").integer(a.gold).key("totalDiamonds").integer(a.diamonds);
        if (!r.reason.empty()) w.key("reason").string(r.reason);
      }
      settled_[&a] = r.conn;
      receiptSender_(r.conn, w.endObject().str());
    }
  }
}

void AccountStore::flushBattle() {
  // 关卡与首领需要及时确认；若有写锁，等主循环统一重试，不让每个房间重复阻塞。
  if (!retryPending_) flush(net::Clock::now(), true);
}

std::optional<std::string> AccountStore::equipRelic(Account& a, const std::string& id) {
  if (!id.empty() && !a.ownsRelic(id)) return "尚未获得这件装备";
  a.equippedRelic = id;
  markDirty(a);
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
  if (receipts_.contains(a.username) && !flush(net::Clock::now(), true)) return false;
  auto oldGold = a.gold, oldDiamonds = a.diamonds;
  a.gold = gold;
  a.diamonds = diamonds;
  markDirty(a);
  if (flush(net::Clock::now(), true)) return true;
  a.gold = oldGold;
  a.diamonds = oldDiamonds;
  return false;
}

static void writeRecord(json::Writer& w, const Account* a) {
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
  w.key("journey");
  a->journey.save(w);
  w.key("tokens").beginArray();
  for (const std::string& t : a->tokens) w.string(t);
  w.endArray().endObject();
}

AccountStore::Rows AccountStore::snapshot() const {
  Rows rows;
  rows.reserve(dirty_.size());
  for (const auto* a : dirty_) {
    json::Writer w;
    writeRecord(w, a);
    rows.emplace_back(a->username, w.str());
  }
  return rows;
}

bool AccountStore::writeRows(sqlite3* db, const Rows& rows, std::string& error) {
  auto upsert = prepare(db, "INSERT INTO accounts(username,payload) VALUES(?,?) "
                            "ON CONFLICT(username) DO UPDATE SET payload=excluded.payload");
  if (!upsert) { error = sqlite3_errmsg(db); return false; }
  for (const auto& [name, data] : rows) {
    auto* s = upsert.get();
    if (sqlite3_bind_text(s, 1, name.c_str(), -1, SQLITE_TRANSIENT) != SQLITE_OK ||
        sqlite3_bind_text(s, 2, data.c_str(), -1, SQLITE_TRANSIENT) != SQLITE_OK ||
        sqlite3_step(s) != SQLITE_DONE || sqlite3_reset(s) != SQLITE_OK) {
      error = sqlite3_errmsg(db);
      return false;
    }
  }
  return true;
}

bool AccountStore::commit(sqlite3* db, const Rows& rows, std::string& error) {
  if (!execute(db, "BEGIN IMMEDIATE", error)) return false;
  if (writeRows(db, rows, error) && execute(db, "COMMIT", error)) return true;
  sqlite3_exec(db, "ROLLBACK", nullptr, nullptr, nullptr);
  return false;
}

bool AccountStore::save(std::string& error) const {
  if (db_) return commit(db_, snapshot(), error);
  json::Writer w;
  w.beginObject().key("version").integer(1).key("accounts").beginArray();
  for (const auto& a : accounts_) writeRecord(w, a.get());
  w.endArray().endObject();

  // 先写临时文件，写完再替换正式文件：写到一半出问题，原来的存档还在
  std::error_code ec;
  fs::create_directories(file_.parent_path(), ec);
  fs::path tmp = file_;
  tmp += ".tmp";
  {
    std::ofstream out(tmp, std::ios::binary | std::ios::trunc);
    out << w.str();
    out.close();
    if (!out) {
      error = "写入临时文件失败";
      return false;
    }
  }
  fs::rename(tmp, file_, ec);
#ifdef _WIN32
  // Windows 中短暂的文件占用也可能表现为访问被拒。只重试同一次原子替换，
  // 不删除原档、不重放交易，不对 SQLite 或持续失败无限等待。
  for (int retry = 0; retry < 2 &&
       (ec == std::errc::permission_denied || ec == std::errc::device_or_resource_busy); ++retry) {
    std::this_thread::sleep_for(std::chrono::milliseconds(2));
    fs::rename(tmp, file_, ec);
  }
#endif
  if (ec) {
    error = "替换存档失败：" + ec.message();
    return false;
  }
  return true;
}

bool AccountStore::finishWrite(bool wait) {
  if (!writer_.valid()) return true;
  if (!wait && writer_.wait_for(std::chrono::seconds(0)) != std::future_status::ready) return false;
  const auto error = writer_.get();
  if (!error.empty()) {
    dirty_.insert(writing_.begin(), writing_.end());
    retryPending_ = true;
    ++saveErrors_;
    util::log("[账号] 后台保存失败：" + error);
  } else {
    retryPending_ = false;
  }
  writing_.clear();
  return true;
}

void AccountStore::pump(net::Clock::time_point now) {
  if (!finishWrite(false) || dirty_.empty() || now - lastSave_ < std::chrono::seconds(1)) return;
  // 回执确认、JSON 兼容库仍在主线程完成。后台只持有独占的连接和不可变快照，
  // 从不读写 Account、会话或回调。提交期间产生的新脏记录随下一批次写入。
  if (!db_ || !receipts_.empty() || !sqlite3_threadsafe()) {
    flush(now);
    return;
  }
  try {
    writer_ = std::async(std::launch::async, [db = db_, rows = snapshot()] {
      std::string error;
      if (!commit(db, rows, error) && error.empty()) error = "SQLite commit failed";
      return error;
    });
  } catch (const std::system_error&) {
    flush(now); // 资源紧张时仍可同步保存
    return;
  }
  writing_.swap(dirty_);
  lastSave_ = now;
}

bool AccountStore::flush(net::Clock::time_point now, bool force) {
  finishWrite(true); // 交易、关服均须等先前快照完成，防止旧值覆盖新值。
  if (dirty_.empty() || (!force && now - lastSave_ < std::chrono::seconds(1))) return true;
  std::string error;
  settleReceipts(true);
  if (save(error)) {
    dirty_.clear();
    lastSave_ = now;
    retryPending_ = false;
    ++committedBatch_;
    notifyReceipts();
  } else {
    // 下次再试；只在失败时打日志，避免刷屏
    settleReceipts(false);
    retryPending_ = true;
    lastSave_ = now;
    ++saveErrors_;
    util::log("[账号] 保存失败：" + error);
    return false;
  }
  return true;
}

std::string AccountStore::newToken(Account& account) {
  std::string token = util::randomHex(16);
  account.tokens.push_back(token);
  if (account.tokens.size() > kMaxTokens) account.tokens.erase(account.tokens.begin());
  markDirty(account);
  return token;
}

std::optional<std::string> AccountStore::registerUser(const std::string& username, const std::string& password,
                                                      std::string& token) {
  if (username.empty()) return "请输入账号";
  if (password.size() < kMinPasswordLength) return "密码至少 " + std::to_string(kMinPasswordLength) + " 位";
  if (find(username)) return "这个账号名已经被注册了，换一个吧";
  auto a = std::make_unique<Account>();
  a->username = username;
  a->journey.registered = journeyDate();
  a->salt = util::randomHex(16);
  a->passwordHash = hashPassword(a->salt, password);
  // 新账号送一些货币，进来就能去商店逛逛
  a->gold = gameConfig().rewards.startingGold;
  a->diamonds = gameConfig().rewards.startingDiamonds;
  a->items.assign(kItemCount, 0);
  a->skills = a->loadoutSkills = {SkillType::Dash, SkillType::Star};
  token = newToken(*a);
  accounts_.push_back(std::move(a));
  if (!flush(net::Clock::now(), true)) {
    dirty_.erase(accounts_.back().get());
    accounts_.pop_back();
    token.clear();
    return "存档暂不可用，注册未完成，请稍后重试";
  }
  names_.emplace(username, accounts_.back().get());
  tokenIndex_.emplace(token, accounts_.back().get());
  util::log("[账号] 注册：" + username);
  return std::nullopt;
}

std::optional<std::string> AccountStore::login(const std::string& username, const std::string& password,
                                               std::string& token) {
  Account* a = find(username);
  // 不区分"账号不存在"和"密码错误"，免得别人试出哪些账号名存在
  if (!a || hashPassword(a->salt, password) != a->passwordHash) return "账号或密码不对";
  auto previous = a->tokens;
  token = newToken(*a);
  if (!flush(net::Clock::now(), true)) {
    a->tokens = std::move(previous);
    token.clear();
    return "存档暂不可用，请稍后再登录";
  }
  for (const auto& old : previous) tokenIndex_.erase(old);
  for (const auto& current : a->tokens) tokenIndex_.emplace(current, a);
  return std::nullopt;
}

Account* AccountStore::byToken(std::string_view token) {
  if (token.empty()) return nullptr;
  auto it = tokenIndex_.find(std::string(token));
  return it == tokenIndex_.end() ? nullptr : it->second;
}

Account* AccountStore::find(std::string_view username) {
  auto it = names_.find(std::string(username));
  return it == names_.end() ? nullptr : it->second;
}

void AccountStore::addCurrency(Account& account, long long gold, long long diamonds) {
  account.gold = std::max(0LL, account.gold + gold);
  account.diamonds = std::max(0LL, account.diamonds + diamonds);
  markDirty(account);
}

bool AccountStore::consumeItem(Account& account, ItemType item) {
  const auto i = static_cast<size_t>(item);
  if (i >= account.items.size() || account.items[i] <= 0) return false;
  account.items[i]--;
  if (!account.items[i] && account.loadoutItem == item) account.loadoutItem.reset();
  markDirty(account);
  return true;
}

std::optional<std::string> AccountStore::buy(Account& account, std::string_view kind, std::string_view key, int count) {
  if (kind == "relic") {
    auto item = relicByKey(key);
    if (!item || count != 1) return "请选择一件有效装备";
    if (hasDrop(account, item->id)) return "已经拥有或正在保存这件装备";
    if (auto error = pay(account, Price{0, item->diamonds}, 1)) return error;
    account.relics.push_back(item->id);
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
  markDirty(account);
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
  markDirty(account);
  return std::nullopt;
}

bool AccountStore::claimDailyBonus(Account& account) {
  const std::string date = journeyDate();
  if (account.dailyBonusDate == date) return false;
  account.dailyBonusDate = date;
  markDirty(account);
  return true;
}

void AccountStore::writeAccount(json::Writer& w, const Account& a) {
  w.beginObject();
  w.key("journey");
  a.journey.writeGoals(w);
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
