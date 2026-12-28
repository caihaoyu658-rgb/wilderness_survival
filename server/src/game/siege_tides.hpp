#pragma once

#include <algorithm>
#include <array>
#include <random>
#include <string_view>
#include <vector>

namespace game {

// 由房间根据人机阵容与协议版本协商。选牌时只推进选择倒计时，不消耗对局时间。
// 牌和随机序列只存在于房间；不能由客户端指定倍率、时机或重抽。
struct SiegeTides {
  using Key = std::string_view;
  bool enabled = false, attacking = false, relics = false;
  int round = 0, wait = 0, surgeEnd = 0;
  std::minstd_rand rng;
  std::array<Key, 3> offers{};
  std::vector<Key> picked;

  bool has(Key key) const {
    return std::find(picked.begin(), picked.end(), key) != picked.end();
  }

  void offer(int elapsed, int duration, bool afterWave = false) {
    if (!enabled || wait || round >= 3 || (!afterWave && elapsed < 12000 + round * 60000) || duration - elapsed < 5000) return;
    if (relics) {
      // 每轮都有一张流派牌和一张保底实用牌；后三选项不重复已选项。
      auto pick = [&](auto pool, size_t slot) {
        std::shuffle(pool.begin(), pool.end(), rng);
        for (auto k : pool) {
          if (!has(k) && std::find(offers.begin(), offers.begin()+slot, k)==offers.begin()+slot) {
            offers[slot]=k;
            return;
          }
        }
      };
      pick(std::array<Key,5>{"haste","stride","shell","spell","supply"},0);
      pick(std::array<Key,6>{"roots","interest","spark","fury","wildfire","frostbite"},1);
      if (round == 2) pick(std::array<Key,4>{"volley","chrono","wraith","tempest"},2);
      else pick(std::array<Key,6>{"spark","wildfire","frostbite","wraith","chrono","tempest"},2);
      ++round;
      wait=10000;
      return;
    }
    std::array<Key, 5> pool{"haste", "stride", "shell", "spell", "supply"};
    std::shuffle(pool.begin(), pool.end(), rng);
    size_t n = 0;
    for (auto key : pool) {
      if (!has(key)) offers[n++] = key;
      if (n == offers.size()) break;
    }
    ++round;
    wait = 10000;
  }

  bool choose(double requested, Key key) {
    if (!wait || requested != round) return false;
    const auto match = std::find(offers.begin(), offers.end(), key);
    if (match == offers.end()) return false;
    // 保存静态牌池里的键，不保存指向消息缓冲区的视图。
    picked.push_back(*match);
    wait = 0;
    return true;
  }
};

}  // namespace game
