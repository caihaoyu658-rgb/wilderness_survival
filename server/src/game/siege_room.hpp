#pragma once

#include "room.hpp"
#include "siege_brain.hpp"
#include "siege_field.hpp"
#include "siege_grid.hpp"
#include "siege_tides.hpp"
#include <unordered_map>

namespace game {

// 名单首位只持有进攻席位。其余席位控制英雄，出牌和移动均由服务端模拟，
// 不使用普通房间的客户端位置上报、装备和账号道具。
class SiegeRoom {
 public:
  SiegeRoom(Room::SendFn send, std::vector<JoinRequest> roster, int map, Clock::time_point now, int night = 0);
  bool accepts(const std::string& name) const;
  ConnId staleSeat(const std::string& name) const;
  void join(ConnId id, const std::string& name, bool modern = false, bool v3 = false, bool v4 = false, bool v5 = false, bool v6 = false, bool v7 = false);
  bool requiresBeacons() const { return beacons_.on; }
  bool requiresGuard() const { return guard_.on; }
  bool requiresPact() const { return pact_.on || (night_ == 4 && survival_); }
  void setSnapshotSender(Room::SendFn send) { snapshotSend_ = std::move(send); }
  void leave(ConnId id, bool disconnected = false);
  void message(ConnId id, const json::Value& msg);
  void tick(double dt, Clock::time_point now);
  bool empty() const;
  void refreshBalance();

 private:
  // 仅离线压测构造超额编队，不向正式协议提供放宽数量上限的入口。
  friend struct SiegePerfFixture;
  friend struct SiegeBeaconFixture;
  using Point = siege::Point;
  struct Seat {
    std::string name;
    ConnId conn = 0;
    bool ready = false;
    bool bot = false;
    int tree = -1;
    Participation participation{};
    std::string firstDay{};
    bool modern = false, v3 = false, v4 = false, v5 = false, v6 = false, v7 = false, drafts = false;
    Clock::time_point reserved{}, lastInput{};
    bool proxy() const { return bot || reserved != Clock::time_point{}; }
    int built = 0, harvested = 0, spells = 0, skills = 0, hits = 0;
    int signalAt = -2000, ghostAt = -200, signalEnd = 0, ghostEnd = 0;
    Point signalPos{}, ghostPos{};
    std::string signal{}, ghost{};
  };
  enum class Side { Hero, Building, Monster };
  struct Unit {
    std::string id, kind;
    Side side = Side::Hero;
    Point pos;
    int hp = 0, maxHp = 0;
    // 普攻蓄力以百分之一毫秒计。走入或离开指令范围即改变蓄力速度。
    int recovery = 0, nextSkill = 0, slowUntil = 0, shieldUntil = 0;
    int stationed = -1;
    std::string name;
    Role role = Role::Shooter;
    Point home, input;
    int inputUntil = 0, respawnAt = 0, rescueMs = 0;
    // 夜巡技能和进化全部使用战斗时钟；重连、选牌不会重置。
    int artReady=0, dashReady=0, dodgeEnd=0, wardEnd=0, hasteEnd=0, frozenEnd=0;
    int path=0;
    int vitality = 100;
    bool boss = false;
    std::string_view lord{}, mutation{};
    int stage = 0, sealed = 0, burnUntil = 0, nextBurn = 0;
    bool deathResolved = false;
    std::string owner;  // 空串表示人机建造，允许真人守护者接手。
    int invested = 0;
    bool upgraded = false, forged = false, armored = false, elite = false;
    int stat(const char* field) const { return siegeValue(kind, field); }
    int effective(const char* field) const {
      const int value = stat(field);
      if (armored) return std::string_view(field) == "maxHp" ? value * 2 : value;
      if (side == Side::Monster && std::string_view(field) == "maxHp") {
        if (forged) return (value * 135 + 50) / 100;
        const int factor = boss ? 4 : elite ? 2 : 1;
        return static_cast<int>((1LL * value * factor * vitality + 50) / 100);
      }
      if (boss && std::string_view(field) == "power") return value * 2;
      if (path && std::string_view(field)=="power") {
        if (kind=="bloom" && path==1) return value*2;
        if (kind=="flare" && path==2) return value*2;
        if (kind=="bolt" && path==2) return (value*5+3)/4;
        return value;
      }

      return upgraded ? (value * 3 + 1) / 2 : value;
    }
    int upgradeCost() const { return upgraded ? 0 : (invested * 3 + 4) / 5; }
    int refund() const { return static_cast<int>(1LL * invested * hp / (2 * maxHp)); }
  };
  struct Tree {
    Point pos;
    int multiplier = 1, readyAt = 0, harvestedMs = 0;
  };
  struct Effect {
    std::string kind, id;
    Point from, to;
    int radius, amount;
    bool armor = false;
  };
  struct Order {
    Point pos;
    int expires = 0, ready = 0;
    std::string spell;
    bool castByPlayer = false;
  };
  struct Objective {
    int round = 0, start = 0, progress = 0, boostUntil = 0;
    std::string owner;
    bool contested = false;
  };
  // 渡灯只使用房间的战斗时钟。正值偏向逐火人，负值偏向守灯人。
  struct Ferry {
    static constexpr int warning = 5000, travel = 9000, linger = 3000;
    static constexpr int radius = 108, limit = 2500, threshold = 1000;
    int start = 0, direction = 1, charge = 0, amount = 0;
    bool contested = false, settled = false, sentEscort = false;
    bool visible(int now) const { return start && now >= start - warning && now < start + travel + linger; }
    bool moving(int now) const { return start && now >= start && !settled; }
    Point at(int now) const {
      const double t = std::clamp((now - start) / double(travel), 0., 1.);
      return {siege::kCore.x + direction * (560 - 355 * t), siege::kCore.y};
    }
    const char* leader() const { return charge >= threshold ? "attack" : charge <= -threshold ? "defend" : ""; }
  };

