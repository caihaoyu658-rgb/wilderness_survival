#pragma once

#include "room.hpp"
#include "siege_field.hpp"

namespace game {

// 名单首位只持有进攻席位。其余席位控制英雄，出牌和移动均由服务端模拟，
// 不使用普通房间的客户端位置上报、装备和账号道具。
class SiegeRoom {
 public:
  SiegeRoom(Room::SendFn send, std::vector<JoinRequest> roster, int map, Clock::time_point now);
  bool accepts(const std::string& name) const;
  void join(ConnId id, const std::string& name);
  void leave(ConnId id);
  void message(ConnId id, const json::Value& msg);
  void tick(double dt, Clock::time_point now);
  bool empty() const;
  void refreshBalance();

 private:
  using Point = siege::Point;
  struct Seat {
    std::string name;
    ConnId conn = 0;
    bool ready = false;
    bool bot = false;
    int tree = -1;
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
    int inputUntil = 0, respawnAt = 0;
    std::string owner;  // 空串表示人机建造，允许真人守护者接手。
    int invested = 0;
    bool upgraded = false, forged = false;
    int stat(const char* field) const { return siegeValue(kind, field); }
    int effective(const char* field) const {
      const int value = stat(field);
      if (forged && std::string_view(field) == "maxHp") return (value * 135 + 50) / 100;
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
  };
  struct Order {
    Point pos;
    int expires = 0, ready = 0;
    std::string spell;
  };
  struct Objective {
    int round = 0, start = 0, progress = 0, boostUntil = 0;
    std::string owner;
    bool contested = false;
  };

  void init(const Seat& seat) const;
  void publish();
  void finish(std::string winner, std::string reason);
  void error(ConnId id, std::string_view reason) const;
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
  void writeStats(json::Writer& w, const Unit& u) const;
  Point altar() const;
  int buildRadius() const { return map_ == 1 ? 330 : 260; }
  void occupy(int ms);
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
  int regenAt() const;
  void step(int ms);
  void harvest(int ms);
  void defend(Unit& u);
  void invade(Unit& u, double dt);
  void damage(Unit& u, int amount);
  void hitCore(int amount);
  void heal(const Unit& source, Unit& target, int amount);

  Room::SendFn send_;
  int map_;
  siege::Field field_;
  std::vector<Seat> seats_;
  std::vector<Unit> units_;
  std::vector<Tree> trees_;
  std::vector<Effect> effects_;
  Order attackOrder_{{}, 0, 0, "drum"}, defendOrder_{{}, 0, 0, "ice"};
  Objective objective_;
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
