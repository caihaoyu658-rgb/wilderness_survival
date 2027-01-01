// 对照逐个扫描：候选经精确过滤后必须同序、不漏、不重复。
#include "game/siege_grid.hpp"

#include <cassert>
#include <iostream>
#include <random>
#include <vector>

#ifdef NDEBUG
#error "Keep assertions enabled for the grid test."
#endif

using namespace game::siege;

int main() {
  UnitGrid grid;
  std::mt19937 rng(42007);
  const double left=kBounds.x, top=kBounds.y;
  const std::vector<Point> edges={
    {left,top},{left+kBounds.w,top+kBounds.h},{left-3,top-5},
    {left+160,top+160},{left+159.99,top+160.01},kCore,kCore,
    {left+320,top+160},{left+160,top+320}
  };
  auto randomPoint=[&](){
    return Point{left-20+rng()%(kBounds.w+40),top-20+rng()%(kBounds.h+40)};
  };
  int cases=0;
  for (size_t n:{0,8,15,16,40,63,64,65,127,128,129,192,193,17}) {
    std::vector<Point> units;
    grid.reset(n);
    assert(grid.active()==(n>=16 && n<=192));
    for (size_t i=0;i<n;++i) {
      units.push_back(i<edges.size()?edges[i]:randomPoint());
      grid.add(i,units.back());
    }
    auto compare=[&](Point p,double radius){
      std::vector<size_t> all,near;
      for (size_t i=0;i<n;++i) if (distance(units[i],p)<=radius) all.push_back(i);
      grid.nearby(p,radius,[&](size_t i){
        assert(i<n);
        if (distance(units[i],p)<=radius) near.push_back(i);
      });
      assert(near==all);
      ++cases;
    };
    for (auto p:edges) for (double r:{0.,36.,159.99,160.,320.,5000.}) compare(p,r);
    for (size_t i=0;i<n;++i) {
      const auto prev=units[i];
      const auto next=i%2?kCore:randomPoint();
      grid.move(i,prev,next);
      units[i]=next;
      compare(next,0);
      compare(prev,36);
      compare(randomPoint(),rng()%550);
    }
    compare(kCore,5000);
  }
  std::cout<<"Ordered grid checks: "<<cases<<" OK\n";
}
