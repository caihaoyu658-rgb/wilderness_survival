// 独立逻辑时钟：构造临界帧，不开放测试端口或增加生产指令。
#include "game/siege_room.hpp"

#include <cassert>
#include <iostream>
#include <string_view>

#ifdef NDEBUG
#error "Keep assertions enabled."
#endif

namespace game {
struct SiegeBeaconFixture {
  using Side=SiegeRoom::Side;
  using Unit=SiegeRoom::Unit;

  static SiegeRoom room(bool duo=true,bool mixed=false,int variant=5) {
    std::vector<JoinRequest> roster(duo?3:2);
    roster[0].name="CPU";
    roster[0].bot=true;
    roster[1].name="A";
    if (duo) roster[2].name="B";
    SiegeRoom r([](ConnId,const std::string&){},roster,variant,Clock::time_point{});
    r.join(1,"A",true,true,true,true,true,true);
    if (duo) r.join(2,"B",true,true,true,true,true,!mixed);
    r.phase_="playing";
    r.beginPact();
    r.waveNo_=2;
    r.elapsed_=34000;
    r.nextWave_=41000;
    r.eventAt_=r.pact_.eventAt=999999;
    if (r.beacons_.on) r.beaconStep(50);
    return r;
  }

  static void advance(SiegeRoom& r,int ms) {
    assert(ms%50==0);
    for (;ms>0;ms-=50) {
      r.elapsed_+=50;
      r.beaconStep(50);
    }
  }

  static void capture() {
    assert(!room(true,true).requiresBeacons());
    assert(!room(true,false,1).requiresBeacons());
    auto r=room();
    auto& b=r.beacons_;
    assert(b.wave==3 && !b.armed);
    for (auto& p:b.pads) assert(!r.field_.blocked(p.at,14));
    r.units_[0].pos=b.pads[0].at;
    advance(r,550);
    assert(b.pads[0].held==550 && !b.blocked);
    r.units_[0].pos=siege::kCore;
    advance(r,50);
    assert(!b.pads[0].held);
    r.units_[0].pos=b.pads[0].at;
    r.units_[1].pos=b.pads[1].at;
    r.units_[1].hp=0;
    advance(r,100);
    assert(!b.pads[1].held);
    r.units_[1].hp=r.units_[1].maxHp;
    r.leave(2,true);
    advance(r,500);
    assert(b.blocked==1 && !b.pads[1].held && !b.armed);
    r.join(3,"B",true,true,true,true,true,true);
    r.units_[0].dashReady=r.units_[1].dashReady=r.elapsed_+5000;
    advance(r,600);
    assert(b.blocked==2 && b.armed && b.pairs==1 && r.pact_.charge==48);
    assert(r.units_[0].dashReady==r.elapsed_ && r.units_[1].dashReady==r.elapsed_);
    advance(r,1000);
    assert(b.blocked==2 && b.pairs==1 && r.pact_.charge==48);
    auto swap=room();
    auto& west=swap.beacons_.pads[0];
    swap.units_[0].pos=west.at;
    advance(swap,550);
    swap.units_[0].pos=siege::kCore;
    swap.units_[1].pos=west.at;
    advance(swap,50);
    assert(west.held==50 && !west.litBy); // 换人不能继承未完成的读条
    const int before=swap.elapsed_;
    swap.tides_.wait=1000;
    swap.tick(.05,Clock::time_point{});
    assert(west.held==50 && swap.elapsed_==before);
    auto solo=room(false);
    auto& s=solo.beacons_;
    for (auto& pad:s.pads) {
      solo.units_[0].pos=pad.at;
      advance(solo,600);
    }
    assert(s.armed && !s.pairs && solo.pact_.charge==36);
    const int saved=solo.attackSource_;
    solo.elapsed_=solo.nextWave_;
    solo.scenarioStep();
    assert(!s.wave && s.armed && saved==solo.attackSource_);
    assert(solo.units_.size()==4);
    solo.elapsed_=solo.nextWave_-7000;
    solo.beaconStep(50);
    assert(!s.wave); // 第 4 波不刷新
  }

