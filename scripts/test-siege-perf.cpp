// 离线固定负载：复用房间的 step 和 publish，不建账号、不开端口。
// 仅在本测试中构造超出正式 40 怪上限的兽潮。编译方式见 client/PLAYTEST.md。
#include "game/siege_room.hpp"

#include <algorithm>
#include <cassert>
#include <chrono>
#include <cmath>
#include <iomanip>
#include <iostream>
#include <numbers>
#include <string_view>

#ifdef NDEBUG
#error "Keep assertions enabled for the perf fixture."
#endif

namespace game {
struct SiegePerfFixture {
  using Time=std::chrono::steady_clock;
  using Unit=SiegeRoom::Unit;
  using Side=SiegeRoom::Side;
  static void run(int enemies,int ticks,bool modern) {
    JoinRequest bot,first,second;
    bot.name="Bot"; bot.bot=true;
    first.name="A"; second.name="B";
    first.role=Role::Tank; second.role=Role::Shooter;
    size_t bytes=0,frames=0;
    auto now=Clock::time_point{};
    SiegeRoom r([&](ConnId who,const std::string& msg){
      if (who==1) {bytes+=msg.size();++frames;}
    },{bot,first,second},5,now,3);
    r.join(1,"A",true,true,true,true,modern);
    r.join(2,"B",true,true,true,true,modern);
    r.phase_="playing";
    r.beginPact();
    r.nextWave_=r.eventAt_=r.pact_.eventAt=10000000;
    r.hp_=r.maxHp_=10000000;
    for (int i=0;i<12+enemies;++i) {
      Unit u;
      const bool tower=i<12;
      u.side=tower?Side::Building:Side::Monster;
      u.id="u"+std::to_string(i+3);
      u.kind=tower?(i%2?"bolt":"frost"):(i%3?"imp":"brute");
      u.hp=u.maxHp=100000;
      const double angle=i*2.399963229728653;
      const double radius=tower?128:250+(i*113)%420;
      u.pos=siege::kCore+siege::Point{std::cos(angle),std::sin(angle)}*radius;
      // 不让初始点落在障碍里；相同顺序下覆盖密集区、边界和跨格移动。
      for (int j=0;j<32 && r.field_.blocked(u.pos,24);++j) {
        const double alt=angle+(j+1)*std::numbers::pi/16;
        u.pos=siege::kCore+siege::Point{std::cos(alt),std::sin(alt)}*radius;
      }
      r.units_.push_back(u);
    }
    const auto layout=r.units_;
    std::vector<double> logic,wire;
    logic.reserve(ticks);
    wire.reserve(ticks/2);
    long long check=0;
    bytes=frames=0;
    for (int i=0;i<ticks;++i) {
      if (i%240==0) {
        r.units_=layout;
        r.units_[0].artReady=r.elapsed_+12000;
        r.units_[1].dashReady=r.elapsed_+5200;
        r.keyframe_=-1;
      }
      r.elapsed_+=50;
      const auto start=Time::now();
      r.step(50);
      const auto stop=Time::now();
      logic.push_back(std::chrono::duration<double,std::micro>(stop-start).count());
      if (i%2==1) {
        const auto begin=Time::now();
        r.publish();
        wire.push_back(std::chrono::duration<double,std::micro>(Time::now()-begin).count());
        assert(r.baseline_.size()<=layout.size() && r.effects_.empty());
      }
      assert(r.units_.size()==layout.size() && r.hp_>0);
      for (const auto& u:r.units_) check+=u.hp+std::llround(u.pos.x*100)+std::llround(u.pos.y*100);
    }
    assert(frames==wire.size() && bytes>0);
    std::sort(logic.begin(),logic.end());
    std::sort(wire.begin(),wire.end());
    std::cout<<std::fixed<<std::setprecision(1)<<"mobs="<<enemies<<" ticks="<<ticks
        <<" logic_us_p50="<<logic[logic.size()/2]<<" p95="<<logic[logic.size()*95/100]
        <<" publish_us_p50="<<wire[wire.size()/2]<<" p95="<<wire[wire.size()*95/100]
        <<" bytes_per_client_frame="<<double(bytes)/frames<<" check="<<check<<"\n";
  }
};
} // namespace game

int main(int argc,char** argv) {
  std::string error;
  if (!game::loadGameConfig("shared/game-config.json",error)) {std::cerr<<error;return 1;}
  if (argc==2 && std::string_view(argv[1])=="--soak") {
    game::SiegePerfFixture::run(128,36000,true);
  } else {
    const bool modern=argc!=2 || std::string_view(argv[1])!="--legacy";
    for (int size:{8,40,128}) game::SiegePerfFixture::run(size,2400,modern);
  }
}
