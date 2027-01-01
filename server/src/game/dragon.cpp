#include "campaign_room.hpp"

#include <algorithm>
#include <cmath>
#include <numbers>

namespace game {
namespace {
using Ms = std::chrono::milliseconds;
constexpr double pi = std::numbers::pi;

// 龙车撞柱和冲撞伤害共用带圆端的线段，冲刺中按走过的路程逐帧判定。
double projection(double x, double y, double ax, double ay, double bx, double by) {
  const double dx = bx - ax, dy = by - ay;
  return std::clamp(((x-ax)*dx + (y-ay)*dy) / std::max(1e-6, dx*dx+dy*dy), 0., 1.);
}
}  // namespace

void CampaignRoom::updateDragon(Clock::time_point now) {
  using A = DragonAction;
  auto& t = trial_;
  auto& cast = t.dragon;
  auto& m = monsters_.front();  // 龙巢只有一只首领
  auto* target = tauntTarget(m);
  if (!target) target = nearestAlivePlayer(m.x, m.y);
  if (!target) return;
  const auto& st = *m.stats;
  const Attacker dragon{m.id, Faction::Monsters};
  const bool final = bossPhase_ == 3;
  auto set = [&](A action, int duration) {
    cast.action = action;
    t.next = now + Ms(duration);
    t.period = duration;
    ++t.version;
  };
  auto hunt = [&] {
    t.progress = 0;
    t.marked.clear();
    set(A::Hunt, static_cast<int>(scaledCooldown(m, st.cooldownMs).count()));
  };

  // 按玩家合并重叠火种。引爆优先于同帧的旧地火，下一跳至少隔一秒。
  if (std::erase_if(t.points, [&](const Marker& p) { return p.carrier == "fire" && now >= p.expires; }))
    ++t.version;
  const bool ignite = cast.action == A::Cinder && now >= t.next;
  for (auto& u : players_) {
    if (!u.alive) continue;
    auto inside = [&](const char* kind) {
      return std::any_of(t.points.begin(), t.points.end(), [&](const Marker& p) {
        return p.carrier == kind && std::hypot(u.x-p.x,u.y-p.y) <= p.radius;
      });
    };
    if (ignite && inside("cinder")) damagePlayer(u, 2, dragon, now);
    else if (now >= t.hitUntil[u.id] && inside("fire")) damagePlayer(u, 1, dragon, now);
    else continue;
    t.hitUntil[u.id] = now + Ms(1000);
  }
  // 追击时龙翼甩出有间隙的火星，近身玩家可在弹幕内侧输出。
  if (cast.action == A::Hunt && st.burstIntervalMs && now - m.lastBurstAt >= scaledCooldown(m, st.burstIntervalMs)) {
    const int count = st.burstBullets + (bossPhase_ - 1) * 2;
    const double offset = ++m.bursts * .37;
    for (int i=0; i<count; ++i) {
      const double angle = i*2*pi/count + offset;
      fireBullet(dragon, m.x, m.y, std::cos(angle), std::sin(angle), st.burstSpeed, st.burstRange, st.burstDamage, 94);
    }
    m.lastBurstAt = now;
  }

  // 跟踪线在锁定前随被点名玩家转动。只发送变化的方向，避免静止时重复广播全队数据。
  auto aim = [&](bool lock) {
    auto* marked = findPlayer(t.marked);
    if (!marked || !marked->alive) {
      marked = target;
      t.marked = marked->id;
      ++t.version;
    }
    const double angle = std::atan2(marked->y-cast.y, marked->x-cast.x);
    const double dx = std::cos(angle), dy = std::sin(angle);
    double length = 0;
    for (double s=6; s<=std::hypot(world_.width,world_.height)*world_.tileSize; s+=6) {
      if (circleBlocked(map_,cast.x+dx*s,cast.y+dy*s,st.bodyRadius,world_.tileSize)) break;
      length = s;
    }
    const auto& ice = t.points.back();
    const double endX = cast.x + dx*length, endY = cast.y + dy*length;
    const double along = projection(ice.x,ice.y,cast.x,cast.y,endX,endY)*length;
    const int aligned = std::hypot(ice.x-cast.x-dx*along,ice.y-cast.y-dy*along) <= cast.radius + ice.radius;
    if (lock && aligned) length = along;
    const double x = cast.x+dx*length, y = cast.y+dy*length;
    if (std::hypot(x-cast.toX,y-cast.toY) >= 1 || t.progress != aligned || lock) {
      cast.toX = x;
      cast.toY = y;
      t.progress = aligned;
      ++t.version;
    }
    cast.syncAt = now + Ms(80);
  };
  if (cast.action == A::Aim && now >= cast.syncAt && now < t.next) aim(false);

  if (cast.action == A::Flight) {
    const double f = std::clamp(1. - std::chrono::duration<double,std::milli>(t.next-now).count()/t.period, 0., 1.);
    const double x = std::lerp(cast.x,cast.toX,f), y = std::lerp(cast.y,cast.toY,f);
    for (auto& p : players_) {
      if (!p.alive || now < t.hitUntil[p.id]) continue;
      const double k = projection(p.x,p.y,m.x,m.y,x,y);
      if (std::hypot(p.x-std::lerp(m.x,x,k), p.y-std::lerp(m.y,y,k)) > cast.radius) continue;
      damagePlayer(p,st.damage+1,dragon,now);
      t.hitUntil[p.id] = t.next + Ms(850);
    }
    m.x = x;
    m.y = y;
    m.moved = true;
  }
  if (now < t.next) return;

  switch (cast.action) {
    case A::Hunt: {
      // 进阶段后先展示新机制，再和前面的招式交错。走位太远时扫尾换成远距离龙息。
      constexpr A opening[] = {A::Breath, A::Tail};
      constexpr A middle[] = {A::Aim, A::Breath, A::Tail};
      constexpr A last[] = {A::Nova, A::Breath, A::Aim, A::Tail};
      const int step = cast.step++;
      const A move = final ? last[step%4] : bossPhase_ == 2 ? middle[step%3] : opening[step%2];
      ++t.cycle;
      cast.x = m.x;
      cast.y = m.y;
      cast.toX = target->x;
      cast.toY = target->y;
      cast.inner = cast.angle = 0;
      const int warning = std::max(800,st.warningMs - (bossPhase_-1)*140);
      const double distance = std::hypot(target->x-m.x,target->y-m.y);
      if (move == A::Nova) {
        // 蓝阵仅一个，全队都到得了。熄灭地火，避免出现安全圈内仍持续扣血的组合。
        const double a = (step/4 + 1) * pi/2 + pi/4;
        t.points = {{zoneX_+150*std::cos(a), zoneY_+150*std::sin(a), 96, "shelter"}};
        set(A::Nova, 4100);
      } else if (move == A::Aim) {
        // 在平台中心附近选择一根离龙足够远的冰柱，给近战和远程都留出引导空间。
        const double a = std::atan2(zoneY_-m.y,zoneX_-m.x) + (t.cycle%2 ? .75 : -.75);
        const double d = std::clamp(std::hypot(zoneX_-m.x,zoneY_-m.y),190.,300.);
        t.points.push_back({m.x + d*std::cos(a), m.y + d*std::sin(a), 34, "ice"});
        t.marked = target->id;
        cast.radius = 54;
        set(A::Aim, final ? 2900 : 3400);
        aim(false);
      } else if (move == A::Tail && distance < 260) {
        cast.inner = st.innerRadius;
        cast.radius = 250;
        set(A::Tail, warning);
      } else {
        cast.radius = std::max(st.range, distance+40);
        cast.angle = st.arcDeg * pi/360 * (final ? 1.22 : 1.);
        set(A::Breath, warning);
      }
      break;
    }
    case A::Breath: {
      const double a = std::atan2(cast.toY-cast.y,cast.toX-cast.x);
      for (auto& p : players_) {
        const double dx = p.x-cast.x, dy = p.y-cast.y, d = std::hypot(dx,dy);
        if (p.alive && d <= cast.radius && dx*std::cos(a)+dy*std::sin(a) >= d*std::cos(cast.angle))
          damagePlayer(p, st.damage, dragon, now);
      }
      set(A::Blaze, 550);
      break;
    }
    case A::Blaze:
      // 龙息结束时锁定脚下，预警期间不再追踪玩家。
      for (const auto& p : players_)
        if (p.alive) t.points.push_back({p.x,p.y,76,"cinder"});
      set(A::Cinder, 1300);
      break;
    case A::Cinder:
      for (auto& p : t.points) {
        if (p.carrier == "cinder") p = {p.x,p.y,44,"fire",now+Ms(3500)};
      }
      hunt();
      break;
    case A::Tail:
      for (auto& p : players_) {
        const double d = std::hypot(p.x-cast.x,p.y-cast.y);
        if (p.alive && d >= cast.inner && d <= cast.radius) damagePlayer(p,st.damage,dragon,now);
      }
      set(A::Sweep, 480);
      break;
    case A::Aim:
      aim(true);
      set(A::Dive, final ? 900 : 1100);
      break;
    case A::Dive:
      set(A::Flight, 400);
      break;
    case A::Flight: {
      t.points.pop_back();  // 本轮冰晶
      if (t.progress) {
        auto* guide = findPlayer(t.marked);
        for (auto& p : players_) if (p.alive) healPlayer(p,2);
        damageMonster(m,18*bossPartySize_,{guide ? guide->id : target->id,Faction::Heroes});
        set(A::Stunned, 2800);
      } else {
        const int n = std::max(1,static_cast<int>(std::ceil(std::hypot(cast.x-m.x,cast.y-m.y)/100)));
        for (int i=0; i<n; ++i) {
          const double u = (i+.5)/n;
          t.points.push_back({std::lerp(cast.x,m.x,u),std::lerp(cast.y,m.y,u),44,"fire",now+Ms(6000)});
        }
        hunt();
      }
      break;
    }
    case A::Nova: {
      const auto& safe = t.points.front();
      Player* guard = nullptr;
      for (auto& p : players_) {
        if (!p.alive) continue;
        if (std::hypot(p.x-safe.x,p.y-safe.y) <= safe.radius) guard = &p;
        else damagePlayer(p,st.damage+3,dragon,now);
      }
      // 先结束蓄力，再结算冰阵反击，反击不受蓄力减伤影响。
      set(A::Eruption, 600);
      if (guard) damageMonster(m,15*bossPartySize_,{guard->id,Faction::Heroes});
      break;
    }
    case A::Eruption:
      t.points.clear();
      hunt();
      break;
    default:
      hunt();
  }
}

void CampaignRoom::writeDragon(json::Writer& w) const {
  constexpr const char* names[] = {"hunt","breath","blaze","tail","sweep","aim","dive","flight","stunned","nova","eruption","cinder"};
  const auto& c = trial_.dragon;
  w.key("dragon").beginObject().key("id").string(c.id).key("action").string(names[static_cast<int>(c.action)]);
  w.key("from").beginObject().key("x").number(c.x).key("y").number(c.y).endObject();
  w.key("to").beginObject().key("x").number(c.toX).key("y").number(c.toY).endObject();
  w.key("radius").number(c.radius).key("inner").number(c.inner).key("angle").number(c.angle).endObject();
}

}  // namespace game
