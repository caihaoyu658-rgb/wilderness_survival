// 复用正式房间和战斗时钟，不起服务、不生成存档。编译方式见 client/PLAYTEST.md。
#include "game/siege_room.hpp"

#include <cassert>
#include <cmath>
#include <iostream>

#ifdef NDEBUG
#error "Compile without -DNDEBUG to enable the checks."
#endif

using namespace game;
using namespace std::chrono_literals;

namespace {
void decisions() {
  using Brain = siege::Brain;
  using Play = Brain::Play;
  Brain b;
  b.seed(1);
  b.deployed(0, 1);
  b.deployed(3000, 1);
  b.deployed(6000, 1);
  assert(b.likelySide(6000) == 0 && b.likelySide(6800) == 1);
  b.deployed(7000, -1);
  assert(b.likelySide(8000) == 0);
  for (int t = 9000; t <= 12000; t += 1000) b.deployed(t, -1);
  assert(b.likelySide(13000) == -1 && b.likelySide(27000) == 0);
  b.meteor(30000, 1600);
  assert(b.noticeMeteor > 30000 && b.noticeMeteor < 30800);
  b.meteor(31000, 250);
  assert(b.noticeMeteor == 31125);

  assert(b.choose(22000, 90000, 0, false, false) == Play::Press);
  assert(b.choose(22000, 90000, 0, false, true) == Play::Feint);
  b.bait(22000, -1);
  assert(b.flanking(23600) && !b.flanking(27000));
  b.launched(24000, 1, 0);
  assert(!b.flanking(24100) && b.stalledSide(30000, 0) == 1);
  assert(!b.stalledSide(30000, 1) && !b.stalledSide(43000, 0));
  assert(b.choose(30000, 90000, 0, false, true) != Play::Feint);
  b.watchGuard(48000, true);
  assert(b.choose(48000, 90000, 0, false, true) != Play::Raid);
  assert(b.choose(49000, 90000, 0, false, true) == Play::Raid);
  b.watchGuard(49100, false);
  assert(b.choose(49200, 90000, 0, false, true) == Play::Feint);
  b.seed(2);
  assert(b.choose(50000, 90000, 0, false, true) == Play::Gather);
  b.seed(4);
  assert(b.choose(50000, 90000, 0, true, true) == Play::Commit);
  b.seed(0);
  assert(b.choose(50000, 90000, 0, true, true) == Play::Press);
  b.seed(3);
  b.watchGuard(51000, true);
  assert(b.choose(52000, 90000, 0, true, true) == Play::Raid);

  siege::PartnerCall call;
  call.update(500, "east");
  call.update(750, "west");
  assert(call.current(1000).empty());
  call.update(1250, "west");
  assert(call.current(1250) == "west");
  call.update(1500, {});
  call.update(1750, "cover");
  call.update(2500, "cover");
  assert(call.current(2500).empty());
  call.update(15250, "cover");
  assert(call.current(15250) == "cover");
  call.update(31000, "cover");
  assert(call.current(31000).empty());
}

JoinRequest player(std::string name, bool bot = false) {
  JoinRequest p;
  p.name = name;
  p.bot = bot;
  return p;
}

void guardSight() {
  const siege::Field field(1);
  siege::Point guard{920, 296};
  const siege::Point enemy{980, 440};
  assert(distance(guard, enemy) < 165 && !field.clear(guard, enemy));
  // 一次决策走 250ms，实际移动分成五个 50ms 步；绕开墙角后才应停止。
  for (int i = 0; i < 8 && !field.clear(guard, enemy); ++i) {
    const auto next = field.guardAim(guard, enemy, 165);
    assert(distance(guard, next) > 0 && field.clear(guard, next, siege::kBody));
    const auto step = (next - guard).limited(45) * .2;
    for (int j = 0; j < 5; ++j) guard = field.slide(guard, step);
  }
  assert(field.clear(guard, enemy) && distance(guard, enemy) <= 165);
  assert(distance(guard, field.guardAim(guard, enemy, 165)) == 0);
}

void endgameMeteor(int offset) {
  auto now = Clock::time_point{};
  std::string latest;
  bool rejected = false, landed = false;
  SiegeRoom room([&](ConnId id, const std::string& msg) {
    if (id != 1) return;
    if (msg.find("\"type\":\"siegeError\"") != std::string::npos) rejected = true;
    if (msg.find("\"type\":\"siege\"") == std::string::npos) return;
    latest = msg;
    if (msg.find("\"kind\":\"meteor\"") != std::string::npos) landed = true;
  }, {player("A"), player("B")}, 1, now);
  room.join(1, "A");
  room.join(2, "B");
  for (int id : {1, 2}) room.message(id, *json::parse(R"({"type":"ready"})"));
  room.tick(.05, now += 50ms);
  room.tick(.05, now += 3s);
  const int duration = siegeValue("core", "durationMs");
  const int left = siegeValue("spells", "meteorMs") + offset;
  for (int ms = duration; ms > left; ms -= 50) room.tick(.05, now += 50ms);
  const auto before = json::parse(latest);
  const int funds = int(*before->get("attackSource")->number());
  room.message(1, *json::parse(R"({"type":"siegeOrder","spell":"meteor","x":745,"y":500})"));
  assert(rejected == (offset < 0));
  // 迟到一帧时，战鼓仍可立刻使用，且不应扣陨星费用。
  if (rejected) room.message(1, *json::parse(R"({"type":"siegeOrder","spell":"drum","x":745,"y":500})"));
  for (int ms = left; ms > 0; ms -= 50) {
    room.tick(.05, now += 50ms);
    if (ms != left - 50) continue;
    const auto after = json::parse(latest);
    const auto& spell = *after->get("orders")->get("attack")->get("spell")->string();
    assert(spell == (rejected ? "drum" : "meteor"));
    const auto cost = rejected ? siegeValue("tactics", "orderCost") : siegeValue("spells", "meteorCost");
    assert(*after->get("attackSource")->number() == funds - cost);
  }
  assert(*json::parse(latest)->get("phase")->string() == "finished");
  assert(landed == (offset >= 0));
}

// 同一名守卫、相同西路甲虫。四次东炉诱敌都成功时预先防东；非法请求不能留下记忆。
// 若甲虫已进内圈，即使看过佯攻也要先应付近敌。
bool defendsEast(bool legal, int westAt) {
  auto now = Clock::time_point{} + Clock::duration(30977);
  std::string latest;
  SiegeRoom room([&](ConnId, const std::string& msg) {
    if (msg.find("\"type\":\"siege\"") != std::string::npos) latest = msg;
  }, {player("A"), player("Bot", true)}, 2, now);
  room.join(1, "A");
  room.message(1, *json::parse(R"({"type":"ready","tides":true})"));
  const auto east = json::parse(legal ? R"({"type":"siegePlace","kind":"imp","x":1720,"y":147})" :
                                        R"({"type":"siegePlace","kind":"imp","x":900,"y":500})");
  int sent = 0;
  bool west = false;
  for (int i = 0; i < 240; ++i) {
    room.tick(.05, now += 50ms);
    if (latest.empty()) continue;
    const auto s = json::parse(latest);
    latest.clear();
    if (*s->get("phase")->string() != "playing") continue;
    const int t = 180000 - int(*s->get("ms")->number());
    if (sent < 4 && t >= 500 + sent * 1000) { room.message(1, *east); ++sent; }
    if (!west && t >= westAt) {
      room.message(1, *json::parse(R"({"type":"siegePlace","kind":"ram","x":400,"y":500})"));
      west = true;
    }
    if (t < 6000) continue;
    int eastCount = 0, towerX = 0, ramX = 0;
    for (const auto& u : *s->get("units")->array()) {
      const auto& kind = *u.get("kind")->string();
      if (kind == "imp") ++eastCount;
      if (kind == "ram") ramX = int(*u.get("x")->number());
      if (u.get("level")) towerX = int(*u.get("x")->number());
    }
    assert(eastCount == (legal ? 4 : 0));
    assert(ramX > 0 && ramX < 800 && towerX != 0);
    return towerX > 800;
  }
  assert(false && "no defensive build");
  return false;
}

// 真人离开晨晶后检查补位、资源保留、私有信号；对面和同侧都不执行建造。
void partner(int map, bool right) {
  auto now = Clock::time_point{} + 10s;
  auto human = player("B"), bot = player("Bot", true);
  std::string latest;
  SiegeRoom room([&](ConnId id, const std::string& msg) {
    if (id == 1) assert(msg.find("\"partner\"") == std::string::npos);
    if (id == 2 && msg.find("\"type\":\"siege\"") != std::string::npos) latest = msg;
  }, {player("A"), right ? bot : human, right ? human : bot}, map, now);
  room.join(1, "A");
  room.join(2, "B");
  for (int id : {1, 2}) room.message(id, *json::parse(R"({"type":"ready"})"));
  const auto move = json::parse(right ? R"({"type":"siegeMove","dx":1,"dy":0})" :
                                        R"({"type":"siegeMove","dx":-1,"dy":0})");
  bool heard = false, covering = false, built = false;
  int lastSignal = -14000;
  std::string prev;
  for (int i = 0; i < 640; ++i) {
    room.tick(.05, now += 50ms);
    if (latest.empty()) continue;
    const auto s = json::parse(latest);
    latest.clear();
    if (*s->get("phase")->string() != "playing") continue;
    const int elapsed = 180000 - int(*s->get("ms")->number());
    if (elapsed < 2200) room.message(2, *move);
    const auto* note = s->get("partner");
    const auto task = note ? *note->string() : "";
    if (!task.empty() && task != prev) {
      assert(elapsed - lastSignal >= 13900);
      lastSignal = elapsed;
    }
    prev = task;
    heard |= task == "cover";
    assert(*s->get("defendSource")->number() >= siegeValue("flare", "cost"));
    for (const auto& u : *s->get("units")->array()) {
      if (u.get("level")) built = true;
      if (elapsed < 12000 || !u.get("name")) continue;
      const double d = std::hypot(*u.get("x")->number() - 800, *u.get("y")->number() - 500);
      if (*u.get("name")->string() == "B") assert(d > 235);
      else { assert(d <= 230); covering = true; }
    }
  }
  assert(heard && covering && built);
}

// 记录符合佯攻形态的实际出牌：禁区外先付费投棘精，留出反应时间后从另一侧出主力。
bool flank(int seed, int map) {
  auto now = Clock::time_point{} + Clock::duration(seed * 30977);
  std::string latest;
  SiegeRoom room([&](ConnId, const std::string& msg) {
    if (msg.find("\"type\":\"siege\"") != std::string::npos) latest = msg;
  }, {player("Bot", true), player("B")}, map, now);
  room.join(2, "B");
  room.message(2, *json::parse(R"({"type":"ready","tides":true})"));
  int bait = -10000, side = 0, nextTower = 0;
  for (int i = 0; i < 2100; ++i) {
    room.tick(.05, now += 50ms);
    if (latest.empty()) continue;
    const auto s = json::parse(latest);
    latest.clear();
    assert(!s->get("partner"));
    const auto& phase = *s->get("phase")->string();
    if (phase == "finished") break;
    if (phase != "playing" || s->get("tides")->get("offers")) continue;
    const int t = 180000 - int(*s->get("ms")->number());
    if (t >= nextTower) {
      const int x = nextTower % 4000 ? 660 : 940;
      room.message(2, *json::parse("{\"type\":\"siegePlace\",\"kind\":\"bolt\",\"x\":" +
                                  std::to_string(x) + ",\"y\":500}"));
      nextTower += 2000;
    }
    for (const auto& e : *s->get("effects")->array()) {
      if (*e.get("kind")->string() != "spawn") continue;
      const int dx = int(*e.get("x")->number()) - 800;
      const int dy = int(*e.get("y")->number()) - 500;
      if (std::abs(std::hypot(dx, dy) - 403.) > 1 || std::abs(dx) < 80) continue;
      for (const auto& u : *s->get("units")->array()) {
        if (*u.get("id")->string() != *e.get("id")->string()) continue;
        const auto& kind = *u.get("kind")->string();
        assert(*e.get("amount")->number() == siegeValue(kind, "cost"));
        if (kind == "imp" && t >= 18000) { bait = t; side = dx; }
        if (kind == "ram" && dx * side < 0 && t - bait >= 1400 && t - bait < 5000) return true;
      }
    }
  }
  return false;
}
}  // namespace

int main() {
  std::string error;
  if (!loadGameConfig("shared/game-config.json", error)) { std::cerr << error << '\n'; return 1; }
  decisions();
  guardSight();
  for (int offset : {-50, 0, 50}) endgameMeteor(offset);
  assert(!defendsEast(false, 5900));
  assert(defendsEast(true, 5900));
  assert(!defendsEast(true, 4200));
  for (int map : {1, 2}) {
    for (bool right : {false, true}) partner(map, right);
    int feints = 0;
    for (int seed = 1; seed <= 24; ++seed) feints += flank(seed, map);
    std::cout << "map=" << map << " cover=both paid-flanks=" << feints << "/24\n";
    assert(feints > 0);
  }
}
