#include "siege_room.hpp"

#include <cmath>

namespace game {
using siege::distance;

namespace {
// 投影必须在射线前方；墙体遮挡在查找候选时另行校验。
bool inBeam(siege::Point offset, siege::Point axis, double width) {
  return axis.length()>.01 && offset.x*axis.x+offset.y*axis.y>0 &&
         std::abs(offset.x*axis.y-offset.y*axis.x)<=width*axis.length();
}
}

void SiegeRoom::burn(Unit& target) {
  if (target.burnUntil<=elapsed_) target.nextBurn=elapsed_+600;
  target.burnUntil=elapsed_+2300;
}

void SiegeRoom::guardCommand(Seat& seat, bool dash) {
  const size_t index=&seat-seats_.data();
  auto& hero=units_[index-1];
  if (!hero.hp || (dash?hero.dashReady:hero.artReady)>elapsed_) return;
  if (dash) {
    // 客户端不能提交落点。沿当前移动方向滑步，否则回撤；在晶心则向出生点闪避。
    const auto start=hero.pos;
    auto dir=hero.inputUntil>elapsed_ ? hero.input : Point{};
    if (dir.length()<.01) dir=siege::kCore-start;
    if (dir.length()<.01) dir=hero.home-start;
    if (dir.length()<.01) return;
    const auto delta=dir*(104./dir.length());
    const Point next=field_.slide(start,delta);
    if (distance(next,start)<6) return error(seat.conn,"前方受阻，换个方向闪避");
    hero.pos=next;
    hero.dashReady=elapsed_+5200;
    hero.dodgeEnd=elapsed_+350;
    seat.participation.walked+=distance(next,start);
    effects_.push_back({"dash",hero.id,start,next,25,0});
    riposte(hero);
    snapshotMs_=0;
    return;
  }

  const auto role=hero.role;
  const int range=role==Role::Sniper?460:role==Role::Lancer?280:
      role==Role::Shooter || role==Role::Gunner || role==Role::Kestrel?300:
      role==Role::Berserker || role==Role::Tank?160:210;
  const bool support=role==Role::Paladin || role==Role::Druid || role==Role::Smith;
  std::vector<Unit*> enemies;
  for (auto& u:units_) {
    if (u.side!=Side::Monster || !u.hp || distance(hero.pos,u.pos)>range || !field_.clear(hero.pos,u.pos)) continue;
    enemies.push_back(&u);
  }
  if (enemies.empty() && !support && role!=Role::Tank)
    return error(seat.conn,"附近没有可命中的敌人");
  std::stable_sort(enemies.begin(),enemies.end(),[&](const Unit* a,const Unit* b){
    if (role==Role::Sniper && a->maxHp!=b->maxHp) return a->maxHp>b->maxHp;
    if (role==Role::Assassin && 1LL*a->hp*b->maxHp!=1LL*b->hp*a->maxHp)
      return 1LL*a->hp*b->maxHp<1LL*b->hp*a->maxHp;
    return distance(hero.pos,a->pos)<distance(hero.pos,b->pos);
  });
  bool applied=false;
  for (auto& u:units_) {
    if (u.side==Side::Monster || distance(hero.pos,u.pos)>range) continue;
    if (!u.hp) {
      if (role==Role::Druid && u.side==Side::Hero && u.respawnAt>elapsed_) {
        u.respawnAt=std::max(elapsed_,u.respawnAt-2000);
        applied=true;
      }
      continue;
    }
    if (&u==&hero && (role==Role::Tank || role==Role::Kestrel)) {
      if (role==Role::Tank) u.wardEnd=std::max(u.wardEnd,elapsed_+4000);
      else u.hasteEnd=std::max(u.hasteEnd,elapsed_+4000);
      applied=true;
    }
    if (role==Role::Paladin) {
      heal(hero,u,24);
      u.wardEnd=std::max(u.wardEnd,elapsed_+3000);
      applied=true;
    }
    if (role==Role::Druid && u.hp<u.maxHp) { heal(hero,u,38); applied=true; }
    if (role==Role::Smith && u.side==Side::Building) {
      heal(hero,u,45);
      u.hasteEnd=std::max(u.hasteEnd,elapsed_+4500);
      applied=true;
    }
    if (role==Role::Sol && u.side==Side::Hero) heal(hero,u,18);
  }
  if (!applied && support) return error(seat.conn,role==Role::Smith?"靠近建筑后使用":"附近没有需要治疗的友军");

  int hits=0;
  for (Unit* foe:enemies) {
    auto& v=*foe;
    int power=0, frost=0;
    switch (role) {
      case Role::Tank: power=26; break;
      case Role::Shooter: if (hits<3) power=32; break;
      case Role::Assassin: if (!hits) power=1LL*v.hp*100<=1LL*v.maxHp*35?120:75; break;
      case Role::Mage: power=38; frost=900; break;
      case Role::Sniper: if (!hits) power=108; break;
      case Role::Berserker: power=48; if (hits<4) heal(hero,hero,8); break;
      case Role::Lancer:
        if (!hits || inBeam(v.pos-hero.pos,enemies.front()->pos-hero.pos,42)) power=66;
        break;
      case Role::Gunner: if (distance(v.pos,enemies.front()->pos)<=110) power=50; break;
      case Role::Fox: if (hits<2) {power=44; burn(v);} break;
      case Role::Sol: power=42; break;
      case Role::Ember: power=31; burn(v); break;
      case Role::Tide: power=22; frost=1600; break;
      case Role::Kestrel: if (hits<4) power=24; break;
      default: break;
    }
    if (!power) continue;
    ++hits;
    if (frost) v.frozenEnd=std::max(v.frozenEnd,elapsed_+(v.boss?frost/2:frost));
    const int before=v.hp;
    damage(v,power);
    recordDamage(hero,before-v.hp);
    effects_.push_back({"art",hero.id,hero.pos,v.pos,25,before-v.hp});
  }
  hero.artReady=elapsed_+12000;
  effects_.push_back({"resonate",hero.id,hero.pos,hero.pos,range,0});
  if (!guard_.form.empty()) guardLink(index);
  ++seat.skills;
  acted(seat.conn);
  snapshotMs_=0;
}

void SiegeRoom::guardLink(size_t index) {
  auto& g=guard_;
  auto& hero=units_[index-1];
  const size_t other=3-index;
  const auto& partner=units_[other-1];
  if (!partner.hp || !seats_[other].conn) return;
  if (g.starter!=other || g.until<=elapsed_ || distance(hero.pos,partner.pos)>360) {
    g.starter=index;
    g.until=elapsed_+3200;
    return;
  }
  g.starter=0;
  ++g.links;
  g.flashEnd=elapsed_+1800;
  pact_.add(12);
  const auto mid=(hero.pos+partner.pos)*.5;
  effects_.push_back({"duet",hero.id,partner.pos,hero.pos,260,0});
  for (auto& v:units_) {
    if (!v.hp || distance(v.pos,mid)>260) continue;
    if (v.side!=Side::Monster) {
      if (g.form=="sanctuary") {
        heal(hero,v,26);
        v.wardEnd=std::max(v.wardEnd,elapsed_+4500);
      }
      if (g.form=="haste") v.hasteEnd=std::max(v.hasteEnd,elapsed_+5500);
    } else if (g.form=="thunder" || g.form=="blizzard") {
      if (g.form=="blizzard") v.frozenEnd=std::max(v.frozenEnd,elapsed_+(v.boss?1050:2100));
      damage(v,g.form=="blizzard"?18:46);
    }
  }
}

void SiegeRoom::writeGuard(json::Writer& w) const {
  const auto& g=guard_;
  w.key("guard").beginObject().key("links").integer(g.links);
  if (!g.form.empty()) {
    w.key("form").string(g.form);
    if (g.flashEnd>elapsed_) w.key("flashMs").integer(g.flashEnd-elapsed_);
    if (g.starter && g.until>elapsed_ && units_[g.starter-1].hp) {
      w.key("by").string(seats_[g.starter].name).key("windowMs").integer(g.until-elapsed_);
      w.key("near").boolean(distance(units_[0].pos,units_[1].pos)<=360);
    }
  }
  w.endObject();
}

void SiegeRoom::pulseWall(Unit& u) {
  if (u.path!=2) return;
  u.recovery=250000;
  for (auto& ally:units_) {
    if (!ally.hp || ally.side==Side::Monster || distance(u.pos,ally.pos)>115) continue;
    ally.wardEnd=std::max(ally.wardEnd,elapsed_+1100);
  }
  effects_.push_back({"resonate",u.id,u.pos,u.pos,115,0});
}

// 特化箭塔不递归触发穿透、弹射和潮印副弹。
void SiegeRoom::splitShot(Unit& source, Unit& enemy, int power) {
  int budget=source.path==1?2:3;
  const auto axis=enemy.pos-source.pos;
  for (auto& v:units_) {
    if (!budget) break;
    if (!v.hp || &v==&enemy || v.side!=Side::Monster) continue;
    const auto origin=source.path==1?enemy.pos:source.pos;
    if (source.path==1) {
      if (distance(v.pos,origin)>135) continue;
    } else {
      const auto offset=v.pos-origin;
      if (!inBeam(offset,axis,32) || offset.length()>300 || offset.length()<=axis.length()) continue;
    }
    if (!field_.clear(origin,v.pos)) continue;
    --budget;
    const int before=v.hp;
    damage(v,source.path==1?std::max(1,power*2/3):power);
    recordDamage(source,before-v.hp);
    effects_.push_back({"arc",v.id,origin,v.pos,16,before-v.hp});
  }
}
} // namespace game
