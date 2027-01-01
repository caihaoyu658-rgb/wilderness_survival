#include "siege_room.hpp"

#include <array>
#include <cmath>
#include <numbers>

namespace game {
using siege::distance;
using siege::kCore;
using namespace std::literals;

namespace {
constexpr std::array lords{"glacier"sv,"ember"sv,"rift"sv,"storm"sv,"eclipse"sv,"drake"sv};
constexpr std::array omens{"rain"sv,"moon"sv,"snow"sv,"bounty"sv,"breach"sv};
constexpr std::array rituals{"nova"sv,"bolt"sv,"life"sv,"time"sv};
}

void SiegeRoom::beginPact() {
  if (!survival_ || !std::all_of(seats_.begin(),seats_.end(),[](const Seat& s){return s.bot || s.v4;})) return;
  auto& p=pact_;
  p.on=true;
  guard_.on=std::all_of(seats_.begin(),seats_.end(),[](const Seat& s){return s.bot || s.v5;});
  beacons_.on=guard_.on && std::all_of(seats_.begin(),seats_.end(),[](const Seat& s){return s.bot || s.v7;});
  if (guard_.on && humans_==2) {
    const auto a=units_[0].role,b=units_[1].role;
    auto pair=[&](Role role){return a==role || b==role;};
    if (a==b) guard_.form="haste";
    else if (pair(Role::Paladin)||pair(Role::Druid)||pair(Role::Smith)||pair(Role::Tank)) guard_.form="sanctuary";
    else if (pair(Role::Mage)||pair(Role::Tide)||pair(Role::Fox)) guard_.form="blizzard";
    else guard_.form="thunder";
  }
  const int duration=siegeValue("core","durationMs");
  if (!endless() && duration>=120000) p.rushAt=duration-30000;
  p.seed=eventSeed_;
  if (night_==4) {
    // 服务端本地的任务日，同日同阵容复用规则；断线重连不再取当前日期。
    p.day=journeyDate();
    p.seed=0;
    for (char c:p.day) if (c>='0' && c<='9') p.seed=p.seed*10+unsigned(c-'0');
    eventSeed_=p.seed;
    plan_=p.seed%12;
    nextAltarDrop_=plan_%2?4000:0;
    nextThink_=humans_==1?6000:250;
    brain_.seed(p.seed);
    tides_.rng.seed(p.seed);
    tides_.enabled=true;
  }
  tides_.relics=true;
  p.charge=20;
}

void SiegeRoom::mendCore(int amount) {
  if (hp_<=0 || hp_>=maxHp_) return;
  const int gain=std::min(amount,maxHp_-hp_);
  hp_+=gain;
  restored_+=gain;
  effects_.push_back({"heal","core",kCore,kCore,65,gain});
}

void SiegeRoom::pactCommand(Seat& seat, std::string_view spell, double seq) {
  auto& p=pact_;
  // 护盾期可以倒地发起。已发起的合击允许倒地队员响应，避免点击确认时恰好倒地吞掉指令。
  const bool rally=p.hopeUntil>elapsed_;
  if (p.charge!=100 || seq!=p.seq || (!rally && p.pending.empty() && !units_[&seat-seats_.data()-1].hp) ||
      std::find(rituals.begin(),rituals.end(),spell)==rituals.end()) return;
  if (humans_==2) {
    if (p.pending.empty()) {
      p.pending=spell;
      p.initiator=seat.name;
      p.agreedUntil=elapsed_+6000;
      ++p.seq;
      snapshotMs_=0;
      return;
    }
    if (p.agreedUntil<=elapsed_ || p.pending!=spell || p.initiator==seat.name) return;
    auto& ally=seats_[&seat==&seats_[1] ? 2 : 1];
    if (!ally.conn || ally.name!=p.initiator) return;
    acted(ally.conn);
  }
  acted(seat.conn);
  p.pending.clear();
  p.initiator.clear();
  ++p.seq;
  ++p.uses;
  p.charge=0;
  p.lastCast=elapsed_;
  p.cast=spell;
  snapshotMs_=0;
  effects_.push_back({"ritual","core",kCore,kCore,165,0});
  if (spell=="life") {
    mendCore(std::max(1,maxHp_/5));
    for (auto& u:units_) if (u.hp && u.side!=Side::Monster) {
      u.hp=std::min(u.maxHp,u.hp+u.maxHp/3);
      u.sealed=0;
    }
  } else if (spell=="time") {
    p.freezeUntil=elapsed_+5000;
  } else if (spell=="nova") {
    p.freezeUntil=elapsed_+1800;
    p.shatterAt=elapsed_+1800;
  } else {
    // 先劈首领、精英，再处理普通怪；不按玩家提供的单位编号结算。
    int budget=6;
    for (int rank=2;rank>=0;--rank) for (auto& u:units_) {
      if (!budget || !u.hp || u.side!=Side::Monster || (u.boss?2:u.elite?1:0)!=rank) continue;
      --budget;
      damage(u,u.boss?155:90);
      effects_.push_back({"arc",u.id,kCore,u.pos,36,0});
    }
  }
}

int SiegeRoom::attackPower(const Unit& u) const {
  if (u.side==Side::Hero) return roleConfig(u.role).damage*4;
  const int value=u.effective("power");
  return u.kind=="bolt" && tides_.has("volley") ? (value*3+2)/4 : value;
}

void SiegeRoom::pactStrike(Unit& source, Unit& enemy, int power) {
  // 副弹不递归触发副弹，击杀特效统一在遍历结束后处理。
  const bool flame=source.kind=="flare" && tides_.has("wildfire");
  const bool volley=source.kind=="bolt" && tides_.has("volley");
  const bool spark=tides_.has("spark") && (source.side==Side::Hero || source.kind=="bolt");
  if (!flame && !volley && !spark) return;
  int arrows=volley?2:0, jumps=spark?1:0, fires=flame?2:0;
  for (auto& v:units_) {
    if (!arrows && !jumps && !fires) break;
    if (v.side!=Side::Monster || &v==&enemy || !v.hp) continue;
    const auto d=distance(v.pos,enemy.pos);
    if (fires && d<=130) {
      burn(v);
      --fires;
    }
    const bool shot=arrows && distance(source.pos,v.pos)<=source.stat("range") && field_.clear(source.pos,v.pos);
    if (!shot && (!jumps || d>150)) continue;
    const int old=v.hp;
    if (shot) --arrows; else --jumps;
    damage(v,std::max(1,shot?power:power/2));
    recordDamage(source,old-v.hp);
    effects_.push_back({"arc",v.id,shot?source.pos:enemy.pos,v.pos,15,old-v.hp});
  }
}

void SiegeRoom::pactWave(Unit& unit, int index) {
  if (unit.boss) {
    unit.lord=lords[(pact_.seed+waveNo_/5-1)%lords.size()];
    unit.stage=1;
  } else if (waveNo_>=2 && index==1 && !unit.elite) {
    unit.mutation=(waveNo_+pact_.seed)%2?"shell":"swift";
  }
}

void SiegeRoom::bonusSpawn(std::string_view kind, bool bounty) {
  const int saved=attackSource_;
  const std::string card(kind);
  attackSource_=siegeValue(card,"cost");
  for (int i=0;i<24;++i) {
    const double a=(pact_.eventId*7+waveNo_+i)*std::numbers::pi/12;
    const auto pos=kCore+Point{std::cos(a),std::sin(a)}*485;
    if (!place(0,true,card,pos)) continue;
    auto& u=units_.back();
    if (bounty) {
      u.mutation="gold";
      u.vitality=180;
      u.hp=u.maxHp=u.effective("maxHp");
    }
    break;
  }
  attackSource_=saved;
}

// 第 3、5 波起每五波循环。按战斗时钟计时，选牌、暂停期间不推进。
// 未点亮的烽台会引来一队棘精；站定点亮后可离开，单人也能跑完两边。
void SiegeRoom::beaconStep(int ms) {
  auto& b=beacons_;
  const int wave=waveNo_+1;
  if (wave%5!=3 && wave%5!=0) return;
  if ((!endless() && nextWave_>=siegeValue("core","durationMs")) ||
      nextWave_-elapsed_>Beacons::leadMs) return;
  if (b.wave!=wave) {
    b.wave=wave;
    for (auto& pad:b.pads) pad={pad.at};
    snapshotMs_=0;
    return;
  }
  for (auto& pad:b.pads) {
    if (pad.litBy) continue;
    auto inside=[&](size_t i) {
      return i && seats_[i].conn && !seats_[i].bot && units_[i-1].hp &&
             distance(units_[i-1].pos,pad.at)<=Beacons::radius;
    };
    if (!inside(pad.occupant)) {
      pad.held=0;
      pad.occupant=0;
      for (size_t i=1;i<seats_.size();++i)
        if (inside(i)) { pad.occupant=i; break; }
    }
    if (!pad.occupant) continue;
    pad.held=std::min(Beacons::holdMs,pad.held+ms);
    if (pad.held<Beacons::holdMs) continue;
    pad.litBy=pad.occupant;
    ++b.blocked;
    pact_.add(8);
    const auto& hero=units_[pad.litBy-1];
    effects_.push_back({"beacon",hero.id,hero.pos,pad.at,Beacons::radius,0});
    snapshotMs_=0;
    const auto& west=b.pads[0];
    const auto& east=b.pads[1];
    if (!west.litBy || !east.litBy) continue;
    b.armed=true;  // 团队最多保留一次破势，跨波不消失。
    const bool pair=west.litBy!=east.litBy;
    if (pair) {
      ++b.pairs;
      pact_.add(12);
      for (size_t i=1;i<seats_.size();++i) units_[i-1].dashReady=elapsed_;
    }
    effects_.push_back({"beaconLink",hero.id,west.at,east.at,98,pair?12:0});
  }
}

void SiegeRoom::flankWave() {
  auto& b=beacons_;
  b.wave=0;
  const int count=humans_==2?4:3;
  // 两翼交替使用剩余名额。只尝试本侧的入口，仍走 place 的禁区、碰撞与 40 怪上限。
  for (int i=0;i<count;++i) for (int side=0;side<2;++side) {
    if (b.pads[side].litBy) continue;
    for (int j=0;j<9;++j) {
      const double y=500+((i*2+1+j)%9-4)*48;
      const Point at{800.+(side?1:-1)*(480+(j%2)*50),y};
      attackSource_=siegeValue("imp","cost");
      if (!place(0,true,"imp",at)) continue;
      auto& u=units_.back();
      u.vitality=50;
      u.hp=u.maxHp=u.effective("maxHp");
      break;
    }
  }
}

void SiegeRoom::riposte(const Unit& hero) {
  auto& b=beacons_;
  auto& p=pact_;
  const int left=p.warningEnd-elapsed_;
  if (!b.armed || left<=0 || left>Beacons::counterMs) return;
  for (auto& u:units_) {
    if (!u.boss || !u.hp || u.id!=p.caster) continue;
    b.armed=false;
    ++b.counters;
    p.warningEnd=0;
    u.frozenEnd=std::max(u.frozenEnd,elapsed_+1800);
    const int before=u.hp;
    damage(u,std::clamp(u.maxHp/10,1,100));
    if (p.hazard=="eclipse") p.add(20);
    effects_.push_back({"riposte",hero.id,hero.pos,u.pos,112,before-u.hp});
    snapshotMs_=0;
    return;
  }
}

void SiegeRoom::writeBeacons(json::Writer& w) const {
  const auto& b=beacons_;
  w.key("beacons").beginObject().key("blocked").integer(b.blocked)
    .key("pairs").integer(b.pairs).key("counters").integer(b.counters);
  if (b.armed) {
    w.key("armed").boolean(true);
    if (pact_.warningEnd>elapsed_) w.key("windowMs").integer(Beacons::counterMs);
  }
  if (b.wave && phase_=="playing") {
    w.key("wave").integer(b.wave).key("ms").integer(std::max(0,nextWave_-elapsed_));
    w.key("size").integer(humans_==2?4:3).key("radius").integer(Beacons::radius);
    w.key("pads").beginArray();
    for (const auto& pad:b.pads) {
      w.beginObject().key("x").number(pad.at.x).key("y").number(pad.at.y);
      w.key("progress").number(double(pad.held)/Beacons::holdMs);
      if (pad.litBy) w.key("by").string(seats_[pad.litBy].name);
      w.endObject();
    }
    w.endArray();
  }
  w.endObject();
}

void SiegeRoom::pactStep() {
  auto& p=pact_;
  if (p.agreedUntil<=elapsed_ && !p.pending.empty()) {
    p.pending.clear();
    p.initiator.clear();
    ++p.seq;
  }
  if (p.eventAt<=elapsed_) {
    // 普通局在 24、89、139 秒，避免与首领登场和末波重叠。
    p.event=omens[(p.seed+2*p.eventId)%omens.size()];
    ++p.eventId;
    p.eventEnd=elapsed_+12000;
    p.eventAt+=p.eventId==1?65000:50000;
    if (p.event=="bounty") bonusSpawn("wolf",true);
    if (p.event=="breach") p.spawns+=2;
  }
  if (elapsed_>=p.nextPulse) {
    p.nextPulse=elapsed_+1000;
    p.add(finalRush()?3:1);
    if (eventIs("rain")) defendSource_=std::min(defendCap_,defendSource_+4);
    if (tides_.has("roots")) {
      for (auto& u:units_) if (u.side==Side::Building && u.hp)
        u.hp=std::min(u.maxHp,u.hp+std::max(1,u.maxHp/50));
    }
  }
  // 指令可在两次 step 之间击杀施法者。到期结算先核对具体 id，不由同种首领代放。
  if (p.warningEnd && elapsed_>=p.warningEnd &&
      std::none_of(units_.begin(),units_.end(),[&](const Unit& u){return u.id==p.caster && u.hp;}))
    p.warningEnd=0;
  if (p.warningEnd && elapsed_>=p.warningEnd) {
    const auto at=p.danger;
    p.warningEnd=0;
    const bool lit=std::any_of(units_.begin(),units_.end(),[&](const Unit& u) {
      return u.hp && u.side==Side::Hero && distance(u.pos,at)<=130;
    });
    if (p.hazard=="rift") p.spawns+=2;
    else if (p.hazard=="drake") p.fliers+=2;
    else if (p.hazard=="eclipse") {
      if (lit) p.add(20);
      else {
        p.charge=std::max(0,p.charge-25);
        if (!p.pending.empty()) { p.pending.clear(); p.initiator.clear(); ++p.seq; }
      }
    } else {
      for (auto& v:units_) if (v.hp && v.side!=Side::Monster && distance(v.pos,at)<=130) {
        if (p.hazard=="glacier") {
          if (v.side==Side::Building && !covers(defendOrder_,"ward",v.pos)) v.sealed=elapsed_+3500;
        } else damage(v,p.hazard=="storm"?35:24);
      }
    }
    effects_.push_back({"ritual","core",at,at,130,0});
  }
  // 分裂、裂隙只能在没有保存单位引用时添加，仍然走原有的上限、碰撞与禁区判定。
  while (p.spawns>0) {
    --p.spawns;
    bonusSpawn("imp",false);
  }
  while (p.fliers>0) {
    --p.fliers;
    bonusSpawn("moth",false);
  }
  std::erase_if(p.spirits,[&](const auto& x){return x.until<=elapsed_;});
  if (!p.spirits.empty() && elapsed_>=p.nextSpirit) {
    p.nextSpirit=elapsed_+900;
    for (const auto& spirit:p.spirits) {
      Unit* chosen=nullptr;
      double best=240;
      for (auto& v:units_) if (v.hp && v.side==Side::Monster) {
        const double d=distance(v.pos,spirit.pos);
        if (d<best) { best=d; chosen=&v; }
      }
      if (chosen) {
        damage(*chosen,9);
        effects_.push_back({"arc",chosen->id,spirit.pos,chosen->pos,18,0});
      }
    }
  }
  const bool nova=p.shatterAt && elapsed_>=p.shatterAt;
  if (nova) p.shatterAt=0;
  for (auto& u:units_) {
    if (!u.hp || u.side!=Side::Monster) continue;
    if (nova) {
      damage(u,50);
      effects_.push_back({"melt",u.id,u.pos,u.pos,46,0});
    }
    if (u.burnUntil>elapsed_ && u.nextBurn<=elapsed_) {
      u.nextBurn=elapsed_+600;
      damage(u,6);
    }
    if (!u.hp || !u.boss || p.freezeUntil>elapsed_) continue;
    if (u.stage==1 && u.hp*2<=u.maxHp && !p.warningEnd) {
      u.stage=2;
      p.hazard=u.lord;
      p.caster=u.id;
      p.warningEnd=elapsed_+2400;
      p.danger=units_.front().pos;
      if (u.lord=="eclipse") p.danger=kCore;
      if (u.lord=="glacier" || u.lord=="ember") {
        int value=-1;
        for (const auto& t:units_) if (t.hp && t.side==Side::Building && t.invested>value) {
          value=t.invested;
          p.danger=t.pos;
        }
      }
    }
    if (u.stage==2 && u.hp*5<=u.maxHp) u.stage=3;
  }
}

void SiegeRoom::resolveDeaths() {
  auto& p=pact_;
  // 至多 40 个进攻单位；逐批结清冰爆的二次击杀，不递归，不重复领奖。
  bool another;
  do {
    another=false;
    for (auto& u:units_) {
      if (u.side!=Side::Monster || u.hp || u.deathResolved) continue;
      u.deathResolved=true;
      ++p.kills;
      p.streak=elapsed_-p.killAt<=2500?p.streak+1:1;
      p.killAt=elapsed_;
      p.best=std::max(p.best,p.streak);
      if (u.boss) {
        ++p.bosses;
        if (u.lord=="ember") p.spawns+=2;
        if (p.caster==u.id) p.warningEnd=0;
      }
      const bool prize=u.mutation=="gold" && eventIs("bounty");
      p.add(prize?40:u.boss?24:u.elite?10:4);
      // 双守不像单守有持续补给，成功清怪后返还少量建造资源。
      const int bonus=(prize?55:0)+(eventIs("moon")?5:0)+(u.boss?20:0)+(seats_.size()==3?3:0);
      if (bonus) {
        const int gain=std::min(bonus,defendCap_-defendSource_);
        defendSource_+=gain;
        effects_.push_back({"income",u.id,u.pos,u.pos,32,gain});
      }
      if (tides_.has("chrono") && p.kills%6==0)
        defendOrder_.ready=std::max(elapsed_,defendOrder_.ready-4000);
      if (tides_.has("wraith") && p.kills%3==0 && p.spirits.size()<3)
        p.spirits.push_back({u.pos,elapsed_+7000});
      const bool ice=tides_.has("frostbite") && u.slowUntil>elapsed_;
      const bool burst=tides_.has("tempest") && p.kills%4==0;
      if (ice || burst) {
        const int r=ice?135:200;
        effects_.push_back({"ritual",u.id,u.pos,u.pos,r,0});
        for (auto& v:units_) if (v.hp && v.side==Side::Monster && distance(v.pos,u.pos)<=r) {
          damage(v,ice?22:30);
          if (!v.hp) another=true;
        }
      }
    }
  } while (another);
}

void SiegeRoom::writePact(json::Writer& w) const {
  const auto& p=pact_;
  if (guard_.on) writeGuard(w);
  w.key("pact").beginObject().key("energy").integer(p.charge).key("seq").integer(p.seq);
  w.key("kills").integer(p.kills).key("bosses").integer(p.bosses).key("uses").integer(p.uses);
  w.key("best").integer(p.best);
  if (beacons_.on) writeBeacons(w);
  if (!p.day.empty()) w.key("day").string(p.day);
  if (p.streak>=3 && elapsed_-p.killAt<=2500) w.key("chain").integer(p.streak);
  if (p.eventEnd>elapsed_) w.key("event").string(p.event).key("eventMs").integer(p.eventEnd-elapsed_);
  if (p.warningEnd>elapsed_) {
    w.key("danger").beginObject().key("type").string(p.hazard).key("ms").integer(p.warningEnd-elapsed_);
    w.key("x").number(p.danger.x).key("y").number(p.danger.y).endObject();
  }
  if (p.hopeUntil>elapsed_) w.key("hopeMs").integer(p.hopeUntil-elapsed_);
  if (finalRush()) w.key("rush").boolean(true);
  if (p.lastStand) w.key("saved").boolean(true);
  if (p.freezeUntil>elapsed_) w.key("freezeMs").integer(p.freezeUntil-elapsed_);
  if (!p.pending.empty() && p.agreedUntil>elapsed_) {
    w.key("pending").string(p.pending).key("by").string(p.initiator).key("acceptMs").integer(p.agreedUntil-elapsed_);
  }
  if (p.lastCast && elapsed_-p.lastCast<2000) w.key("cast").string(p.cast);
  if (!p.spirits.empty()) {
    w.key("spirits").beginArray();
    for (const auto& s:p.spirits) w.beginObject().key("x").number(s.pos.x).key("y").number(s.pos.y).endObject();
    w.endArray();
  }
  w.endObject();
}
} // namespace game
