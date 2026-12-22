#pragma once

#include "room.hpp"

namespace game {

/**
 * 团队对战：红蓝两队对抗，只能攻击敌队。击败一名敌人为本队加 1 分，被击败后 3 秒在本队那半边地图复活。
 */
class TeamRoom : public Room {
 public:
  explicit TeamRoom(SendFn send);

  int teamSize(Faction team) const;
  int score(Faction team) const { return team == Faction::Red ? scoreRed_ : scoreBlue_; }

 protected:
  std::string label() const override { return "团队对战"; }
  void placeNewPlayer(Player& p, const JoinRequest& req) override;
  std::pair<double, double> respawnPoint(const Player& p) override;
  void writeWelcomeExtras(json::Writer& w) const override;
  void onPlayerDown(Player& victim, const Attacker& by, Clock::time_point now) override;

 private:
  /** 出生/复活点：本队那半边地图上的随机空地（红队在左，蓝队在右） */
  std::pair<double, double> spawnPoint(Faction team);
  void writeScores(json::Writer& w) const;

  int scoreRed_ = 0;
  int scoreBlue_ = 0;
};

}  // namespace game
