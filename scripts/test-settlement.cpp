// 在仓库根目录运行；编译方式同 test-siege-balance.cpp。无端口、无现有账号库、无需等待真实关卡时长。
#include "game/campaign_room.hpp"

#include <sqlite3.h>

#include <filesystem>
#include <iostream>
#include <memory>
#include <random>
#include <stdexcept>
#include <string>
#include <thread>
#include <vector>

using namespace game;
using namespace std::chrono_literals;
namespace fs = std::filesystem;

namespace {
#define CHECK(expr) do { if (!(expr)) throw std::runtime_error("line " + std::to_string(__LINE__) + ": " #expr); } while (false)

// db 是生产代码中的单例。测试进程退出前先关闭并原地重建空单例，避免 Windows 把文件锁到退出。
struct Scratch {
  fs::path dir = fs::temp_directory_path() / ("wilderness-settlement-" + std::to_string(std::random_device{}()));
  fs::path file = dir / "settlement.sqlite3";
  Scratch() { CHECK(fs::create_directory(dir)); }
  ~Scratch() {
    auto* store = &accounts();
    std::destroy_at(store);
    std::construct_at(store);
    std::error_code ec;
    fs::remove(file, ec);
    fs::remove(dir, ec);
    if (ec) std::cerr << "Temp directory cleanup failed: " << dir << '\n';
  }
};

const std::string& text(const json::Value& v, const char* key) {
  CHECK(v.get(key) && v.get(key)->string());
  return *v.get(key)->string();
}

double number(const json::Value& v, const char* key) {
  CHECK(v.get(key) && v.get(key)->number());
  return *v.get(key)->number();
}

// 只加速战斗与走位：参战由正式 attack 产生，关卡、营地、资格、奖励全部由正式代码推进。
class FastCampaign : public CampaignRoom {
 public:
  using CampaignRoom::CampaignRoom;

  void checkWarmupAndPause(const JoinRequest& req) {
    auto id = join(14, req);
    attack(id, 1, 0, {}, {}, combatTime());
    CHECK(!bullets_.empty() && !players_.front().participation.eligible());
    auto resume = req;
    auto& down = players_.front();
    resume.resumeKey = down.resumeKey;
    down.alive = false;
    down.hp = 0;
    down.downAt = combatTime();
    down.respawnAt = down.downAt + 5s;
    down.rescueMs = rules::kRescueMs / 2;
    down.sentRescueTenths = 5;
    leave(id);
    auto since = Clock::now();
    std::this_thread::sleep_for(80ms);
    auto gap = Clock::now() - since;
    CHECK(join(15, resume) == id);
    const auto& restored = players_.front();
    CHECK(!restored.alive && restored.respawnAt - restored.downAt == 5s);
    CHECK(restored.sentRescueTenths == 5 && restored.rescueMs == rules::kRescueMs / 2);
    auto wall = Clock::now();
    CHECK(wall - combatTime(wall) >= gap);
    CHECK(!players_.front().participation.eligible());
    leave(id);
    CHECK(canResume(req.name) && reservedNames().size() == 1);
    expireSuspended(Clock::now() + std::chrono::milliseconds(rules::kRoomEmptyGraceMs));
    CHECK(!canResume(req.name) && reservedNames().empty());
  }

  Clock::time_point clearLevel(const json::Value& state) {
    auto now = Clock::now();
    rng_.seed(137U + static_cast<unsigned>(currentLevel()));
    for (int i = 0; i < 800; ++i) {
      now += 250ms;
      for (auto& p : players_) p.shieldUntil = now + 1s;  // 排除陨石、毒圈等与结算无关的随机伤亡
      if (text(state, "phase") == "fighting") {
        for (auto& p : players_) {
          if (!p.participation.eligible()) attack(p.id, 1, 0, {}, {}, now);
          CHECK(p.participation.eligible());
        }
        bullets_.clear();
        // 环境清怪不计击杀、不抽随机装备，尾关的钱包差额只可能来自结算。
        for (auto& m : monsters_) killMonster(m, "");
        followObjective(state);
      }
      tick(.25, now);
      CHECK(text(state, "phase") != "failed");
      if (text(state, "phase") == "cleared") return now;
    }
    throw std::runtime_error("level timed out: " + std::to_string(currentLevel()));
  }

