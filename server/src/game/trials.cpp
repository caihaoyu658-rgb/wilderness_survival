#include "campaign_room.hpp"
#include "zodiac.hpp"

#include <algorithm>
#include <cmath>
#include <numbers>

namespace game {
namespace {
using F = LevelFeature;
using Ms = std::chrono::milliseconds;

int remaining(Clock::time_point end, Clock::time_point now) {
  return static_cast<int>(std::max<long long>(0, std::chrono::duration_cast<Ms>(end - now).count()));
}

bool inside(const auto& unit, const auto& point) {
  return std::hypot(unit.x - point.x, unit.y - point.y) <= point.radius;
}
}  // namespace

bool CampaignRoom::bossBraced() const {
  if (!bossMode()) return false;
  const auto action = trial_.dragon.action;
  return strike_.kind != StrikeKind::Idle || action == DragonAction::Breath || action == DragonAction::Aim ||
         action == DragonAction::Dive || action == DragonAction::Nova;
}

void CampaignRoom::updateBoss(Clock::time_point now) {
  // 本场只生成一个首领。血线切换机关，不重置仇恨、已预警的攻击、弹幕或玩家冷却。
  for (auto& m : monsters_) {
    if (!m.alive || !m.stats->boss) continue;
    const int next = m.hp * 3 <= m.maxHp ? 3 : m.hp * 3 <= m.maxHp * 2 ? 2 : 1;
    if (next > bossPhase_) {
      bossPhase_ = next;
      beginTrial(now);
      // 金冠开场就有猎物。召唤仍受存活数量上限限制。
      if (trial_.kind == F::Bounty) m.lastSummonAt = now - Ms(m.stats->summonIntervalMs);
    }
    if (trial_.kind == F::Zodiac) updateZodiac(m, now);
    else if (m.type != MonsterType::Dragon) updateBossStrike(m, now);
    return;
  }
  trial_ = {};
  strike_ = {};
}

void CampaignRoom::updateBossStrike(Monster& boss, Clock::time_point now) {
  using K = StrikeKind;
  auto& s = strike_;
  auto warn = [&](K kind, int ms) {
    s.kind = kind;
    s.period = ms;
    s.next = now + Ms(ms);
    ++trial_.version;
  };
  auto finish = [&] {
    s = {};
    s.next = now + Ms(4800 - 650 * (bossPhase_ - 1));
    ++trial_.version;
  };
  // 星链只约束被点名者。越界就断，回到原地也不会重新连上。
  if (s.kind == K::Chains) {
    if (std::erase_if(s.points, [&](const BossStrike::Anchor& a) {
      auto* p = findPlayer(a.carrier);
      return !p || !p->alive || std::hypot(p->x-a.x, p->y-a.y) > s.radius;
    })) ++trial_.version;
    if (s.points.empty()) return finish();
  }
  if (now < s.next) return;
  const Attacker by{boss.id, Faction::Monsters};
  if (s.kind == K::Chains) {
    for (const auto& a : s.points)
      if (auto* p = findPlayer(a.carrier)) damagePlayer(*p, 3, by, now);
    return finish();
  }
  if (s.kind == K::Eclipse || s.kind == K::Echo) {
    const auto& a = s.points.front();
    for (auto& p : players_) {
      const double d = std::hypot(p.x-a.x,p.y-a.y);
      if (p.alive && d >= s.inner && d <= s.radius) damagePlayer(p, 2, by, now);
    }
    if (s.kind == K::Echo) return finish();
    // 原地翻转安全区，回到刚才的爆心或继续跑出外沿都能躲。
    s.inner = s.radius;
    s.radius = 220;
    return warn(K::Echo, 1150);
  }
  if (s.kind == K::Pack) {
    const auto& a = s.points.front();
    const double c = std::cos(s.angle), sn = std::sin(s.angle);
    for (auto& p : players_) {
      const double x = p.x-a.x, y = p.y-a.y;
      // 两条狼影在交点处也只判一次，以人物脚点为准。
      if (p.alive && std::min(std::abs(x*c+y*sn),std::abs(y*c-x*sn)) <= s.radius)
        damagePlayer(p, 2, by, now);
    }
    if (bossPhase_ < 3 || s.followUp) return finish();
    s.followUp = true;
  }

  // 绿洲结算前留出跑位时间，避免玩家必须同时离开与进入同一片区域。
  if (trial_.kind == F::Shade && remaining(trial_.next, now) < 3800) return;
  if (boss.type == MonsterType::Astrarch) {
    for (const auto& p : players_) if (p.alive) s.points.push_back({p.x,p.y,p.id});
    if (s.points.empty()) return;
    s.radius = 116;
    return warn(K::Chains, 2200 - 150 * (bossPhase_ - 1));
  }
  // 嘲讽优先，否则针对最远的玩家。狼影和蚀印都是地面魔法，不受普攻射程限制。
  auto* target = tauntTarget(boss);
  if (!target) {
    double farthest = -1;
    for (auto& p : players_) {
      if (!p.alive) continue;
      const double d = std::hypot(p.x-boss.x,p.y-boss.y);
      if (d > farthest) { target = &p; farthest = d; }
    }
  }
  if (!target) return finish();
  s.points = {{target->x,target->y,target->id}};
  if (boss.type == MonsterType::WolfKing) {
    // 刻意偏离水平和对角线，八向移动在狭长的栈道上也有出口。
    s.angle = (s.followUp ? -1 : 1) * std::numbers::pi / 8;
    s.radius = 32;
    return warn(K::Pack, s.followUp ? 1050 : 1300);
  }
  s.radius = 76;
  warn(K::Eclipse, 1250);
}

void CampaignRoom::summonSpirits(const Monster& boss, double x, double y, int count, Clock::time_point now) {
  // 本帧还在遍历 monsters_，召唤只入队。首领死亡后由 dismissOrphans 一并收走。
  const auto owned = [&](const Monster& m) { return m.alive && m.summoner == boss.id; };
  int space = 3 + bossPartySize_ - static_cast<int>(std::count_if(monsters_.begin(), monsters_.end(), owned)
      + std::count_if(pendingSpawns_.begin(), pendingSpawns_.end(), owned));
  if (!isWalkableTile(map_, tileOf(x), tileOf(y))) {
    x = boss.x;
    y = boss.y;
  }
  for (int i = 0; i < std::min(space, count); ++i) {
    auto [sx, sy] = spotNear(x, y, 2);
    auto spirit = makeMonster(MonsterType::Bat, sx, sy, bossPhase_ == 3 ? 2 : 1, now);
    spirit.aggro = spirit.alertSent = true;
    spirit.summoner = boss.id;
    pendingSpawns_.push_back(std::move(spirit));
  }
}

// 用已广播的几何位置结算。每个玩家每拍最多受一次伤，包括多条雷线的交点和重叠的毒圈。
// 返回 true 表示连招未完成，需要给下一拍单独预警。
bool CampaignRoom::resolveZodiac(Monster& boss, Clock::time_point now) {
  const auto& s = strike_;
  auto hit = [&](const Player& p) {
    if (s.kind == StrikeKind::ZLane) {
      for (size_t i = 1; i < s.points.size(); i += 2) {
        const auto& a = s.points[i-1];
        const auto& b = s.points[i];
        const double dx = b.x-a.x, dy = b.y-a.y;
        const double d2 = dx*dx + dy*dy;
        const double t = d2 > 0 ? std::clamp(((p.x-a.x)*dx + (p.y-a.y)*dy)/d2, 0., 1.) : 0;
        if (std::hypot(p.x-a.x-t*dx,p.y-a.y-t*dy) <= s.radius) return true;
      }
    } else {
      for (const auto& a : s.points) {
        const double d = std::hypot(p.x-a.x,p.y-a.y);
        if (d >= s.inner && d <= s.radius) return true;
      }
    }
    return false;
  };
  for (auto& p : players_) if (p.alive && hit(p)) damagePlayer(p, s.damage, {boss.id,Faction::Monsters}, now);

  auto land = [&](const BossStrike::Anchor& dest) {
    if (circleBlocked(map_, dest.x, dest.y, boss.stats->bodyRadius, world_.tileSize)) return;
    boss.x = dest.x;
    boss.y = dest.y;
    boss.moved = true;
  };
  // 让成功闪避的近战有反击窗口，避免落点技能与普通攻击同帧命中。
  boss.lastAttackAt = now;
  const auto& first = s.points.front();
  const auto& last = s.points.back();
  switch (level().challenge.zodiac->sign) {
    case Zodiac::Rat:
      for (int i = 0; i < bossPhase_; ++i) {
        const auto& hole = s.points[i % s.points.size()];
        summonSpirits(boss, hole.x, hole.y, 1, now);
      }
      break;
    case Zodiac::Ox:
      if (s.step == 0) land(last);
      return !s.step && bossPhase_ >= 2;
    case Zodiac::Tiger:
    case Zodiac::Dragon:
    case Zodiac::Snake:
    case Zodiac::Rooster:
      return !s.step && bossPhase_ >= 2;
    case Zodiac::Rabbit:
      land(first);
      return s.step + 1 < bossPhase_;
    case Zodiac::Horse:
      return !s.step && bossPhase_ == 3;
    case Zodiac::Goat: {
      // 留给玩家一整个周期清理幽灵，活到下一轮才会被吸收。
      int survivors = 0;
      for (auto& spirit : monsters_) if (spirit.alive && spirit.summoner == boss.id) {
        ++survivors;
        killMonster(spirit, "");
      }
      const int amount = std::min(boss.maxHp - boss.hp, survivors * 3);
      if (amount > 0) {
        boss.hp += amount;
        json::Writer w;
        w.beginObject().key("type").string("monsterMend").key("id").string(boss.id).key("target").string(boss.id)
            .key("hp").integer(boss.hp).key("amount").integer(amount).endObject();
        broadcast(w.str());
      }
      summonSpirits(boss, boss.x, boss.y, 1 + bossPhase_, now);
      break;
    }
    case Zodiac::Monkey:
      for (size_t i = 0; i < s.points.size(); i += 2)
        summonSpirits(boss, s.points[i].x, s.points[i].y, 1, now);
      break;
    case Zodiac::Dog:
      if (!s.step) summonSpirits(boss, first.x, first.y, bossPhase_, now);
      return s.step < (bossPhase_ == 3 ? 2 : 1);
    case Zodiac::Boar:
      if (!s.step) land(first);
      return s.step < (bossPhase_ == 1 ? 1 : 2);
  }
  return false;
}

void CampaignRoom::updateZodiac(Monster& boss, Clock::time_point now) {
  using K = StrikeKind;
  constexpr double pi = std::numbers::pi;
  auto& s = strike_;
  if (now < s.next) return;
  const int phase = bossPhase_;
  auto schedule = [&](int ms) {
    trial_.period = s.period = ms;
    trial_.next = s.next = now + Ms(ms);
    trial_.progress = s.step;
    ++trial_.version;
  };
  const bool casting = s.kind != K::Idle;
  if (casting && !resolveZodiac(boss, now)) {
    s = {};
    ++trial_.cycle;
    return schedule(3900 - 500 * phase);
  }

  const auto sign = level().challenge.zodiac->sign;
  auto* target = tauntTarget(boss);
  // 冥犬会追逐同一名猎物，其余连击允许坦克用嘲讽接走。
  if (!target && sign == Zodiac::Dog && casting) {
    target = findPlayer(s.points.front().carrier);
    if (target && !target->alive) target = nullptr;
  }
  if (!target) {
    double farthest = -1;
    for (auto& p : players_) {
      const double d = std::hypot(p.x - boss.x, p.y - boss.y);
      if (p.alive && d > farthest) { farthest = d; target = &p; }
    }
  }
  if (!target) {
    s = {};
    return schedule(1000);
  }

  auto prev = std::move(s);
  s = {};
  s.step = casting ? prev.step + 1 : 0;
  const auto& id = target->id;
  const double x = target->x, y = target->y;
  const double aim = std::atan2(y-boss.y, x-boss.x);
  const double side = (trial_.cycle % 2 ? -1 : 1);
  auto point = [&](double px, double py) { s.points.push_back({px,py,id}); };
  auto lane = [&](double cx, double cy, double angle, double half) {
    const double dx = half*std::cos(angle), dy = half*std::sin(angle);
    point(cx-dx,cy-dy);
    point(cx+dx,cy+dy);
  };
  auto warn = [&](K kind, double radius, int ms) {
    s.kind = kind;
    s.radius = radius;
    schedule(ms);
  };
  switch (sign) {
    case Zodiac::Rat: {
      point(x,y);
      for (int i = 0; i <= phase; ++i) {
        const double a = aim + pi/2 + 2*pi*i/(phase+1);
        point(x+118*std::cos(a),y+118*std::sin(a));
      }
      return warn(K::ZCircle, 48, 1300 - 70*phase);
    }
    case Zodiac::Ox: {
      if (s.step) {
        point(boss.x,boss.y);
        return warn(K::ZCircle, phase == 3 ? 127 : 105, 1100);
      }
      // 直冲不能越过水和墙。伤害线终点就是实际落点。
      const double range = std::min(610., std::hypot(x-boss.x,y-boss.y) + 78);
      const double ux = std::cos(aim), uy = std::sin(aim);
      double dist = 0;
      while (dist + 4 <= range && !circleBlocked(map_,boss.x+(dist+4)*ux,boss.y+(dist+4)*uy,
                                                boss.stats->bodyRadius,world_.tileSize)) dist += 4;
      point(boss.x,boss.y);
      point(boss.x+dist*ux,boss.y+dist*uy);
      s.damage = 3;
      return warn(K::ZLane, 36 + 4*phase, 1450 - 80*phase);
    }
    case Zodiac::Tiger: {
      s.angle = s.step ? prev.angle + pi/2 : aim + side*pi/8;
      for (int i = -1; i <= 1; ++i)
        lane(x - i*100*std::sin(s.angle), y + i*100*std::cos(s.angle), s.angle, 265);
      return warn(K::ZLane, 17 + 2*phase, s.step ? 1050 : 1250);
    }
    case Zodiac::Rabbit:
      point(x,y);
      return warn(K::ZCircle, 72 + 5*phase, s.step ? 920 : 1200);
    case Zodiac::Dragon:
      if (!s.step) {
        for (const auto& p : players_) if (p.alive) s.points.push_back({p.x,p.y,p.id});
        return warn(K::ZCircle, 78 + 6*phase, 1350);
      }
      for (const auto& a : prev.points) {
        lane(a.x,a.y,0,120 + 55*phase);
        lane(a.x,a.y,pi/2,120 + 55*phase);
      }
      return warn(K::ZLane, 26, 1200);
    case Zodiac::Snake:
      if (s.step) {
        const auto& center = prev.points[prev.points.size()/2];
        point(center.x,center.y);
        s.inner = 86;
        return warn(K::ZRing, 212, 1200);
      }
      for (int i = -1-phase; i <= 1+phase; ++i) {
        const double bend = side * 46*std::sin(i*1.25);
        point(x + 69*i*std::cos(aim) - bend*std::sin(aim), y + 69*i*std::sin(aim) + bend*std::cos(aim));
      }
      return warn(K::ZCircle, 47, 1350);
    case Zodiac::Horse: {
      const bool vertical = (trial_.cycle + s.step) % 2;
      const int span = phase == 1 ? 1 : 2;
      const double half = world_.width * world_.tileSize / 2;
      for (int i = -span; i <= span; ++i) {
        if (vertical) lane(x+i*146,half,pi/2,half);
        else lane(half,y+i*146,0,half);
      }
      return warn(K::ZLane, 32 + 3*phase, s.step ? 1050 : 1350);
    }
    case Zodiac::Goat:
      point(boss.x,boss.y);
      s.inner = 95;
      return warn(K::ZRing, 260 + 34*phase, 1500);
    case Zodiac::Monkey:
      for (int i = 0; i <= phase; ++i) {
        const double angle = aim + side*pi/6 + i*pi/(phase+1);
        lane(x,y,angle,186);
      }
      return warn(K::ZLane, 21, 1450);
    case Zodiac::Rooster: {
      const double step = .38;
      s.angle = s.step ? prev.angle + side*step/2 : aim;
      for (int i = -phase; i <= phase; ++i) {
        const double a = s.angle + i*step;
        point(boss.x,boss.y);
        point(boss.x+610*std::cos(a),boss.y+610*std::sin(a));
      }
      return warn(K::ZLane, 20, s.step ? 1000 : 1300);
    }
    case Zodiac::Dog:
      point(x,y);
      if (s.step == 2) s.damage = 3;
      return warn(K::ZCircle, 57 + 6*phase, s.step ? 830 : 1150);
    case Zodiac::Boar:
      if (!s.step) {
        point(x,y);
        s.damage = 3;
        return warn(K::ZCircle, 105 + 8*phase, 1450);
      }
      s.points = std::move(prev.points);
      s.inner = prev.radius;
      return warn(K::ZRing, s.inner + 125, 1100);
  }
}

void CampaignRoom::writeBossStrike(json::Writer& w, Clock::time_point now) const {
  constexpr const char* names[] = {"idle","pack","eclipse","echo","chains","zCircle","zRing","zLane"};
  const auto& s = strike_;
  w.key("strike").beginObject().key("kind").string(names[static_cast<int>(s.kind)]);
  if (const auto* z = level().challenge.zodiac) w.key("name").string(z->skill);
  w.key("period").integer(s.period).key("left").integer(remaining(s.next,now));
  w.key("radius").number(s.radius).key("inner").number(s.inner).key("angle").number(s.angle);
  w.key("points").beginArray();
  for (const auto& a : s.points)
    w.beginObject().key("x").number(a.x).key("y").number(a.y).key("carrier").string(a.carrier).endObject();
  w.endArray().endObject();
}

void CampaignRoom::beginTrial(Clock::time_point now) {
  auto kind = level().feature;
  if (kind == F::Zodiac) {
    // 跨阶段保留已锁定的招式、目标和剩余时间。仅缩短空闲期，不吞掉已发出的预警。
    trial_.kind = kind;
    if (bossPhase_ == 1) strike_.next = now + Ms(2400);
    else if (strike_.kind == StrikeKind::Idle) strike_.next = std::min(strike_.next, now + Ms(550));
    trial_.period = strike_.kind == StrikeKind::Idle ? remaining(strike_.next, now) : strike_.period;
    trial_.next = strike_.next;
    return;
  }
  if (bossMode()) {
    if (bossPhase_ == 1) strike_.next = now + Ms(2400);
    else if (strike_.kind == StrikeKind::Idle) strike_.next = std::min(strike_.next, now + Ms(500));
    if (bossPhase_ == 2) kind = level().challenge.middle;
    if (bossPhase_ == 3) kind = level().challenge.finale;
    if (level().twist == Twist::ClosingRing) {
      zoneFrom_ = zoneRadius(now);
      zoneTo_ = 320 - (bossPhase_ - 1) * 74;
      zoneShrinkStart_ = now;
      zoneShrinkEnd_ = now + Ms(10000);
      nextMeteorAt_ = now + Ms(1500);
    }
  }
  if (kind == F::Finale) kind = wave_ == 1 ? F::Bounty : wave_ == 2 ? F::Mirror : F::Beam;
  auto& t = trial_;
  t = {};
  const auto [x, y] = tileCenter(world_.width / 2, world_.height / 2);
  const double d = world_.tileSize;
  switch (kind) {
    case F::Dragon:
      t.dragon.id = monsters_.front().id;
      t.period = bossPhase_ == 1 ? 850 : 300;
      break;
    case F::Pearls:
      t.points = {{x,y,64}, {x-10*d,y,42}, {x,y-10*d,42}, {x+10*d,y,42}};
      break;
    case F::Escort: {
      const double dx = world_.theme == "reef" ? 12*d : 0, dy = dx ? 0 : -12*d;
      t.points = {{x-dx,y-dy,112}, {x+dx,y+dy,48}};
      break;
    }
    case F::Tide:
      t.points = {{0,y-3*d,80}};
      t.period = 7600;
      break;
    case F::Whirlpool:
      t.points = {{x-6*d,y,150}, {x+6*d,y,150}};
      t.period = 2500;
      break;
    case F::Tiles:
      t.points = {{x,y,128}}; // 棋盘格边长
      t.period = 3400;
      break;
    case F::Mirror:
      t.points = {{x-5*d,y,104}, {x+5*d,y,104}};
      if (bossMode() && bossPhase_ == 3) t.period = 5000;
      break;
    case F::Turrets:
      t.points = {{x-6*d,y,88}, {x+6*d,y,88}};
      t.period = 640;
      break;
    case F::Shade:
      t.points = {{x,y-6*d,148}};
      t.period = 6500;
      break;
    case F::Bounty:
    case F::Buds:
    case F::Chain:
      break;
    case F::Beam:
      t.points = {{x,y,94}};
      t.period = 9000; // 2 秒预警，再扫过半圈
      break;
    default: return;
  }
  t.kind = kind;
  t.next = now + Ms(t.period);
}

// 运珠和护送只检查目标。即使提前清空怪物，也不会跳过交付或让航灯自动到站。
void CampaignRoom::updateTransport(double dt, Clock::time_point now) {
  auto& t = trial_;
  auto& start = t.points.front();
  int before = t.progress;
  bool ambush = false;
  if (t.kind == F::Pearls) {
    for (size_t i = 1; i < t.points.size(); ++i) {
      auto& pearl = t.points[i];
      if (pearl.radius == 0) continue;
      auto* carrier = findPlayer(pearl.carrier);
      if (!carrier || !carrier->alive) {
        if (!pearl.carrier.empty()) {
          pearl.carrier.clear();
          ++t.version;
        }
        for (const auto& p : players_) {
          if (!p.alive || !inside(p, pearl)) continue;
          if (std::any_of(t.points.begin(), t.points.end(), [&](const Marker& a) { return a.carrier == p.id; })) continue;
          pearl.carrier = p.id;
          ++t.version;
          break;
        }
      } else if (inside(*carrier, start)) {
        pearl.carrier.clear();
        pearl.radius = 0;
        ++t.progress;
        ++t.version;
        for (auto& p : players_) healPlayer(p, 2);
      }
    }
    ambush = t.progress > before && t.progress < 3;
  } else {
    if (std::none_of(players_.begin(), players_.end(), [&](const Player& p) { return p.alive && inside(p, start); })) return;
    const auto& gate = t.points[1];
    double dx = gate.x - start.x, dy = gate.y - start.y;
    const double distance = std::hypot(dx,dy);
    const double step = std::min(distance, dt * 58);
    if (distance > 0) {
      start.x += dx * step / distance;
      start.y += dy * step / distance;
    }
    t.progress = std::clamp(static_cast<int>(100 * (1 - (distance - step) / (24 * world_.tileSize))), 0, 100);
    if (before != t.progress) ++t.version;
    ambush = (before < 30 && t.progress >= 30) || (before < 70 && t.progress >= 70);
  }
  if (!ambush) return;
  auto tiles = spawnCandidates();
  for (size_t i = 0; i < std::min(tiles.size(), players_.size() + 2); ++i)
    spawnMonster(i == 0 ? MonsterType::Charger : MonsterType::Bat, tiles[i], now);
}

void CampaignRoom::updateBatteries(Clock::time_point now) {
  auto& t = trial_;
  const bool turret = t.kind == F::Turrets;
  if (turret) {
    if (now < t.next) return;
    t.next = now + Ms(t.period);
  } else if (t.period && now >= t.next) {
    // 镜宫的终局两阵交替落在东西、南北走廊。每帧反射，不受换位时钟影响。
    for (auto& p : t.points) {
      const double dx = p.x - zoneX_;
      p.x = zoneX_ - (p.y - zoneY_);
      p.y = zoneY_ + dx;
    }
    ++t.version;
    ++t.cycle;
    t.next = now + Ms(t.period);
  }
  for (const auto& point : t.points) {
    Player* p = nearestAlivePlayer(point.x, point.y);
    if (!p || !inside(*p, point)) continue;
    const Attacker operatorId{p->id, Faction::Heroes};
    if (turret) {
      const Monster* target = nullptr;
      double dist = 490;
      for (const auto& m : monsters_) {
        if (!m.alive) continue;
        double range = std::hypot(m.x-point.x, m.y-point.y);
        if (range < dist) { target = &m; dist = range; }
      }
      if (!target) continue;
      double angle = std::atan2(target->y-point.y, target->x-point.x);
      fireBullet(operatorId, point.x, point.y, std::cos(angle), std::sin(angle), 680, 530, 7, 0, 48, 10);
    } else {
      // 先移除所有被截获的敌弹，再追加反射弹，避免向迭代中的 bullets_ 写入。
      std::vector<Bullet> caught;
      std::erase_if(bullets_, [&](const Bullet& b) {
        if (b.owner.faction != Faction::Monsters || !inside(b,point)) return false;
        caught.push_back(b);
        return true;
      });
      for (auto& b : caught) {
        json::Writer w;
        w.beginObject().key("type").string("bulletRemoved").key("id").integer(b.id).endObject();
        broadcast(w.str());
        const double angle = std::atan2(-b.vy,-b.vx);
        // 镜宫同时发射两层弹幕，平分反射加成，避免贴脸反射一轮直接跳过中间阶段。
        fireBullet(operatorId,b.x,b.y,std::cos(angle),std::sin(angle),500,620,b.damage+(bossMode()?2:4),0);
      }
    }
  }
}

void CampaignRoom::updateHunt(Clock::time_point now) {
  auto& t = trial_;
  if (t.kind == F::Bounty) {
    for (const auto& m : monsters_) {
      if (m.id != t.marked) continue;
      if (m.alive) return;
      if (auto* p = findPlayer(m.killedBy)) {
        explode({p->id,Faction::Heroes},m.x,m.y,215,12,30,now);
        for (auto& ally : players_) healPlayer(ally,1);
      }
      t.marked.clear();
      ++t.version;
      break;
    }
    // 远征最后标记首领，狼王战只标记随从，避免新召唤的狼无法获得金冠。
    for (const auto& m : monsters_) {
      if (!m.alive || (bossMode() && m.stats->boss)) continue;
      t.marked = m.id;
      ++t.version;
      if (!m.stats->boss) break;
    }
    return;
  }
  if (t.kind == F::Buds) {
    for (const auto& m : monsters_) {
      if (m.alive || !findPlayer(m.killedBy)) continue;
      t.points.push_back({m.x,m.y,80,{},now+Ms(3000)});
      ++t.version;
    }
    std::erase_if(t.points,[&](const Marker& b) {
      auto* picker = nearestAlivePlayer(b.x,b.y);
      if (picker && std::hypot(picker->x-b.x,picker->y-b.y) <= 38) healPlayer(*picker,1);
      else if (now < b.expires) return false;
      else explode({"bud",Faction::Monsters},b.x,b.y,b.radius,2,12,now);
      ++t.version;
      return true;
    });
    return;
  }
  if (t.progress && now >= t.next) {
    t.progress = 0;
    ++t.version;
  }
  // 一次齐射造成的连杀先全部计入，再结算雷击。雷击自身的伤害不重复触发。
  std::string killer;
  int strikes = 0;
  for (const auto& m : monsters_) {
    if (m.alive || !findPlayer(m.killedBy)) continue;
    if (!t.progress) t.next = now + Ms(5000);
    if (++t.progress == 4) {
      killer = m.killedBy;
      ++strikes;
      t.progress = 0;
    }
    ++t.version;
  }
  if (strikes) {
    t.cycle += strikes;
    for (auto& m : monsters_) damageMonster(m, 10*strikes, {killer,Faction::Heroes});
  }
}

void CampaignRoom::updateTrial(double dt, Clock::time_point now) {
  auto& t = trial_;
  switch (t.kind) {
    case F::Zodiac: return; // 单独由 updateBoss 推进，不使用场地机关的 points。
    case F::Dragon: return updateDragon(now);
    case F::Pearls: case F::Escort: return updateTransport(dt, now);
    case F::Turrets: case F::Mirror: return updateBatteries(now);
    case F::Chain: case F::Bounty: case F::Buds: return updateHunt(now);
    default: break;
  }
  const Attacker ground{"field",Faction::Nature};
  auto& a = t.points.front();
  const bool pulse = now >= t.next;
  const int elapsed = t.period - remaining(t.next, now);
  if (t.kind == F::Whirlpool) {
    for (const auto& well : t.points) {
      auto* p = nearestAlivePlayer(well.x,well.y);
      for (auto& m : monsters_) {
        if (!m.alive || !inside(m,well)) continue;
        const double pull = std::min(1.0,dt * 1.7);
        if (!m.stats->boss) pushMonster(m,(well.x-m.x)*pull,(well.y-m.y)*pull);
        if (pulse && p) damageMonster(m,7,{p->id,Faction::Heroes});
      }
    }
  } else if (t.kind == F::Tide) {
    // 1.6 秒预告，6 秒扫过地图；每人每浪只受伤一次。
    const double fraction = (elapsed - 1600) / 6000.0;
    const double front = (t.cycle%2 ? 1-fraction : fraction) * world_.width * world_.tileSize;
    for (auto& p : players_) {
      if (!p.alive || fraction < 0 || std::abs(p.x-front)>25 || std::abs(p.y-a.y)<=a.radius) continue;
      if (now >= t.hitUntil[p.id]) {
        damagePlayer(p,2,ground,now);
        t.hitUntil[p.id] = t.next;
      }
    }
    if (pulse) a.y = zoneY_ + (t.cycle%2 ? -3 : 3)*world_.tileSize;
  } else if (t.kind == F::Beam && elapsed >= 2000) {
    const double angle = (elapsed - 2000) * std::numbers::pi / 7000;
    for (auto& p : players_) {
      if (!p.alive || inside(p,a) || now < t.hitUntil[p.id]) continue;
      const double side = (p.x-a.x)*std::sin(angle) - (p.y-a.y)*std::cos(angle);
      if (std::abs(side) > 20) continue;
      damagePlayer(p,2,ground,now);
      t.hitUntil[p.id] = now + Ms(1200);
    }
  } else if (t.kind == F::Tiles && pulse) {
    auto unsafe = [&](const auto& unit) {
      return (static_cast<int>(unit.x/a.radius) + static_cast<int>(unit.y/a.radius) + t.cycle) % 2 == 0;
    };
    for (auto& p : players_) if (unsafe(p)) damagePlayer(p,2,ground,now);
    for (auto& m : monsters_) {
      if (!m.alive || !unsafe(m)) continue;
      // 地刺辅助清小怪，首领归玩家收尾，保留首领掉落。
      damageMonster(m,m.stats->boss ? std::min(6,m.hp-1) : 6,ground);
    }
  } else if (t.kind == F::Shade && pulse) {
    for (auto& p : players_) if (!inside(p,a)) damagePlayer(p,3,ground,now);
    if (bossMode()) {
      // 近战也能隔着水域还击。多人共同守住绿洲时只触发一次，威力按开局人数计算。
      auto* keeper = nearestAlivePlayer(a.x, a.y);
      if (keeper && inside(*keeper, a)) {
        for (const auto& m : monsters_) {
          if (!m.alive || !m.stats->boss) continue;
          explode({keeper->id, Faction::Heroes}, m.x, m.y, 120, 8 + 3 * (bossPartySize_ - 1), 0, now);
          break;
        }
      }
    }
    const double d = 6*world_.tileSize;
    a.x = zoneX_ + (t.cycle%2 ? 0 : t.cycle%4 == 0 ? d : -d);
    a.y = zoneY_ + (t.cycle%2 == 0 ? 0 : t.cycle%4 == 1 ? d : -d);
  }
  if (pulse) {
    ++t.cycle;
    ++t.version;
    t.next = now + Ms(t.period);
  }
}

void CampaignRoom::writeTrial(json::Writer& w, Clock::time_point now) const {
  const auto& t = trial_;
  w.key("trial").beginObject().key("kind").string(featureName(t.kind));
  w.key("cycle").integer(t.cycle).key("progress").integer(t.progress);
  w.key("period").integer(t.period).key("left").integer(remaining(t.next,now));
  if (t.kind == F::Dragon) writeDragon(w);
  if (bossBraced()) w.key("braced").boolean(true);
  if (strike_.kind != StrikeKind::Idle) writeBossStrike(w, now);
  if (!t.marked.empty()) w.key("marked").string(t.marked);
  w.key("points").beginArray();
  for (const auto& a : t.points) {
    w.beginObject().key("x").number(a.x).key("y").number(a.y).key("radius").number(a.radius);
    if (!a.carrier.empty()) w.key("carrier").string(a.carrier);
    if (a.expires != Clock::time_point{}) w.key("left").integer(remaining(a.expires,now));
    w.endObject();
  }
  w.endArray().endObject();
}

}  // namespace game