  static void flanks() {
    for (bool duo:{false,true}) for (int lit:{0,1,2}) {
      auto r=room(duo);
      auto& b=r.beacons_;
      for (int i=0;i<lit;++i) b.pads[i].litBy=1;
      r.elapsed_=r.nextWave_;
      const int saved=r.attackSource_;
      r.scenarioStep();
      assert(!b.wave && saved==r.attackSource_);
      int west=0,east=0;
      for (const auto& u:r.units_) if (u.side==Side::Monster && u.vitality==50) {
        assert(u.hp>0 && u.kind=="imp");
        ++(u.pos.x<800?west:east);
      }
      assert(west==(lit>=1?0:duo?4:3));
      assert(east==(lit>=2?0:duo?4:3));
    }
    auto full=room();
    Unit filler;
    filler.hp=10;
    filler.side=Side::Monster;
    full.units_.insert(full.units_.end(),39,filler);
    full.waveNo_=4;
    full.beacons_.wave=5;
    full.elapsed_=full.nextWave_;
    full.scenarioStep();
    assert(full.units_.size()==42 && full.units_.back().boss);
  }

  static void cast(SiegeRoom& r,std::string_view lord) {
    auto& b=r.beacons_;
    b.armed=true;
    Unit u;
    u.side=Side::Monster;
    u.id="lord";
    u.kind="brute";
    u.hp=300;
    u.maxHp=600;
    u.pos={1100,500};
    u.boss=true;
    u.lord=lord;
    u.stage=1;
    r.units_.push_back(u);
    r.pactStep();
    assert(r.pact_.warningEnd==r.elapsed_+2400 && r.pact_.caster==u.id);
  }

  static void bosses() {
    for (auto lord:{"rift","ember","drake","storm","glacier","eclipse"}) {
      auto r=room();
      cast(r,lord);
      auto& b=r.beacons_;
      auto& boss=r.units_.back();
      // 过早的闪避仍是普通闪避，不消耗破势；同一人的冷却不能绕过。
      r.elapsed_+=1199;
      r.guardCommand(r.seats_[1],true);
      assert(b.armed && !b.counters && r.units_[0].dashReady>r.elapsed_);
      ++r.elapsed_;
      r.guardCommand(r.seats_[1],true);
      assert(b.armed);
      r.guardCommand(r.seats_[2],true);
      assert(!b.armed && b.counters==1 && boss.hp==240 && !r.pact_.warningEnd);
      assert(boss.frozenEnd==r.elapsed_+1800 && r.effects_.back().kind=="riposte");
      r.riposte(r.units_[0]);
      assert(b.counters==1 && boss.hp==240);
      r.elapsed_+=1200;
      r.pactStep();
      assert(r.units_.size()==3 && r.pact_.spawns==0 && r.pact_.fliers==0);
    }
    auto miss=room();
    cast(miss,"storm");
    miss.elapsed_+=1350;
    miss.units_[0].hp=0;
    miss.guardCommand(miss.seats_[1],true);
    assert(miss.beacons_.armed && !miss.beacons_.counters);
    auto late=room();
    cast(late,"rift");
    late.elapsed_+=2400;
    late.guardCommand(late.seats_[1],true);
    late.pactStep();
    assert(late.beacons_.armed && !late.beacons_.counters && late.units_.size()==5);
    auto dead=room();
    cast(dead,"rift");
    dead.units_.back().hp=0;
    dead.elapsed_+=2400;
    dead.pactStep();
    assert(dead.units_.size()==3 && !dead.pact_.warningEnd);
    auto other=room();
    cast(other,"storm");
    auto copy=other.units_.back();
    copy.hp=0;
    copy.id="other";
    other.units_.push_back(copy);
    other.resolveDeaths();
    assert(other.pact_.warningEnd>other.elapsed_);
  }
};
} // namespace game

int main() {
  std::string error;
  if (!game::loadGameConfig("shared/game-config.json",error)) {std::cerr<<error;return 1;}
  game::SiegeBeaconFixture::capture();
  game::SiegeBeaconFixture::flanks();
  game::SiegeBeaconFixture::bosses();
  std::cout<<"Twin beacons: capture, reconnect, solo, flank cap, six lords and cooldowns OK\n";
}
