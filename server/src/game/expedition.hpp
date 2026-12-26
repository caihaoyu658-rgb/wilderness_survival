#pragma once

#include <algorithm>
#include <random>
#include <string>
#include <string_view>
#include <vector>

namespace game {

// 只随 CampaignRoom 的 Run 存活。客户端永远不能上报数值或自己构造候选。
struct Expedition {
  static constexpr size_t capacity = 3;
  static constexpr int draftMs = 10000;
  std::vector<std::string> active;
  std::vector<std::string> checkpoint;
  std::vector<std::string> offers;
  std::string picked;

  bool has(std::string_view key) const {
    return std::find(active.begin(), active.end(), key) != active.end();
  }

  void beginLevel(bool retry) {
    if (retry) active = checkpoint;
    else checkpoint = active;
    offers.clear();
    picked.clear();
  }

  void deal(std::mt19937& rng) {
    picked.clear();
    offers.clear();
    for (const char* key : {"storm", "frost", "wind", "ember", "grace", "harvest"}) {
      if (!has(key)) offers.emplace_back(key);
    }
    std::shuffle(offers.begin(), offers.end(), rng);
    offers.resize(capacity);
  }

  bool pending() const { return !offers.empty() && picked.empty(); }

  bool choose(const std::string& key) {
    if (!pending()) return false;
    if (key == "keep") {
      if (active.size() != capacity) return false;
    } else {
      if (std::find(offers.begin(), offers.end(), key) == offers.end()) return false;
      if (active.size() == capacity) active.erase(active.begin());
      active.push_back(key);
    }
    picked = key;
    return true;
  }

  void settle() {
    if (pending()) choose(active.size() == capacity ? "keep" : offers.front());
    offers.clear();
    picked.clear();
  }
};

}  // namespace game
