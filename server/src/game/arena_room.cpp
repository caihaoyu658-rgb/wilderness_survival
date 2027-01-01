#include "arena_room.hpp"

#include <algorithm>
#include <chrono>

namespace game {
using namespace std::chrono_literals;

ArenaRoom::ArenaRoom(SendFn send, std::vector<JoinRequest> roster, Clock::time_point now)
    : Room("arena", {31, 23, 32, roster.size() == 3 ? "arena-tides" : "arena-grove"}, std::move(send)),
      roster_(std::move(roster)), deadline_(now + 30s) {
  if (!duo()) {
    constexpr Faction colors[] = {Faction::Red, Faction::Blue, Faction::Gold};
    for (size_t i = 0; i < roster_.size(); ++i) roster_[i].team = colors[i];
  }
}

const JoinRequest* ArenaRoom::seat(const std::string& name) const {
  for (const auto& member : roster_) if (member.name == name) return &member;
  return nullptr;
}

bool ArenaRoom::accepts(const JoinRequest& req) const {
  const auto* member = seat(req.name);
  return phase_ == "loading" && !interrupted_ && member && (!duo() || member->role == req.role) &&
         std::none_of(players_.begin(), players_.end(), [&](const Player& p) { return p.name == req.name; });
}

void ArenaRoom::onLeaving(const Player&, bool) {
  // 立即停止 2v2 战斗，等离开者从 players_ 删掉后再广播最终状态。
  if (duo()) interrupted_ = true;
}

void ArenaRoom::ready(const std::string& id) {
  if (auto* p = findPlayer(id)) p->ready = true;
}

void ArenaRoom::placeNewPlayer(Player& p, const JoinRequest&) {
  p.faction = *seat(p.name)->team;
  p.maxHp += gameConfig().arena.bonusHp;
  p.hp = p.maxHp;
  p.item.reset();
  if (p.skills.empty()) p.skills = {SkillType::Dash, SkillType::Star};
  p.skillReadyAt.resize(p.skills.size());
  std::tie(p.x, p.y) = respawnPoint(p);
}

std::pair<double, double> ArenaRoom::respawnPoint(const Player& p) {
  if (duo()) {
    // 按开局名单固定上下出生位，不受游戏页面的加载顺序影响。
    const auto first = std::find_if(roster_.begin(), roster_.end(), [&](const auto& m) { return m.team == p.faction; });
    return tileCenter(p.faction == Faction::Red ? 4 : 26, first->name == p.name ? 9 : 13);
  }
  if (p.faction == Faction::Gold) return tileCenter(15, 3);
  return tileCenter(p.faction == Faction::Red ? 4 : 26, roster_.size() == 2 ? 11 : 16);
}

void ArenaRoom::writeWelcomeExtras(json::Writer& w) const {
  w.key("arena").beginObject().key("phase").string(phase_).key("seconds").integer(seconds_);
  w.key("target").integer(gameConfig().arena.target).key("winner").string(winner_).key("reason").string(reason_);
  if (duo()) {
    w.key("teamScores").beginObject().key("red").integer(redScore_).key("blue").integer(blueScore_).endObject();
    if (winnerTeam_) w.key("winnerTeam").string(teamName(*winnerTeam_));
  }
  w.key("scores").beginArray();
  for (const auto& p : players_) {
    w.beginObject().key("name").string(p.name).key("kills").integer(p.kills);
    if (concluded_)
      w.key("participated").boolean(p.participation.eligible());
    w.key("team").string(teamName(p.faction)).endObject();
  }
  w.endArray().endObject();
}

void ArenaRoom::publish() {
  json::Writer w;
  w.beginObject().key("type").string("arena");
  writeWelcomeExtras(w);
  w.endObject();
  if (lastState_ != w.str()) broadcast(lastState_ = w.str());
}

void ArenaRoom::finish(std::string reason, std::string winner, std::optional<Faction> team) {
  if (phase_ == "finished") return;
  if (active() && players_.size() == roster_.size()) {
    concluded_ = true;
    for (auto& player : players_) {
      if (!player.participation.eligible()) continue;
      accounts().track(player.account, Milestone::Arena);
      if (team ? player.faction == *team : player.name == winner) accounts().track(player.account, Milestone::ArenaWin);
    }
  }
  phase_ = "finished";
  reason_ = std::move(reason);
  winner_ = std::move(winner);
  winnerTeam_ = team;
  publish();
}

void ArenaRoom::onPlayerDown(Player& victim, const Attacker& by, Clock::time_point now) {
  const auto& config = gameConfig().arena;
  victim.respawnAt = now + std::chrono::milliseconds(config.respawnMs);
  victim.shieldUntil = victim.respawnAt + std::chrono::milliseconds(config.protectionMs);
  victim.rageUntil = {};
  json::Writer w;
  w.beginObject().key("type").string("playerKilled").key("id").string(victim.id);
  w.key("killerId").string(by.id).key("respawnMs").integer(config.respawnMs).endObject();
  broadcast(w.str());
  if (auto* killer = findPlayer(by.id)) {
    if (killer->account != victim.account) accounts().track(killer->account, Milestone::Kill);
    recordKill(*killer);
    if (duo()) {
      int& score = killer->faction == Faction::Red ? redScore_ : blueScore_;
      if (++score >= config.target) return finish("达到目标分数", "", killer->faction);
    } else if (killer->kills >= config.target) {
      return finish("达到目标分数", killer->name);
    }
    publish();
  }
}

// 中央星盘只放一颗心。满血不消耗，多人同时到达时给最近的受伤玩家。
void ArenaRoom::updateHeart(Clock::time_point now) {
  const auto& config = gameConfig().arena;
  if (config.heartHeal == 0 || now < nextHeart_) return;
  auto [x, y] = tileCenter(15, 11);
  if (!heartVisible_) {
    heartVisible_ = true;
    json::Writer w;
    w.beginObject().key("type").string("pickupSpawned").key("pickup").beginObject();
    w.key("id").integer(++heartId_).key("x").number(x).key("y").number(y).endObject().endObject();
    broadcast(w.str());
  }
  Player* nearest = nullptr;
  double best = 28 * 28;
  for (auto& p : players_) {
    if (!p.alive || p.hp >= p.maxHp) continue;
    const double dx = p.x - x, dy = p.y - y, dist = dx*dx + dy*dy;
    if (dist < best) { best = dist; nearest = &p; }
  }
  if (!nearest) return;
  nearest->hp = std::min(nearest->maxHp, nearest->hp + config.heartHeal);
  heartVisible_ = false;
  nextHeart_ = now + std::chrono::milliseconds(config.heartIntervalMs);
  json::Writer w;
  w.beginObject().key("type").string("pickupTaken").key("id").integer(heartId_);
  w.key("by").string(nearest->id).key("hp").integer(nearest->hp).endObject();
  broadcast(w.str());
}

void ArenaRoom::tick(double dt, Clock::time_point now) {
  if (phase_ == "finished") return;
  if (interrupted_) return finish(phase_ == "playing" ? "有玩家离开，本局结束" : "开战前有玩家离开，本局取消", "");
  if (phase_ == "loading") {
    if (players_.size() == roster_.size() &&
        std::all_of(players_.begin(), players_.end(), [](const Player& p) { return p.ready; })) {
      phase_ = "countdown";
      deadline_ = now + 3s;
    } else if (now >= deadline_) {
      return finish("等待超时，本局取消", "");
    }
  } else if (players_.size() < roster_.size()) {
    if (phase_ == "countdown") return finish("开战前有玩家离开，本局取消", "");
    return finish("有玩家离开，本局结束", players_.size() == 1 ? players_[0].name : "");
  } else if (phase_ == "countdown" && now >= deadline_) {
    phase_ = "playing";
    nextHeart_ = now + std::chrono::milliseconds(gameConfig().arena.heartIntervalMs);
    deadline_ = now + std::chrono::seconds(gameConfig().arena.roundSeconds);
  } else if (active() && now >= deadline_) {
    if (duo()) {
      if (redScore_ == blueScore_) return finish("时间到，平局", "");
      return finish("时间到，最高分队伍获胜", "", redScore_ > blueScore_ ? Faction::Red : Faction::Blue);
    }
    int best = -1;
    std::string winner;
    for (const auto& p : players_) {
      if (p.kills > best) { best = p.kills; winner = p.name; }
      else if (p.kills == best) winner.clear();
    }
    return finish(winner.empty() ? "时间到，平局" : "时间到，最高分获胜", winner);
  }
  seconds_ = static_cast<int>(std::chrono::ceil<std::chrono::seconds>(deadline_ - now).count());
  publish();
  if (active()) Room::tick(dt, now);
  if (active()) updateHeart(now);
}

}  // namespace game
