// 正式房间、正式数值，逻辑时钟。复用 test-siege-balance 的编译方法。
#include "game/siege_room.hpp"

#include <cassert>
#include <iostream>
#include <set>

#ifdef NDEBUG
#error "Compile without -DNDEBUG to run the checks."
#endif

using namespace game;
using namespace std::chrono_literals;

namespace {
void drafts() {
  std::set<std::string_view> seen;
  for (unsigned seed=1;seed<=1024;++seed) {
    SiegeTides d;
    d.relics=d.enabled=true;
    d.rng.seed(seed);
    for (int round=1;round<=3;++round) {
      d.offer(20000*round,180000,true);
      std::set<std::string_view> choices;
      for (auto key:d.offers) {
        assert(!key.empty() && !d.has(key));
        choices.insert(key);
        seen.insert(key);
      }
      assert(choices.size()==3 && d.round==round);
      assert(!d.choose(round-1,d.offers[1]));
      assert(!d.choose(round,"not-offered"));
      assert(d.choose(round,d.offers[(seed+round)%3]));
      assert(!d.choose(round,d.offers[1]));
    }
    d.offer(130000,180000,true);
    assert(!d.wait && d.picked.size()==3);
  }
  assert(seen.size()==15);
}

int number(const json::Value& obj, const char* key) {
  const auto* v=obj.get(key);
  assert(v && v->number());
  return static_cast<int>(*v->number());
}

// 不建塔，故意让敌人攻破防线；即使处于倒地状态，也应能在绝境期调用一次奥义。
void lastStand(const std::string& spell, int seed) {
  JoinRequest human, bot;
  human.name="Rally";
  bot.name="Enemy";
  bot.bot=true;
  auto now=Clock::time_point{}+Clock::duration(seed*30977);
  std::string latest;
  SiegeRoom room([&](ConnId, const std::string& body) {
    if (body.find("\"type\":\"siege\"")!=std::string::npos) latest=body;
  },{bot,human},5,now);
  auto send=[&](const std::string& body) {room.message(8,*json::parse(body));};
  room.join(8,human.name,true,true,true);
  send(R"({"type":"ready","tides":true})");
  int at=-1, floor=0, lastHope=0;
  bool cast=false;
  for (int i=0;i<4200;++i) {
    now+=50ms;
    room.tick(.05,now);
    if (latest.empty()) continue;
    auto state=json::parse(latest);
    latest.clear();
    assert(state);
    const auto* p=state->get("pact");
    if (!p) continue;
    const int hp=number(*state,"hp"), ms=number(*state,"elapsedMs");
    const int energy=number(*p,"energy"), uses=number(*p,"uses");
    assert(energy>=0 && energy<=100 && uses<=1);
    if (p->get("hopeMs")) {
      const int left=number(*p,"hopeMs");
      assert(left>0 && left<=4000);
      if (at<0) {
        at=ms;
        floor=hp;
        assert(hp>0 && hp*10<=siegeValue("core","maxHp"));
        assert(energy==100 && uses==0 && p->get("saved"));
      } else assert(left<=lastHope && ms-at<4000 && hp>=floor);
      lastHope=left;
      if (!cast && !state->get("tides")->get("wait")) {
        const auto command=std::string(R"({"type":"siegePact","seq":0,"spell":")")+spell+"\"}";
        send(command);
        send(command);
        cast=true;
      }
    }
    if (*state->get("phase")->string()=="finished") {
      assert(at>=0 && cast && uses==1 && ms-at>=4000);
      const auto& turns=*state->get("turns");
      assert(siegeValue("core","maxHp")-number(turns,"loss")+number(turns,"restored")==hp);
      if (spell=="life") assert(number(turns,"restored")>=siegeValue("core","maxHp")/5);
      return;
    }
  }
  assert(false && "night did not finish");
}

bool downedAlly(int seed) {
  auto now=Clock::time_point{}+Clock::duration(seed*30977);
  JoinRequest bot,a,b;
  bot.name="Enemy";
  bot.bot=true;
  a.name="North";
  a.role=Role::Ember;
  b.name="South";
  b.role=Role::Tank;
  std::string latest;
  SiegeRoom room([&](ConnId id,const std::string& body) {
    if (id==1 && body.find("\"type\":\"siege\"")!=std::string::npos) latest=body;
  },{bot,a,b},5,now);
  room.join(1,a.name,true,true,true);
  room.join(2,b.name,true,true,true);
  for (int id:{1,2}) room.message(id,*json::parse(R"({"type":"ready"})"));
  for (int i=0;i<3600;++i) {
    now+=50ms;
    room.tick(.05,now);
    if (latest.empty()) continue;
    auto state=json::parse(latest);
    latest.clear();
    assert(state);
    auto* p=state->get("pact");
    if (*state->get("phase")->string()=="finished") break;
    if (!p || p->get("saved") || number(*p,"energy")!=100) continue;
    const auto& heroes=*state->get("units")->array();
    if (!heroes[0].get("name") || !heroes[1].get("name")) continue;
    const bool first=number(heroes[0],"hp")>0;
    if (first==(number(heroes[1],"hp")>0)) continue;
    const int live=first?1:2, fallen=3-live;
    const auto proposal=*json::parse(R"({"type":"siegePact","spell":"time","seq":0})");
    // 倒地不能主动发起；必须由存活者先提议，另一人才可接力。
    room.message(fallen,proposal);
    room.message(live,proposal);
    room.message(fallen,*json::parse(R"({"type":"siegePact","spell":"time","seq":1})"));
    now+=50ms;
    room.tick(.05,now);
    const auto done=json::parse(latest);
    assert(done && number(*done->get("pact"),"uses")==1);
    return true;
  }
  return false;
}
}

int main() {
  std::string error;
  if (!loadGameConfig("shared/game-config.json",error)) {std::cerr<<error;return 1;}
  drafts();
  bool helped=false;
  for (int i=1;i<=16 && !helped;++i) helped=downedAlly(i);
  assert(helped);
  int n=0;
  for (const char* key:{"life","time","nova","bolt"})
    for (int i=0;i<4;++i) lastStand(key,++n);
  std::cout<<"1024 draft seeds; "<<n<<" rallies: ok\n";
}