  void init(const Seat& seat) const;
  void publish();
  void scenarioStep();
  void reportTeam(json::Writer& w, const Seat& self) const;
  // 只比较会变的显示属性。相同 id 的职业、名字、归属和怪物类型从创建到移除不变。
  struct WireUnit {
    int maxHp=0, power=0, sight=0, level=0, cost=0, refund=0, path=0, stage=0;
    int respawn=0, rescue=0, art=0, dash=0, skill=-1, shield=0, slow=0;
    long long interval=0;
    double speed=0, range=0;
    bool suppressed=false, frozen=false, warded=false, quick=false, evading=false, armored=false;
    bool operator==(const WireUnit&) const = default;
  };
  WireUnit describe(const Unit& u, bool clocks) const;
  void writeUnit(json::Writer& w, const Unit& u, const WireUnit& m, bool clocks) const;
  void recordDamage(const Unit& source, int amount);
  void finish(std::string winner, std::string reason, bool interrupted = false);
  void error(ConnId id, std::string_view reason) const;
  void acted(ConnId id);
  void pickTide(double round, std::string_view key);
  bool allied(const Unit& u) const { return tides_.enabled && (u.side == Side::Monster) == tides_.attacking; }
  bool place(ConnId id, bool attacking, const std::string& kind, Point p);
  void skill(ConnId id, const std::string& target);
  void building(ConnId id, const std::string& target, const std::string& action);
  void order(ConnId id, bool attacking, Point p, const std::string& spell = {});
  void impact(const Order& zone);
  bool covers(const Order& zone, std::string_view spell, Point p) const;
  int wardDamage(Point p, int amount) const;
  bool suppressed(const Unit& u) const;
  int attackRate(const Unit& u) const;
  double moveSpeed(const Unit& u) const;
  Point altar() const;
  int buildRadius() const { return map_ == 1 ? 330 : 260; }
  void occupy(int ms);
  void cross(int ms);
  Ferry* activeFerry();
  int orderBonus(Point pos) const;
  double terrainSpeed(const Unit& u) const;
  int lavaMs() const;
  void applyTerrainAndHaste(int ms);
  void think();
  void attackBot();
  void moveBot(size_t seat);
  void buildBot();
  void botOrder(bool attacking);
  void updateCaps();
  int attackBudget(int amount) const;
  int income(int at) const;
  bool assisted() const { return tides_.enabled && !tides_.attacking && seats_.size() == 2; }
  int regenAt() const;
  void step(int ms);
  void harvest(int ms);
  void defend(Unit& u);
  void invade(Unit& u, double dt);
  void damage(Unit& u, int amount);
  void hitCore(int amount, std::string_view kind, Point origin, bool skill = false);
  void heal(const Unit& source, Unit& target, int amount);

