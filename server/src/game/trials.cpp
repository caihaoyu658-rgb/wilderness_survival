#include "campaign_room.hpp"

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

void CampaignRoom::updateBossPhase(Clock::time_point now) {
  // 本场只生成一个首领。血线切换机关，不重置仇恨、已预警的攻击、弹幕或玩家冷却。
  for (auto& m : monsters_) {
    if (!m.alive || !m.stats->boss) continue;
    const int next = m.hp * 3 <= m.maxHp ? 3 : m.hp * 3 <= m.maxHp * 2 ? 2 : 1;
    if (next <= bossPhase_) return;
    bossPhase_ = next;
    beginTrial(now);
    // 金冠开场就有猎物。召唤仍受存活数量上限限制。
    if (trial_.kind == F::Bounty) m.lastSummonAt = now - Ms(m.stats->summonIntervalMs);
    return;
  }
  trial_ = {};
}

void CampaignRoom::beginTrial(Clock::time_point now) {
  auto kind = level().feature;
  if (bossMode()) {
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
        fireBullet(operatorId,b.x,b.y,std::cos(angle),std::sin(angle),500,620,b.damage+4,0);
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