 private:
  void followObjective(const json::Value& state) {
    auto go = [&](const json::Value& point) {
      players_.front().x = number(point, "x");
      players_.front().y = number(point, "y");
    };
    if (const auto* beacons = state.get("beacons")) {
      for (const auto& b : *beacons->array()) if (number(b, "progress") < 100) return go(b);
    }
    const auto* trial = state.get("trial");
    if (!trial) return;
    const auto& points = *trial->get("points")->array();
    if (text(*trial, "kind") == "escort") return go(points.at(0));
    if (text(*trial, "kind") != "pearls") return;
    for (size_t i = 1; i < points.size(); ++i) {
      if (number(points[i], "radius") > 0) return go(points[i].get("carrier") ? points.at(0) : points[i]);
    }
  }
};

struct Inbox {
  json::Value state;
  int clears = 0, jackpots = 0, receipts = 0;
  void receive(ConnId conn, const std::string& wire) {
    auto msg = json::parse(wire);
    CHECK(msg);
    if (const auto* c = msg->get("campaign")) state = *c;
    if (text(*msg, "type") != "reward") return;
    ++receipts;
    const auto* reason = msg->get("reason");
    if (!reason) return;
    if (conn == 1 && reason->string()->starts_with("完成第 ")) ++clears;
    if (*reason->string() == "通关全部关卡") {
      CHECK(conn == 1 && number(*msg, "diamonds") == gameConfig().rewards.campaignCompleteDiamonds);
      ++jackpots;
    }
  }
  void checkPending(bool expected) const {
    const auto& runs = *state.get("runs")->array();
    CHECK(!runs.empty());
    for (const auto& r : runs) {
      CHECK(r.get("earnedClear") && r.get("earnedClear")->boolean().value());
      auto* pending = r.get("rewardPending");
      CHECK((pending && pending->boolean().value()) == expected);
    }
  }
};

void run(const fs::path& file) {
  std::string error, token;
  auto& store = accounts();
  CHECK(store.load(file, error));
  CHECK(!store.registerUser("Hero", "fixture", token));
  CHECK(!store.registerUser("Late", "fixture", token));
  auto* hero = store.find("Hero");
  auto* late = store.find("Late");
  CHECK(hero && late);
  Inbox inbox;
  auto send = [&](ConnId c, const std::string& s) { inbox.receive(c, s); };
  store.setReceiptSender(send);
  FastCampaign room("settlement", send, Clock::now(), 0, "Hero");
  JoinRequest req;
  req.name = "Hero";
  req.account = hero;
  {
    FastCampaign probe("timing", [](ConnId, const std::string&) {}, Clock::now());
    probe.checkWarmupAndPause(req);
  }
  const auto id = room.join(1, req);
  const int last = static_cast<int>(campaignLevels().size());
  for (int level = 1; level < last; ++level) {
    CHECK(room.currentLevel() == level);
    room.clearLevel(inbox.state);
    inbox.checkPending(false);
    CHECK(inbox.clears == level && inbox.jackpots == 0);
    room.camp(id, "next", "", number(inbox.state, "epoch"), 0);
  }
  CHECK(room.currentLevel() == last);
  store.takeSettled();
  req.name = "Late"; // 中途加入也能拿尾关奖励，但不能拿整程大奖。
  req.account = late;
  room.join(2, req);
  const auto gold = hero->gold, diamonds = hero->diamonds;
  const auto lateDiamonds = late->diamonds;
  const auto messages = inbox.receipts;
  const auto errors = store.saveErrors();
  auto checkDisk = [&](long long g, long long d) {
    AccountStore reader;
    CHECK(reader.loadReport(file, error));
    const auto* saved = reader.find("Hero");
    CHECK(saved && saved->gold == g && saved->diamonds == d);
  };
  checkDisk(gold, diamonds);

  sqlite3* db = nullptr;
  const auto path = file.u8string();
  const auto opened = sqlite3_open_v2(reinterpret_cast<const char*>(path.c_str()), &db, SQLITE_OPEN_READWRITE, nullptr);
  std::unique_ptr<sqlite3, decltype(&sqlite3_close)> lock(db, sqlite3_close);
  CHECK(opened == SQLITE_OK);
  CHECK(sqlite3_exec(db, "BEGIN IMMEDIATE", nullptr, nullptr, nullptr) == SQLITE_OK);
  const auto cleared = room.clearLevel(inbox.state);
  CHECK(!room.complete() && store.saveErrors() == errors + 1);
  inbox.checkPending(true);
  const auto& rw = gameConfig().rewards;
  const auto finalGold = gold + static_cast<long long>(number(inbox.state, "gold"));
  const auto base = static_cast<long long>(number(inbox.state, "diamonds"));
  const auto finalDiamonds = diamonds + base + rw.campaignCompleteDiamonds;
  CHECK(rw.campaignCompleteDiamonds > 0);
  room.tick(.25, cleared + 250ms);
  room.leave(id); // 已结算、胜利展示尚未结束时断线，剩余队友继续推进。
  room.tick(.25, cleared + 500ms);
  CHECK(!store.flush(Clock::now(), true));
  CHECK(hero->gold == gold && hero->diamonds == diamonds && late->diamonds == lateDiamonds);
  CHECK(inbox.receipts == messages && inbox.jackpots == 0);
  CHECK(store.takeSettled().empty());
  checkDisk(gold, diamonds);
  CHECK(sqlite3_exec(db, "ROLLBACK", nullptr, nullptr, nullptr) == SQLITE_OK);

  // 模拟主循环的下一次常规存盘，而不是重新触发结算。脱离在线名单的玩家也应到账。
  CHECK(store.flush(Clock::now() + 2s));
  CHECK(hero->gold == finalGold && hero->diamonds == finalDiamonds);
  CHECK(late->diamonds == lateDiamonds + base + rw.dailyFirstClearDiamonds);
  CHECK(inbox.clears == last && inbox.jackpots == 1);
  auto wallets = store.takeSettled();
  CHECK(wallets.contains(hero) && wallets.contains(late) && store.takeSettled().empty());
  checkDisk(finalGold, finalDiamonds);
  room.tick(.25, cleared + 750ms);
  CHECK(!room.complete());
  inbox.checkPending(false);
  const auto count = inbox.receipts;
  room.tick(.25, cleared + 5s);
  CHECK(room.complete());
  room.tick(.25, cleared + 6s);
  // 即便另一笔交易造成了新一轮实际写盘，也不能重发前一批回执。
  store.addCurrency(*late, 1, 0);
  CHECK(store.flush(Clock::now(), true));
  CHECK(inbox.receipts == count && inbox.jackpots == 1);
  checkDisk(finalGold, finalDiamonds);
  // 模拟后台存盘期间主线程继续修改同一账号，随后强制交易绝不能被旧快照覆盖。
  store.addCurrency(*hero, 1, 0);
  store.pump(Clock::now() + 2s);
  store.addCurrency(*hero, 2, 0);
  CHECK(store.flush(Clock::now(), true));
  checkDisk(finalGold + 3, finalDiamonds);
  CHECK(sqlite3_exec(db, "BEGIN IMMEDIATE", nullptr, nullptr, nullptr) == SQLITE_OK);
  store.addCurrency(*hero, 4, 0);
  store.pump(Clock::now() + 2s);
  CHECK(!store.flush(Clock::now(), true));
  CHECK(sqlite3_exec(db, "ROLLBACK", nullptr, nullptr, nullptr) == SQLITE_OK);
  CHECK(store.flush(Clock::now(), true));
  checkDisk(finalGold + 7, finalDiamonds);
  CHECK(inbox.receipts == count);
  store.setReceiptSender({});
}
}  // namespace

int main() {
  try {
    std::string error;
    if (!loadGameConfig("shared/game-config.json", error)) throw std::runtime_error(error);
    Scratch temp;
    run(temp.file);
    std::cout << "PASS: full campaign, late join, locked settlement, disconnect, retry, no replay, timers, async writes\n";
    return 0;
  } catch (const std::exception& e) {
    std::cerr << "Settlement check failed: " << e.what() << '\n';
    return 1;
  }
}
