#include "room.hpp"

#include <algorithm>
#include <cmath>
#include <numbers>

#include "../util/log.hpp"
#include "../util/crypto.hpp"
#include "pathfinding.hpp"

namespace game {

namespace {

/** 坐标保留 1 位小数、方向保留 3 位小数再发送，减小消息体积 */
double round1(double v) {
  return std::round(v * 10) / 10;
}

double round3(double v) {
  return std::round(v * 1000) / 1000;
}

long long msLeft(Clock::time_point until, Clock::time_point now) {
  return std::max<long long>(0, std::chrono::duration_cast<std::chrono::milliseconds>(until - now).count());
}

}  // namespace

const char* teamName(Faction faction) {
  if (faction == Faction::Gold) return "gold";
  return faction == Faction::Blue ? "blue" : "red";
}

Room::Room(std::string mode, WorldConfig world, SendFn send)
    : mode_(std::move(mode)),
      world_(std::move(world)),
      map_(generateMap(world_.width, world_.height, world_.seed)),
      send_(std::move(send)),
      rng_(std::random_device{}()) {}

Room::Player* Room::findPlayer(const std::string& id) {
  auto it = std::find_if(players_.begin(), players_.end(), [&](const Player& p) { return p.id == id; });
  return it == players_.end() ? nullptr : &*it;
}

std::string Room::newPlayerId() {
  static const char* hex = "0123456789abcdef";
  std::uniform_int_distribution<int> digit(0, 15);
  std::string id(16, '0');
  for (char& c : id) c = hex[digit(rng_)];
  return id;
}

std::pair<double, double> Room::tileCenter(int tx, int ty) const {
  return {(tx + 0.5) * world_.tileSize, (ty + 0.5) * world_.tileSize};
}

std::pair<double, double> Room::clearSpot(int minTx, int maxTx, int minTy, int maxTy) {
  minTx = std::max(minTx, 1);
  minTy = std::max(minTy, 1);
  maxTx = std::min(maxTx, world_.width - 2);
  maxTy = std::min(maxTy, world_.height - 2);
  if (minTx <= maxTx && minTy <= maxTy) {
    std::uniform_int_distribution<int> randX(minTx, maxTx);
    std::uniform_int_distribution<int> randY(minTy, maxTy);
    for (int attempt = 0; attempt < 300; attempt++) {
      int tx = randX(rng_);
      int ty = randY(rng_);
      bool clear = true;
      for (int dy = -1; dy <= 1 && clear; dy++) {
        for (int dx = -1; dx <= 1 && clear; dx++) clear = isWalkable(map_[ty + dy][tx + dx]);
      }
      if (clear) return tileCenter(tx, ty);
    }
  }
  // 地图中心附近一定是空地（生成地图时保证），作为兜底
  return tileCenter(world_.width / 2, world_.height / 2);
}

std::string Room::join(ConnId conn, const JoinRequest& req) {
  Player p;
  p.id = newPlayerId();
  p.conn = conn;
  p.name = req.name;
  p.role = req.role;
  p.attackMs = roleConfig(p.role).cooldownMs;
  p.hp = p.maxHp = roleConfig(req.role).maxHp;
  p.account = req.account;
  if (p.account) {
    const auto& build = p.account->buildFor(p.role);
    p.skills = build.skills;
    if (!isAdventure()) std::erase(p.skills, SkillType::Taunt);
    p.item = build.item;
  }
  p.skillReadyAt.assign(p.skills.size(), Clock::time_point{});
  placeNewPlayer(p, req);
  if (isAdventure() && p.resumeKey.empty()) p.resumeKey = util::randomHex(16);
  players_.push_back(p);
  sendWelcome(p);
  announceJoin(p);
  return p.id;
}

bool Room::rebind(const std::string& playerId, ConnId oldConn, ConnId newConn, std::string_view key) {
  Player* p = findPlayer(playerId);
  if (!p || key.empty() || key != p->resumeKey || p->conn != oldConn) return false;
  p->conn = newConn;
  sendWelcome(*p);
  return true;
}

void Room::sendWelcome(const Player& p) const {
  json::Writer w;
  w.beginObject().key("type").string("welcome").key("selfId").string(p.id).key("mode").string(mode_);
  if (!p.resumeKey.empty()) w.key("resumeKey").string(p.resumeKey);
  w.key("bullets").beginArray();
  for (const auto& b : bullets_) writeBullet(w, b);
  w.endArray();
  w.key("world");
  writeWorld(w);
  w.key("players").beginArray();
  for (const Player& other : players_) writePlayer(w, other);
  w.endArray();
  w.key("monsters").beginArray();
  for (const Monster& m : monsters_) {
    if (m.alive) writeMonster(w, m);
  }
  w.endArray();
  writeWelcomeExtras(w);
  w.key("mines").beginArray();
  for (const Mine& m : mines_) {
    w.beginObject().key("id").integer(m.id).key("ownerId").string(m.owner.id);
    w.key("x").number(round1(m.x)).key("y").number(round1(m.y)).endObject();
  }
  w.endArray();
  w.key("loadout");
  writeLoadout(w, p);
  w.endObject();
  send_(p.conn, w.str());
}

void Room::announceJoin(const Player& p) {
  const auto conn = p.conn;
  json::Writer joined;
  joined.beginObject().key("type").string("playerJoined").key("player");
  writePlayer(joined, p);
  joined.endObject();
  broadcast(joined.str(), conn);

  std::string where = label();
  if (p.faction == Faction::Red) where += "·红队";
  if (p.faction == Faction::Blue) where += "·蓝队";
  util::log("[加入] " + p.name + "（" + roleConfig(p.role).name + "）→ " + where + "，共 " +
            std::to_string(players_.size()) + " 人");
}

void Room::leave(const std::string& playerId, bool voluntary) {
  auto it = std::find_if(players_.begin(), players_.end(), [&](const Player& p) { return p.id == playerId; });
  if (it == players_.end()) return;
  std::string name = it->name;
  onLeaving(*it, voluntary);
  players_.erase(it);

  json::Writer w;
  w.beginObject().key("type").string("playerLeft").key("id").string(playerId).endObject();
  broadcast(w.str());
  util::log("[离开] " + name + " ← " + label() + "，剩 " + std::to_string(players_.size()) + " 人");
}

bool Room::move(const std::string& playerId, double x, double y, std::optional<double> epoch) {
  // 切换关卡前发出、切换之后才到达的移动消息，坐标属于旧地图，直接丢弃
  if (epoch && *epoch != epoch_) return true;
  Player* p = findPlayer(playerId);
  // 已被击败的玩家上报的位置一律忽略
  if (!p || !p->alive) return true;
  const double cost = std::hypot(x - p->x, y - p->y);
  double walking = cost;
#ifndef WS_TEST_POSITIONS
  auto& motion = p->motion;
  const auto now = combatTime();
  const auto& cfg = gameConfig();
  const double speed = cfg.playerSpeed * roleConfig(p->role).speed *
      (now < motion.hasteUntil ? itemConfig(ItemType::Haste).speedScale : 1.0) *
      (now < motion.slowUntil ? rules::kSlowFactor : 1.0);
  // 最多累计 320ms 的移动，容纳弱网合包和小数舍入；不能靠高频小包叠加容差。
  const double elapsed = std::chrono::duration<double>(now - motion.checkedAt).count();
  motion.checkedAt = now;
  motion.credit = std::min(speed * .32 + 2, motion.credit + elapsed * speed * 1.025);
  if (now >= motion.extraUntil) motion.extra = 0;
  const double radius = std::max(1.0, cfg.playerRadius - 1.0);
  if (!std::isfinite(cost) || cost > motion.credit + motion.extra ||
      !clearPath(map_, p->x, p->y, x, y, radius, world_.tileSize)) {
    json::Writer w;
    w.beginObject().key("type").string("positionCorrection").key("epoch").integer(epoch_)
        .key("x").number(p->x).key("y").number(p->y).endObject();
    send_(p->conn, w.str());
    return false;
  }
  const double bonus = std::min(cost, motion.extra);
  walking -= bonus;  // 扣掉服务端击退等额外位移，不能被怪物推着刷奖励。
  motion.extra -= bonus;
  motion.credit -= cost - bonus;
#endif
  if (countsParticipation()) p->participation.walked += walking;
  p->x = std::clamp(x, 0.0, world_.width * world_.tileSize);
  p->y = std::clamp(y, 0.0, world_.height * world_.tileSize);
  p->moved = true;
  return true;
}

void Room::attack(const std::string& playerId, double dirX, double dirY, std::optional<double> fromX,
                  std::optional<double> fromY, Clock::time_point now) {
  Player* p = findPlayer(playerId);
  if (!p || !p->alive) return;
  const RoleConfig& role = roleConfig(p->role);
  // 狂热期间攻击间隔减半
  const double cooldownScale = now < p->rageUntil ? rules::kRageCooldownScale : 1.0;
  // 容忍网络到达时刻的小幅抖动，提前量计入下一次冷却，连发平均攻速不变。
  const auto cooldown = std::chrono::milliseconds(static_cast<long long>(p->attackMs * cooldownScale));
  const auto ready = p->lastAttackAt + cooldown;
  if (now + std::min(cooldown / 5, std::chrono::milliseconds(35)) < ready) return;
  double len = std::sqrt(dirX * dirX + dirY * dirY);
  if (len < 1e-6) return;
  p->lastAttackAt = std::max(now, ready);
  if (countsParticipation()) p->participation.acted = true;

  auto [x, y] = actionOrigin(*p, fromX, fromY);
  const Attacker self{p->id, p->faction};
  const double dx = dirX / len, dy = dirY / len;
  const double radius = gameConfig().playerRadius;
  const bool third = isAdventure() && ++p->shot % 3 == 0;
  const auto* gear = third ? relicByKey(p->run.relic) : nullptr;
  const auto& perks = p->run.perks;
  const int damage = role.damage + p->bonusDamage + (gear ? gear->thirdDamage : 0)
                     + (third && perks.has("ember") ? 2 : 0);
  // 只在通过冷却检查的普攻入口触发。副箭、连锁、技能和关卡雷击均不再次计数。
  if (third && perks.has("frost")) {
    const auto until = now + std::chrono::milliseconds(1200);
    for (auto& m : monsters_) {
      if (!m.alive || m.stats->boss || m.slowUntil >= until || std::hypot(m.x - x, m.y - y) > 190 ||
          !lineOfSight(map_, x, y, m.x, m.y, world_.tileSize)) continue;
      m.slowUntil = until;
      json::Writer slow;
      slow.beginObject().key("type").string("slowed").key("id").string(m.id).key("ms").integer(1200).endObject();
      broadcast(slow.str());
    }
  }
  if (mode_ == "campaign" && p->shot % 4 == 0 && perks.has("storm")) {
    strikePath(self, x, y, dx, dy, {200, 115, 2, 3}, now);
  }
  if (role.ranged) {
    if (third && p->role == Role::Sol) {
      strikePath(self, x, y, dx, dy, {role.bulletRange, 13, damage + 2}, now);
      return;
    }
    if (third && p->role == Role::Fox) {
      // 副箭不重复计算第三击加成，保留一半主手加伤。
      for (double side : {-1.0, 1.0}) {
        const double angle = std::atan2(dy, dx) + side * std::numbers::pi / 12;
        fireBullet(self, x, y, std::cos(angle), std::sin(angle), role.bulletSpeed, role.bulletRange,
                   role.damage + p->bonusDamage / 2, radius);
      }
    }
    // 法师在远征中每三次普攻释放一枚强化法球
    const bool surge = third && p->role == Role::Mage;
    fireBullet(self, x, y, dx, dy, role.bulletSpeed, role.bulletRange, damage + (surge ? 1 : 0), radius,
               role.blastRadius * (surge ? 1.4 : 1.0),
               role.knockback);
    return;
  }
  // 出手时向前突进的职业（刺客），判定位置跟着客户端的突进一起前移，遇到障碍物就停下
  if (role.lunge > 0) {
    p->motion.grant(role.lunge, now);
    std::tie(x, y) = slide(x, y, radius, dx * role.lunge, dy * role.lunge);
  }
  meleeAttack(self, x, y, radius, dx, dy, role.range, role.arcDeg, damage, role.knockback, now);
  if (third && p->role == Role::Smith) strikePath(self, x, y, dx, dy, {145, 125, 2, 4}, now);
}

void Room::strikePath(const Attacker& by, double x, double y, double dx, double dy, Strike cast, Clock::time_point now) {
  struct Body {
    double x, y, radius;
    Player* player;
    Monster* monster;
    bool hit = false;
  };
  std::vector<Body> targets;
  for (auto& p : players_) {
    if (p.alive && p.faction != by.faction) targets.push_back({p.x, p.y, gameConfig().playerRadius, &p, nullptr});
  }
  for (auto& m : monsters_) {
    if (m.alive) targets.push_back({m.x, m.y, m.stats->radius, nullptr, &m});
  }

  json::Writer w;
  w.beginObject().key("type").string("strikePath").key("id").string(by.id);
  w.key("skill").string(cast.jumps ? "chain" : "beam").key("radius").number(cast.radius).key("path").beginArray();
  auto point = [&](double px, double py) {
    w.beginObject().key("x").number(round1(px)).key("y").number(round1(py)).endObject();
  };
  point(x, y);
  if (cast.jumps) {
    // 每次跳跃只找相邻且可见的新目标，避免两只怪来回触发。
    for (int i = 0; i < cast.jumps; ++i) {
      double best = i == 0 ? cast.range : cast.radius;
      Body* next = nullptr;
      for (auto& t : targets) {
        if (t.hit) continue;
        const double distance = std::hypot(t.x - x, t.y - y);
        if (distance > best || !lineOfSight(map_, x, y, t.x, t.y, world_.tileSize)) continue;
        next = &t;
        best = distance;
      }
      if (!next) break;
      next->hit = true;
      x = next->x;
      y = next->y;
      point(x, y);
    }
  } else {
    double length = 0;
    while (length < cast.range) {
      const double d = std::min(length + 4, cast.range);
      if (blocksBullet(map_, x + dx * d, y + dy * d, world_.tileSize)) break;
      length = d;
    }
    point(x + dx * length, y + dy * length);
    for (auto& t : targets) {
      const double along = (t.x - x) * dx + (t.y - y) * dy;
      const double across = (t.x - x) * dy - (t.y - y) * dx;
      t.hit = along >= -t.radius && along <= length + t.radius && std::abs(across) <= cast.radius + t.radius &&
              lineOfSight(map_, x, y, t.x, t.y, world_.tileSize);
    }
  }
  w.endArray().endObject();
  broadcast(w.str());
  for (const auto& t : targets) {
    if (!t.hit) continue;
    if (t.player) damagePlayer(*t.player, cast.damage, by, now);
    else damageMonster(*t.monster, cast.damage, by);
  }
}

std::pair<double, double> Room::actionOrigin(const Player& p, std::optional<double> fromX,
                                           std::optional<double> fromY) const {
  // 服务端记录的位置最多晚一次上报（50ms），客户端随攻击附带的实时位置更准；
  // 但相差太远说明数据不可信（或是切换关卡前的旧消息），这时用服务端记录的位置
  if (fromX && fromY) {
    const double ddx = *fromX - p.x, ddy = *fromY - p.y;
    double limit = rules::kMaxAttackOriginDrift;
#ifndef WS_TEST_POSITIONS
    limit = std::min(limit, gameConfig().playerSpeed * roleConfig(p.role).speed * .12 + 2);
    if (std::hypot(ddx, ddy) <= limit &&
        clearPath(map_, p.x, p.y, *fromX, *fromY, std::max(1.0, gameConfig().playerRadius - 1), world_.tileSize))
#else
    if (std::hypot(ddx, ddy) <= limit)
#endif
      return {*fromX, *fromY};
  }
  return {p.x, p.y};
}

void Room::clearEnemyBullets(Faction side, double x, double y, double radius) {
  std::erase_if(bullets_, [&](const Bullet& b) {
    if (b.owner.faction == side || std::hypot(b.x - x, b.y - y) > radius) return false;
    json::Writer removed;
    removed.beginObject().key("type").string("bulletRemoved").key("id").integer(b.id).endObject();
    broadcast(removed.str());
    return true;
  });
}

void Room::slowEnemies(Faction side, double x, double y, double radius, int durationMs, Clock::time_point now) {
  auto slow = [&](const std::string& id) {
    json::Writer s;
    s.beginObject().key("type").string("slowed").key("id").string(id).key("ms").integer(durationMs).endObject();
    broadcast(s.str());
  };
  const auto until = now + std::chrono::milliseconds(durationMs);
  for (Player& p : players_) {
    if (p.alive && p.faction != side && p.motion.slowUntil < until &&
        std::hypot(p.x - x, p.y - y) <= radius + gameConfig().playerRadius) {
      p.motion.slowUntil = until;
      slow(p.id);
    }
  }
  for (auto& m : monsters_) {
    // 短暂的潮浪减速不能覆盖冰霜新星剩下的更长时间。
    if (m.alive && m.slowUntil < until && std::hypot(m.x - x, m.y - y) <= radius + m.stats->radius) {
      m.slowUntil = until;
      slow(m.id);
    }
  }
}

void Room::syncBackshot(const std::string& playerId) {
  const Player* p = findPlayer(playerId);
  if (!p || p->role != Role::Shooter) return;
  json::Writer w;
  w.beginObject().key("type").string("backshotCooldown").key("remainingMs").integer(msLeft(p->backshotReadyAt, combatTime()));
  send_(p->conn, w.endObject().str());
}

void Room::recordKill(Player& killer) {
  ++killer.kills;
  const auto now = combatTime();
  if (killer.role != Role::Shooter || killer.backshotReadyAt <= now) return;
  killer.backshotReadyAt = std::max(now, killer.backshotReadyAt - std::chrono::milliseconds(rules::kBackshotKillReductionMs));
  syncBackshot(killer.id);
}

void Room::backshot(const std::string& playerId, double dirX, double dirY, Clock::time_point now) {
  Player* p = findPlayer(playerId);
  if (!p || p->role != Role::Shooter) return;
  const double len = std::hypot(dirX, dirY);
  if (!p->alive || now < p->backshotReadyAt || !std::isfinite(len) || len < 1e-6) {
    syncBackshot(playerId);
    return;
  }
  const double dx = dirX / len, dy = dirY / len;
  const double fromX = p->x, fromY = p->y;
  const double radius = gameConfig().playerRadius;
  const double distance = rules::kBackshotTiles * world_.tileSize;
  // 沿直线逐像素检查，撞墙就停，避免斜向滑墙改变回射路线。直接结算位移，不发额外移动额度。
  const int steps = static_cast<int>(std::ceil(distance));
  for (int i = 1; i <= steps; ++i) {
    const double d = distance * i / steps;
    const double x = fromX + d * dx, y = fromY + d * dy;
    if (circleBlocked(map_, x, y, radius, world_.tileSize)) break;
    p->x = x;
    p->y = y;
  }
  p->moved = true;
  p->backshotReadyAt = now + std::chrono::milliseconds(rules::kBackshotCooldownMs);
  if (countsParticipation()) p->participation.acted = true;

  json::Writer w;
  w.beginObject().key("type").string("backshotUsed").key("id").string(p->id).key("epoch").integer(epoch_);
  w.key("fromX").number(fromX).key("fromY").number(fromY).key("x").number(p->x).key("y").number(p->y);
  w.key("dirX").number(dx).key("dirY").number(dy).key("cooldown").integer(rules::kBackshotCooldownMs);
  broadcast(w.endObject().str());

  // 复用射手的弹道和伤害，独立于普攻计时及每第三击效果。
  const auto& role = roleConfig(p->role);
  fireBullet({p->id, p->faction}, p->x, p->y, -dx, -dy, role.bulletSpeed, role.bulletRange,
             role.damage + p->bonusDamage, radius, role.blastRadius, role.knockback);
  finishSkill(*p, now);
}

void Room::finishSkill(Player& p, Clock::time_point now) {
  if (const auto* gear = relicByKey(p.run.relic)) healPlayer(p, gear->skillHeal);
  afterSkill(p, now);
}

void Room::useSkill(const std::string& playerId, int slot, double dirX, double dirY, std::optional<double> fromX,
                    std::optional<double> fromY, Clock::time_point now) {
  Player* p = findPlayer(playerId);
  if (!p || !p->alive || slot < 0 || slot >= static_cast<int>(p->skills.size())) return;
  if (now < p->skillReadyAt[slot]) return;
  const SkillType type = p->skills[slot];
  const SkillConfig& sk = skillConfig(type);
  const int cooldown = sk.cooldownMs * (100 - p->skillHaste) / 100;
  p->skillReadyAt[slot] = now + std::chrono::milliseconds(cooldown);
  if (countsParticipation()) p->participation.acted = true;
  auto [x, y] = actionOrigin(*p, fromX, fromY);
  double len = std::sqrt(dirX * dirX + dirY * dirY);
  if (len < 1e-6) {
    dirX = 1;
    dirY = 0;
    len = 1;
  }

  // 先广播"放了什么技能"（客户端播放动画、开始冷却），再结算效果
  json::Writer w;
  w.beginObject().key("type").string("skillUsed").key("id").string(p->id).key("skill").string(sk.key);
  w.key("slot").integer(slot).key("x").number(round1(x)).key("y").number(round1(y));
  w.key("dirX").number(round3(dirX / len)).key("dirY").number(round3(dirY / len));
  w.key("cooldown").integer(cooldown);
  if (type == SkillType::Shield || type == SkillType::Rage || type == SkillType::Aegis || type == SkillType::Taunt) w.key("ms").integer(sk.durationMs);
  if (type == SkillType::Taunt) {
    w.key("targets").beginArray();
    for (auto& m : monsters_) {
      if (!m.alive || std::hypot(m.x-x, m.y-y) > sk.radius) continue;
      m.tauntedBy = p->id;
      m.tauntedUntil = now + std::chrono::milliseconds(sk.durationMs);
      // 不向圈外继续传递警报，也不改写已经开始蓄力的攻击方向。
      m.aggro = m.alertSent = true;
      w.string(m.id);
    }
    w.endArray();
  }
  if (type == SkillType::Aegis) {
    w.key("allies").beginArray();
    const auto until = now + std::chrono::milliseconds(sk.durationMs);
    for (auto& ally : players_) {
      if (!ally.alive || ally.faction != p->faction || std::hypot(ally.x - x, ally.y - y) > sk.radius) continue;
      ally.shieldUntil = std::max(ally.shieldUntil, until);
      w.string(ally.id);
    }
    w.endArray();
  }
  w.endObject();
  broadcast(w.str());

  switch (type) {
    case SkillType::Taunt:
    case SkillType::Count: break;
    case SkillType::Chain:
    case SkillType::Beam:
      strikePath({p->id, p->faction}, x, y, dirX / len, dirY / len,
                 {sk.range, sk.radius, sk.amount + (isAdventure() ? sk.campaignBonus : 0), sk.count}, now);
      break;
    case SkillType::Aegis:
      clearEnemyBullets(p->faction, x, y, sk.radius);
      break;
    case SkillType::Dash:
      p->motion.grant(sk.distance, now);
      break;
    case SkillType::Heal:
      for (Player& q : players_) {
        const double dx = q.x - x, dy = q.y - y;
        if (q.alive && q.faction == p->faction && dx * dx + dy * dy <= sk.radius * sk.radius) healPlayer(q, sk.amount);
      }
      break;
    case SkillType::Star:
    case SkillType::Nova: {
      constexpr double pi = 3.141592653589793;
      const double aim = std::atan2(dirY, dirX);
      for (int i = 0; i < sk.count; ++i) {
        const double angle = aim + (type == SkillType::Nova ? 2 * pi * i / sk.count
            : sk.spread * pi / 180 * (static_cast<double>(i) / (sk.count - 1) - 0.5));
        fireBullet({p->id, p->faction}, x, y, std::cos(angle), std::sin(angle),
                   sk.speed, sk.range, sk.amount, gameConfig().playerRadius);
      }
      break;
    }
    case SkillType::Vortex:
    case SkillType::Shockwave:
      explode({p->id, p->faction}, x, y, sk.radius, sk.amount, sk.knockback, now);
      break;
    case SkillType::Shield:
      p->shieldUntil = std::max(p->shieldUntil, now + std::chrono::milliseconds(sk.durationMs));
      break;
    case SkillType::Rage:
      p->rageUntil = now + std::chrono::milliseconds(sk.durationMs);
      break;
    case SkillType::Frost:
      // 先给圈里的敌人减速（广播 slowed，客户端把它们染成冰蓝色；被减速的玩家自己的客户端放慢移动），再炸
      slowEnemies(p->faction, x, y, sk.radius, sk.durationMs, now);
      explode({p->id, p->faction}, x, y, sk.radius, sk.amount, 0, now);
      break;
  }
  finishSkill(*p, now);
}

bool Room::useItem(const std::string& playerId, double dirX, double dirY, std::optional<double> fromX,
                   std::optional<double> fromY, Clock::time_point now) {
  Player* p = findPlayer(playerId);
  if (!p || !p->account || !p->item || now < p->itemReadyAt) return false;
  const ItemType type = *p->item;
  const ItemConfig& it = itemConfig(type);
  // 复活十字只能倒下时用（全队覆没、等待重开本关时不行）；其他道具只能活着时用，药水满血时不浪费
  if (type == ItemType::Revive ? (p->alive || !canRespawn()) : !p->alive) return false;
  if (type == ItemType::Potion && p->hp >= p->maxHp) return false;
  if (!accounts().consumeItem(*p->account, type)) return false;
  if (countsParticipation()) p->participation.acted = true;
  p->itemReadyAt = now + std::chrono::milliseconds(rules::kItemCooldownMs);

  auto [x, y] = p->alive ? actionOrigin(*p, fromX, fromY) : std::pair{p->x, p->y};
  // 炸弹落点：朝瞄准点扔，最远 range
  double tx = x, ty = y;
  if (type == ItemType::Bomb) {
    const double len = std::sqrt(dirX * dirX + dirY * dirY);
    if (len > 1e-6) {
      const double dist = std::min(len, it.range);
      std::tie(tx, ty) = clampToWorld(x + dirX / len * dist, y + dirY / len * dist, 0);
    }
  }

  json::Writer w;
  w.beginObject().key("type").string("itemUsed").key("id").string(p->id).key("item").string(it.key);
  w.key("x").number(round1(x)).key("y").number(round1(y)).key("tx").number(round1(tx)).key("ty").number(round1(ty));
  w.key("left").integer(p->account->itemCount(type)).endObject();
  broadcast(w.str());

  switch (type) {
    case ItemType::Potion:
      healPlayer(*p, it.heal);
      break;
    case ItemType::Bomb:
      explode({p->id, p->faction}, tx, ty, it.radius, it.damage, it.knockback, now);
      break;
    case ItemType::Revive:
      revive(*p, p->x, p->y, p->maxHp);
      break;
    case ItemType::Haste:
      p->motion.hasteUntil = now + std::chrono::milliseconds(it.durationMs);
      break;
    case ItemType::Mine:
      placeMine(*p, x, y, now);
      break;
  }
  return true;
}

void Room::placeMine(Player& p, double x, double y, Clock::time_point now) {
  // 每人同时最多几颗，多了最早埋的那颗消失
  std::vector<int> own;
  for (const Mine& m : mines_) {
    if (m.owner.id == p.id) own.push_back(m.id);
  }
  if (own.size() >= rules::kMaxMinesPerPlayer) {
    const int oldest = own.front();
    std::erase_if(mines_, [&](const Mine& m) { return m.id == oldest; });
    broadcastMineRemoved(oldest);
  }
  Mine mine;
  mine.id = ++nextMineId_;
  mine.owner = {p.id, p.faction};
  mine.x = x;
  mine.y = y;
  mine.armedAt = now + std::chrono::milliseconds(rules::kMineArmMs);
  mine.expiresAt = now + std::chrono::milliseconds(rules::kMineLifetimeMs);
  mines_.push_back(mine);

  json::Writer w;
  w.beginObject().key("type").string("mineSpawned").key("mine").beginObject();
  w.key("id").integer(mine.id).key("ownerId").string(p.id);
  w.key("x").number(round1(x)).key("y").number(round1(y)).endObject().endObject();
  broadcast(w.str());
}

void Room::updateMines(Clock::time_point now) {
  if (mines_.empty()) return;
  const ItemConfig& it = itemConfig(ItemType::Mine);
  // 先挑出要炸的，再逐个炸：爆炸会扣血、击败怪物，不能一边遍历 mines_ 一边做
  std::vector<Mine> triggered;
  std::erase_if(mines_, [&](const Mine& mine) {
    if (now >= mine.expiresAt) {
      broadcastMineRemoved(mine.id);
      return true;
    }
    if (now < mine.armedAt) return false;
    // 注意不能叫 near：Windows 头文件把 near 定义成了一个空宏
    auto inReach = [&](double tx, double ty, double r) {
      const double dx = tx - mine.x, dy = ty - mine.y;
      return dx * dx + dy * dy <= (rules::kMineTriggerRadius + r) * (rules::kMineTriggerRadius + r);
    };
    bool hit = std::any_of(players_.begin(), players_.end(), [&](const Player& p) {
      return p.alive && p.faction != mine.owner.faction && inReach(p.x, p.y, gameConfig().playerRadius);
    });
    hit = hit || (mine.owner.faction != Faction::Monsters &&
                  std::any_of(monsters_.begin(), monsters_.end(),
                              [&](const Monster& m) { return m.alive && inReach(m.x, m.y, m.stats->radius); }));
    if (hit) triggered.push_back(mine);
    return hit;
  });
  for (const Mine& mine : triggered) {
    broadcastMineRemoved(mine.id);
    explode(mine.owner, mine.x, mine.y, it.radius, it.damage, it.knockback, now);
  }
}

void Room::broadcastMineRemoved(int id) {
  json::Writer w;
  w.beginObject().key("type").string("mineRemoved").key("id").integer(id).endObject();
  broadcast(w.str());
}

void Room::loadEquipment(Player& p) {
  if (!p.account || !isAdventure()) return;
  p.run.relic = p.account->buildFor(p.role).relic;
  p.run.equipment = p.account->gearFor(p.role);
}

void Room::awardBossGear(Player& p, int stage) {
  if (p.account && !p.run.gearLoot) p.run.gearLoot = accounts().awardGear(*p.account, stage, rng_);
}

bool Room::rollChance(int percent) {
  return percent > 0 && std::uniform_int_distribution<int>(1, 100)(rng_) <= percent;
}

void Room::healOnHit(const Attacker& by) {
  if (by.faction == Faction::Monsters || by.faction == Faction::Nature) return;
  auto* caster = findPlayer(by.id);
  if (!caster || !caster->alive) return;
  const auto now = combatTime();
  if (caster->hp < caster->maxHp && now >= caster->drainReadyAt && rollChance(caster->run.equipment.drain)) {
    caster->drainReadyAt = now + std::chrono::seconds(2);
    healPlayer(*caster, 1);
  }
  if (caster->role != Role::Druid || now < caster->healReadyAt) return;
  const auto& stats = roleConfig(caster->role);
  Player* target = nullptr;
  for (auto& ally : players_) {
    if (!ally.alive || ally.faction != by.faction || ally.hp >= ally.maxHp) continue;
    if (std::hypot(ally.x - caster->x, ally.y - caster->y) > stats.healRadius) continue;
    if (!target || ally.hp * target->maxHp < target->hp * ally.maxHp) target = &ally;
  }
  if (target) {
    caster->healReadyAt = now + std::chrono::milliseconds(stats.healCooldown);
    healPlayer(*target, stats.healAmount);
  }
}

void Room::healPlayer(Player& p, int amount) {
  if (!p.alive || amount <= 0) return;
  const int before = p.hp;
  p.hp = std::min(p.maxHp, p.hp + amount);
  if (p.hp == before) return;
  json::Writer w;
  w.beginObject().key("type").string("healed").key("id").string(p.id).key("hp").integer(p.hp);
  w.key("amount").integer(p.hp - before).endObject();
  broadcast(w.str());
}

void Room::reward(Player& p, long long gold, long long diamonds, const std::string& reason) {
  if (!p.account || (gold <= 0 && diamonds <= 0)) return;
  accounts().queueReward(*p.account, p.conn, gold, diamonds, reason);
}

void Room::syncItem(const std::string& playerId, std::string_view reason) {
  auto* p = findPlayer(playerId);
  if (!p || !p->item || !p->account) return;
  json::Writer w;
  const auto left = std::chrono::ceil<std::chrono::milliseconds>(p->itemReadyAt - combatTime()).count();
  w.beginObject().key("type").string("itemStock").key("item").string(itemConfig(*p->item).key);
  w.key("count").integer(p->account->itemCount(*p->item)).key("remainingMs").integer(std::max<long long>(0, left));
  if (!reason.empty()) w.key("reason").string(reason);
  send_(p->conn, w.endObject().str());
}

void Room::writeLoadout(json::Writer& w, const Player& p) const {
  const auto now = combatTime();
  const auto remaining = [&](Clock::time_point ready) {
    if (ready > now) w.key("remainingMs").integer(std::chrono::duration_cast<std::chrono::milliseconds>(ready - now).count());
  };
  w.beginObject().key("skills").beginArray();
  for (size_t i = 0; i < p.skills.size(); ++i) {
    const auto& skill = skillConfig(p.skills[i]);
    w.beginObject().key("id").string(skill.key).key("cooldown").integer(skill.cooldownMs * (100 - p.skillHaste) / 100);
    remaining(p.skillReadyAt[i]);
    w.endObject();
  }
  w.endArray();
  if (p.role == Role::Shooter) {
    w.key("backshot").beginObject().key("cooldown").integer(rules::kBackshotCooldownMs);
    remaining(p.backshotReadyAt);
    w.endObject();
  }
  if (p.item && p.account) {
    w.key("item").beginObject().key("id").string(itemConfig(*p.item).key);
    w.key("count").integer(p.account->itemCount(*p.item));
    remaining(p.itemReadyAt);
    w.endObject();
  }
  if (p.account) w.key("gold").integer(p.account->gold).key("diamonds").integer(p.account->diamonds);
  w.endObject();
}

std::pair<double, double> Room::slide(double x, double y, double r, double dx, double dy) const {
  // 分成每段不超过 8 像素，避免一步跨过一整个障碍物格子
  const double len = std::sqrt(dx * dx + dy * dy);
  const int steps = std::max(1, static_cast<int>(std::ceil(len / 8)));
  for (int i = 0; i < steps; i++) std::tie(x, y) = moveWithCollision(map_, x, y, r, dx / steps, dy / steps, world_.tileSize);
  return {x, y};
}

std::pair<double, double> Room::clampToWorld(double x, double y, double margin) const {
  const double w = world_.width * world_.tileSize, h = world_.height * world_.tileSize;
  return {std::clamp(x, margin, w - margin), std::clamp(y, margin, h - margin)};
}

void Room::fireBullet(const Attacker& owner, double x, double y, double dirX, double dirY, double speed,
                      double range, int damage, double shooterRadius, double blastRadius, double knockback) {
  // 从射击者边缘外侧发射，避免打中自己
  const double offset = shooterRadius + gameConfig().bulletRadius + 2;
  Bullet b;
  b.id = ++nextBulletId_;
  b.owner = owner;
  b.x = x + dirX * offset;
  b.y = y + dirY * offset;
  b.vx = dirX * speed;
  b.vy = dirY * speed;
  b.range = range;
  b.damage = damage;
  b.blastRadius = blastRadius;
  b.knockback = knockback;
  bullets_.push_back(b);

  json::Writer w;
  w.beginObject().key("type").string("bulletFired").key("bullet");
  writeBullet(w, b);
  w.endObject();
  broadcast(w.str());
}

void Room::writeBullet(json::Writer& w, const Bullet& b) {
  w.beginObject();
  w.key("id").integer(b.id).key("ownerId").string(b.owner.id);
  w.key("x").number(round1(b.x)).key("y").number(round1(b.y));
  w.key("vx").number(round1(b.vx)).key("vy").number(round1(b.vy));
  if (b.blastRadius > 0) w.key("blast").number(b.blastRadius);
  w.endObject();
}

void Room::explode(const Attacker& attacker, double x, double y, double radius, int damage, double knockback,
                   Clock::time_point now) {
  auto inBlast = [&](double tx, double ty, double targetRadius) {
    const double dx = tx - x, dy = ty - y;
    return dx * dx + dy * dy <= (radius + targetRadius) * (radius + targetRadius);
  };
  // 推开的方向：从爆炸中心指向目标；正好在中心时不推
  auto pushDir = [&](double tx, double ty) -> std::pair<double, double> {
    const double dx = tx - x, dy = ty - y;
    const double dist = std::sqrt(dx * dx + dy * dy);
    return dist < 1e-6 ? std::pair{0.0, 0.0} : std::pair{dx / dist, dy / dist};
  };

  std::vector<Player*> hitPlayers;
  std::vector<Monster*> hitMonsters;
  const double playerRadius = gameConfig().playerRadius;
  for (Player& p : players_) {
    if (p.alive && p.faction != attacker.faction && inBlast(p.x, p.y, playerRadius)) hitPlayers.push_back(&p);
  }
  if (attacker.faction != Faction::Monsters) {
    for (Monster& m : monsters_) {
      if (m.alive && inBlast(m.x, m.y, m.stats->radius)) hitMonsters.push_back(&m);
    }
  }

  json::Writer w;
  w.beginObject().key("type").string("explosion").key("id").string(attacker.id);
  w.key("x").number(round1(x)).key("y").number(round1(y)).key("radius").number(radius);
  w.key("hits").beginArray();
  for (const Player* p : hitPlayers) w.string(p->id);
  for (const Monster* m : hitMonsters) w.string(m->id);
  w.endArray().endObject();
  broadcast(w.str());

  // 和 meleeAttack 一样，结算过程中不增删 players_ / monsters_，指针一直有效
  for (Player* p : hitPlayers) {
    auto [ux, uy] = pushDir(p->x, p->y);
    const double shift = std::max(knockback, -std::hypot(p->x - x, p->y - y));
    damagePlayer(*p, damage, attacker, now, ux * shift, uy * shift);
  }
  for (Monster* m : hitMonsters) {
    auto [ux, uy] = pushDir(m->x, m->y);
    const double shift = std::max(knockback, -std::hypot(m->x - x, m->y - y));
    auto [kx, ky] = pushMonster(*m, ux * shift, uy * shift);
    damageMonster(*m, damage, attacker, kx, ky);
  }
  onExplosion(attacker, x, y, radius, damage);
}

std::pair<double, double> Room::pushMonster(Monster& m, double dx, double dy) {
  if (m.windup) return {0, 0};
  dx *= m.stats->knockbackTaken;
  dy *= m.stats->knockbackTaken;
  if (dx == 0 && dy == 0) return {0, 0};
  auto [nx, ny] = m.stats->phasing ? clampToWorld(m.x + dx, m.y + dy, m.stats->bodyRadius)
                                   : slide(m.x, m.y, m.stats->bodyRadius, dx, dy);
  std::pair<double, double> moved{nx - m.x, ny - m.y};
  m.x = nx;
  m.y = ny;
  m.moved = true;
  return moved;
}

void Room::meleeAttack(const Attacker& attacker, double x, double y, double radius, double dirX, double dirY,
                       double range, double arcDeg, int damage, double knockback, Clock::time_point now) {
  // 判定目标的身体（一个圆）和扇形有没有重叠：
  // ① 两个圆心的距离不超过"攻击者半径 + 攻击距离 + 目标半径"；
  // ② 贴身（两个圆已经重叠）时无论朝向都算；
  // ③ 否则看目标方向和瞄准方向的夹角：目标的身体有宽度，从攻击者看过去它额外占了 asin(r / d) 的角度，
  //    夹角不超过"扇形的一半 + 这个额外角度"就算打中，擦边也能打到
  const double halfArc = arcDeg / 2 * std::numbers::pi / 180;
  auto inSector = [&](double tx, double ty, double targetRadius) {
    const double dx = tx - x, dy = ty - y;
    const double dist = std::sqrt(dx * dx + dy * dy);
    if (dist > radius + range + targetRadius) return false;
    if (dist <= radius + targetRadius) return true;
    const double angle = std::acos(std::clamp((dx * dirX + dy * dirY) / dist, -1.0, 1.0));
    return angle <= halfArc + std::asin(std::min(1.0, targetRadius / dist));
  };
  // 击退方向：从攻击者指向目标；完全重合时沿瞄准方向
  auto pushDir = [&](double tx, double ty) -> std::pair<double, double> {
    const double dx = tx - x, dy = ty - y;
    const double dist = std::sqrt(dx * dx + dy * dy);
    return dist < 1e-6 ? std::pair{dirX, dirY} : std::pair{dx / dist, dy / dist};
  };

  // 先找出所有被打中的目标：挥砍动画的消息要带上命中列表
  std::vector<Player*> hitPlayers;
  std::vector<Monster*> hitMonsters;
  const double playerRadius = gameConfig().playerRadius;
  for (Player& p : players_) {
    if (p.alive && p.faction != attacker.faction && inSector(p.x, p.y, playerRadius)) hitPlayers.push_back(&p);
  }
  if (attacker.faction != Faction::Monsters) {
    for (Monster& m : monsters_) {
      if (m.alive && inSector(m.x, m.y, m.stats->radius)) hitMonsters.push_back(&m);
    }
  }

  json::Writer w;
  w.beginObject().key("type").string("melee").key("id").string(attacker.id);
  w.key("x").number(round1(x)).key("y").number(round1(y));
  w.key("dirX").number(round3(dirX)).key("dirY").number(round3(dirY));
  w.key("range").number(radius + range).key("arc").number(arcDeg);
  w.key("hits").beginArray();
  for (const Player* p : hitPlayers) w.string(p->id);
  for (const Monster* m : hitMonsters) w.string(m->id);
  w.endArray().endObject();
  broadcast(w.str());

  // 再结算伤害（这些指针在结算过程中不会失效：伤害只修改字段，不增删 players_ / monsters_）
  for (Player* p : hitPlayers) {
    auto [ux, uy] = pushDir(p->x, p->y);
    damagePlayer(*p, damage, attacker, now, ux * knockback, uy * knockback);
  }
  for (Monster* m : hitMonsters) {
    // 怪物由服务端直接推开（首领 knockbackTaken 为 0，推不动），把实际推开的距离告诉客户端
    auto [ux, uy] = pushDir(m->x, m->y);
    auto [kx, ky] = pushMonster(*m, ux * knockback, uy * knockback);
    damageMonster(*m, damage, attacker, kx, ky);
  }
  onMelee(attacker, x, y, radius, dirX, dirY, range, arcDeg);
}

void Room::damagePlayer(Player& victim, int amount, const Attacker& by, Clock::time_point now, double kx, double ky) {
  if (!active() || !victim.alive || amount <= 0) return;
  // 护盾期间不受伤害，也不被击退
  if (now < victim.shieldUntil) return;
  const bool guarded = rollChance(victim.run.equipment.guard);
  if (guarded) --amount;
  victim.hp = std::max(0, victim.hp - amount);
  if (kx || ky) victim.motion.grant(std::hypot(kx, ky), now);
  healOnHit(by);

  json::Writer w;
  w.beginObject().key("type").string("damaged").key("id").string(victim.id).key("hp").integer(victim.hp);
  if (guarded) w.key("guarded").boolean(true);
  w.key("amount").integer(amount).key("by").string(by.id);
  if (kx != 0 || ky != 0) w.key("kx").number(round1(kx)).key("ky").number(round1(ky));
  w.endObject();
  broadcast(w.str());

  if (victim.hp > 0) {
    if (amount) afterDamage(victim);
    return;
  }
  victim.alive = false;
  victim.moved = false;
  onPlayerDown(victim, by, now);
}

void Room::damageMonster(Monster& victim, int amount, const Attacker& by, double kx, double ky) {
  if (!victim.alive || amount <= 0) return;
  const auto* player = by.faction == Faction::Heroes ? findPlayer(by.id) : nullptr;
  const bool crit = player && rollChance(player->run.equipment.crit);
  if (crit) amount = (amount * (150 + player->run.equipment.critDamage) + 50) / 100;
  // 只在首领的蓄力窗口减伤，奇数向上取整，低伤速射仍然能造成伤害。
  if (victim.stats->boss && bossBraced()) amount = (amount + 1) / 2;
  victim.hp = std::max(0, victim.hp - amount);
  healOnHit(by);

  json::Writer w;
  w.beginObject().key("type").string("damaged").key("id").string(victim.id).key("hp").integer(victim.hp);
  if (crit) w.key("crit").boolean(true);
  w.key("amount").integer(amount).key("by").string(by.id);
  if (kx != 0 || ky != 0) w.key("kx").number(round1(kx)).key("ky").number(round1(ky));
  w.endObject();
  broadcast(w.str());

  // 挨打的怪物立刻发现玩家（闯关模式的怪物 AI 用它）
  victim.aggro = true;
  if (victim.hp > 0) return;
  killMonster(victim, by.id);
}

void Room::killMonster(Monster& victim, const std::string& killerId) {
  if (!victim.alive) return;
  // 只做标记，由子类在这一帧结束时统一删除，避免在遍历怪物列表时修改它
  victim.alive = false;
  victim.killedBy = killerId;
  if (Player* killer = findPlayer(killerId)) {
    recordKill(*killer);
    accounts().track(killer->account, Milestone::Kill);
    if (killer->kills % 4 == 0 && killer->run.perks.has("harvest")) healPlayer(*killer, 1);
    if (killer->kills % 3 == 0) {
      if (const auto* gear = relicByKey(killer->run.relic)) healPlayer(*killer, gear->harvestHeal);
    }
    const RewardsConfig& rw = gameConfig().rewards;
    const int gold = (victim.stats->boss ? rw.bossKill : rw.monsterKill) * (victim.elite ? rules::kEliteGoldScale : 1);
    reward(*killer, gold, 0, victim.stats->boss ? "击败首领 " + (victim.title ? victim.title : victim.stats->name) : "");
  }

  json::Writer killed;
  killed.beginObject().key("type").string("monsterKilled").key("id").string(victim.id);
  killed.key("killerId").string(killerId).endObject();
  broadcast(killed.str());
}

void Room::revive(Player& p, double x, double y, int hp, const std::string& by) {
  p.motion = {};
  p.x = x;
  p.y = y;
  p.alive = true;
  p.hp = std::clamp(hp, 1, p.maxHp);
  if (isAdventure()) p.shieldUntil = combatTime() + std::chrono::milliseconds(gameConfig().campaign.protectionMs);

  json::Writer w;
  w.beginObject().key("type").string("playerRespawned").key("id").string(p.id);
  w.key("x").number(p.x).key("y").number(p.y).key("hp").integer(p.hp);
  if (!by.empty()) w.key("by").string(by);
  w.endObject();
  broadcast(w.str());
}

void Room::tick(double dt, Clock::time_point now) {
  stepBullets(dt, now);
  updateMines(now);
  processRespawns(now);
  broadcastPositions();
}

void Room::stepBullets(double dt, Clock::time_point now) {
  // 分段推进，每段不超过 8 像素，避免高速子弹直接穿过角色
  constexpr double kSubstep = 8;

  std::vector<int> removed;
  for (Bullet& b : bullets_) {
    const double distance = std::sqrt(b.vx * b.vx + b.vy * b.vy) * dt;
    const int steps = std::max(1, static_cast<int>(std::ceil(distance / kSubstep)));
    for (int i = 0; i < steps; i++) {
      b.x += b.vx * dt / steps;
      b.y += b.vy * dt / steps;
      b.traveled += distance / steps;

      // 法球不管打中什么都在当前位置爆炸，被直接打中的目标也在爆炸范围里
      const bool blast = b.blastRadius > 0;
      if (Player* victim = findPlayerHit(b)) {
        removed.push_back(b.id);
        if (blast) explode(b.owner, b.x, b.y, b.blastRadius, b.damage, b.knockback, now);
        else damagePlayer(*victim, b.damage, b.owner, now);
        break;
      }
      if (Monster* victim = findMonsterHit(b)) {
        removed.push_back(b.id);
        if (blast) explode(b.owner, b.x, b.y, b.blastRadius, b.damage, b.knockback, now);
        else damageMonster(*victim, b.damage, b.owner);
        break;
      }
      if (hitObjective(b)) {
        removed.push_back(b.id);
        if (blast) explode(b.owner, b.x, b.y, b.blastRadius, b.damage, b.knockback, now);
        break;
      }
      if (blocksBullet(map_, b.x, b.y, world_.tileSize) || b.traveled >= b.range) {
        removed.push_back(b.id);
        // 撞到障碍物时退回这一小段再炸，爆炸中心不嵌在树里
        if (blast) {
          explode(b.owner, b.x - b.vx * dt / steps, b.y - b.vy * dt / steps, b.blastRadius, b.damage, b.knockback,
                  now);
        }
        break;
      }
    }
  }

  for (int id : removed) {
    json::Writer w;
    w.beginObject().key("type").string("bulletRemoved").key("id").integer(id).endObject();
    broadcast(w.str());
  }
  std::erase_if(bullets_, [&](const Bullet& b) { return std::find(removed.begin(), removed.end(), b.id) != removed.end(); });
}

Room::Player* Room::findPlayerHit(const Bullet& bullet) {
  const double hitDist = gameConfig().playerRadius + gameConfig().bulletRadius;
  for (Player& p : players_) {
    // 同阵营（队友）、射击者本人和已被击败的玩家不会被击中
    if (!p.alive || p.faction == bullet.owner.faction || p.id == bullet.owner.id) continue;
    double dx = p.x - bullet.x, dy = p.y - bullet.y;
    if (dx * dx + dy * dy <= hitDist * hitDist) return &p;
  }
  return nullptr;
}

Room::Monster* Room::findMonsterHit(const Bullet& bullet) {
  if (bullet.owner.faction == Faction::Monsters) return nullptr;
  for (Monster& m : monsters_) {
    if (!m.alive) continue;
    const double hitDist = m.stats->radius + gameConfig().bulletRadius;
    double dx = m.x - bullet.x, dy = m.y - bullet.y;
    if (dx * dx + dy * dy <= hitDist * hitDist) return &m;
  }
  return nullptr;
}

void Room::processRespawns(Clock::time_point now) {
  if (!canRespawn()) return;
  for (Player& p : players_) {
    if (p.alive || now < p.respawnAt) continue;
    auto [x, y] = respawnPoint(p);
    revive(p, x, y, p.maxHp);
  }
}

void Room::broadcastPositions() {
  // 只广播本轮移动过的玩家和怪物
  json::Writer w;
  w.beginObject().key("type").string("positions").key("players").beginArray();
  bool any = false;
  for (Player& p : players_) {
    if (!p.moved) continue;
    p.moved = false;
    any = true;
    w.beginObject().key("id").string(p.id).key("x").number(p.x).key("y").number(p.y).endObject();
  }
  w.endArray().key("monsters").beginArray();
  for (Monster& m : monsters_) {
    if (!m.alive || !m.moved) continue;
    m.moved = false;
    any = true;
    w.beginObject().key("id").string(m.id).key("x").number(round1(m.x)).key("y").number(round1(m.y)).endObject();
  }
  w.endArray().endObject();
  if (any) broadcast(w.str());
}

void Room::applyRun(Player& p) {
  const auto& role = roleConfig(p.role);
  p.attackMs = role.cooldownMs;
  p.maxHp = role.maxHp + (mode_ == "arena" ? gameConfig().arena.bonusHp : 0);
}

void Room::refreshBalance() {
  json::Writer w;
  w.beginObject().key("type").string("liveStats").key("players").beginArray();
  for (auto& p : players_) {
    const int old = p.maxHp;
    applyRun(p);
    if (p.alive && old != p.maxHp)
      p.hp = std::clamp(static_cast<int>(std::lround(double(p.hp) * p.maxHp / old)), 1, p.maxHp);
    w.beginObject().key("id").string(p.id).key("hp").integer(p.hp).key("maxHp").integer(p.maxHp)
        .key("attackMs").integer(p.attackMs).endObject();
  }
  w.endArray().endObject();
  broadcast(w.str());
}

void Room::broadcast(const std::string& message, ConnId except) {
  for (const Player& p : players_) {
    if (p.conn != except) send_(p.conn, message);
  }
}

void Room::writePlayer(json::Writer& w, const Player& p) const {
  w.beginObject();
  w.key("id").string(p.id).key("name").string(p.name);
  w.key("x").number(p.x).key("y").number(p.y);
  if (p.faction == Faction::Red || p.faction == Faction::Blue || p.faction == Faction::Gold) w.key("team").string(teamName(p.faction));
  w.key("role").string(roleConfig(p.role).key);
  if (isAdventure()) w.key("attackMs").integer(p.attackMs);
  w.key("hp").integer(p.hp).key("maxHp").integer(p.maxHp);
  w.key("alive").boolean(p.alive).key("kills").integer(p.kills);
  const auto now = combatTime();
  auto timer = [&](const char* key, Clock::time_point until) {
    if (until > now) w.key(key).integer(std::chrono::ceil<std::chrono::milliseconds>(until - now).count());
  };
  timer("hasteMs", p.motion.hasteUntil);
  timer("slowMs", p.motion.slowUntil);
  timer("rageMs", p.rageUntil);
  timer("shieldMs", p.shieldUntil);
  if (isAdventure() && !p.alive) {
    if (mode_ == "boss") w.key("killerId").string(p.killerId);
    const auto left = std::chrono::duration_cast<std::chrono::milliseconds>(p.respawnAt - combatTime());
    w.key("respawnMs").integer(std::max<long long>(0, left.count()));
    if (p.sentRescueTenths) w.key("rescueProgress").number(p.sentRescueTenths / 10.0);
  }
  w.endObject();
}

// 中途加入的队友也需要看到剩余的蓄力时间和完全相同的轨迹。
void Room::writeMonsterWarning(json::Writer& w, const Monster& m, int ms) const {
  const auto& cast = *m.windup;
  w.beginObject().key("id").string(m.id).key("x").number(m.x).key("y").number(m.y).key("ms").integer(ms);
  if (cast.outer > 0) {
    w.key("type").string("monsterPulse").key("inner").number(cast.inner).key("outer").number(cast.outer);
  } else if (cast.rays > 0) {
    w.key("type").string("monsterPattern").key("rays").integer(cast.rays).key("step").number(cast.step)
        .key("angle").number(cast.angle).key("range").number(m.stats->bulletRange + m.stats->radius + gameConfig().bulletRadius + 2);
  } else {
    w.key("type").string("monsterCharge").key("radius").number(m.stats->radius)
        .key("toX").number(m.x + std::cos(cast.angle) * cast.remaining)
        .key("toY").number(m.y + std::sin(cast.angle) * cast.remaining);
  }
  w.endObject();
}

void Room::writeMonster(json::Writer& w, const Monster& m) const {
  w.beginObject();
  w.key("id").string(m.id).key("type").string(m.stats->key).key("name")
      .string(m.title ? m.title : m.faust ? "星蚀领主 · Faust" : (m.elite ? "精英" : "") + m.stats->name);
  if (m.faust) w.key("faust").boolean(true);
  if (m.enraged) w.key("enraged").boolean(true);
  if (m.windup) {
    const auto ms = std::chrono::duration_cast<std::chrono::milliseconds>(m.windup->firesAt - combatTime()).count();
    if (ms > 0) {
      w.key("warning");
      writeMonsterWarning(w, m, static_cast<int>(ms));
    }
  }
  w.key("x").number(round1(m.x)).key("y").number(round1(m.y));
  w.key("hp").integer(m.hp).key("maxHp").integer(m.maxHp);
  w.key("radius").number(m.stats->radius).key("boss").boolean(m.stats->boss);
  if (isAdventure()) w.key("aggro").boolean(m.aggro);
  const auto now = Clock::now();
  if (!m.tauntedBy.empty() && m.tauntedUntil > now)
    w.key("tauntedBy").string(m.tauntedBy).key("tauntMs").integer(msLeft(m.tauntedUntil,now));
  if (m.elite) w.key("elite").boolean(true);
  w.endObject();
}

void Room::writeWorld(json::Writer& w) const {
  w.beginObject();
  w.key("width").integer(world_.width).key("height").integer(world_.height);
  w.key("tileSize").number(world_.tileSize).key("seed").string(world_.seed);
  if (!world_.theme.empty()) w.key("theme").string(world_.theme);
  w.endObject();
}

}  // namespace game
