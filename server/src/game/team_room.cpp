#include "team_room.hpp"

#include <algorithm>

#include "../util/log.hpp"

namespace game {

TeamRoom::TeamRoom(SendFn send) : Room("team", WorldConfig{}, std::move(send)) {}

int TeamRoom::teamSize(Faction team) const {
  return static_cast<int>(std::count_if(players_.begin(), players_.end(), [&](const Player& p) { return p.faction == team; }));
}

void TeamRoom::placeNewPlayer(Player& p, const JoinRequest& req) {
  if (req.team) {
    p.faction = *req.team;
  } else {
    int red = teamSize(Faction::Red), blue = teamSize(Faction::Blue);
    p.faction = red < blue ? Faction::Red : blue < red ? Faction::Blue : (rng_() % 2 ? Faction::Red : Faction::Blue);
  }
  std::tie(p.x, p.y) = spawnPoint(p.faction);
}

std::pair<double, double> TeamRoom::spawnPoint(Faction team) {
  const int half = world_.width / 2;
  return team == Faction::Red ? clearSpot(1, half - 2, 1, world_.height - 2)
                              : clearSpot(half + 1, world_.width - 2, 1, world_.height - 2);
}

std::pair<double, double> TeamRoom::respawnPoint(const Player& p) {
  return spawnPoint(p.faction);
}

void TeamRoom::writeWelcomeExtras(json::Writer& w) const {
  w.key("scores");
  writeScores(w);
}

void TeamRoom::onPlayerDown(Player& victim, const Attacker& by, Clock::time_point now) {
  victim.respawnAt = now + std::chrono::milliseconds(rules::kRespawnDelayMs);
  (by.faction == Faction::Red ? scoreRed_ : scoreBlue_)++;
  // 攻击者可能已经离开房间（子弹还在飞），此时只给队伍加分
  Player* killer = findPlayer(by.id);
  if (killer) {
    recordKill(*killer);
    if (killer->account != victim.account) accounts().track(killer->account, Milestone::Kill);
    reward(*killer, gameConfig().rewards.playerKill, 0);
  }

  json::Writer w;
  w.beginObject().key("type").string("playerKilled").key("id").string(victim.id).key("killerId").string(by.id);
  w.key("respawnMs").integer(rules::kRespawnDelayMs).key("scores");
  writeScores(w);
  w.endObject();
  broadcast(w.str());
  util::log("[击败] " + (killer ? killer->name : std::string("?")) + " 击败了 " + victim.name + "，比分 红 " +
            std::to_string(scoreRed_) + " : " + std::to_string(scoreBlue_) + " 蓝");
}

void TeamRoom::writeScores(json::Writer& w) const {
  w.beginObject().key("red").integer(scoreRed_).key("blue").integer(scoreBlue_).endObject();
}

}  // namespace game
