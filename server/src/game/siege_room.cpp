#include "siege_room.hpp"

#include <algorithm>
#include <array>
#include <chrono>
#include <cmath>
#include <numbers>
#include <random>
#include <string_view>

namespace game {
using namespace std::chrono_literals;
using siege::distance;
using siege::kCore;

namespace {
constexpr int kBanRadius = 390, kGateRadius = 110;
constexpr double kRangedReach = 210.;
constexpr std::array<std::string_view, 8> kMonsters{"imp", "wolf", "moth", "brute", "witch", "ram", "drake", "wisp"};
constexpr std::array<std::string_view, 6> kBuildings{"bolt", "frost", "flare", "wall", "spring", "bloom"};
int eco(const char* field) { return siegeValue("economy", field); }
int core(const char* field) { return siegeValue("core", field); }
int tactic(const char* field) { return siegeValue("tactics", field); }
int spellValue(const char* field) { return siegeValue("spells", field); }
// 最后一帧先结算落地，再判超时。人机思考时 remaining_ 仍是上一帧的值。
bool meteorInTime(int elapsed) { return spellValue("meteorMs") <= core("durationMs") - elapsed; }
int spellRadius(const std::string& spell) {
  if (spell == "drum" || spell == "ice") return tactic("orderRadius");
  return siegeValue("spells", spell + "Radius");
}
int gateCost(int cost) { return (cost * 4 + 4) / 5; }
bool flying(const std::string& kind) { return kind == "moth" || kind == "wisp" || kind == "drake"; }
int heroHp(Role role) { return roleConfig(role).maxHp * 10 + 55; }
siege::Point ring(double angle, double radius) {
  return kCore + siege::Point{std::cos(angle), std::sin(angle)} * radius;
}
}  // namespace

SiegeRoom::SiegeRoom(Room::SendFn send, std::vector<JoinRequest> roster, int map, Clock::time_point now, int night)
    : send_(std::move(send)), variant_(map), map_(map == 2 || map == 4 ? 2 : 1), field_(map_, variant_), deadline_(now + 30s) {
  // 开局有先遣兵争点和正面强攻两种倾向，之后仍根据阵型、冷却与资源调整。
  std::minstd_rand plans(static_cast<unsigned>(now.time_since_epoch().count()));
  plan_ = plans() % 12;
  brain_.seed(plans());
  nextAltarDrop_ = plan_ % 2 ? 4000 : 0;
  survival_ = variant_ == 5 && roster.front().bot;
  if (survival_) night_ = std::clamp(night, 0, 4);
  eventSeed_ = plans();
  tides_.rng.seed(static_cast<unsigned>(now.time_since_epoch().count()));
  for (const auto& req : roster) {
    if (!req.bot) ++humans_;
    seats_.push_back({req.name, 0, req.bot, req.bot});
    if (seats_.size() == 1) continue;
    Unit u;
    u.id = "u" + std::to_string(++serial_);
    u.kind = "hero";
    u.name = req.name;
    u.role = req.role;
    u.hp = u.maxHp = heroHp(req.role);
    u.pos = u.home = {seats_.size() == 2 ? 745. : 855., 500};
    units_.push_back(u);
  }
  for (auto p : field_.trees) {
    const bool rich = std::any_of(field_.gates.begin(), field_.gates.end(),
                                  [&](Point gate) { return distance(p, gate) <= 210; });
    trees_.push_back({p, rich ? 2 : 1});
  }
  hp_ = maxHp_ = core("maxHp");
  updateCaps();
}

bool SiegeRoom::empty() const {
  return std::none_of(seats_.begin(), seats_.end(), [&](const Seat& s) { return s.conn || (phase_ == "playing" && !s.bot && s.proxy()); });
}

// 仅供已经过令牌认证的原玩家续接。正常客户端每两秒探测，短抖动或另一活跃标签页不抢位。
ConnId SiegeRoom::staleSeat(const std::string& name) const {
  if (phase_ != "playing") return 0;
  for (const auto& s : seats_) {
    if (s.conn && s.modern && !s.bot && s.name == name && Clock::now() - s.lastInput >= 8s) return s.conn;
  }
  return 0;
}

bool SiegeRoom::accepts(const std::string& name) const {
  return std::any_of(seats_.begin(), seats_.end(),
      [&](const Seat& s) { return !s.bot && !s.conn && s.name == name &&
          (phase_ == "loading" || (phase_ == "playing" && s.reserved > Clock::now())); });
}

void SiegeRoom::join(ConnId id, const std::string& name, bool modern, bool v3, bool v4, bool v5, bool v6, bool v7) {
  if (!id || !accepts(name)) return;
  for (auto& s : seats_) {
    if (s.bot || s.name != name) continue;
    s.conn = id;
    s.modern = modern;
    s.v3 = modern && v3;
    s.v4 = s.v3 && v4;
    s.v5 = s.v4 && v5;
    s.v6 = s.v5 && v6;
    s.v7 = s.v6 && v7;
    s.lastInput = Clock::now();
    s.reserved = {};
    keyframe_ = -1;
    if (&s != &seats_.front()) units_[&s - seats_.data() - 1].inputUntil = 0;
    init(s);
    publish();
    return;
  }
}

void SiegeRoom::leave(ConnId id, bool disconnected) {
  for (auto& s : seats_) {
    if (!id || s.conn != id) continue;
    if (guard_.on) guard_.starter=0;
    if (pact_.initiator == s.name) { pact_.pending.clear(); pact_.initiator.clear(); ++pact_.seq; }
    if (disconnected && s.modern && phase_ == "playing") {
      // 双真人夜巡的短线重连只托管走位，避免瞬断就消耗队友预留的建造资金。
      if (guard_.on && humans_==2) nextBuild_=std::max(nextBuild_,elapsed_+4000);
      s.reserved = Clock::now() + 30s;
      s.conn = 0;
      s.signalEnd = s.ghostEnd = 0;
      if (&s != &seats_.front()) units_[&s - seats_.data() - 1].inputUntil = 0;
      snapshotMs_ = 0;
      return;
    }
    if (phase_ == "playing") accounts().track(accounts().find(s.name), Milestone::SiegeDrop);
    s.conn = 0;
    if (phase_ != "finished") {
      if (phase_ == "loading" || phase_ == "countdown") finish("", "开战前有玩家离开，本局取消");
      else finish(&s == &seats_.front() ? "defend" : "attack", s.name + " 已离开对局", true);
    }
    return;
  }
}

void SiegeRoom::finish(std::string winner, std::string reason, bool interrupted) {
  if (phase_ == "finished") return;
  // 完赛按比赛终止原因判定，不让托管中的席位抹掉在线队员的结果。
  // 放弃和超时判负不计完赛；人机、掉线和未参战玩家不领奖。
  if (phase_ == "playing" && !winner.empty() && !interrupted &&
      std::any_of(seats_.begin(), seats_.end(), [](const Seat& s) { return s.conn && !s.bot; })) {
    concluded_ = true;
    // 纯真人攻守胜率按房间计一次，避免双守局重复计数。混合局不混入单人/纯真人两组。
    if (humans_ == static_cast<int>(seats_.size()) &&
        std::all_of(seats_.begin(), seats_.end(), [](const Seat& s) { return s.conn != 0; })) {
      auto* host = accounts().find(seats_.front().name);
      accounts().track(host, Milestone::DuelDone);
      if (winner == "attack") accounts().track(host, Milestone::DuelAttackWin);
    }
    for (const auto& seat : seats_) {
      if (seat.bot || !seat.conn || !seat.participation.eligible()) continue;
      auto* account = accounts().find(seat.name);
      accounts().track(account, Milestone::Siege);
      if (!seat.firstDay.empty() && seat.firstDay == journeyDate())
        accounts().track(account, Milestone::SiegeFirstDone);
      if (humans_ == 1) {
        accounts().track(account, Milestone::SoloDone);
        if ((&seat == &seats_.front()) == (winner == "attack")) accounts().track(account, Milestone::SoloWin);
      }
      if ((&seat == &seats_.front()) == (winner == "attack")) accounts().track(account, Milestone::SiegeWin);
    }
  }
  phase_ = "finished";
  winner_ = std::move(winner);
  reason_ = std::move(reason);
  remaining_ = 0;
  publish();
}

void SiegeRoom::error(ConnId id, std::string_view reason) const {
  if (!id) return;
  json::Writer w;
  send_(id, w.beginObject().key("type").string("siegeError").key("reason").string(reason).endObject().str());
}

void SiegeRoom::acted(ConnId id) {
  // 人机共用同一套出牌逻辑，但不能替真人获得任务进度。
  if (!id) return;
  for (auto& s : seats_) if (s.conn == id) s.participation.acted = true;
}

void SiegeRoom::pickTide(double round, std::string_view key) {
  if (!tides_.choose(round, key)) return;
  if (key == "supply") {
    updateCaps();
    int& funds = tides_.attacking ? attackSource_ : defendSource_;
    funds = std::min(funds + 40, tides_.attacking ? attackCap_ : defendCap_);
  }
  snapshotMs_ = 0;
}

void SiegeRoom::message(ConnId id, const json::Value& msg) {
  auto seat = std::find_if(seats_.begin(), seats_.end(), [&](const Seat& s) { return s.conn == id; });
  if (!id || seat == seats_.end() || phase_ == "finished") return;
  seat->lastInput = Clock::now();
  auto str = [&](const char* key) {
    auto* value = msg.get(key);
    return value && value->string() ? *value->string() : std::string();
  };
  auto num = [&](const char* key, double fallback) {
    auto* value = msg.get(key);
    return value ? value->number().value_or(fallback) : fallback;
  };
  const auto type = str("type");
  if (type == "siegeProbe" && seat->modern) {
    json::Writer w;
    send_(id, w.beginObject().key("type").string("siegePong").key("stamp").number(num("stamp", 0)).endObject().str());
    return;
  }
  if (type == "ready" && phase_ == "loading" && !seat->ready) {
    seat->ready = true;
    const auto* flag = msg.get("tides");
    seat->drafts = flag && flag->boolean().value_or(false);
    if (humans_ == 1 && seat->drafts) {
      tides_.enabled = true;
      tides_.attacking = seat == seats_.begin();
      nextThink_ = 6000; // 给独自上手的玩家留出首轮布置时间。
    }
  }
  if (phase_ != "playing") return;
  if (tides_.wait) {
    if (type == "siegePick") pickTide(num("round", -1), str("key"));
    return;
  }
  if (type=="siegeArt" || type=="siegeDash") {
    if (guard_.on && seat->v5 && seat!=seats_.begin()) guardCommand(*seat,type=="siegeDash");
    return;
  }
  if (type == "siegePact") {
    if (pact_.on && seat->v4 && seat != seats_.begin())
      pactCommand(*seat,str("spell"),num("seq",-1));
    return;
  }
  const bool attacking = seat == seats_.begin();
  if (seat->modern && !attacking && seats_.size() == 3 && (type == "siegeCall" || type == "siegeGhost")) {
    const std::string kind = str("kind");
    auto& hero = units_[seat - seats_.begin() - 1];
    if (type == "siegeCall") {
      if (elapsed_ - seat->signalAt < 1400 || (kind != "meet" && kind != "help" && kind != "push" && kind != "back")) return;
      seat->signal = kind;
      seat->signalPos = kind == "push" ? altar() : kind == "back" ? kCore : hero.pos;
      seat->signalAt = elapsed_;
      seat->signalEnd = elapsed_ + 3800;
    } else {
      if (kind.empty()) { seat->ghostEnd = 0; return; }
      Point p{num("x", -5000), num("y", -5000)};
      if (!hero.hp || elapsed_ - seat->ghostAt < 120 ||
          std::find(kBuildings.begin(), kBuildings.end(), kind) == kBuildings.end() ||
          !siege::kBounds.contains(p, -40) || distance(p,kCore)>buildRadius() ||
          field_.blocked(p,25) || field_.inZone(p)) return;
      seat->ghost = kind;
      seat->ghostPos = p;
      seat->ghostAt = elapsed_;
      seat->ghostEnd = elapsed_ + 700;
    }
    return;
  }
  if (type == "siegeSkill") {
    if (!attacking) return error(id, "只有进攻者能施放怪物技能");
    return skill(id, str("id"));
  }
  if (type == "siegeBuilding" && attacking) return error(id, "只有守护者能操作建筑");
  if (!attacking) {
    // 守方英雄在队列最前，死亡也保留，顺序始终与锁定的席位一致。
    auto& hero = units_[seat - seats_.begin() - 1];
    if (type == "siegeMove") {
      if (hero.hp > 0) {
        hero.input = siege::Point{num("dx", 0), num("dy", 0)}.limited(1);
        hero.inputUntil = elapsed_ + 450;
      }
      return;
    }
    if (hero.hp <= 0 && (type == "siegePlace" || type == "siegeBuilding" || type == "siegeOrder"))
      return error(id, "复活后才能建造或发出指令");
    if (type == "siegeBuilding") return building(id, str("id"), str("action"));
  }
  if (type != "siegeOrder" && type != "siegePlace") return;
  // 负坐标也是有效地图位置，缺失的坐标不能再用 -1 占位。
  const auto* x = msg.get("x");
  const auto* y = msg.get("y");
  if (!x || !x->number() || !y || !y->number()) return error(id, "缺少有效的地图坐标");
  const Point p{*x->number(), *y->number()};
  if (type == "siegePlace") {
    seat->ghostEnd = 0;
    if (place(id, attacking, str("kind"), p)) ++seat->built;
  }
  else {
    if (msg.get("spell") && str("spell").empty()) return error(id, "无效的阵营指令");
    order(id, attacking, p, str("spell"));
  }
}

bool SiegeRoom::place(ConnId id, bool attacking, const std::string& kind, Point p) {
  auto reject = [&](const char* reason) {
    error(id, reason);
    return false;
  };
  if (attacking ? std::find(kMonsters.begin(), kMonsters.end(), kind) == kMonsters.end()
                : std::find(kBuildings.begin(), kBuildings.end(), kind) == kBuildings.end())
    return reject("无法使用这张卡牌");
  int& budget = attacking ? attackSource_ : defendSource_;
  const Point source = p;
  bool remote = false;
  if (attacking) {
    for (size_t i = 0; i < field_.gates.size(); ++i) {
      if (distance(source, field_.gates[i]) > kGateRadius) continue;
      remote = true;
      if (map_ == 1) p = field_.exits[i] + (source - field_.gates[i]);
      break;
    }
  }
  const int base = siegeValue(kind, "cost");
  const int cost = remote ? gateCost(base) : base;
  if (budget < cost) return reject("生命源不足");
  // 水门固定保留投放偏移，不把受阻的出口自动挪到空地，以便守方封锁。
  auto legal = [&](Point at) {
    const double d = distance(at, kCore);
    if (!siege::kBounds.contains(at, -40) || field_.blocked(at, 25))
      return reject("请避开障碍物与地图边缘");
    if (attacking && d < kBanRadius) return reject("只能在水晶禁区外召唤");
    if (!attacking && (d < 75 || d > buildRadius())) return reject("请在水晶周围的建筑区内建造");
    if (!attacking && field_.inZone(at)) return reject("不能在水域或熔岩上建造");
    for (const auto& t : trees_) if (distance(at, t.pos) < 40) return reject("请避开采集点");
    for (const auto& other : units_) if (other.hp && distance(at, other.pos) < 42) return reject("此处已有单位");
    return true;
  };
  if (!legal(source) || (remote && map_ == 1 && !legal(p))) return false;
  Unit u;
  u.side = attacking ? Side::Monster : Side::Building;
  if (id) {
    for (const auto& s : seats_) if (s.conn == id) u.owner = s.name;
  }
  int count = 0;
  for (const auto& other : units_) {
    if (!other.hp) continue;
    if (other.side == u.side) ++count;
  }
  if (count >= (attacking ? 40 : 12)) return reject(attacking ? "怪物数量已达 40" : "建筑数量已达 12");
  budget -= cost;
  acted(id);
  u.invested = cost;
  u.id = "u" + std::to_string(++serial_);
  u.kind = kind;
  u.pos = p;
  u.forged = remote && map_ == 2;
  u.hp = u.maxHp = u.effective("maxHp");
  if (kind == "bloom" || kind == "spring") u.recovery = 100 * u.stat("intervalMs");
  if (attacking && objective_.owner.empty() && distance(p, altar()) <= tactic("pointRadius"))
    u.stationed = objective_.round;
  effects_.push_back({"spawn", u.id, p, p, 36, cost});
  if (remote) effects_.push_back({"gate", u.id, source, p, kGateRadius, cost});
  if (id && attacking && tides_.attacking && seats_.size() == 2 && u.stationed < 0) {
    // 用实际入口而非水门点击处判断来向，纯纵向进攻不记成东西侧。
    brain_.deployed(elapsed_, p.x < kCore.x - 80 ? -1 : p.x > kCore.x + 80 ? 1 : 0);
  }
  units_.push_back(std::move(u));
  return true;
}

void SiegeRoom::building(ConnId id, const std::string& target, const std::string& action) {
  auto it = std::find_if(units_.begin(), units_.end(), [&](const Unit& u) {
    return u.id == target && u.side == Side::Building && u.hp > 0;
  });
  if (it == units_.end()) return error(id, "请选择仍在场的防守建筑");
  Unit& u = *it;
  if (!u.owner.empty() && (!id || std::none_of(seats_.begin(), seats_.end(),
      [&](const Seat& s) { return s.conn == id && s.name == u.owner; })))
    return error(id, "不能操作队友的建筑");
  const bool branch=guard_.on && (action=="pathA" || action=="pathB");
  if (action == "upgrade" || action == "armor" || branch) {
    if (u.upgraded) return error(id, "这座建筑已经强化过了");
    const int cost = u.upgradeCost();
    if (defendSource_ < cost) return error(id, "生命源不足");
    defendSource_ -= cost;
    acted(id);
    u.invested += cost;
    u.upgraded = true;
    u.armored = action == "armor";
    if (branch) u.path=action=="pathA"?1:2;
    const int nextMax = u.effective("maxHp");
    u.hp += nextMax - u.maxHp;
    u.maxHp = nextMax;
    effects_.push_back({"upgrade", u.id, u.pos, u.pos, 52, cost, u.armored});
  } else if (action == "sell") {
    // 以实际投入结算，避免实时调价后拆建套取生命源。
    const int refund = std::min(u.refund(), defendCap_ - defendSource_);
    defendSource_ += refund;
    acted(id);
    u.hp = 0;
    effects_.push_back({"sell", u.id, u.pos, u.pos, 36, refund});
  } else error(id, "未知的建筑操作");
}

void SiegeRoom::order(ConnId id, bool attacking, Point p, const std::string& choice) {
  auto& zone = attacking ? attackOrder_ : defendOrder_;
  int& funds = attacking ? attackSource_ : defendSource_;
  const std::string spell = choice.empty() ? (attacking ? "drum" : "ice") : choice;
  const bool original = spell == (attacking ? "drum" : "ice");
  if (!original && (attacking ? spell != "meteor" && spell != "veil" : spell != "ward" && spell != "heal"))
    return error(id, "本阵营无法使用该法术");
  const int cost = original ? tactic("orderCost") : siegeValue("spells", spell + "Cost");
  if (!siege::kBounds.contains(p, 0)) return error(id, "请在地图内释放阵营指令");
  if (zone.ready > elapsed_ || (zone.spell == "meteor" && zone.expires))
    return error(id, "阵营指令还在冷却中");
  if (spell == "meteor" && !endless() && !meteorInTime(elapsed_))
    return error(id, "陨星来不及落地，请换用战鼓或暗幕");
  if (funds < cost) return error(id, "生命源不足");
  const int duration = original ? tactic("orderMs") : (spell == "heal" ? 0 : siegeValue("spells", spell + "Ms"));
  // 即使编辑器设置的冷却短于预警时间，已经预告的陨星也必须先落地。
  const int cooldown = std::max(tactic("orderCooldownMs"), spell == "meteor" ? duration : 0);
  funds -= cost;
  acted(id);
  if (id) for (auto& s : seats_) if (s.conn == id) ++s.spells;
  const int adjusted = tides_.has("spell") && attacking == tides_.attacking ? cooldown * 3 / 4 : cooldown;
  zone = {p, elapsed_ + duration, elapsed_ + std::max(adjusted, spell == "meteor" ? duration : 0), spell, id != 0};
  effects_.push_back({"order", attacking ? "attack" : "defend", p, p, spellRadius(spell), cost});
  if (spell == "meteor" && tides_.attacking && seats_.size() == 2) brain_.meteor(elapsed_, duration);
  if (spell == "heal") impact(zone);
}

void SiegeRoom::impact(const Order& zone) {
  const bool meteor = zone.spell == "meteor";
  const int radius = spellRadius(zone.spell);
  const int amount = spellValue(meteor ? "meteorPower" : "healPower");
  effects_.push_back({meteor ? "meteor" : "restore", meteor ? "attack" : "defend",
                      zone.pos, zone.pos, radius, amount});
  // 只对落地这一刻仍在圈内的守卫和建筑结算，两种法术都不直接改变水晶生命。
  for (auto& u : units_) {
    if (!u.hp || u.side == Side::Monster || distance(u.pos, zone.pos) > radius) continue;
    const int before = u.hp;
    if (meteor) {
      damage(u, amount);
      if (zone.castByPlayer) seats_.front().hits += before - u.hp;
    } else u.hp = std::min(u.maxHp, u.hp + amount);
    if (before != u.hp) effects_.push_back({"life", u.id, u.pos, u.pos, 0, u.hp - before});
  }
}

bool SiegeRoom::covers(const Order& zone, std::string_view spell, Point p) const {
  return elapsed_ < zone.expires && zone.spell == spell && distance(p, zone.pos) <= spellRadius(zone.spell);
}

int SiegeRoom::wardDamage(Point p, int amount) const {
  if (!covers(defendOrder_, "ward", p)) return amount;
  return (amount * (100 - spellValue("wardPower")) + 50) / 100;
}

bool SiegeRoom::suppressed(const Unit& u) const {
  return u.side == Side::Building && (u.sealed>elapsed_ || covers(attackOrder_, "veil", u.pos));
}

siege::Point SiegeRoom::altar() const {
  return field_.points[objective_.round % field_.points.size()];
}

void SiegeRoom::occupy(int ms) {
  auto& point = objective_;
  if (!point.owner.empty()) return;
  const Point pos = altar();
  const int radius = tactic("pointRadius"), required = tactic("captureMs");
  bool attack = false, defend = false;
  for (const auto& u : units_) {
    if (!u.hp || u.side == Side::Building || distance(u.pos, pos) > radius) continue;
    if (u.side == Side::Monster) attack = true;
    else defend = true;
  }
  point.contested = attack && defend;
  if (point.contested) return;
  if (!attack && !defend) {
    point.progress -= std::clamp(point.progress, -ms, ms);
    return;
  }
  // 负数表示进攻者、正数表示守护者。换方独占时重新读条，人数不加速。
  const int sign = attack ? -1 : 1;
  point.progress = sign * std::min(required, std::max(0, sign * point.progress) + ms);
  if (std::abs(point.progress) < required) return;
  point.owner = attack ? "attack" : "defend";
  point.boostUntil = std::min(elapsed_ + tactic("boostMs"), point.start + tactic("cycleMs"));
  int& funds = attack ? attackSource_ : defendSource_;
  const int gain = std::min(tactic("reward"), (attack ? attackCap_ : defendCap_) - funds);
  funds += gain;
  effects_.push_back({"capture", point.owner, pos, pos, radius, gain});
}

SiegeRoom::Ferry* SiegeRoom::activeFerry() {
  for (auto& f : ferries_) if (f.visible(elapsed_)) return &f;
  return nullptr;
}

void SiegeRoom::cross(int ms) {
  auto* boat = activeFerry();
  if (!boat || !boat->moving(elapsed_)) return;
  auto& f = *boat;
  const int end = f.start + Ferry::travel;
  // 帧跨越起止点时只累计航行区间。两方都在或都不在，灯火保持原来的倾向。
  const int dt = std::min(elapsed_, end) - std::max(elapsed_ - ms, f.start);
  const auto p = f.at(elapsed_);
  bool attack = false, defend = false;
  for (const auto& u : units_) {
    if (!u.hp || u.side == Side::Building || distance(u.pos, p) > Ferry::radius) continue;
    if (u.side == Side::Monster) attack = true;
    else defend = true;
  }
  f.contested = attack && defend;
  if (attack != defend)
    f.charge = std::clamp(f.charge + (attack ? dt : -dt), -Ferry::limit, Ferry::limit);
  if (elapsed_ < end) return;
  f.settled = true;
  if (f.charge >= Ferry::threshold) {
    const int before = hp_;
    hitCore(std::max(1, (maxHp_ * 6 + 50) / 100), "ferry", p);
    f.amount = before - hp_;
  } else if (f.charge <= -Ferry::threshold) {
    f.amount = std::min(eco("harvest"), defendCap_ - defendSource_);
    defendSource_ += f.amount;
  }
}

int SiegeRoom::orderBonus(Point pos) const {
  return (covers(attackOrder_, "drum", pos) ? tactic("hastePct") : 0) -
         (covers(defendOrder_, "ice", pos) ? tactic("chillPct") : 0);
}

int SiegeRoom::attackRate(const Unit& u) const {
  const bool monster = u.side == Side::Monster;
  int rate = 100 + (monster ? orderBonus(u.pos) : 0);
  if (objective_.boostUntil > elapsed_ && u.kind != "spring" && u.kind != "bloom" &&
      (objective_.owner == "attack") == monster) rate += tactic("boostPct");
  if (u.hasteEnd>elapsed_) rate+=35;
  if (monster && pact_.on) {
    if (u.stage>=3) rate+=40;
    if (eventIs("moon")) rate+=25;
    if (pact_.freezeUntil>elapsed_) return 1;
  }
  if (allied(u)) {
    if (tides_.has("fury")) rate+=std::min(60, 60*(maxHp_-hp_)/maxHp_);
    if (tides_.has("haste")) rate += 20;
    if (tides_.attacking && elapsed_ < tides_.surgeEnd) rate += 30;
  }
  return rate;
}

double SiegeRoom::moveSpeed(const Unit& u) const {
  if (u.side == Side::Building || !u.hp) return 0;
  const double stride = allied(u) && tides_.has("stride") ? 1.2 : 1.;
  if (u.side == Side::Hero) return gameConfig().playerSpeed * roleConfig(u.role).speed * terrainSpeed(u) * stride;
  double speed = u.stat("speed") * terrainSpeed(u) * (100 + orderBonus(u.pos)) / 100.;
  if (u.slowUntil > elapsed_) speed *= (100 - siegeValue("frost", "slowPct")) / 100.;
  if (pact_.on) {
    if (pact_.freezeUntil>elapsed_ || u.frozenEnd>elapsed_) return 0;
    if (pact_.hopeUntil>elapsed_) speed*=.4;
    if (eventIs("snow")) speed*=.6;
    if (finalRush()) speed*=1.15;
    if (eventIs("moon") || u.stage>=3) speed*=1.25;
    if (u.mutation=="swift") speed*=1.35;
  }
  return speed * stride;
}

double SiegeRoom::terrainSpeed(const Unit& u) const {
  return map_ == 1 && !flying(u.kind) && field_.inZone(u.pos) ? (100 - tactic("waterSlowPct")) / 100. : 1.;
}

int SiegeRoom::lavaMs() const {
  if (map_ != 2) return 0;
  const int period = std::max(2, tactic("lavaPeriodMs"));
  const int active = std::clamp(tactic("lavaActiveMs"), 1, period - 1);
  const int left = period - elapsed_ % period;
  return left > active ? left - active : -left;
}

void SiegeRoom::applyTerrainAndHaste(int ms) {
  const bool erupting = lavaMs() < 0;
  if (!erupting) nextBurn_ = 0;
  const bool burn = erupting && elapsed_ >= nextBurn_;
  if (burn) nextBurn_ = elapsed_ + tactic("lavaTickMs");
  for (auto& u : units_) {
    if (!u.hp) continue;
    if (burn && u.side != Side::Building && !flying(u.kind) && field_.inZone(u.pos)) {
      const int before = u.hp;
      damage(u, tactic("lavaDamage"));
      effects_.push_back({"lava", u.id, u.pos, u.pos, 24, before - u.hp});
    }
    if (!u.recovery || suppressed(u)) continue;
    u.recovery = std::max(0, u.recovery - ms * attackRate(u));
  }
}

void SiegeRoom::skill(ConnId id, const std::string& target) {
  auto it = std::find_if(units_.begin(), units_.end(), [&](const Unit& u) {
    return u.side == Side::Monster && u.id == target && u.hp > 0;
  });
  if (it == units_.end()) return error(id, "请选择存活的怪物");
  Unit& u = *it;
  const int cost = u.stat("skillCost");
  if (cost <= 0) return error(id, "这只怪物没有主动技能");
  if (elapsed_ < u.nextSkill) return error(id, "技能还在冷却中");
  if (attackSource_ < cost) return error(id, "生命源不足");
  attackSource_ -= cost;
  acted(id);
  if (id) for (auto& s : seats_) if (s.conn == id) ++s.skills;
  u.nextSkill = elapsed_ + u.stat("skillCooldownMs");
  const int radius = u.stat("skillRadius"), power = u.stat("skillPower");
  effects_.push_back({"skill", u.id, u.pos, u.pos, radius, power});
  if (u.kind == "brute") {
    u.shieldUntil = elapsed_ + u.stat("skillDurationMs");
    return;
  }
  for (auto& victim : units_) {
    if (!victim.hp || distance(u.pos, victim.pos) > radius) continue;
    if (u.kind == "wisp") {
      if (victim.side == Side::Monster) heal(u, victim, power);
    } else if (victim.side != Side::Monster) {
      const int before = victim.hp;
      damage(victim, power);
      if (id) seats_.front().hits += before - victim.hp;
    }
  }
  if (u.kind != "wisp" && distance(u.pos, kCore) <= radius) {
    const int before = hp_;
    hitCore(power, u.kind, u.pos, true);
    if (id) seats_.front().hits += before - hp_;
    if (!hp_) finish("attack", "水晶已被击碎");
  }
}

int SiegeRoom::attackBudget(int amount) const {
  return seats_.size() == 3 ? (amount * eco("dualPercent") + 50) / 100 : amount;
}

int SiegeRoom::income(int at) const {
  const int base = attackBudget(eco("income") + (at / eco("growthMs")) * eco("incomeGrowth"));
  // 单守潮印局补足教学期间的采集空档；标准局、多人局、双守人机局不变。
  return assisted() ? (base * 60 + 50) / 100 : base;
}

void SiegeRoom::updateCaps() {
  const int attack = attackBudget(eco("attackStart"));
  // 双守能同时采集且有第二名英雄的输出，只给共享的开局储备增加 25%。
  const int defend = seats_.size() == 3 ? (eco("defendStart") * 125 + 50) / 100 : eco("defendStart");
  // 可以攒一波组合牌，但不能整局囤积后瞬间倾泻；高价卡调参后依然能买。
  attackCap_ = std::max({attack, tactic("orderCost"), spellValue("meteorCost"), spellValue("veilCost")});
  defendCap_ = std::max({defend, tactic("orderCost"), spellValue("wardCost"), spellValue("healCost")});
  for (auto kind : kMonsters)
    attackCap_ = std::max({attackCap_, siegeValue(std::string(kind), "cost"), siegeValue(std::string(kind), "skillCost")});
  for (auto kind : kBuildings) defendCap_ = std::max(defendCap_, siegeValue(std::string(kind), "cost"));
  attackCap_ *= 2;
  defendCap_ *= 2;
  if (tides_.has("supply")) (tides_.attacking ? attackCap_ : defendCap_) += 40;
  attackSource_ = phase_ == "playing" ? std::min(attackSource_, attackCap_) : attack;
  defendSource_ = phase_ == "playing" ? std::min(defendSource_, defendCap_) : defend;
}

void SiegeRoom::refreshBalance() {
  if (phase_ == "finished") return;
  auto resize = [](int& hp, int& maxHp, int next) {
    if (hp) hp = std::clamp(static_cast<int>(std::round(double(hp) * next / maxHp)), 1, next);
    maxHp = next;
  };
  resize(hp_, maxHp_, core("maxHp"));
  for (auto& u : units_) resize(u.hp, u.maxHp, u.side == Side::Hero ? heroHp(u.role) : u.effective("maxHp"));
  updateCaps();
  keyframe_ = -1;
  for (const auto& s : seats_) if (s.conn) init(s);
  publish();
}


void SiegeRoom::tick(double dt, Clock::time_point now) {
  if (phase_ == "finished") return;
  if (phase_ == "playing") {
    for (const auto& s : seats_) if (!s.bot && !s.conn && s.proxy() && s.reserved <= now) {
      accounts().track(accounts().find(s.name), Milestone::SiegeDrop);
      return finish(&s == &seats_.front() ? "defend" : "attack", s.name + " 超过 30 秒未归队", true);
    }
  }
  const int ms = std::clamp(static_cast<int>(std::round(dt * 1000)), 1, 250);
  if (phase_ == "loading") {
    if (std::all_of(seats_.begin(), seats_.end(), [](const Seat& s) { return s.ready; })) {
      phase_ = "countdown";
      deadline_ = now + 3s;
      snapshotMs_ = 0;
    } else if (now >= deadline_) return finish("", "等待玩家超时，本局取消");
  }
  if (phase_ == "countdown" && now >= deadline_) {
    phase_ = "playing";
    beginPact();
    if (survival_ && humans_ == 2 && fullTeamV3() &&
        std::all_of(seats_.begin(), seats_.end(), [](const Seat& s){ return s.bot || s.drafts; }))
      tides_.enabled = true;
    for (auto& seat : seats_) if (!seat.bot) {
      auto* a = accounts().find(seat.name);
      if (a && !a->journey.totals[static_cast<size_t>(Milestone::SiegeStart)]) {
        seat.firstDay = journeyDate();
        accounts().track(a, Milestone::SiegeFirst);
      }
      accounts().track(a, Milestone::SiegeStart);
    }
    // 锁定两次航程，避免主机临场调时重复发放。短局没有足够时间展示两次完整航程。
    const int duration = core("durationMs");
    if (duration >= 42000) {
      ferries_[0].start = duration / 4;
      ferries_[1].start = duration * 2 / 3;
      ferries_[0].direction = map_ == 1 ? -1 : 1;
      ferries_[1].direction = -ferries_[0].direction;
    }
    snapshotMs_ = 0;
  } else if (phase_ == "playing" && tides_.wait) {
    if (tides_.wait <= ms) pickTide(tides_.round, tides_.offers.front());
    else tides_.wait -= ms;
  } else if (phase_ == "playing") {
    elapsed_ += ms;
    step(ms);
    if (phase_ == "finished") return;
    if (!hp_) return finish("attack", "水晶已被击碎");
    if (!endless() && elapsed_ >= core("durationMs")) return finish("defend", "时间到，水晶守护成功");
    offerTides();
    if (tides_.wait) {
      for (auto& u : units_) if (u.side == Side::Hero) u.inputUntil = 0;
      snapshotMs_ = 0;
    }
  }
  remaining_ = phase_ == "playing" ? (endless() ? 60000 : core("durationMs") - elapsed_) :
      static_cast<int>(std::chrono::ceil<std::chrono::milliseconds>(deadline_ - now).count());
  snapshotMs_ -= ms;
  if (snapshotMs_ <= 0) {
    publish();
    snapshotMs_ = 100;
  }
}

int SiegeRoom::regenAt() const {
  // 第一次回复只等脱战时间，之后才用回复间隔，允许设置很短的脱战时间。
  return lastRegen_ < lastHit_ ? lastHit_ + core("regenDelayMs") : lastRegen_ + core("regenIntervalMs");
}

void SiegeRoom::hitCore(int amount, std::string_view kind, Point origin, bool skill) {
  if (amount <= 0 || hp_ <= 0) return;
  // 挡下的生命以本次本来能扣掉的数值为限。完全抵挡也给反馈，但不触发破防或重置脱战。
  const int potential = std::min(hp_, amount);
  amount = wardDamage(kCore, amount);
  if (amount > 0 && !tides_.attacking && elapsed_ < tides_.surgeEnd)
    amount = std::max(1, (amount * 60 + 50) / 100);
  if (pact_.on && amount>0) {
    if (pact_.hopeUntil>elapsed_) amount=0;
    else if (!pact_.lastStand && (hp_-amount)*10<=maxHp_) {
      pact_.lastStand=true;
      pact_.hopeUntil=elapsed_+4000;
      pact_.charge=100;
      defendOrder_.ready=0;
      amount=std::min(amount,hp_-1);
      effects_.push_back({"hope","core",kCore,kCore,195,0});
    }
  }
  amount = std::min(hp_, amount);
  recent_ = {std::string(kind), skill, amount};
  ++strikeSeq_;
  recentAt_ = elapsed_;
  recentPrevented_ = potential - amount;
  prevented_ += recentPrevented_;
  const auto offset = origin - kCore;
  recentSide_ = offset.length() < 1 ? "" : std::abs(offset.x) >= std::abs(offset.y) ?
      (offset.x > 0 ? "east" : "west") : (offset.y > 0 ? "south" : "north");
  if (!amount) return;
  auto source = std::find_if(sources_.begin(), sources_.end(), [&](const CoreDamage& d) {
    return d.kind == kind && d.skill == skill;
  });
  if (source == sources_.end()) sources_.push_back(recent_);
  else source->amount += amount;
  hp_ -= amount;
  if (firstHit_ < 0) firstHit_ = elapsed_;
  if (amount > peakHit_) { peakHit_ = amount; peakAt_ = elapsed_; }
  coreLoss_ += amount;
  if (criticalAt_ < 0 && hp_ * 10 <= maxHp_ * 3) {
    criticalAt_ = elapsed_;
    if (tides_.enabled && hp_ > 0) tides_.surgeEnd = elapsed_ + 6000;
  }
  lastHit_ = elapsed_;
  lastRegen_ = -1;
}

void SiegeRoom::damage(Unit& u, int amount) {
  if (!u.hp) return;
  if (u.dodgeEnd>elapsed_) return;
  if (u.wardEnd>elapsed_ && amount>0) amount=std::max(1,(amount*60+50)/100);
  if (amount>0 && u.mutation=="shell") amount=std::max(1,amount*3/4);
  if (u.side != Side::Monster) amount = wardDamage(u.pos, amount);
  if (allied(u) && tides_.has("shell")) amount = (amount * 80 + 50) / 100;
  if (u.shieldUntil > elapsed_) amount = (amount * (100 - u.stat("skillPower")) + 50) / 100;
  u.hp = std::max(0, u.hp - amount);
  if (!u.hp) {
    effects_.push_back({"death", u.id, u.pos, u.pos, 28, 0});
    if (u.side == Side::Hero) {
      if (guard_.on) guard_.starter=0;
      u.respawnAt = elapsed_ + eco("respawnMs");
      u.input = {};
    }
  }
}

void SiegeRoom::heal(const Unit& source, Unit& target, int amount) {
  if (!target.hp || target.hp == target.maxHp) return;
  amount = std::min(amount, target.maxHp - target.hp);
  target.hp += amount;
  effects_.push_back({"heal", source.id, source.pos, target.pos, 0, amount});
}

void SiegeRoom::step(int ms) {
  if (elapsed_ - objective_.start >= tactic("cycleMs")) {
    const int next = objective_.round + 1;
    objective_ = {};
    objective_.round = next;
    objective_.start = elapsed_;
  }
  if (elapsed_ >= paidAt_ + eco("incomeMs")) {
    if (tides_.has("interest"))
      defendSource_=std::min(defendCap_,defendSource_+std::min(6,defendSource_/20));
    attackSource_ = std::min(attackCap_, attackSource_ + income(elapsed_));
    if (assisted()) defendSource_ = std::min(defendCap_, defendSource_ + 5);
    paidAt_ = elapsed_;
  }
  if (beacons_.on) beaconStep(ms);
  if (variant_ >= 3) scenarioStep();
  if (pact_.on) pactStep();
  if (elapsed_ >= nextThink_) {
    nextThink_ = elapsed_ + 250;
    think();
    if (!hp_) return;  // 人机施法也可能在这一帧立即结束比赛。
  }
  // 英雄在 units_ 开头，顺序与 seats_ 的防守位一致，死亡也不会移除。
  for (size_t i = 1; i < seats_.size(); ++i) {
    auto& u = units_[i - 1];
    if (!u.hp && elapsed_ >= u.respawnAt) {
      u.hp = u.maxHp;
      u.rescueMs = 0;
      u.pos = u.home;
      effects_.push_back({"spawn", u.id, u.pos, u.pos, 40, 0});
    }
    if (u.hp && u.inputUntil > elapsed_) {
      const auto before = u.pos;
      u.pos = field_.slide(u.pos, u.input * (moveSpeed(u) * ms / 1000));
      if (seats_[i].conn) seats_[i].participation.walked += distance(before, u.pos);
    }
  }
  if (attackOrder_.spell == "meteor" && attackOrder_.expires && attackOrder_.expires <= elapsed_) {
    impact(attackOrder_);
    attackOrder_.expires = 0;
  }
  if (seats_.size() == 3 && fullTeamV3()) rescue(ms);
  applyTerrainAndHaste(ms);
  harvest(ms);
  // 所有生成和英雄移动已完成，直到帧尾清理前，单位下标不变。
  grid_.reset(units_.size());
  if (grid_.active()) for (size_t i=0;i<units_.size();++i) grid_.add(i,units_[i].pos);
  for (auto& u : units_) {
    if (u.hp && u.side != Side::Monster && !u.recovery && !suppressed(u)) defend(u);
  }
  for (auto& u : units_) {
    if (u.hp && u.side == Side::Monster && elapsed_>=pact_.freezeUntil && elapsed_>=u.frozenEnd) invade(u, ms / 1000.);
    if (!hp_) break;
  }
  if (pact_.on) resolveDeaths();
  // 攻击和技能都可能波及多个目标，保留死亡项到帧尾，避免遍历时引用失效。
  std::erase_if(units_, [](const Unit& u) { return !u.hp && u.side != Side::Hero; });
  if (hp_) occupy(ms);
  if (hp_) cross(ms);
  if (core("regenEnabled") && hp_ > 0 && hp_ < maxHp_ && elapsed_ >= regenAt()) {
    const int amount = std::min(core("regenAmount"), maxHp_ - hp_);
    hp_ += amount;
    restored_ += amount;
    lastRegen_ = elapsed_;
    effects_.push_back({"heal", "core", kCore, kCore, 48, amount});
  }
}

void SiegeRoom::harvest(int ms) {
  for (auto& t : trees_) {
    if (elapsed_ < t.readyAt) continue;
    Unit* nearest = nullptr;
    double best = 70;
    for (auto& u : units_) {
      if (!u.hp || u.side != Side::Hero) continue;
      const double d = distance(u.pos, t.pos);
      if (d <= best && field_.clear(u.pos, t.pos)) {
        nearest = &u;
        best = d;
      }
    }
    // 两人同时接近同一棵树也只获得一份。仓库已满时保留树木。
    if (!nearest || defendSource_ >= defendCap_) {
      t.harvestedMs = 0;
      continue;
    }
    t.harvestedMs += ms;
    if (t.harvestedMs < eco("harvestMs")) continue;
    const bool bonus = eventEnd_ > elapsed_ && &t == &trees_[eventTree_];
    const int amount = std::min((t.multiplier + int(bonus)) * eco("harvest"), defendCap_ - defendSource_);
    if (bonus) eventEnd_ = 0;
    defendSource_ += amount;
    if (pact_.on) pact_.add(5);
    t.harvestedMs = 0;
    t.readyAt = elapsed_ + eco("regrowMs");
    for (auto& s : seats_) if (s.conn && s.name == nearest->name) s.harvested += amount;
    effects_.push_back({"harvest", nearest->id, t.pos, nearest->pos, 0, amount});
  }
}

void SiegeRoom::defend(Unit& u) {
  if (u.kind == "wall") { pulseWall(u); return; }
  if (u.kind == "bloom") {
    if (u.path==2) pact_.add(4);
    const int amount = std::min(u.effective("power"), defendCap_ - defendSource_);
    defendSource_ += amount;
    if (amount > 0) effects_.push_back({"income", u.id, u.pos, u.pos, 0, amount});
    u.recovery = 100 * u.stat("intervalMs");
    return;
  }
  if (u.kind == "spring") {
    const int range = u.path?200:u.stat("range"), amount = u.effective("power");
    for (auto& ally : units_) {
      if (ally.side==Side::Monster || distance(ally.pos,u.pos)>range) continue;
      if (u.path==2 && ally.side==Side::Hero && !ally.hp)
        ally.respawnAt=std::max(elapsed_,ally.respawnAt-1200);
      if (&ally!=&u || u.path==1) heal(u,ally,amount);
    }
    u.recovery = 100 * u.stat("intervalMs");
    return;
  }
  const auto& role = roleConfig(u.role);
  const bool hero = u.side == Side::Hero;
  const double range = hero ? (role.ranged ? kRangedReach : role.range + 40) : u.stat("range");
  Unit* target = nullptr;
  double best = range;
  grid_.nearby(u.pos,range,[&](size_t i) {
    auto& enemy=units_[i];
    if (!enemy.hp || enemy.side != Side::Monster) return;
    const double d = distance(enemy.pos, u.pos);
    if (d <= best && field_.clear(u.pos, enemy.pos)) {
      best = d;
      target = &enemy;
    }
  });
  if (!target) return;
  const int power = attackPower(u);
  const int radius = hero ? static_cast<int>(role.blastRadius) : u.kind=="flare" && u.path==2 ? 108 : u.stat("radius");
  u.recovery = 100 * (hero ? role.cooldownMs : u.stat("intervalMs"));
  const int before = target->hp;
  strike(u, *target, power);
  effects_.push_back({"attack", u.id, u.pos, target->pos, radius, before - target->hp});
  if (u.kind=="bolt" && u.path) splitShot(u,*target,power);
  if (u.kind=="frost") {
    target->slowUntil=elapsed_+u.stat("slowMs");
    if (u.path==1) target->frozenEnd=std::max(target->frozenEnd,elapsed_+(target->boss?300:700));
    if (u.path==2) for (auto& v:units_) {
      if (v.hp && v.side==Side::Monster && distance(v.pos,target->pos)<=120)
        v.slowUntil=std::max(v.slowUntil,target->slowUntil);
    }
  }
  if (radius) {
    for (auto& enemy : units_) {
      if (&enemy != target && enemy.side == Side::Monster && distance(enemy.pos, target->pos) <= radius) {
        strike(u, enemy, power);
      }
    }
  }
}

void SiegeRoom::invade(Unit& u, double dt) {
  const bool buildingsOnly = u.stat("buildingsOnly");
  // 直接落在开启中的圣坛才会驻守。途经圣坛的部队仍然直奔水晶。
  const bool stationed = u.stationed == objective_.round && objective_.owner.empty() &&
                         distance(u.pos, altar()) <= tactic("pointRadius");
  const int range = u.stat("range");
  Unit* target = nullptr;
  double best = u.stat("sight");
  grid_.nearby(u.pos,best,[&](size_t i) {
    auto& enemy=units_[i];
    if (!enemy.hp || enemy.side == Side::Monster || (buildingsOnly && enemy.side == Side::Hero)) return;
    const double d = distance(enemy.pos, u.pos);
    // 走过去需留身体宽度，已经在射程内只判定能否看见。
    if (d <= best && field_.clear(u.pos, enemy.pos, d <= range ? 0 : siege::kBody)) {
      best = d;
      target = &enemy;
    }
  });
  const Point aim = target ? target->pos : kCore;
  const double d = distance(u.pos, aim);
  if (d <= range + (target ? 0 : 36) && field_.clear(u.pos, aim)) {
    if (u.recovery) return;
    const int power = u.effective("power");
    u.recovery = 100 * u.stat("intervalMs");
    const int before = target ? target->hp : hp_;
    if (target) damage(*target, power);
    else hitCore(power, u.kind, u.pos);
    const int dealt = before - (target ? target->hp : hp_);
    if (target && target->kind=="wall" && target->path==1 && dealt>0) {
      const int old=u.hp;
      damage(u,std::max(4,dealt/2));
      recordDamage(*target,old-u.hp);
      effects_.push_back({"arc",u.id,target->pos,u.pos,15,old-u.hp});
    }
    recordDamage(u, dealt);
    effects_.push_back({"attack", u.id, u.pos, aim, 0, dealt});
    return;
  }
  if (stationed && !target) return;
  const Point waypoint = target ? aim : field_.towardCore(u.pos);
  const double speed = moveSpeed(u);
  Point delta = (waypoint - u.pos).limited(speed * dt);
  // 避免同一路线的怪物完全重叠，保留单独点选施法的空间。
  Point separate;
  grid_.nearby(u.pos,36,[&](size_t i) {
    const auto& other=units_[i];
    if (&other == &u || other.side != Side::Monster || !other.hp) return;
    const Point away = u.pos - other.pos;
    if (std::abs(away.x)>=36 || std::abs(away.y)>=36) return;
    const double gap = away.length();
    if (gap < 36 && gap > 0) separate = separate + away * ((36 - gap) / gap);
  });
  delta = (delta + separate.limited(speed * dt * .65)).limited(speed * dt);
  if (stationed) {
    const Point within = altar() + (u.pos + delta - altar()).limited(tactic("pointRadius") - 1.);
    delta = (within - u.pos).limited(speed * dt);
  }
  const Point next = field_.slide(u.pos, delta);
  if (!stationed || distance(next, altar()) <= tactic("pointRadius")) {
    grid_.move(&u-units_.data(),u.pos,next);
    u.pos=next;
  }
}


// 人机只做决策。布置、施法仍走真人校验，移动方向仍由 step 做速度限制和碰撞。
void SiegeRoom::think() {
  if (seats_.front().proxy() && !survival_) {
    if (assisted()) brain_.watchGuard(elapsed_, !units_.front().hp || distance(units_.front().pos, kCore) > 275);
    attackBot();
    if (hp_) botOrder(true);
  }
  if (!hp_) return;
  bool canBuild = false;
  for (size_t i = 1; i < seats_.size(); ++i) {
    if (!seats_[i].proxy()) continue;
    if (!units_[i - 1].hp) {
      if (seats_.size() == 3 && !seats_[3 - i].bot) partner_.update(elapsed_, {});
      seats_[i].tree = -1;
      continue;
    }
    moveBot(i);
    canBuild = true;
  }
  // 两个守卫共用一个建造计划，避免同帧重复建塔。
  if (canBuild && std::all_of(seats_.begin() + 1, seats_.end(), [](const Seat& s) { return s.bot; }))
    botOrder(false);  // 有真人队友就把阵营法术留给真人。
  if (canBuild && elapsed_ >= nextBuild_) buildBot();
}

void SiegeRoom::botOrder(bool attacking) {
  if (elapsed_ < (attacking ? attackOrder_ : defendOrder_).ready) return;
  const int funds = attacking ? attackSource_ : defendSource_;
  if (!attacking && attackOrder_.spell == "meteor" && elapsed_ < brain_.noticeMeteor) return;
  if (!attacking && attackOrder_.spell == "meteor" && elapsed_ < attackOrder_.expires &&
      attackOrder_.expires < elapsed_ + spellValue("wardMs") && funds >= spellValue("wardCost")) {
    for (const auto& ally : units_) {
      if (ally.hp && ally.side != Side::Monster && distance(ally.pos, attackOrder_.pos) <= spellValue("meteorRadius"))
        return order(0, false, attackOrder_.pos, "ward");
    }
  }
  // 敌方已有足够费用砸陨星时先留守护，避免为小伤提前耗掉整队冷却。
  if (!attacking && attackOrder_.ready <= elapsed_ && attackSource_ >= spellValue("meteorCost") &&
      meteorInTime(elapsed_) && funds >= spellValue("wardCost")) return;
  // 守方找可同时治疗的队友和建筑。攻方观察聚集的建筑，压塔时优先封塔。
  if (attacking && wave_ > 0) {
    const bool meteor = funds >= spellValue("meteorCost") && meteorInTime(elapsed_);
    const bool veil = funds >= spellValue("veilCost");
    for (const auto& tower : units_) {
      if (!tower.hp || tower.side != Side::Building) continue;
      int exposed = 0, silenced = 0;
      bool pushing = false;
      for (const auto& u : units_) {
        if (!u.hp) continue;
        const double d = distance(tower.pos, u.pos);
        if (u.side == Side::Monster) { pushing |= d < 220; continue; }
        if (d <= spellValue("meteorRadius") && !covers(defendOrder_, "ward", u.pos)) ++exposed;
        if (u.side == Side::Building && u.kind != "wall" && d <= spellValue("veilRadius")) ++silenced;
      }
      if (veil && pushing && silenced >= 2 && (!meteor || (wave_ + plan_) % 2))
        return order(0, true, tower.pos, "veil");
      if (meteor && exposed >= 2) return order(0, true, tower.pos, "meteor");
    }
  } else if (!attacking && funds >= spellValue("healCost")) {
    int bestHeal = spellValue("healPower") * 3 / 4;
    Point target;
    for (const auto& ally : units_) {
      if (!ally.hp || ally.side == Side::Monster || ally.hp == ally.maxHp) continue;
      int gain = 0;
      for (const auto& u : units_) {
        if (u.hp && u.side != Side::Monster && distance(ally.pos, u.pos) <= spellValue("healRadius"))
          gain += std::min(u.maxHp - u.hp, spellValue("healPower"));
      }
      if (gain > bestHeal) { bestHeal = gain; target = ally.pos; }
    }
    if (bestHeal > spellValue("healPower") * 3 / 4) return order(0, false, target, "heal");
  }
  if (funds < tactic("orderCost")) return;
  const auto& counter = attacking ? defendOrder_ : attackOrder_;
  const double radius = tactic("orderRadius");
  int best = 1;
  Point center;
  for (const auto& u : units_) {
    if (!u.hp || u.side != Side::Monster) continue;
    const bool duel = objective_.contested && distance(u.pos, altar()) <= tactic("pointRadius");
    if (!duel && distance(u.pos, kCore) > 265) continue;
    // 预判怪群下一步，优先覆盖正在生效的敌方战鼓或冰封。
    const auto p = duel ? altar() : u.pos + (kCore - u.pos).limited(radius * .4);
    int score = (duel && u.kind != "imp") || distance(u.pos, kCore) < 135 ? 1 : 0;
    if (covers(counter, attacking ? "ice" : "drum", u.pos)) score += 2;
    for (const auto& ally : units_)
      if (ally.hp && ally.side == Side::Monster && distance(ally.pos, p) <= radius) ++score;
    if (score > best) { best = score; center = p; }
  }
  if (best > 1) order(0, attacking, center);
}

void SiegeRoom::attackBot() {
  int towers = 0, reserve = 0;
  bool stationed = false;
  for (const auto& u : units_) {
    if (!u.hp) continue;
    if (u.side == Side::Building) ++towers;
    if (u.stationed == objective_.round) stationed = true;
    if (u.side != Side::Monster || u.nextSkill > elapsed_) continue;
    const int cost = u.stat("skillCost");
    if (!cost || u.shieldUntil > elapsed_) continue;
    const int radius = u.stat("skillRadius");
    // 撼地兽挨打才开盾，月灵等到队友受伤，范围法术优先覆盖水晶或多名目标。
    bool cast = u.kind == "brute" ? (u.hp < u.maxHp || distance(u.pos, kCore) <= 250)
                                  : u.kind != "wisp" && distance(u.pos, kCore) <= radius;
    int hits = 0, missing = 0;
    for (const auto& target : units_) {
      if (!target.hp || distance(u.pos, target.pos) > radius) continue;
      if (target.side == Side::Monster) missing += target.maxHp - target.hp;
      else ++hits;
    }
    if (u.kind == "wisp") cast = missing >= u.stat("skillPower") / 2 + 1;
    if (u.kind == "witch" || u.kind == "drake") cast |= hits >= 2 || (hits && u.hp < u.maxHp);
    if (cast && attackSource_ >= cost) return skill(0, u.id);
    if (cost <= attackCap_ / 2) reserve = std::max(reserve, cost);
  }
  if (elapsed_ < nextDrop_) return;
  // 每轮最多派一支专门的护灯队。沿航线提前投放，照常支付费用和校验禁区。
  if (auto* f = activeFerry(); f && f->moving(elapsed_) && !f->sentEscort) {
    const auto p = f->at(elapsed_);
    if (distance(p, kCore) >= kBanRadius) {
      for (const char* kind : {"imp", "wolf"}) {
        if (attackSource_ < siegeValue(kind, "cost")) continue;
        for (int dy : {0, -54, 54}) {
          if (!place(0, true, kind, {p.x, p.y + dy})) continue;
          f->sentEscort = true;
          nextDrop_ = elapsed_ + 750;
          return;
        }
      }
    }
  }
  const bool finalPush = remaining_ < 8000;
  // 六秒后释放技能预留。战术蓄力也有单独上限，不因编辑器提高价格停摆。
  const bool save = !finalPush && elapsed_ - nextDrop_ < 6000;
  const int funds = attackSource_ - (save ? reserve : 0);
  // 派一只怪驻守，后续部队仍压向水晶，迫使对手在回防和争夺间选择。
  if (!brain_.flanking(elapsed_) && !stationed && elapsed_ >= nextAltarDrop_ && objective_.owner.empty() && remaining_ > tactic("captureMs") + 3000 &&
      elapsed_ + tactic("captureMs") < objective_.start + tactic("cycleMs")) {
    for (auto id : {"witch", "imp", "moth", "wolf"}) {
      if (std::string_view(id) == "witch" && objective_.progress <= 0) continue;
      if (siegeValue(id, "cost") > funds) continue;
      for (int i = 0; i < 9; ++i) {
        const auto p = altar() + (ring(i * std::numbers::pi / 4, i ? tactic("pointRadius") * .8 : 0) - kCore);
        if (!place(0, true, id, p)) continue;
        nextAltarDrop_ = elapsed_ + 7000;
        nextDrop_ = elapsed_ + 750;
        return;
      }
    }
  }
  const int combo = siegeValue("ram", "cost") + siegeValue("wolf", "cost");
  const bool solo = assisted();
  using Play = siege::Brain::Play;
  const int feintCost = siegeValue("imp", "cost") + siegeValue("ram", "cost");
  const auto play = solo && wave_ && !followUps_ ?
      brain_.choose(elapsed_, remaining_, coreLoss_, hp_ * 4 <= maxHp_, attackCap_ >= feintCost) : Play::Press;
  const bool flank = solo && brain_.flanking(elapsed_);
  int targetCost = combo;
  if (play == Play::Gather) targetCost = siegeValue("brute", "cost") + siegeValue("moth", "cost");
  if (play == Play::Feint) targetCost = feintCost;
  if (play == Play::Raid || play == Play::Commit || flank) targetCost = siegeValue("ram", "cost");
  const bool staging = (play == Play::Feint || play == Play::Gather) && elapsed_ - nextDrop_ < 11000;
  if (!followUps_ && wave_ && (save || staging) && funds < std::min(attackCap_ * 2 / 3, targetCost)) return;

  if (!followUps_) {
    // 评估入口到水晶中途受到的火力，找出空防方向；同一波援兵跟进前排。
    double best = 1e9;
    const int stalled = solo ? brain_.stalledSide(elapsed_, coreLoss_) : 0;
    for (int i = 0; i < 24; ++i) {
      const double angle = ((i + wave_ * 7 + map_ + plan_ * 5) % 24) * std::numbers::pi / 12;
      const auto start = ring(angle, 403), path = ring(angle, 170);
      if (field_.blocked(start, 25)) continue;
      double pressure = field_.clear(start, kCore, siege::kBody) ? 0 : 3;
      if (field_.inZone(start) || field_.inZone(ring(angle, 295))) {
        if (map_ == 1) pressure += 1;
        else if (lavaMs() <= tactic("lavaWarnMs")) pressure += 3;
      }
      if (covers(defendOrder_, "ice", path)) pressure += 3;
      if (flank && (start.x - kCore.x) * brain_.baitSide > -80) pressure += 5;
      if (stalled && (start.x - kCore.x) * stalled > 80) pressure += 1.5;
      for (const auto& unit : units_) {
        if (unit.hp && unit.side != Side::Monster)
          pressure += std::max(0., 320 - distance(path, unit.pos)) / 100;
      }
      if (pressure < best) { best = pressure; lane_ = angle; }
    }
  }
  // 远程增援能节约费用或增强生命，但临近结算优先从内圈施压。
  // 佯攻也要真实付费，落点不合法就直接转为常规进攻。给对手留出调动兵力的时间。
  if (play == Play::Feint && funds >= feintCost) {
    for (double offset : {0., .4, -.4}) {
      const auto p = ring(lane_ + std::numbers::pi + offset, 403);
      if (std::abs(p.x - kCore.x) < 80 || distance(p, altar()) <= tactic("pointRadius")) continue;
      if (!place(0, true, "imp", p)) continue;
      brain_.bait(elapsed_, p.x < kCore.x ? -1 : 1);
      nextDrop_ = elapsed_ + 1400 + brain_.reaction(elapsed_);
      return;
    }
  }
  const bool gateRun = !flank && play == Play::Press && remaining_ > 14000 &&
                       wave_ > 0 && !followUps_ && (wave_ + plan_) % 3 == 0;
  auto launched = [&](Point entry) {
    if (solo) brain_.launched(elapsed_, entry.x < kCore.x ? -1 : 1, coreLoss_);
    ++wave_;
    followUps_ = seats_.size() == 3 ? 2 : 1;
  };
  std::string kind;
  auto prefer = [&](const char* id) {
    const int cost = siegeValue(id, "cost");
    if (kind.empty() && (gateRun ? gateCost(cost) : cost) <= funds) kind = id;
  };
  if (followUps_) {
    if (solo && wave_ == 1 && plan_ % 3 == 1) prefer("wolf");
    // 月灵需要能接应到前排。队伍已散时，把这次跟进留给输出。
    if (wave_ % 3 == 0) {
      const auto start = ring(lane_, 403);
      if (!solo || std::any_of(units_.begin(), units_.end(), [&](const Unit& u) {
            return u.hp && u.side == Side::Monster && u.kind != "wisp" &&
                   distance(u.pos, start) <= siegeValue("wisp", "skillRadius");
          })) prefer("wisp");
    }
    prefer(towers >= 3 ? "witch" : "moth");
    prefer("wolf");
  } else {
    if (finalPush || play == Play::Raid || play == Play::Commit || flank) prefer("ram");
    if (play == Play::Gather) prefer("brute");
    // 单人潮印首波：重装压阵、甲虫配风狼，或群岛飞越浅水、裂谷远攻。
    if (solo && !wave_) {
      if (plan_ % 3 == 1) prefer("ram");
      if (plan_ % 3 == 2) prefer(map_ == 1 ? "drake" : "witch");
    }
    if (field_.inZone(ring(lane_, 295))) prefer("drake");
    if (towers >= 3 && wave_ % 2) prefer("drake");
    if (wave_ % 3 == 0) { prefer("brute"); prefer("witch"); }
    prefer(towers ? "ram" : "wolf");
  }
  for (auto id : kMonsters) prefer(id.data());
  if (kind.empty()) {
    followUps_ = 0;
    return;
  }
  nextDrop_ = elapsed_ + 750;
  if (gateRun) {
    for (size_t i = 0; i < field_.gates.size(); ++i) {
      const size_t index = (wave_ + plan_ + i) % field_.gates.size();
      if (!place(0, true, kind, field_.gates[index])) continue;
      const Point route = (map_ == 1 ? field_.exits[index] : field_.gates[index]) - kCore;
      lane_ = std::atan2(route.y, route.x);
      launched(kCore + route);
      followUps_ = 1;
      return;
    }
  }
  for (int i = 0; i < 24; ++i) {
    const double offset = (i % 2 ? -1 : 1) * ((i + 1) / 2) * std::numbers::pi / 12;
    if (!place(0, true, kind, ring(lane_ + offset, 403))) continue;
    lane_ += offset;
    if (followUps_) --followUps_;
    else launched(ring(lane_, 403));
    break;
  }
}

void SiegeRoom::moveBot(size_t seat) {
  auto& bot = seats_[seat];
  auto& hero = units_[seat - 1];
  const size_t mate = 3 - seat;
  const Unit* ally = seats_.size() == 3 && units_[mate - 1].hp ? &units_[mate - 1] : nullptr;
  const auto& role = roleConfig(hero.role);
  const bool mixed = seats_.size() == 3 && !seats_[mate].bot;
  // 真人正在采集、远离或倒下时，另一人接管核心区，不再双双跑远。
  const bool cover = mixed && (!ally || distance(ally->pos, kCore) > 235 ||
      std::any_of(trees_.begin(), trees_.end(), [&](const Tree& t) {
        return t.harvestedMs && distance(ally->pos, t.pos) <= 70;
      }));
  const bool split = mixed && ally && std::abs(ally->pos.x - kCore.x) > 90;
  const bool west = split ? ally->pos.x > kCore.x : seat == 1;
  Point aim = cover || split ? kCore + Point{west ? -75. : 75., 0} : hero.home;
  std::string_view call;
  const Unit* target = nullptr;
  double urgency = 0;
  bool guardForge = false;
  for (const auto& enemy : units_) {
    if (!enemy.hp || enemy.side != Side::Monster) continue;
    const double d = distance(enemy.pos, kCore);
    // 单人潮印、仅一名人机守卫：强化怪已离炉进军时，暂缓远赴圣坛。
    // 保留原来的索敌距离；看到锻造怪后才考虑边采边拦。
    if (tides_.attacking && seats_.size() == 2 && enemy.forged && d <= 800) guardForge = true;
    // 在外圈也能看见水晶旁的威胁；隔墙时先撤回核心区，再选射击角度。
    if (d > 285) continue;
    if (!cover && d > 155 && bot.tree >= 0 && trees_[bot.tree].harvestedMs > 0) continue;
    double score = 300 - d;
    if (ally && distance(ally->pos, enemy.pos) < distance(hero.pos, enemy.pos)) score -= 145;
    if ((!ally || cover) && (enemy.stat("range") >= d - 36 || d < 230)) score += 160;
    if (split && (enemy.pos.x < kCore.x) == west) score += 60;
    if (score <= urgency) continue;
    urgency = score;
    target = &enemy;
  }
  if (target) aim = field_.guardAim(hero.pos, target->pos, role.ranged ? 165 : role.range + 24);
  int chosen = -1;
  const bool runner = !ally || (seats_[mate].bot ? seat == (altar().x < kCore.x ? 1u : 2u)
                                               : distance(ally->pos, altar()) > tactic("pointRadius"));
  const bool finishingTree = bot.tree >= 0 && trees_[bot.tree].harvestedMs > 0;
  const double travel = distance(hero.pos, altar()) * 1000 / (gameConfig().playerSpeed * role.speed);
  auto* ferry = activeFerry();
  // 双守只派一人跟灯。真人已在护送时，人机留守；水晶告急优先回防。
  const bool escort = !cover && ferry && !ferry->settled && urgency < 155 &&
      (!ally || (seats_[mate].bot ? seat == (ferry->direction < 0 ? 1u : 2u)
                                 : distance(ally->pos, ferry->at(elapsed_)) > Ferry::radius));
  if (escort) {
    aim = ferry->at(elapsed_ + 250);
    call = "ferry";
  } else if (!cover && !guardForge && runner && (ally || elapsed_ > 3600) && !finishingTree && urgency < 155 && objective_.owner.empty() &&
      (elapsed_ > 1350 || (plan_ % 3 && remaining_ > tactic("captureMs") + 2 * travel + 5000)) &&
      remaining_ > tactic("captureMs") + 2 * travel + 2000 &&
      elapsed_ + tactic("captureMs") < objective_.start + tactic("cycleMs")) {
    call = "altar";
    aim = distance(hero.pos, altar()) <= tactic("pointRadius") * .65
              ? hero.pos : field_.towardPoint(hero.pos, altar());
  } else if ((!target || role.ranged) && defendSource_ < defendCap_) {
    // 各守一侧，队友已经在采的树让给队友，采到一半时不随意换树。
    double best = 1e9;
    // 熔炉来袭时，允许守卫在沿途采集点等敌人进入射程。只预估最多两秒，
    // 不超过敌人能打到晨晶的位置；实际射击仍由原射程、视线和冷却判定。
    const int likely = target ? 0 : brain_.likelySide(elapsed_);
    Point intercept;
    if (guardForge && target) {
      const double travelLimit = std::max(0., distance(target->pos, kCore) - target->stat("range") - 36);
      const double advance = moveSpeed(*target) * std::min(2000, eco("harvestMs")) / 1000.;
      intercept = target->pos + (kCore - target->pos).limited(std::min(travelLimit, advance));
    }
    for (int i = 0; i < static_cast<int>(trees_.size()); ++i) {
      const auto& tree = trees_[i];
      // 远程英雄优先站在树和来敌之间，射程足够时边采边守。
      const Point spot = target ? tree.pos + (target->pos - tree.pos).limited(54) : tree.pos;
      if (tree.readyAt > elapsed_ || !field_.clear(hero.pos, spot, siege::kBody)) continue;
      if (cover && distance(spot, kCore) > 225) continue;
      const double gap = target ? distance(spot, target->pos) : 0;
      if (target && !field_.clear(spot, target->pos)) continue;
      if (gap > 195 && (!guardForge || gap > 300 || distance(spot, intercept) > kRangedReach)) continue;
      if (ally && (seats_[mate].tree == i || distance(ally->pos, tree.pos) <= 70)) continue;
      double cost = distance(hero.pos, tree.pos) + distance(tree.pos, kCore) / 2;
      if (guardForge) cost += gap / 2;
      // 圣坛已决且核心区安全时，顺路采收门边的双倍资源。临近终局不再远行。
      if (!target && remaining_ > 14000 && defendCap_ - defendSource_ > eco("harvest"))
        cost /= tree.multiplier;
      if (ally && (tree.pos.x < kCore.x) != west) cost += 200;
      if (likely && (tree.pos.x - kCore.x) * likely < 0) cost += 115;
      if (i == bot.tree) cost -= 120;
      if (cost >= best) continue;
      best = cost;
      chosen = i;
      aim = target ? spot : (distance(hero.pos, tree.pos) <= 58 ? hero.pos : tree.pos);
    }
  }
  bot.tree = chosen;
  if (mixed && call.empty()) {
    if (cover) call = "cover";
    else if (split && (aim.x < kCore.x) == west) call = west ? "west" : "east";
  }
  if (elapsed_ >= brain_.noticeMeteor && covers(attackOrder_, "meteor", hero.pos) && !covers(defendOrder_, "ward", hero.pos)) {
    call = {};
    Point away = hero.pos - attackOrder_.pos;
    if (away.length() < 1) away = {1, 0};
    aim = attackOrder_.pos + away * ((spellValue("meteorRadius") + 24) / away.length());
  }
  if (!field_.clear(hero.pos, aim, siege::kBody)) {
    aim = field_.towardCore(hero.pos);
    call = {};
  }
  if (mixed) partner_.update(elapsed_, call);
  const double stride = gameConfig().playerSpeed * role.speed * .25;
  hero.input = ((aim - hero.pos) * (1 / stride)).limited(1);
  hero.inputUntil = elapsed_ + 250;
}

void SiegeRoom::buildBot() {
  nextBuild_ = elapsed_ + 500;
  const bool mixed = seats_.size() == 3 && (!seats_[1].bot || !seats_[2].bot);
  int reserve = 0;
  if (mixed) {
    // 默认留出最贵的一张建筑牌。极端调价时最多保留团队初始资源的一半，至少留一张便宜牌。
    int cheapest = defendCap_;
    for (auto id : kBuildings) {
      const int cost = siegeValue(std::string(id), "cost");
      reserve = std::max(reserve, cost);
      cheapest = std::min(cheapest, cost);
    }
    reserve = std::min(reserve, std::max(cheapest, eco("defendStart") * 5 / 8));
  }
  const int funds = defendSource_ - reserve;
  int towers = 0, enemies = 0, structures = 0, botCount = 0;
  bool spring = false, bloom = false, wall = false;
  Point threat;
  double nearest = 1e9;
  for (const auto& u : units_) {
    if (!u.hp) continue;
    if (u.side == Side::Building) {
      ++structures;
      if (u.owner.empty()) ++botCount;
      if (u.kind == "spring") spring = true;
      else if (u.kind == "bloom") bloom = true;
      else if (u.kind == "wall") wall = true;
      else ++towers;
    } else if (u.side == Side::Monster) {
      ++enemies;
      const double d = distance(u.pos, kCore);
      if (d < nearest) { nearest = d; threat = u.pos - kCore; }
    }
  }
  if (towers >= 3) {
    for (const auto& u : units_) {
      if (u.side != Side::Building || !u.hp || !u.owner.empty() || u.upgraded || u.upgradeCost() > funds) continue;
      if (u.kind != "bolt" && u.kind != "flare" && u.kind != "frost") continue;
      if (nearest < 300 && distance(u.pos, threat + kCore) > u.stat("range")) continue;
      building(0, u.id, "upgrade");
      nextBuild_ = elapsed_ + (mixed ? 5500 : 1750);
      return;
    }
  }
  if (structures >= 12 || (mixed && botCount >= 6)) return;
  // 火力不足时先补塔，安全期投资源花，围攻时添墙和溅射。
  std::string kind = "bolt";
  if (nearest < 240 && !wall && towers >= 2) kind = "wall";
  else if (towers >= 2 && !enemies && !bloom && remaining_ > 50000) kind = "bloom";
  else if (towers >= 3 && !spring) kind = "spring";
  else if (towers && (enemies >= 3 || towers % 3 == 1)) kind = "flare";
  else if (towers % 3 == 2) kind = "frost";
  if (siegeValue(kind, "cost") > funds) {
    if (nearest > 210 && siegeValue(kind, "cost") <= funds + eco("harvest") &&
        siegeValue(kind, "cost") <= defendCap_ - reserve) return;
    for (auto id : {"bolt", "frost", "flare", "wall", "bloom", "spring"}) {
      if (std::string_view(id) == "wall" && (!enemies || wall || towers < 2)) continue;
      if (siegeValue(id, "cost") <= funds) { kind = id; break; }
    }
    if (siegeValue(kind, "cost") > funds) return;
  }
  // 反复从同侧来兵会诱导提前设防；眼前已经有近敌时，实际危险优先。
  const int likely = nearest > 270 ? brain_.likelySide(elapsed_) : 0;
  const double front = likely ? (likely < 0 ? std::numbers::pi : 0.) :
                       enemies ? std::atan2(threat.y, threat.x) : (structures * 2.4 + map_ + plan_ * .52);
  // 只在单人潮印中应对已见过的中心轰炸。将新塔向外错开，不移动已有建筑。
  const bool meteor = tides_.attacking && seats_.size() == 2 && attackOrder_.spell == "meteor" &&
                      elapsed_ >= brain_.noticeMeteor;
  const bool centerHit = meteor && distance(attackOrder_.pos, kCore) <= spellValue("meteorRadius");
  const double inner = centerHit ? std::clamp(spellValue("meteorRadius") + 12., 96., 152.) : 96.;
  for (const double radius : {kind == "wall" ? 152. : inner, 164.}) {
    for (int i = 0; i < 16; ++i) {
      const double offset = (i % 2 ? -1 : 1) * ((i + 1) / 2) * std::numbers::pi / 8;
      const auto spot = ring(front + offset, radius);
      // 内圈优先分散，降低同一枚陨星的收益。泉水要靠近友方，外圈紧急补位不挑位置。
      if (meteor && covers(attackOrder_, "meteor", spot) &&
          !(covers(defendOrder_, "ward", spot) && defendOrder_.expires > attackOrder_.expires)) continue;
      if (radius == inner && kind != "wall" && kind != "spring" && std::any_of(units_.begin(), units_.end(), [&](const Unit& u) {
            return u.hp && u.side == Side::Building &&
                   distance(u.pos, spot) <= std::min(spellValue("meteorRadius"), 130);
          })) continue;
      if (place(0, false, kind, spot)) {
        nextBuild_ = elapsed_ + (mixed ? 5500 : 1750);
        return;
      }
    }
  }
}

void SiegeRoom::init(const Seat& seat) const {
  json::Writer w;
  w.beginObject().key("type").string("siegeInit").key("self").string(seat.name);
  w.key("attacker").string(seats_.front().name).key("map").integer(map_);
  w.key("siegeV2").boolean(seat.modern).key("variant").integer(variant_).key("survival").boolean(survival_);
  w.key("ferry").boolean(phase_ == "playing" ? ferries_[0].start != 0 : core("durationMs") >= 42000);
  w.key("bots").beginArray();
  for (const auto& s : seats_) if (s.bot) w.string(s.name);
  w.endArray();
  // V3 只在初始化/调参时发固定采集点；动态状态相对这份坐标表，丢帧不会丢回生。
  if (seat.v3) {
    w.key("grove").beginArray();
    for (const auto& t : trees_) {
      w.beginObject().key("x").number(t.pos.x).key("y").number(t.pos.y);
      w.key("yield").integer(t.multiplier * eco("harvest")).key("readyMs").integer(0).key("progress").integer(0).endObject();
    }
    w.endArray();
  }
  if (survival_) w.key("night").integer(night_);
  w.key("buildRadius").integer(buildRadius()).key("banRadius").integer(kBanRadius);
  const auto& bounds = siege::kBounds;
  w.key("bounds").beginObject().key("x").integer(bounds.x).key("y").integer(bounds.y);
  w.key("w").integer(bounds.w).key("h").integer(bounds.h).endObject();
  auto points = [&](const char* key, const std::vector<Point>& coords) {
    w.key(key).beginArray();
    for (auto p : coords) w.beginObject().key("x").number(p.x).key("y").number(p.y).endObject();
    w.endArray();
  };
  points("points", field_.points);
  points("gates", field_.gates);
  points("exits", field_.exits);
  auto rectangles = [&](const char* key, const std::vector<siege::Obstacle>& bounds) {
    w.key(key).beginArray();
    for (const auto& r : bounds) {
      w.beginObject().key("x").integer(r.x).key("y").integer(r.y);
      w.key("w").integer(r.w).key("h").integer(r.h).endObject();
    }
    w.endArray();
  };
  rectangles("obstacles", field_.walls);
  rectangles("zones", field_.zones);
  w.key("approach").beginArray();
  for (const auto& c : field_.approach()) {
    w.beginObject().key("x").number(c.pos.x).key("y").number(c.pos.y);
    w.key("next").integer(c.next).key("cost").number(std::isfinite(c.cost) ? c.cost : -1).endObject();
  }
  w.endArray();
  w.key("config");
  writeSiegeConfig(w);
  send_(seat.conn, w.endObject().str());
}

SiegeRoom::WireUnit SiegeRoom::describe(const Unit& u, bool clocks) const {
  WireUnit m;
  // 全员 V6 时用截止时间比较。发完整对象时仍提供当前剩余毫秒，保证协议兼容。
  auto timer=[&](int at) {return at<=elapsed_?0:clocks?at:at-elapsed_;};
  const bool hero=u.side==Side::Hero;
  const auto& role=roleConfig(u.role);
  const int rate=attackRate(u);
  const int interval=hero?role.cooldownMs:u.stat("intervalMs");
  m.maxHp=u.maxHp;
  m.power=attackPower(u);
  m.interval=(100LL*interval+rate/2)/rate;
  m.speed=moveSpeed(u);
  m.range=hero?(role.ranged?kRangedReach:role.range+40):u.kind=="spring" && u.path?200:u.stat("range");
  m.suppressed=suppressed(u);
  if (guard_.on) {
    m.path=u.path;
    m.frozen=u.frozenEnd>elapsed_;
    m.warded=u.wardEnd>elapsed_;
    m.quick=u.hasteEnd>elapsed_;
    m.evading=u.dodgeEnd>elapsed_;
    if (hero) {
      m.art=timer(u.artReady);
      m.dash=timer(u.dashReady);
    }
  }
  if (hero) {
    m.respawn=timer(u.respawnAt);
    m.rescue=u.rescueMs;
  } else if (u.side==Side::Building) {
    m.armored=u.armored;
    m.level=u.upgraded?2:1;
    m.cost=u.upgradeCost();
    m.refund=u.refund();
  } else {
    m.sight=u.stat("sight");
    m.stage=u.stage;
    if (u.stat("skillCost")) m.skill=timer(u.nextSkill);
    m.shield=timer(u.shieldUntil);
    m.slow=timer(u.slowUntil);
  }
  return m;
}

void SiegeRoom::recordDamage(const Unit& source, int amount) {
  if (amount <= 0) return;
  const auto& name = source.side == Side::Hero ? source.name : source.owner;
  if (name.empty()) return;
  for (auto& seat : seats_) if (seat.conn && seat.name == name) seat.hits += amount;
}

void SiegeRoom::offerTides() {
  if (!tides_.enabled || tides_.round >= 3) return;
  if (!survival_ || !fullTeamV3()) return tides_.offer(elapsed_, core("durationMs"));
  // 清场优先；新版夜巡有最晚选择时间，避免陷入苦战的队伍拿不到强化。两人共享一次选择，首个合法答案生效。
  if (pact_.on) {
    const int at=std::array<int,3>{18000,76000,120000}[tides_.round];
    if (elapsed_>=at) {
      tides_.offer(elapsed_,endless()?elapsed_+60000:core("durationMs"),true);
      return;
    }
  }
  if (waveNo_ < 1 + tides_.round * 3) return;
  if (std::any_of(units_.begin(), units_.end(), [](const Unit& u) { return u.side == Side::Monster && u.hp; })) return;
  tides_.offer(elapsed_, endless() ? elapsed_ + 60000 : core("durationMs"), true);
}

void SiegeRoom::rescue(int ms) {
  for (size_t i = 0; i < 2; ++i) {
    Unit& fallen = units_[i];
    if (fallen.hp) continue;
    const Unit& helper = units_[1 - i];
    if (!helper.hp || !seats_[i+1].conn || !seats_[2-i].conn ||
        distance(helper.pos, fallen.pos) > 85 || !field_.clear(helper.pos, fallen.pos)) {
      fallen.rescueMs = 0;
      continue;
    }
    fallen.rescueMs += ms;
    if (fallen.rescueMs < 1600) continue;
    fallen.hp = std::max(1, fallen.maxHp / 2);
    fallen.rescueMs = fallen.respawnAt = 0;
    ++rescues_;
    if (pact_.on) pact_.add(16);
    effects_.push_back({"rescue", fallen.id, helper.pos, fallen.pos, 54, fallen.hp});
  }
}

void SiegeRoom::strike(Unit& source, Unit& enemy, int power) {
  if (!enemy.hp) return;
  // 耗掉一次寒霜塔减速；同一冰印只能触发一次，不把整片冰封重复计为连携。
  const bool melt = source.kind == "flare" && enemy.slowUntil > elapsed_ && fullTeamV3();
  const int before = enemy.hp;
  if (melt) {
    enemy.slowUntil = 0;
    power += (power + 1) / 2;
    ++combos_;
    if (pact_.on) pact_.add(3);
    effects_.push_back({"melt", enemy.id, enemy.pos, enemy.pos, 46, 0});
  }
  if (source.kind=="flare" && source.path==1) burn(enemy);
  damage(enemy, power);
  recordDamage(source, before - enemy.hp);
  if (pact_.on && tides_.relics) pactStrike(source,enemy,power);
}

void SiegeRoom::scenarioStep() {
  // 随机补给只改变一处可采集点，按原采集、上限、回生规则结算。
  if (elapsed_ >= eventAt_) {
    eventAt_ += 45000;
    eventSeed_ = eventSeed_ * 1664525u + 1013904223u;
    for (size_t i = 0; i < trees_.size(); ++i) {
      int k = (eventSeed_ + i) % trees_.size();
      if (trees_[k].readyAt > elapsed_) continue;
      eventTree_ = k;
      eventEnd_ = elapsed_ + 12000;
      break;
    }
  }
  if (!survival_ || elapsed_ < nextWave_) return;
  ++waveNo_;
  const int interval=night_==1?16000:night_==2?14000:18000;
  nextWave_ += pact_.on && !endless() && waveNo_>=5 ? std::min(interval,14500) : interval;
  // 夜巡用独立的波次预算，继续经过 place 的禁区、单位上限和碰撞检查。
  const int saved = attackSource_;
  const int count = 2 + std::min(5, waveNo_ / 2) + (seats_.size() == 3 ? 2 : 0);
  for (int i = 0; i < count; ++i) {
    const bool boss = i == 0 && waveNo_ % 5 == 0;
    const bool elite = i == (waveNo_ % 5 == 0 ? 1 : 0) && waveNo_ % 3 == 0;
    const char* kind = (boss || elite) ? "brute" : i == 1 && waveNo_ >= 3 ? "ram" : i%3 == 2 ? "wolf" : "imp";
    attackSource_ = siegeValue(kind, "cost");
    for (int n = 0; n < 24; ++n) {
      const double angle = (waveNo_*5 + i*3 + n) * std::numbers::pi/12;
      Point spawn = kCore + Point{std::cos(angle),std::sin(angle)} * 540;
      if (!place(0, true, kind, spawn)) continue;
      auto& unit = units_.back();
      unit.elite = elite;
      unit.boss = boss;
      unit.vitality = endless() ? 100 + std::min(900, (waveNo_ - 1) * 12) : 100 + (night_==4 ? 0 : night_) * 25;
      if (pact_.on) pactWave(unit,i);
      unit.hp = unit.maxHp = unit.effective("maxHp");
      if (boss) {
        // 首领入场瞄准投入最大的建筑。复用陨星的预警、躲避、守护减伤与落点判定。
        const Unit* target = nullptr;
        for (const auto& u : units_) {
          if (u.side != Side::Building || !u.hp) continue;
          if (!target || u.invested > target->invested) target = &u;
        }
        attackSource_ = spellValue("meteorCost");
        order(0, true, target ? target->pos : units_.front().pos, "meteor");
      }
      break;
    }
  }
  // 先放本波原有的首领和精英，不让增援挤占名额。
  if (beacons_.wave==waveNo_) flankWave();
  attackSource_ = saved;
}

void SiegeRoom::reportTeam(json::Writer& w, const Seat& self) const {
  if (&self == &seats_.front() || phase_ != "playing") return;
  if (!partner_.current(elapsed_).empty()) w.key("partner").string(partner_.current(elapsed_));
  for (size_t i = 1; i < seats_.size(); ++i) {
    const Seat& mate = seats_[i];
    if (&mate == &self || !mate.conn) continue;
    auto mark = [&](const char* key, Point at, const std::string& kind, int until) {
      if (until <= elapsed_) return;
      w.key(key).beginObject().key("x").integer(std::lround(at.x)).key("y").integer(std::lround(at.y));
      w.key("kind").string(kind).key("by").string(mate.name).key("ms").integer(until-elapsed_).endObject();
    };
    mark("call", mate.signalPos, mate.signal, mate.signalEnd);
    mark("ghost", mate.ghostPos, mate.ghost, mate.ghostEnd);
  }
}

void SiegeRoom::writeUnit(json::Writer& w, const Unit& u, const WireUnit& m, bool clocks) const {
  auto left=[&](int t){return clocks?std::max(0,t-elapsed_):t;};
  w.key("maxHp").integer(m.maxHp);
  w.key("stats").beginObject().key("power").integer(m.power);
  w.key("intervalMs").integer(m.interval).key("speed").number(m.speed);
  w.key("range").number(m.range).key("sight").integer(m.sight);
  w.key("suppressed").boolean(m.suppressed).endObject();
  if (m.path) w.key("path").integer(m.path);
  if (m.frozen) w.key("frozen").boolean(true);
  if (m.warded) w.key("warded").boolean(true);
  if (m.quick) w.key("quick").boolean(true);
  if (m.evading) w.key("evading").boolean(true);
  if (u.side==Side::Hero) {
    if (guard_.on) w.key("artMs").integer(left(m.art)).key("dashMs").integer(left(m.dash));
    w.key("name").string(u.name).key("role").string(roleConfig(u.role).key);
    w.key("respawnMs").integer(left(m.respawn));
    if (m.rescue) w.key("rescueMs").integer(m.rescue);
  } else if (u.side==Side::Building) {
    if (m.armored) w.key("armored").boolean(true);
    w.key("owner").string(u.owner).key("level").integer(m.level);
    w.key("upgradeCost").integer(m.cost).key("refund").integer(m.refund);
  } else {
    if (u.elite) w.key("elite").boolean(true);
    if (u.boss) w.key("boss").boolean(true);
    if (!u.lord.empty()) w.key("lord").string(u.lord).key("stage").integer(m.stage);
    if (!u.mutation.empty()) w.key("mutation").string(u.mutation);
    if (u.forged) w.key("forged").boolean(true);
    if (m.skill>=0) w.key("skillMs").integer(left(m.skill));
    if (m.shield) w.key("shieldMs").integer(left(m.shield));
    if (m.slow) w.key("slowMs").integer(left(m.slow));
  }
}

void SiegeRoom::publish() {
  json::Writer w;
  auto left = [&](int at) { return std::max(0, at - elapsed_); };
  auto pos = [&](Point p) { w.key("x").integer(std::lround(p.x)).key("y").integer(std::lround(p.y)); };
  const int nextIncome = paidAt_ + eco("incomeMs");
  w.beginObject().key("type").string("siege").key("phase").string(phase_).key("ms").integer(remaining_);
  w.key("winner").string(winner_).key("reason").string(reason_).key("hp").integer(hp_);
  if (tides_.enabled) {
    w.key("tides").beginObject().key("round").integer(tides_.round);
    w.key("aid").integer(assisted() ? 5 : 0);
    w.key("surgeMs").integer(left(tides_.surgeEnd)).key("picked").beginArray();
    for (const auto key : tides_.picked) w.string(key);
    w.endArray();
    if (phase_ == "playing" && tides_.wait) {
      w.key("wait").integer(tides_.wait).key("offers").beginArray();
      for (const auto key : tides_.offers) w.string(key);
      w.endArray();
    }
    w.endObject();
  }
  auto damageFields = [&](const CoreDamage& d) {
    w.key("kind").string(d.kind).key("skill").boolean(d.skill).key("amount").integer(d.amount);
  };
  if ((phase_ == "playing" && elapsed_ - recentAt_ < 1800) || (concluded_ && !hp_)) {
    w.key("coreHit").beginObject().key("seq").integer(strikeSeq_);
    damageFields(recent_);
    w.key("side").string(recentSide_).key("prevented").integer(recentPrevented_).endObject();
  }
  if (phase_ == "finished") {
    if (concluded_) {
      w.key("turns").beginObject().key("elapsed").integer(elapsed_).key("loss").integer(coreLoss_);
      w.key("first").integer(firstHit_).key("peakAt").integer(peakAt_).key("peak").integer(peakHit_);
      w.key("critical").integer(criticalAt_).key("prevented").integer(prevented_).key("restored").integer(restored_);
      w.key("sources").beginArray();
      for (const auto& source : sources_) {
        w.beginObject();
        damageFields(source);
        w.endObject();
      }
      w.endArray().endObject();
    }
    w.key("concluded").boolean(concluded_).key("crossings").beginArray();
    for (const auto& f : ferries_) if (f.settled) w.string(f.leader());
    w.endArray();
  } else if (auto* f = activeFerry()) {
    const bool warning = elapsed_ < f->start;
    const int until = f->start + (warning ? 0 : Ferry::travel) + (f->settled ? Ferry::linger : 0);
    w.key("ferry").beginObject().key("round").integer(f == ferries_ ? 1 : 2);
    pos(f->at(elapsed_));
    w.key("endX").integer(std::lround(f->at(until + Ferry::travel).x)).key("radius").integer(Ferry::radius);
    w.key("phase").string(warning ? "warning" : f->settled ? "result" : "crossing");
    w.key("ms").integer(left(until)).key("charge").integer(f->charge);
    w.key("limit").integer(Ferry::limit).key("threshold").integer(Ferry::threshold);
    w.key("leader").string(f->leader()).key("contested").boolean(f->contested);
    w.key("amount").integer(f->amount).endObject();
  }
  w.key("attackSource").integer(attackSource_).key("defendSource").integer(defendSource_);
  w.key("attackCap").integer(attackCap_).key("defendCap").integer(defendCap_);
  w.key("income").integer(income(nextIncome)).key("incomeMs").integer(left(nextIncome));
  w.key("regenMs").integer(core("regenEnabled") && hp_ < maxHp_ ? left(regenAt()) : 0);
  w.key("objective").beginObject().key("index").integer(objective_.round % field_.points.size());
  w.key("ms").integer(left(objective_.start + tactic("cycleMs"))).key("owner").string(objective_.owner);
  const double fraction = objective_.owner.empty()
      ? std::clamp(double(objective_.progress) / tactic("captureMs"), -1., 1.)
      : (objective_.owner == "attack" ? -1. : 1.);
  w.key("progress").number(fraction).key("boostMs").integer(left(objective_.boostUntil));
  w.key("contested").boolean(objective_.contested).endObject();
  w.key("orders").beginObject();
  auto writeOrder = [&](const char* side, const Order& zone) {
    w.key(side).beginObject();
    pos(zone.pos);
    w.key("spell").string(zone.spell);
    w.key("ms").integer(left(zone.expires)).key("cooldownMs").integer(left(zone.ready)).endObject();
  };
  writeOrder("attack", attackOrder_);
  writeOrder("defend", defendOrder_);
  w.endObject().key("lavaMs").integer(lavaMs());
  if (survival_) {
    w.key("wave").integer(waveNo_).key("elapsedMs").integer(elapsed_);
    if (endless() || nextWave_ < core("durationMs")) w.key("nextWaveMs").integer(left(nextWave_));
  }
  if (pact_.on) writePact(w);
  if (combos_) w.key("combos").integer(combos_);
  if (rescues_) w.key("rescues").integer(rescues_);
  if (eventEnd_ > elapsed_) w.key("cache").integer(eventTree_).key("cacheMs").integer(left(eventEnd_));
  for (const auto& s : seats_) if (!s.bot && s.proxy())
    { w.key("substitute").string(s.name); break; }
  if (concluded_) {
    w.key("contributions").beginArray();
    for (const auto& s : seats_) if (!s.bot) {
      w.beginObject().key("eligible").boolean(s.conn && s.participation.eligible());
      w.key("name").string(s.name).key("built").integer(s.built).key("spells").integer(s.spells);
      w.key("skills").integer(s.skills).key("harvest").integer(s.harvested).key("hits").integer(s.hits).endObject();
    }
    w.endArray();
  }
  // 差量只引用最近的可靠全量帧，不依赖中间帧。旧客户端、换阶段、重连时完整发送。
  const bool compact = phase_ == "playing" && !tides_.wait &&
      std::all_of(seats_.begin(),seats_.end(),[](const Seat& s){ return s.bot || s.modern; });
  ++frame_;
  const bool full = !compact || keyframe_ < 0 || frame_ - keyframe_ >= 10;
  const bool clocks=compact && std::all_of(seats_.begin(),seats_.end(),
      [](const Seat& s){return s.bot || s.v6;});
  if (full) {
    baseline_.clear();
    keyframe_=compact?frame_:-1;
    keyframeAt_=elapsed_;
  }
  if (clocks) w.key("cooldownAge").integer(elapsed_-keyframeAt_);
  if (compact) w.key("frame").integer(frame_).key("base").integer(keyframe_);
  w.key("units").beginArray();
  for (const auto& u : units_) {
    if (!u.hp && u.side != Side::Hero) continue;
    const auto meta=describe(u,clocks);
    if (compact) {
      if (full) baseline_.emplace(u.id,meta);
      else if (auto ref=baseline_.find(u.id); ref!=baseline_.end() && ref->second==meta) {
        w.beginArray().string(u.id).integer(std::lround(u.pos.x)).integer(std::lround(u.pos.y)).integer(u.hp).endArray();
        continue;
      }
    }
    w.beginObject().key("id").string(u.id).key("kind").string(u.kind);
    pos(u.pos);
    w.key("hp").integer(u.hp);
    writeUnit(w,u,meta,clocks);
    w.endObject();
  }
  const bool sparse = compact && fullTeamV3();
  w.endArray().key(sparse ? "nodes" : "trees").beginArray();
  for (const auto& t : trees_) {
    const bool bonus = eventEnd_ > elapsed_ && &t == &trees_[eventTree_];
    const int ready = left(t.readyAt);
    if (sparse && !bonus && !ready && !t.harvestedMs) continue;
    const int amount = (t.multiplier + int(bonus)) * eco("harvest");
    const double progress = std::min(1., double(t.harvestedMs) / eco("harvestMs"));
    if (sparse) {
      w.beginArray().integer(&t - trees_.data()).integer(ready).number(progress).integer(amount).endArray();
    } else {
      w.beginObject();
      pos(t.pos);
      w.key("yield").integer(amount).key("readyMs").integer(ready).key("progress").number(progress).endObject();
    }
  }
  w.endArray().key("effects").beginArray();
  for (const auto& e : effects_) {
    w.beginObject().key("kind").string(e.kind).key("id").string(e.id);
    if (e.armor) w.key("armor").boolean(true);
    pos(e.from);
    w.key("tx").integer(std::lround(e.to.x)).key("ty").integer(std::lround(e.to.y));
    w.key("radius").integer(e.radius).key("amount").integer(e.amount).endObject();
  }
  w.endArray();
  // 差量不互相引用，可替换无特效的普通帧；关键帧、事件和结算可靠发送。
  const auto& deliver = snapshotSend_ && phase_ == "playing" && !tides_.wait && effects_.empty() && !(compact && full)
                            ? snapshotSend_ : send_;
  if (concluded_) {
    // 只在正常结算时给各端自己的参战结果，取消、断线判负没有奖励。
    for (const auto& s : seats_) if (s.conn) {
      auto result = w;
      result.key("participated").boolean(s.participation.eligible()).endObject();
      send_(s.conn, result.str());
    }
  } else if (phase_ == "playing" && seats_.size() == 3) {
    for (const auto& s : seats_) if (s.conn) {
      auto personal = w;
      reportTeam(personal, s);
      deliver(s.conn, personal.endObject().str());
    }
  } else {
    w.endObject();
    for (const auto& s : seats_) if (s.conn) deliver(s.conn, w.str());
  }
  effects_.clear();
}

}  // namespace game
