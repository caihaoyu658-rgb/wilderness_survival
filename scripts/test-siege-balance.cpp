// 固定操作的对照测试。复用正式 SiegeRoom，用逻辑时钟推进，不开端口或写入账号。
// 编译命令见 client/PLAYTEST.md。测试默认三分钟配置，不应将结果解读为真人胜率。
#include "game/siege_room.hpp"

#include <cassert>
#include <climits>
#include <cmath>
#include <iostream>
#include <map>
#include <set>
#include <string_view>
#include <utility>

#ifdef NDEBUG
#error "Balance checks require assertions; compile without -DNDEBUG."
#endif

using namespace game;
using namespace std::chrono_literals;

namespace {
enum class Route { Middle, Forge, Mixed, Relay, Meteor };
constexpr const char* routes[]{"middle", "forge", "mixed", "wolf-ram", "meteor"};
struct Stats {
  int wins = 0, seconds = 0, picks = 0, third = 0, surges = 0, early = 0, breached = 0;
  std::set<std::string> openers;
};

int points(const json::Value& item, std::string_view key) {
  const auto* field = item.get(key);
  assert(field);
  const auto n = field->number();
  assert(n && *n >= 0 && *n <= INT_MAX && *n == std::trunc(*n));
  return static_cast<int>(*n);
}

using Source = std::pair<std::string_view, bool>;
Source sourceOf(const json::Value& item) {
  const auto* kind = item.get("kind");
  const auto* skill = item.get("skill");
  assert(kind && kind->string() && skill && skill->boolean().has_value());
  const auto& name = *kind->string();
  assert(name == "ferry" || siegeValue(name, "speed") > 0);
  return {name, *skill->boolean()};
}

// 只核对主机实扣：同一兵种的普攻与技能分开计，不能用面板威力或快照间净掉血代替。
void checkDamage(const json::Value& state, const json::Value& turns) {
  const auto* sources = turns.get("sources");
  assert(sources && sources->array());
  std::map<Source, int> totals;
  long long total = 0;
  for (const auto& item : *sources->array()) {
    const int amount = points(item, "amount");
    assert(amount > 0);
    const bool unique = totals.emplace(sourceOf(item), amount).second;
    assert(unique);
    total += amount;
  }
  const int hp = points(state, "hp");
  const int maxHp = siegeValue("core", "maxHp");
  assert(total == points(turns, "loss"));
  assert(hp <= maxHp && maxHp - total + points(turns, "restored") == hp);
  points(turns, "prevented");
  if (!hp) {
    const auto* last = state.get("coreHit");
    assert(last);
    const auto found = totals.find(sourceOf(*last));
    const int amount = points(*last, "amount");
    assert(amount > 0 && found != totals.end() && amount <= found->second);
  }
}

void play(Stats& result, int map, bool attack, bool enabled, int seed, Route route, std::set<std::string>& seen) {
  auto now = Clock::time_point{} + Clock::duration(seed * 30977);
  JoinRequest human, bot;
  human.name = "Solo";
  bot.name = "Bot";
  bot.bot = true;
  std::string latest;
  SiegeRoom match([&](ConnId, const std::string& msg) {
    if (msg.find("\"type\":\"siege\"") != std::string::npos) latest = msg;
  }, {attack ? human : bot, attack ? bot : human}, map, now);
  auto send = [&](const std::string& body) {
    match.message(8, *json::parse("{" + body + "}"));
  };
  auto place = [&](const std::string& card, int x, int y) {
    send("\"type\":\"siegePlace\",\"kind\":\"" + card + "\",\"x\":" +
         std::to_string(x) + ",\"y\":" + std::to_string(y));
  };
  match.join(8, "Solo");
  send(enabled ? "\"type\":\"ready\",\"tides\":true" : "\"type\":\"ready\"");

  int previous = -1, n = 0, lastStrike = 0, lastHp = siegeValue("core", "maxHp");
  bool triggered = false, forged = false, cast = false, firstWave = true;
  const auto gates = siege::Field(map).gates;
  std::set<std::string> selected;
  for (int i = 0; i < 4200; ++i) {
    now += 50ms;
    match.tick(.05, now);
    if (latest.empty()) continue;
    auto state = json::parse(latest);
    latest.clear();
    assert(state);
    const auto& phase = *state->get("phase")->string();
    if (const auto* hit = state->get("coreHit")) {
      const int seq = points(*hit, "seq");
      assert(seq > 0 && seq >= lastStrike);
      if (points(*state, "hp") < lastHp) assert(seq > lastStrike);
      lastStrike = seq;
      sourceOf(*hit);
      points(*hit, "amount");
      points(*hit, "prevented");
    } else if (points(*state, "hp") < lastHp) {
      // 最后一个 tick 先结算伤害再判守方超时胜。未碎晶的结算包只带 turns，不带驻留提示。
      assert(phase == "finished" && points(*state, "hp") > 0 && *state->get("winner")->string() == "defend");
    }
    lastHp = points(*state, "hp");
    if (phase == "finished") {
      assert(state->get("concluded")->boolean().value());
      assert(state->get("participated")->boolean().value());
      const auto* turns = state->get("turns");
      assert(turns && *turns->get("peak")->number() <= *turns->get("loss")->number());
      checkDamage(*state, *turns);
      if (map == 2 && attack) assert(forged == (route == Route::Forge || route == Route::Mixed));
      if (route == Route::Meteor) assert(cast);
      if (!attack) assert(!firstWave);
      const int elapsed = static_cast<int>(*turns->get("elapsed")->number());
      result.seconds += elapsed / 1000;
      result.early += elapsed < 60000;
      result.breached += *turns->get("first")->number() >= 0;
      result.wins += (*state->get("winner")->string() == "attack") == attack;
      result.surges += triggered;
      if (enabled) assert(state->get("tides")->get("picked")->array()->size() == selected.size());
      return;
    }
    if (phase != "playing") continue;
    assert(*state->get("attackSource")->number() >= 0 && *state->get("defendSource")->number() >= 0);
    if (route == Route::Meteor && *state->get("orders")->get("attack")->get("spell")->string() == "meteor")
      cast = true;
    if (!attack && firstWave) {
      // 默认配置下第一只棘精可能是圣坛驻兵，不把它统计为正面首波。
      for (const auto& u : *state->get("units")->array()) {
        const auto& kind = *u.get("kind")->string();
        if (kind == "hero" || kind == "imp" || u.get("level")) continue;
        result.openers.insert(kind);
        firstWave = false;
        break;
      }
    }
    if (map == 2 && attack && !forged) {
      for (const auto& unit : *state->get("units")->array()) {
        if (auto flag = unit.get("forged"); flag && flag->boolean().value_or(false)) forged = true;
      }
    }
    const auto* tides = state->get("tides");
    assert(enabled == (tides != nullptr));
    if (tides && *tides->get("surgeMs")->number() > 0) triggered = true;
    if (tides && tides->get("offers")) {
      const auto& cards = *tides->get("offers")->array();
      assert(cards.size() == 3);
      std::set<std::string> unique;
      for (const auto& card : cards) {
        assert(!selected.count(*card.string()));
        unique.insert(*card.string());
      }
      assert(unique.size() == 3);
      const int round = static_cast<int>(*tides->get("round")->number());
      assert(round == static_cast<int>(selected.size()) + 1);
      auto key = *cards[(seed + round) % 3].string();
      selected.insert(key);
      seen.insert(key);
      ++result.picks;
      result.third += round == 3;
      send("\"type\":\"siegePick\",\"round\":" + std::to_string(round) + ",\"key\":\"" + key + "\"");
      continue;
    }
    const int second = (180000 - static_cast<int>(*state->get("ms")->number())) / 1000;
    if (second == previous) continue;
    previous = second;
    // 攻方每三秒尝试下牌。守方模拟刚上手的玩家，建塔施法，不移动采集。
    if (attack) {
      if (route == Route::Meteor && second % 5 == 2)
        send("\"type\":\"siegeOrder\",\"spell\":\"meteor\",\"x\":800,\"y\":500");
      if (second % 3) continue;
      const int x = (seed % 3 == 0 || (seed % 3 == 1 && n % 2)) ? 1200 : 400;
      const auto card = seed % 4 == 0 ? "wolf" : seed % 4 == 1 ? "ram" : n % 2 ? "imp" : "brute";
      if (route == Route::Relay) {
        place(n % 2 ? "ram" : "wolf", x, 500);
      } else if (route == Route::Forge || (route == Route::Mixed && n % 2 == 0)) {
        const auto gate = gates.at(x == 1200 ? 1 : 0);
        place(card, static_cast<int>(gate.x), static_cast<int>(gate.y));
      } else place(card, x, 500);
      ++n;
    } else {
      if (second % 2 == 0) {
        constexpr int xs[]{660, 940, 800, 800, 720, 880}, ys[]{500, 500, 360, 640, 610, 390};
        place(seed % 3 == 0 ? "flare" : seed % 3 == 1 ? "bolt" : n % 2 ? "frost" : "bolt",
              xs[n % 6], ys[n % 6]);
        ++n;
      }
      if (second % 22 == 5) send("\"type\":\"siegeOrder\",\"spell\":\"ward\",\"x\":800,\"y\":500");
    }
  }
  assert(false && "battle did not finish");
}
} // namespace

