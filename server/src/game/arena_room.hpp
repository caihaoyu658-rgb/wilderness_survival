#pragma once

#include "room.hpp"

namespace game {

// 名单在房主开局时锁定。用账号保留席位，不能靠重连重置生命或冷却。
class ArenaRoom final : public Room {
 public:
  ArenaRoom(SendFn send, std::vector<std::string> roster, Clock::time_point now);
  bool accepts(const std::string& name) const;
  bool active() const override { return phase_ == "playing"; }
  void ready(const std::string& id) override;
  void tick(double dt, Clock::time_point now) override;

 private:
  std::string label() const override { return "星湖竞技场"; }
  void placeNewPlayer(Player& p, const JoinRequest& req) override;
  std::pair<double, double> respawnPoint(const Player& p) override;
  void writeWelcomeExtras(json::Writer& w) const override;
  void onPlayerDown(Player& victim, const Attacker& by, Clock::time_point now) override;
  void publish();
  void updateHeart(Clock::time_point now);
  Clock::time_point nextHeart_{};
  int heartId_ = 0;
  bool heartVisible_ = false;
  bool concluded_ = false;
  void finish(std::string reason, std::string winner);

  std::vector<std::string> roster_;
  std::string phase_ = "loading", winner_, reason_, lastState_;
  Clock::time_point deadline_;
  int seconds_ = 30;
};

}  // namespace game
