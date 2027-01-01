#pragma once

#include "siege_field.hpp"

#include <array>
#include <bit>
#include <cstdint>

namespace game::siege {

// 只做粗筛，射程、视线、碰撞等精确判定仍由原战斗逻辑执行。
// 用下标位集而非按格枚举，保持同距选敌、分离力浮点累加顺序不变。
class UnitGrid {
  static constexpr int cell=160;
  static constexpr int cols=(kBounds.w+cell-1)/cell, rows=(kBounds.h+cell-1)/cell;
  using Bits=uint64_t;
  static constexpr size_t words=3;
  std::array<std::array<Bits,rows*cols>,words> cells_{};
  size_t count_=0, used_=0;

  static int col(double x) { return std::clamp(int((x-kBounds.x)/cell),0,cols-1); }
  static int row(double y) { return std::clamp(int((y-kBounds.y)/cell),0,rows-1); }
  static int slot(Point p) { return row(p.y)*cols+col(p.x); }
  static Bits bit(size_t i) { return Bits{1}<<(i%64); }

 public:
  // 小房间直接线性查找；超出离线压测容量亦回退，永不截断候选。
  void reset(size_t count) {
    count_=count;
    used_=count<16 || count>words*64 ? 0 : (count+63)/64;
    for (size_t i=0;i<used_;++i) cells_[i].fill(0);
  }
  bool active() const { return used_!=0; }
  void add(size_t i,Point p) {
    if (active()) cells_[i/64][slot(p)]|=bit(i);
  }
  void move(size_t i,Point before,Point after) {
    if (!active()) return;
    const auto a=slot(before), b=slot(after);
    if (a==b) return;
    cells_[i/64][a]&=~bit(i);
    cells_[i/64][b]|=bit(i);
  }
  template<class Visit>
  void nearby(Point origin,double radius,Visit visit) const {
    if (!active()) {
      for (size_t i=0;i<count_;++i) visit(i);
      return;
    }
    const int x0=col(origin.x-radius), x1=col(origin.x+radius);
    const int y0=row(origin.y-radius), y1=row(origin.y+radius);
    for (size_t w=0;w<used_;++w) {
      Bits candidates=0;
      for (int y=y0;y<=y1;++y)
        for (int x=x0;x<=x1;++x) candidates|=cells_[w][y*cols+x];
      while (candidates) {
        visit(64*w+std::countr_zero(candidates));
        candidates&=candidates-1;
      }
    }
  }
};
} // namespace game::siege