int main(int argc, char** argv) {
  const bool holdout = argc == 2 && std::string_view(argv[1]) == "--holdout";
  const bool extended = argc == 2 && std::string_view(argv[1]) == "--extended";
  if (argc != 1 && !holdout && !extended) {
    std::cerr << "usage: test-siege-balance [--extended|--holdout]\n";
    return 2;
  }
  const int first = holdout ? 1001 : extended ? 101 : 1;
  const int count = holdout ? 48 : extended ? 36 : 12;
  std::string error;
  if (!loadGameConfig("shared/game-config.json", error)) {
    std::cerr << error << '\n';
    return 1;
  }
  std::set<std::string> seen;
  for (int map : {1, 2}) for (bool attack : {true, false}) for (bool enabled : {false, true}) {
    for (Route route : {Route::Middle, Route::Forge, Route::Mixed, Route::Relay, Route::Meteor}) {
      if (!attack && route != Route::Middle) continue;
      if (map != 2 && (route == Route::Forge || route == Route::Mixed)) continue;
      if (!enabled && (route == Route::Relay || route == Route::Meteor)) continue;
      Stats result;
      for (int seed = first; seed < first + count; ++seed) play(result, map, attack, enabled, seed, route, seen);
      std::cout << "map=" << map << " side=" << (attack ? "attack" : "defend") << " tides=" << enabled
                << " route=" << (attack ? routes[static_cast<int>(route)] : "-") << " n=" << count
                << " wins=" << result.wins << " meanSec=" << result.seconds / count
                << " early=" << result.early << " breached=" << result.breached
                << " picks=" << result.picks << " third=" << result.third << " surges=" << result.surges;
      for (const auto& kind : result.openers) std::cout << ' ' << kind;
      std::cout << '\n';
    }
  }
  assert(seen.size() == 5);
}