  Room::SendFn send_, snapshotSend_;
  int variant_, map_;
  bool survival_ = false;
  int night_ = 0, combos_ = 0, rescues_ = 0;
  struct Guard {
    bool on=false;
    size_t starter=0;
    int until=0, flashEnd=0, links=0;
    std::string_view form;
  } guard_;
  void guardCommand(Seat& seat, bool dash);
  void guardLink(size_t index);
  void writeGuard(json::Writer& w) const;
  void pulseWall(Unit& u);
  void splitShot(Unit& source, Unit& enemy, int power);
  void burn(Unit& target);
  struct Beacons {
    static constexpr int radius=54, holdMs=600, leadMs=7000, counterMs=1200;
    struct Pad {
      Point at;
      size_t occupant=0, litBy=0;
      int held=0;
    };
    Pad pads[2]{{{660,500}},{{940,500}}};
    bool on=false, armed=false;
    int wave=0, blocked=0, counters=0, pairs=0;
  } beacons_;
  void beaconStep(int ms);
  void flankWave();
  void riposte(const Unit& hero);
  void writeBeacons(json::Writer& w) const;
  struct Pact {
    bool on=false, lastStand=false;
    std::string day;
    unsigned seed=1;
    int charge=0, seq=0, agreedUntil=0, lastCast=0, uses=0, hopeUntil=0, freezeUntil=0, shatterAt=0;
    int kills=0, bosses=0, streak=0, best=0, killAt=-5000, nextPulse=0, nextSpirit=0;
    int rushAt=0, eventAt=24000, eventId=0, eventEnd=0, warningEnd=0, spawns=0, fliers=0;
    std::string initiator, pending, cast, caster;
    std::string_view event{}, hazard{};
    Point danger{};
    struct Spirit { Point pos; int until; };
    std::vector<Spirit> spirits;
    void add(int n) { charge=std::min(100,charge+n); }
  } pact_;
  bool finalRush() const {
    return pact_.rushAt && elapsed_>=pact_.rushAt;
  }
  void beginPact();
  void pactStep();
  void resolveDeaths();
  void pactCommand(Seat& seat, std::string_view spell, double seq);
  int attackPower(const Unit& u) const;
  void pactStrike(Unit& source, Unit& enemy, int power);
  void pactWave(Unit& unit, int index);
  void bonusSpawn(std::string_view kind, bool bounty);
  void mendCore(int amount);
  void writePact(json::Writer& w) const;
  bool eventIs(std::string_view key) const { return pact_.eventEnd>elapsed_ && pact_.event==key; }
  void rescue(int ms);
  void offerTides();
  void strike(Unit& source, Unit& enemy, int power);
  bool endless() const { return survival_ && night_ == 3; }
  bool fullTeamV3() const {
    return std::all_of(seats_.begin(), seats_.end(), [](const Seat& s){ return s.bot || s.v3; });
  }
  int waveNo_ = 0, nextWave_ = 5000, eventAt_ = 25000, eventEnd_ = 0, eventTree_ = -1;
  unsigned eventSeed_ = 1;
  int frame_ = 0, keyframe_ = -1;
  int keyframeAt_=0;
  std::unordered_map<std::string,WireUnit> baseline_;
  siege::UnitGrid grid_;
  siege::Field field_;
  std::vector<Seat> seats_;
  std::vector<Unit> units_;
  std::vector<Tree> trees_;
  std::vector<Effect> effects_;
  Order attackOrder_{{}, 0, 0, "drum"}, defendOrder_{{}, 0, 0, "ice"};
  Objective objective_;
  Ferry ferries_[2];
  bool concluded_ = false;
  int humans_ = 0;
  SiegeTides tides_;
  siege::Brain brain_;
  siege::PartnerCall partner_;
  int firstHit_ = -1, peakHit_ = 0, peakAt_ = 0, coreLoss_ = 0, criticalAt_ = -1;
  // 每种来源只累计一项，不保存整局逐帧流水。怪物可能在结算前阵亡，不能存 Unit 指针。
  struct CoreDamage {
    std::string kind;
    bool skill = false;
    int amount = 0;
  };
  std::vector<CoreDamage> sources_;
  CoreDamage recent_;
  std::string_view recentSide_;
  int strikeSeq_ = 0;  // 同一击持续多个快照；即使伤害相同，也只在真正命中时递增。
  int recentAt_ = -2000, recentPrevented_ = 0, prevented_ = 0, restored_ = 0;
  int nextBurn_ = 0;
  int serial_ = 0;
  std::string phase_ = "loading", winner_, reason_;
  Clock::time_point deadline_;
  // 对局内时间统一为开战后的毫秒数，加载和倒计时不消耗任何冷却。
  int remaining_ = 30000, elapsed_ = 0, snapshotMs_ = 0;
  int hp_ = 0, maxHp_ = 0, lastHit_ = 0, lastRegen_ = 0;
  int attackSource_ = 0, defendSource_ = 0, attackCap_ = 0, defendCap_ = 0, paidAt_ = 0;
  int nextThink_ = 250, nextDrop_ = 1000, nextBuild_ = 500;
  int plan_ = 0, wave_ = 0, followUps_ = 0, nextAltarDrop_ = 0;
  double lane_ = 0;
};

}  // namespace game
