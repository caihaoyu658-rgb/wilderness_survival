#pragma once

#include <filesystem>
#include <memory>
#include <optional>
#include <string>
#include <string_view>
#include <vector>

#include "../net/websocket_server.hpp"
#include "../util/json.hpp"
#include "rules.hpp"
#include "gear.hpp"

namespace game {

/**
 * 一个玩家账号：登录信息、货币、背包（买下的特殊角色、技能和道具）和出战栏。
 * 所有修改都经过 AccountStore，由它负责存盘。
 */
struct Account {
  std::string username;
  /** 密码不存明文：存随机的盐和"盐 + 密码"反复哈希的结果 */
  std::string salt;
  std::string passwordHash;
  long long gold = 0;
  long long diamonds = 0;
  /** 买下的特殊角色和技能 */
  std::vector<std::string> relics;
  bool ownsRelic(std::string_view id) const;
  std::vector<Role> roles;
  std::vector<SkillType> skills;
  /** 每种道具的数量，下标是 ItemType */
  std::vector<int> items;
  /** 旧存档的出战栏作为未单独配置的职业的初始值。 */
  RoleBuild defaults;
  std::map<Role, RoleBuild> builds;
  std::vector<GearItem> gear;
  int nextGearUid = 1;
  const RoleBuild& buildFor(Role role) const;
  RoleBuild& editBuild(Role role);
  GearBonuses gearFor(Role role) const;
  const GearItem* findGear(int uid) const;
  bool wearing(int uid) const;
  void ensureStarterGear();
  void readGear(const json::Value& data);
  void writeGear(json::Writer& w) const;
  /** 上次领取每日首次通关奖励的日期（YYYY-MM-DD，服务端本地时间） */
  std::string dailyBonusDate;
  /** 最近几次登录的令牌，任何一个都能用来连接 */
  std::vector<std::string> tokens;

  bool ownsRole(Role role) const;
  bool ownsSkill(SkillType skill) const;
  int itemCount(ItemType item) const;
};

/**
 * 所有账号，存在一个 JSON 文件里（默认 server/data/accounts.json）。
 * 服务端是单线程的，账号在内存里直接修改，标记"有改动"，由 flush 定期写回文件：
 * 先写临时文件再改名替换，写到一半断电也不会把原来的存档弄坏。
 */
class AccountStore {
 public:
  /** 读取存档；文件不存在时从空白开始。读取失败返回 false */
  bool load(const std::filesystem::path& file, std::string& error);

  /** 注册：用户名已被占用、密码太短时返回原因；成功时 token 是这次登录的令牌 */
  std::optional<std::string> registerUser(const std::string& username, const std::string& password, std::string& token);
  /** 登录：用户名或密码不对时返回原因；成功时 token 是新的令牌 */
  std::optional<std::string> login(const std::string& username, const std::string& password, std::string& token);
  /** 用令牌找账号；令牌无效返回 nullptr */
  Account* byToken(std::string_view token);
  Account* find(std::string_view username);

  // ---------- 以下修改都会存盘
  bool grantRelic(Account& a, const std::string& id);
  std::optional<std::string> equipRelic(Account& a, const std::string& id, std::optional<Role> role);
  std::optional<std::string> equipGear(Account& a, Role role, const std::string& slot, int uid);
  std::optional<std::string> salvageGear(Account& a, int uid);
  GearItem awardGear(Account& a, int stage, std::mt19937& rng);
  void writeBalances(json::Writer& w) const;
  bool setWallet(Account& a, long long gold, long long diamonds);
  void addCurrency(Account& account, long long gold, long long diamonds);
  /** 用掉一个道具；没有了返回 false */
  bool consumeItem(Account& account, ItemType item);
  /** 在商店购买：kind 是 "role" / "skill" / "item" / "relic"，count 只对道具有效。失败时返回原因 */
  std::optional<std::string> buy(Account& account, std::string_view kind, std::string_view key, int count);
  /** 设置出战栏：技能和道具都要已经拥有。失败时返回原因 */
  std::optional<std::string> setLoadout(Account& account, const std::vector<std::string>& skills,
                                        const std::string& item, std::optional<Role> role);
  /** 今天还没领过每日首次通关奖励就领取（记下日期）并返回 true */
  bool claimDailyBonus(Account& account);

  /** 有改动、且距上次写文件超过 1 秒时写回文件；force 时只要有改动就写 */
  void flush(net::Clock::time_point now, bool force = false);

  /** 写出协议里的 AccountState（不含密码和令牌） */
  static void writeAccount(json::Writer& w, const Account& account);

 private:
  void markDirty() { dirty_ = true; }
  std::string newToken(Account& account);
  bool save(std::string& error) const;

  /** 用 unique_ptr 存，增加账号时已有账号的地址不变，房间里可以放心保存指针 */
  std::vector<std::unique_ptr<Account>> accounts_;
  std::filesystem::path file_;
  bool dirty_ = false;
  net::Clock::time_point lastSave_{};
};

/** 全局唯一的账号库（和 gameConfig() 一样，启动时 load 一次） */
AccountStore& accounts();

}  // namespace game
