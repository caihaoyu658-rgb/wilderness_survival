// 无监听端口、无测试后门：只发送真实玩家消息，以 50 ms 逻辑时钟检查对局。
#include "game/siege_room.hpp"
#include <cassert>
#include <cmath>
#include <iostream>
#include <set>

#ifdef NDEBUG
#error "Compile without -DNDEBUG."
#endif
using namespace game;
using namespace std::chrono_literals;

namespace {
int value(const json::Value& obj, const char* key) {
  const auto* v=obj.get(key);
  assert(v && v->number());
  return static_cast<int>(*v->number());
}

JoinRequest player(const char* name, Role role, bool bot=false) {
  JoinRequest p;
  p.name=name;
  p.role=role;
  p.bot=bot;
  return p;
}

struct Battle {
  Clock::time_point now=Clock::time_point{}+1s;
  std::string latest;
  int rejected=0;
  SiegeRoom room;
  Battle(Role role, bool mixed=false, int map=5)
    : room([&](ConnId id,const std::string& msg) {
        if (msg.find("\"type\":\"siegeError\"")!=std::string::npos) ++rejected;
        if (id==1 && msg.find("\"type\":\"siege\"")!=std::string::npos) latest=msg;
      },{player("Bot",Role::Shooter,true),player("Owner",role),player("Mate",Role::Tank)},map,now) {
    room.join(1,"Owner",true,true,true,true);
    room.join(2,"Mate",true,true,true,!mixed);
    send(1,R"({"type":"ready"})");
    send(2,R"({"type":"ready"})");
    tick(62);
  }
  void tick(int count=2) {
    for (int i=0;i<count;i++) { now+=50ms; room.tick(.05,now); }
  }
  void send(ConnId id,const std::string& msg) {
    const auto data=json::parse(msg);
    assert(data);
    room.message(id,*data);
  }
  json::Value snapshot() const {
    auto data=json::parse(latest);
    assert(data);
    return *data;
  }
};

void tower(const std::string& kind,int path) {
  Battle b(Role::Tank);
  const int budget=value(b.snapshot(),"defendSource");
  b.send(1,"{\"type\":\"siegePlace\",\"x\":800,\"y\":590,\"kind\":\""+kind+"\"}");
  b.tick();
  const auto initial=b.snapshot();
  const auto& building=initial.get("units")->array()->back();
  const int price=value(building,"upgradeCost");
  const int maxHp=value(building,"maxHp");
  const std::string choice=std::string(R"({"type":"siegeBuilding","id":"u3","action":")")+
      (path==1?"pathA":"pathB")+"\"}";
  b.send(2,choice);
  assert(b.rejected==1);
  b.send(1,choice);
  b.send(1,choice);
  assert(b.rejected==2);
  b.tick();
  const auto state=b.snapshot();
  const auto& evolved=state.get("units")->array()->back();
  assert(value(evolved,"path")==path && value(evolved,"level")==2);
  assert(value(evolved,"maxHp")==(maxHp*3+1)/2);
  assert(value(state,"defendSource")==budget-siegeValue(kind,"cost")-price);
  // 让分支经历真实进攻、产出与伤害，而不只验证购买。
  b.tick(320);
  assert(value(b.snapshot(),"wave")>=1);
}

void combo() {
  Battle b(Role::Tank);
  assert(b.room.requiresGuard());
  const auto art=R"({"type":"siegeArt"})";
  const auto dash=R"({"type":"siegeDash","x":-99999,"y":99999})";
  b.send(1,art);
  b.send(1,art);
  b.tick();
  const auto primed=b.snapshot();
  assert(value(*primed.get("guard"),"links")==0);
  assert(*primed.get("guard")->get("by")->string()=="Owner");
  b.send(2,art);
  b.send(2,art);
  b.tick();
  const auto linked=b.snapshot();
  assert(value(*linked.get("guard"),"links")==1 && linked.get("guard")->get("flashMs"));
  b.send(1,dash);
  b.send(1,dash);
  b.tick();
  const auto after=b.snapshot();
  const auto& hero=after.get("units")->array()->front();
  assert(value(hero,"artMs")>11000 && value(hero,"dashMs")>=5100);
  assert(value(hero,"x")==849 && value(hero,"y")==500);
  const int funds=value(after,"defendSource");
  b.room.leave(1,true);
  b.tick(40);
  assert(value(b.snapshot(),"defendSource")==funds);
  b.room.join(1,"Owner",true,true,true,true);
  const auto resumed=b.snapshot();
  assert(value(resumed.get("units")->array()->front(),"artMs")>0);
  assert(value(*resumed.get("guard"),"links")==1);
  b.tick(241);
  b.send(2,art);
  b.tick(67);
  b.send(1,art);
  b.tick();
  assert(value(*b.snapshot().get("guard"),"links")==1);
}

void ability(Role role) {
  Battle b(role);
  if (role==Role::Smith) b.send(1,R"({"type":"siegePlace","kind":"bolt","x":800,"y":590})");
  for (int i=0;i<240;++i) {
    b.send(1,R"({"type":"siegeArt"})");
    b.tick();
    const auto s=b.snapshot();
    const auto& unit=s.get("units")->array()->front();
    if (!unit.get("artMs") || value(unit,"artMs")==0) continue;
    assert(value(unit,"artMs")>=11900);
    return;
  }
  std::cerr<<"failed role "<<static_cast<int>(role)<<"\n";
  assert(false);
}

void fallback(bool mixed, int map) {
  Battle b(Role::Tank,mixed,map);
  b.send(1,R"({"type":"siegeArt"})");
  b.send(1,R"({"type":"siegeDash"})");
  b.send(1,R"({"type":"siegePlace","kind":"bolt","x":800,"y":590})");
  b.send(1,R"({"type":"siegeBuilding","id":"u3","action":"pathA"})");
  b.tick();
  const auto state=b.snapshot();
  assert(!state.get("guard") && b.rejected==1);
  assert(value(state.get("units")->array()->back(),"level")==1);
}
}

int main() {
  std::string error;
  if (!loadGameConfig("shared/game-config.json",error)) {std::cerr<<error;return 1;}
  fallback(true,5);
  fallback(false,1);
  combo();
  for (int i=0;i<static_cast<int>(Role::Count);++i) ability(static_cast<Role>(i));
  for (const auto kind:{"bolt","frost","flare","wall","spring","bloom"})
    for (int path=1;path<=2;++path) tower(kind,path);
  std::cout<<"Guard: versions, cooldowns, dash, duet, reconnect, 16 roles, 12 evolutions OK\n";
}
