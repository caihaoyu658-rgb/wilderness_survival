#include "campaign_room.hpp"

#include <algorithm>
#include <cmath>
#include <numbers>
#include <queue>

#include "../util/log.hpp"
#include "zodiac.hpp"

namespace game {

namespace {

/** 离目标不到这么多格、且中间没有障碍时，怪物直接冲过去，不再沿着格子走 */
constexpr double kDirectChaseTiles = 5;
/** 刷怪点离所有玩家至少这么多格；地图太挤找不到时逐步放宽 */
constexpr double kSpawnMinDistanceTiles[] = {9, 6, 0};
/** 上下左右 4 个方向 */
constexpr int kNeighbors[4][2] = {{1, 0}, {-1, 0}, {0, 1}, {0, -1}};
/** 自爆怪离玩家（身体边缘）不到爆炸半径的这个比例时点燃引信：留出一点余地，玩家反应快还躲得开 */
constexpr double kFuseTriggerScale = 0.6;

const std::vector<LevelDef>& levelsFor(int bossPartySize) {
  return bossPartySize > 0 ? bossLevels() : campaignLevels();
}

}  // namespace

CampaignRoom::CampaignRoom(std::string id, SendFn send, Clock::time_point now, size_t startLevel, std::string host,
                           bool expedition, int bossPartySize)
    : Room(bossPartySize > 0 ? "boss" : "campaign", levelsFor(bossPartySize).front().world, std::move(send)),
      id_(std::move(id)),
      expedition_(expedition),
      host_(std::move(host)),
      hostDeadline_(now + std::chrono::seconds(12)),
      bossPartySize_(bossPartySize),
      startLevel_(std::min(startLevel, levelsFor(bossPartySize).size() - 1)),
      startedAt_(now) {
  this->startLevel(startLevel_, now);
}

const char* CampaignRoom::phaseName(Phase phase) {
  switch (phase) {
    case Phase::Intro:
      return "intro";
    case Phase::Fighting:
      return "fighting";
    case Phase::Break:
      return "break";
    case Phase::Cleared:
      return "cleared";
    case Phase::Failed:
      return "failed";
    case Phase::Complete:
      return "complete";
  }
  return "intro";
}

const LevelDef& CampaignRoom::level() const {
  return levelsFor(bossPartySize_)[levelIndex_];
}

int CampaignRoom::tileOf(double v) const {
  return static_cast<int>(std::floor(v / world_.tileSize));
}

int CampaignRoom::aliveMonsters() const {
  return static_cast<int>(std::count_if(monsters_.begin(), monsters_.end(), [](const Monster& m) { return m.alive; }));
}

// ---------------------------------------------------------------- 关卡流程

void CampaignRoom::tick(double dt, Clock::time_point now) {
  expireSuspended(now);
  if (players_.empty()) return;
  now = combatTime(now);
  now_ = now;
  // 大厅和战斗是两条连接。优先等原房主进场，离开后按进场顺序交接。
  if (!hasPlayer(host_) && now >= hostDeadline_) {
    host_ = players_.front().name;
    ++runVersion_;
  }
  updatePhase(now);
  if (!active()) {
    broadcastCampaignIfChanged();
    return;
  }
  const LevelFeature feature = level().feature;
  if (phase_ == Phase::Fighting && feature == LevelFeature::Survive) updateSurvive(now);
  if (phase_ == Phase::Fighting && feature == LevelFeature::Treasure) updateTreasure(now);
  if (feature == LevelFeature::Shrink || level().twist == Twist::ClosingRing) updateZone(now);

  if (phase_ == Phase::Fighting) {
    // 距离场以所有活着的玩家为起点，怪物顺着它走向最近的玩家
    std::vector<std::pair<int, int>> sources;
    for (const Player& p : players_) {
      if (p.alive) sources.push_back({tileOf(p.x), tileOf(p.y)});
    }
    flow_.compute(map_, sources);
    tauntFlows_.clear();
    for (Monster& m : monsters_) {
      if (m.alive) updateMonster(m, dt, now);
    }
    flushSpawns();
    separateMonsters();
  }
  if (feature == LevelFeature::Meteors || level().twist == Twist::Starfall ||
      (bossMode() && level().twist == Twist::ClosingRing && bossPhase_ >= 2)) updateMeteors(now);
  if (phase_ != Phase::Failed) {
    updateRespawnTimers(now);
    updateRescues(dt);
  }
  updatePickups(now);

  Room::tick(dt, now);
  if (bossMode() && phase_ == Phase::Fighting) updateBoss(now);
  if (phase_ == Phase::Fighting && trial_.kind != LevelFeature::None) updateTrial(dt, now);
  if (phase_ == Phase::Fighting && feature == LevelFeature::Beacons)
    updateBeacons(static_cast<int>(std::lround(dt * 1000)), now);
  dismissOrphans();
  // 这一帧被击败的怪物统一在这里掉落、删除
  for (const Monster& m : monsters_) {
    if (m.alive) continue;
    if (m.stats->splitCount && !m.killedBy.empty()) splitMonster(m, now);
    dropLoot(m, now);
  }
  std::erase_if(monsters_, [](const Monster& m) { return !m.alive; });
  // 分裂发生在掉落结算时。必须在判定是否清场之前加入子体。
  flushSpawns();
  checkOutcome(now);
  broadcastCampaignIfChanged();
}

void CampaignRoom::setPhase(Phase phase, Clock::time_point now, int durationMs) {
  phase_ = phase;
  phaseEndsAt_ = now + std::chrono::milliseconds(durationMs);
}

void CampaignRoom::beginDraft(Clock::time_point now) {
  // 每关开场允许换牌。补齐三枚以后，不再每一波都打断战斗。
  if (!expedition_ || (wave_ > 0 && std::none_of(players_.begin(), players_.end(), [](const auto& p) {
        return p.run.perks.active.size() < Expedition::capacity;
      }))) return;
  draftOpen_ = true;
  earliestWave_ = phaseEndsAt_;
  phaseEndsAt_ = now + std::chrono::milliseconds(Expedition::draftMs);
  for (auto& p : players_) p.run.perks.deal(rng_);
  ++runVersion_;
}

void CampaignRoom::pickPerk(const std::string& id, const std::string& key, double epoch, double wave,
                            Clock::time_point now) {
  if (!draftOpen_ || epoch != epoch_ || wave != wave_ || now >= phaseEndsAt_) return;
  auto* p = findPlayer(id);
  if (!p || !p->run.perks.choose(key)) return;
  applyRun(*p);
  // 全队提交后保留读秒反馈；不允许利用加入、离开或重复选牌延长截止时间。
  if (std::none_of(players_.begin(), players_.end(), [](const auto& member) { return member.run.perks.pending(); })) {
    phaseEndsAt_ = std::min(phaseEndsAt_, std::max(earliestWave_, now + std::chrono::milliseconds(1200)));
  }
  broadcastCampaignIfChanged();
}

void CampaignRoom::settleDraft() {
  if (!draftOpen_) return;
  draftOpen_ = false;
  for (auto& p : players_) {
    p.run.perks.settle();
    applyRun(p);
  }
  for (auto& entry : disconnected_) entry.second.player.run.perks.settle();
}

void CampaignRoom::startLevel(size_t index, Clock::time_point now) {
  const bool retry = phase_ == Phase::Failed;
  draftOpen_ = false;
  for (auto& entry : disconnected_) {
    auto& run = entry.second.player.run;
    run.perks.beginLevel(retry);
    run.loot.clear();
  }
  bossPhase_ = 1;
  secondWind_ = true;
  awaitingRevive_ = false;
  levelIndex_ = index;
  const LevelDef& lv = level();
  world_ = lv.world;
  map_ = generateMap(world_.width, world_.height, world_.seed);
  monsters_.clear();
  pendingSpawns_.clear();
  bullets_.clear();
  pickups_.clear();
  meteors_.clear();
  mines_.clear();
  barrels_.clear();
  timeSavedMs_ = 0;
  beacons_.clear();
  if (lv.feature == LevelFeature::Beacons) {
    for (auto [tx, ty] : {std::pair{8, 8}, {29, 8}, {19, 26}}) {
      auto [x, y] = tileCenter(tx, ty);
      beacons_.push_back({x, y});
    }
  }
  nextCoinAt_ = now + std::chrono::milliseconds(rules::kLevelIntroMs + rules::kCoinIntervalMs);
  nextMeteorAt_ = now + std::chrono::milliseconds(rules::kLevelIntroMs + rules::kMeteorIntervalMs);
  wave_ = 0;
  trial_ = {};
  strike_ = {};
  epoch_++;

  // 全员满血复活，聚集在地图中心（生成地图时保证中心附近是空地）
  const int cx = world_.width / 2, cy = world_.height / 2;
  crystal_.reset();
  if (lv.feature == LevelFeature::Defend) {
    // 水晶立在地图正中（生成地图时保证中心附近是空地），玩家在它周围出生
    Crystal c;
    std::tie(c.x, c.y) = tileCenter(cx, cy);
    c.hp = c.maxHp = crystalMaxHp();
    crystal_ = c;
    crystalFlow_.compute(map_, {{cx, cy}});
  }
  // 毒圈一开始盖住整张地图，第一波开始时才缩小
  std::tie(zoneX_, zoneY_) = tileCenter(cx, cy);
  zoneFrom_ = zoneTo_ = std::hypot(world_.width, world_.height) * world_.tileSize / 2;
  zoneShrinkStart_ = zoneShrinkEnd_ = now;
  nextZoneDamageAt_ = now + std::chrono::milliseconds(rules::kZoneTickMs);
  if (lv.feature == LevelFeature::Barrels) placeBarrels();
  auto resetPlayer = [&](Player& p) {
    p.run.perks.beginLevel(retry);
    p.run.ready = false;
    p.run.loot.clear();
    p.run.gearLoot.reset();
    applyRun(p);
    p.alive = true;
    p.hp = p.maxHp;
    p.shieldUntil = p.rageUntil = p.hasteUntil = p.lastAttackAt = {};
    p.shot = 0;
    p.motion = {};
    p.participation = {};
    p.moved = false;
    p.rescueMs = 0;
    p.sentRescueTenths = 0;
    if (phase_ != Phase::Failed) std::tie(p.x, p.y) = clearSpot(cx - 2, cx + 2, cy - 2, cy + 2);
  };
  for (auto& p : players_) resetPlayer(p);
  for (auto& [name, p] : bossReserve_) resetPlayer(p);
  setPhase(Phase::Intro, now, rules::kLevelIntroMs);
  beginDraft(now);
  lastCampaignKey_ = campaignKey();

  json::Writer w;
  w.beginObject().key("type").string("levelStart").key("epoch").integer(epoch_);
  w.key("world");
  writeWorld(w);
  w.key("players").beginArray();
  for (const Player& p : players_) writePlayer(w, p);
  w.endArray();
  w.key("monsters").beginArray().endArray();
  w.key("campaign");
  writeCampaign(w);
  w.endObject();
  broadcast(w.str());
  util::log("[闯关] " + label() + " 开始第 " + std::to_string(index + 1) + " 关：" + lv.name);
}

void CampaignRoom::updatePhase(Clock::time_point now) {
  if (now < phaseEndsAt_) return;
  switch (phase_) {
    case Phase::Intro:
    case Phase::Break:
      settleDraft();
      wave_++;
      spawnWave(now);
      beginTrial(now);
      // 坚守关卡的战斗阶段有倒计时，时间到就过关
      setPhase(Phase::Fighting, now, level().surviveMs);
      break;
    case Phase::Cleared:
      if (levelIndex_ + 1 == campaignLevels().size()) {
        setPhase(Phase::Complete, now);
        finishedAt_ = now;
        util::log("[闯关] " + label() + " 通关！");
      }
      break;
    case Phase::Failed:
      startLevel(levelIndex_, now);
      break;
    case Phase::Fighting:
    case Phase::Complete:
      break;
  }
}

void CampaignRoom::checkOutcome(Clock::time_point now) {
  if (phase_ != Phase::Fighting) return;
  bool anyAlive = std::any_of(players_.begin(), players_.end(), [](const Player& p) { return p.alive; });
  if (anyAlive) awaitingRevive_ = false; // 单人原地复活完成
  if (!anyAlive && awaitingRevive_) return;
  if (!anyAlive) {
    setPhase(Phase::Failed, now, rules::kLevelFailedMs);
    util::log("[闯关] " + label() + " 全员倒下，即将重新挑战第 " + std::to_string(levelIndex_ + 1) + " 关");
    return;
  }
  // 胜利只在同一轮战斗结束时结算一次。首领与玩家同帧倒下时，仍须有人存活或复活。
  if (bossMode()) {
    if (aliveMonsters()) return;
    setPhase(Phase::Complete, now);
    finishedAt_ = now;
    rewardLevelClear();
    for (auto& p : players_) awardBossGear(p, currentLevel());
    accounts().flush(now, true);
    return;
  }
  if (crystal_ && crystal_->hp <= 0) {
    setPhase(Phase::Failed, now, rules::kLevelFailedMs);
    util::log("[闯关] " + label() + " 水晶被摧毁，即将重新挑战第 " + std::to_string(levelIndex_ + 1) + " 关");
    return;
  }
  const bool pearls = trial_.kind == LevelFeature::Pearls;
  const bool escort = trial_.kind == LevelFeature::Escort;
  if (pearls || escort || !beacons_.empty() || level().surviveMs > 0) {
    if (pearls || escort) {
      if (trial_.progress < (pearls ? 3 : 100)) return;
    } else if (!beacons_.empty()) {
      for (const auto& b : beacons_) if (b.heldMs < gameConfig().campaign.beaconHoldMs) return;
    } else if (now < phaseEndsAt_) return;
    for (Monster& m : monsters_) killMonster(m, "");
    setPhase(Phase::Cleared, now, levelIndex_ + 1 == campaignLevels().size() ? rules::kLevelClearedMs : 0);
    util::log("[闯关] " + label() + " 达成目标，完成第 " + std::to_string(levelIndex_ + 1) + " 关");
    rewardLevelClear();
    return;
  }
  if (aliveMonsters() > 0) return;
  if (wave_ < static_cast<int>(level().waves.size())) {
    setPhase(Phase::Break, now, rules::kWaveBreakMs);
    beginDraft(now);
    // 每波之间水晶回复一些
    if (crystal_) {
      const int regen = static_cast<int>(std::lround(crystal_->maxHp * rules::kCrystalRegenRatio));
      crystal_->hp = std::min(crystal_->maxHp, crystal_->hp + regen);
    }
  } else {
    setPhase(Phase::Cleared, now, levelIndex_ + 1 == campaignLevels().size() ? rules::kLevelClearedMs : 0);
    util::log("[闯关] " + label() + " 完成第 " + std::to_string(levelIndex_ + 1) + " 关");
    rewardLevelClear();
  }
}

CampaignRoom::Monster CampaignRoom::makeMonster(MonsterType type, double x, double y, int maxHp,
                                                Clock::time_point now) {
  const MonsterConfig& stats = monsterConfig(type);
  Monster m;
  m.id = "m" + std::to_string(++nextMonsterId_);
  m.type = type;
  m.stats = &stats;
  if (const auto* z = level().challenge.zodiac) m.title = stats.boss ? z->name : "幽灵";
  m.x = m.homeX = m.wanderX = x;
  m.y = m.homeY = m.wanderY = y;
  m.maxHp = m.hp = maxHp;
  // 刚出现时先停顿一个攻击间隔，不会立刻出手
  m.lastAttackAt = m.lastBurstAt = m.lastSummonAt = m.lastMendAt = now;
  // 错开游荡的节奏，一群怪不会同时迈步
  std::uniform_int_distribution<int> delay(0, 1500);
  m.nextWanderAt = now + std::chrono::milliseconds(delay(rng_));
  return m;
}

void CampaignRoom::broadcastMonsterSpawned(const Monster& m) {
  json::Writer w;
  w.beginObject().key("type").string("monsterSpawned").key("monster");
  writeMonster(w, m);
  w.endObject();
  broadcast(w.str());
}

void CampaignRoom::spawnWave(Clock::time_point now) {
  const LevelDef& lv = level();
  const auto& spawns = lv.waves[std::min(static_cast<size_t>(wave_ - 1), lv.waves.size() - 1)];
  const int partySize = bossMode() ? bossPartySize_ : std::max(1, static_cast<int>(players_.size()));
  waveStartedAt_ = now;
  // 开场时房间里可能还没人（大家正从大厅进来），第一波出现时再按实际人数定水晶的生命值
  if (crystal_ && wave_ == 1) crystal_->hp = crystal_->maxHp = crystalMaxHp();
  // 毒圈：每波开始缩小一档
  if (lv.feature == LevelFeature::Shrink) {
    zoneFrom_ = zoneRadius(now);
    const double step = rules::kZoneSteps[std::min<size_t>(wave_ - 1, std::size(rules::kZoneSteps) - 1)];
    zoneTo_ = std::min(world_.width, world_.height) * world_.tileSize / 2 * step;
    zoneShrinkStart_ = now;
    zoneShrinkEnd_ = now + std::chrono::milliseconds(rules::kZoneShrinkMs);
  }
  if (!bossMode() && lv.twist == Twist::ClosingRing) {
    zoneTo_ = 132;
    zoneShrinkStart_ = now;
    zoneShrinkEnd_ = now + std::chrono::milliseconds(lv.surviveMs - 15000);
  }
  // 坚守：开场先刷一半上限的怪，之后由 updateSurvive 陆续补
  if (lv.surviveMs > 0) {
    nextSurviveSpawnAt_ = now;
    const int initial = static_cast<int>(rules::kSurviveMaxAlive * (1 + rules::kPartyScaling * (partySize - 1)) / 2);
    for (int i = 0; i < initial; i++) {
      nextSurviveSpawnAt_ = now;
      updateSurvive(now);
    }
    return;
  }

  // 生肖地图均保留通往中央的十字主路，沿北侧主路进场，避免远处起手被地形遮挡。
  auto candidates = lv.feature == LevelFeature::Dragon || lv.feature == LevelFeature::Zodiac
      ? std::vector<std::pair<int, int>>{{world_.width/2, world_.height/2 - 7}}
      : spawnCandidates();
  if (candidates.empty()) return;

  // 花灵领队时，挑一对相邻的合法出生格，保证至少一名同伴就在身边。
  if (spawns.size() > 1 && spawns.front().type == MonsterType::Bloom) {
    const size_t groupSize = static_cast<size_t>(spawns.front().count * (1 + rules::kPartyScaling * (partySize - 1)));
    for (size_t i = 0; groupSize < candidates.size() && i + 1 < candidates.size(); ++i) {
      const auto [x, y] = candidates[i];
      auto escort = std::find_if(candidates.begin() + i + 1, candidates.end(), [&](auto tile) {
        return std::abs(tile.first - x) + std::abs(tile.second - y) == 1;
      });
      if (escort == candidates.end()) continue;
      std::swap(candidates.front(), candidates[i]);
      std::iter_swap(candidates.begin() + groupSize, escort);
      break;
    }
  }
  size_t next = 0;
  int total = 0;
  for (const WaveSpawn& spawn : spawns) {
    const MonsterConfig& stats = monsterConfig(spawn.type);
    // 人越多怪越多：普通怪增加数量，首领增加生命值
    const double scale = 1 + rules::kPartyScaling * (partySize - 1);
    const int count = stats.boss ? spawn.count : static_cast<int>(spawn.count * scale);
    for (int i = 0; i < count; i++) {
      Monster& m = spawnMonster(spawn.type, candidates[next++ % candidates.size()], now);
      if (stats.boss) {
        m.faust = lv.twist == Twist::Eclipse && spawn.type == MonsterType::Lich;
        // 独立首领战没有局内强化，多人按每位额外玩家增加 85% 生命，入场顺序不影响难度。
        const double hpScale = bossMode() ? lv.challenge.hpScale * (1 + 0.85 * (partySize - 1))
            : scale * difficulty() * (m.faust ? gameConfig().campaign.faustHpPct / 100.0 : 1.0);
        m.maxHp = m.hp = static_cast<int>(std::lround(stats.maxHp * hpScale));
        broadcastMonsterSpawned(m);
      }
      total++;
    }
  }
  util::log("[闯关] " + label() + " 第 " + std::to_string(levelIndex_ + 1) + " 关第 " + std::to_string(wave_) +
            " 波：" + std::to_string(total) + " 只怪物");
}

CampaignRoom::Monster& CampaignRoom::spawnMonster(MonsterType type, std::pair<int, int> tile, Clock::time_point now) {
  const MonsterConfig& stats = monsterConfig(type);
  auto [x, y] = tileCenter(tile.first, tile.second);
  monsters_.push_back(makeMonster(type, x, y, stats.maxHp, now));
  Monster& m = monsters_.back();
  const LevelFeature feature = level().feature;
  // 精英关卡：普通怪都是精英
  if (feature == LevelFeature::Elite && !stats.boss) {
    m.elite = true;
    m.maxHp = m.hp = static_cast<int>(std::lround(stats.maxHp * rules::kEliteHpScale));
  }
  if (!stats.boss) m.maxHp = m.hp = static_cast<int>(std::lround(m.maxHp * difficulty()));
  // 守护关卡的怪物一出现就冲向水晶，坚守关卡的一出现就扑过来，都不游荡
  if (bossMode() || feature == LevelFeature::Defend || feature == LevelFeature::Survive || feature == LevelFeature::Beacons ||
      feature == LevelFeature::Pearls || feature == LevelFeature::Escort)
    m.aggro = m.alertSent = true;
  // 首领的生命值由调用方按人数调整后再广播
  if (!stats.boss) broadcastMonsterSpawned(m);
  return m;
}

std::vector<std::pair<int, int>> CampaignRoom::spawnCandidates() {
  std::vector<std::pair<int, int>> alive;
  for (const Player& p : players_) {
    if (p.alive) alive.push_back({tileOf(p.x), tileOf(p.y)});
  }
  flow_.compute(map_, alive);

  // 候选刷怪格：玩家走得到（距离场可达），并且离所有活着的玩家足够远
  std::vector<std::pair<int, int>> candidates;
  for (double minDist : kSpawnMinDistanceTiles) {
    for (int ty = 0; ty < world_.height; ty++) {
      for (int tx = 0; tx < world_.width; tx++) {
        if (flow_.distance(tx, ty) <= 0) continue;
        // 注意不能把变量命名为 far：Windows 头文件把 far 定义成了一个空宏
        bool farEnough = std::all_of(alive.begin(), alive.end(), [&](const std::pair<int, int>& a) {
          double dx = tx - a.first, dy = ty - a.second;
          return dx * dx + dy * dy >= minDist * minDist;
        });
        if (farEnough) candidates.push_back({tx, ty});
      }
    }
    if (!candidates.empty()) break;
  }
  // 没有活着的玩家时距离场为空，随便找可通行的格子（这一关马上会判定失败）
  if (candidates.empty()) {
    for (int ty = 0; ty < world_.height; ty++) {
      for (int tx = 0; tx < world_.width; tx++) {
        if (isWalkableTile(map_, tx, ty)) candidates.push_back({tx, ty});
      }
    }
  }
  std::shuffle(candidates.begin(), candidates.end(), rng_);
  return candidates;
}

// 星砂和装备只在这个闯关房间内存在，不写入账号。
bool CampaignRoom::hasPlayer(const std::string& name) const {
  return std::any_of(players_.begin(), players_.end(), [&](const Player& p) { return p.name == name; });
}

void CampaignRoom::expireSuspended(Clock::time_point wall) {
  std::erase_if(disconnected_, [wall](const auto& entry) { return entry.second.expires <= wall; });
}

std::vector<std::string> CampaignRoom::reservedNames() const {
  std::vector<std::string> names;
  for (const auto& [name, entry] : disconnected_)
    if (entry.reserved) names.push_back(name);
  std::sort(names.begin(), names.end());
  return names;
}

bool CampaignRoom::fullFor(const std::string& name) const {
  size_t taken = playerCount();
  for (const auto& [user, entry] : disconnected_)
    if (entry.reserved && user != name) ++taken;
  return taken >= static_cast<size_t>(rules::kPartyMaxPlayers);
}

void CampaignRoom::onLeaving(const Player& p, bool voluntary) {
  for (auto& m : monsters_) if (m.tauntedBy == p.id) m.tauntedBy.clear();
  const auto wall = Clock::now();
  if (players_.size() == 1) emptySince_ = wall;
  if (complete()) return;
  if (bossMode()) {
    bossReserve_[p.name] = p;
    return;
  }
  const auto until = wall + std::chrono::milliseconds(rules::kRoomEmptyGraceMs);
  auto& saved = disconnected_.insert_or_assign(p.name, Suspended{p, epoch_, until, !voluntary}).first->second.player;
  saved.account = nullptr;
  saved.conn = 0;
  if (p.name == host_) {
    host_.clear();
    for (const auto& q : players_) if (q.id != p.id) { host_ = q.name; break; }
    hostDeadline_ = {};
  }
  ++runVersion_;
}

int CampaignRoom::clearGold() const {
  return gameConfig().rewards.levelClear + static_cast<int>(levelIndex_) * gameConfig().campaign.goldStep;
}

int CampaignRoom::clearShards() const {
  if (bossMode()) return 0;
  const auto& c = gameConfig().campaign;
  return c.shards + static_cast<int>(levelIndex_) / c.shardStepLevels;
}

int CampaignRoom::clearDiamonds() const {
  return hasBoss(level()) ? gameConfig().rewards.bossLevelDiamonds : 0;
}

double CampaignRoom::difficulty() const {
  const auto& c = gameConfig().campaign;
  const int index = static_cast<int>(levelIndex_);
  return 1.0 + (index * c.hpStepPct + std::max(0, index - 9) * c.lateHpStepPct) / 100.0;
}

auto CampaignRoom::runStats(Role id, const Run& r) -> RunStats {
  const auto& c = gameConfig().campaign;
  const auto& role = roleConfig(id);
  const auto* gear = relicByKey(r.relic);
  // 低伤高速职业的基础普攻只有 1。把整点加伤留到 3、7 级，其他等级只缩短间隔。
  const int bladeDamage = (r.bladeRank() + 1) / 4;
  const int bladeHaste = (r.bladeRank() - bladeDamage) * 2;
  const int haste = r.equipment.haste + (gear ? gear->haste : 0) + role.campaignHaste + r.windRank() * c.windHaste + bladeHaste
                    + (r.perks.has("wind") ? 12 : 0);
  return {
    r.equipment.hp + (gear ? gear->hp : 0) + role.maxHp + role.campaignHp + r.armorRank() * c.armorHp + r.windRank() / 3,
    r.equipment.damage + (gear ? gear->damage : 0) + bladeDamage,
    std::min(55, r.equipment.skillHaste + (gear ? gear->skillHaste : 0) + r.focusRank() * c.focusHaste + (r.perks.has("grace") ? 12 : 0)),
    std::max(50, role.cooldownMs * (100 - std::min(50, haste)) / 100)
  };
}

int CampaignRoom::pulseDamage(const Run& r) {
  return gameConfig().campaign.pulseDamage + r.focusRank() / 3;
}

int CampaignRoom::bloomHeal(const Run& r) {
  return gameConfig().campaign.bloomHeal + r.armorRank() / 4;
}

void CampaignRoom::applyRun(Player& p) {
  ++runVersion_;
  const auto stats = runStats(p.role, p.run);
  p.maxHp = stats.maxHp;
  p.bonusDamage = stats.bonusDamage;
  p.skillHaste = stats.skillHaste;
  p.attackMs = stats.attackMs;
}

// 营地预览和实际扣款共用同一个操作。已锻造的槽位只能先免费换装，再升级。
int CampaignRoom::changeGear(Run& r, const std::string& key) {
  const bool main = key == "blade" || key == "focus";
  if (!main && key != "armor" && key != "wind") return -1;
  int& rank = main ? r.mainRank : r.defenseRank;
  bool& alternate = main ? r.useFocus : r.useWind;
  const bool target = key == "focus" || key == "wind";
  if (rank && alternate != target) {
    alternate = target;
    return 0;
  }
  const auto& c = gameConfig().campaign;
  if (rank >= c.maxRank) return -1;
  alternate = target;
  const int cost = c.gearCost + rank * c.upgradeStep;
  ++rank;
  return cost;
}

void CampaignRoom::writeRun(json::Writer& w, const Player& p) const {
  const auto& r = p.run;
  w.beginObject().key("name").string(p.name).key("shards").integer(r.shards);
  if (phase_ == Phase::Cleared || phase_ == Phase::Complete) {
    w.key("earnedClear").boolean(r.creditedEpoch == epoch_);
    if (r.creditedEpoch == epoch_ && r.clearBatch > accounts().committedBatch()) w.key("rewardPending").boolean(true);
  }
  if (expedition_) {
    w.key("perks").beginArray();
    for (const auto& key : r.perks.active) w.string(key);
    w.endArray();
    if (draftOpen_) {
      w.key("offers").beginArray();
      for (const auto& key : r.perks.offers) w.string(key);
      w.endArray().key("picked").string(r.perks.picked);
    }
  }
  if (r.gearLoot) r.gearLoot->write(w.key("gearLoot"));
  w.key("relic").string(r.relic).key("loot").beginArray();
  for (const auto& drop : r.loot) if (drop.batch <= accounts().committedBatch()) w.string(drop.text);
  w.endArray();
  w.key("revision").integer(r.revision).key("ready").boolean(r.ready);
  w.key("blade").integer(r.mainRank).key("focus").integer(r.mainRank);
  w.key("armor").integer(r.defenseRank).key("wind").integer(r.defenseRank);
  w.key("useFocus").boolean(r.useFocus).key("useWind").boolean(r.useWind);
  w.key("pulse").boolean(r.pulse).key("bloom").boolean(r.bloom);
  w.key("tonic").boolean(r.tonic).key("feather").boolean(r.feather);
  w.key("maxHp").integer(p.maxHp).key("attackMs").integer(p.attackMs);
  w.key("damage").integer(roleConfig(p.role).damage + p.bonusDamage).key("skillHaste").integer(p.skillHaste);
  if (phase_ == Phase::Cleared && levelIndex_ + 1 < campaignLevels().size()) {
    w.key("pulseDamage").integer(pulseDamage(r)).key("bloomHeal").integer(bloomHeal(r));
    w.key("maxRank").integer(gameConfig().campaign.maxRank).key("previews").beginObject();
    for (const char* key : {"blade", "focus", "armor", "wind"}) {
      Run next = r;
      const int cost = changeGear(next, key);
      if (cost < 0) continue;
      const auto stats = runStats(p.role, next);
      w.key(key).beginObject().key("cost").integer(cost);
      w.key("maxHp").integer(stats.maxHp).key("attackMs").integer(stats.attackMs);
      w.key("damage").integer(roleConfig(p.role).damage + stats.bonusDamage).key("skillHaste").integer(stats.skillHaste);
      w.key("pulseDamage").integer(pulseDamage(next)).key("bloomHeal").integer(bloomHeal(next));
      w.endObject();
    }
    w.endObject();
  }
  w.endObject();
}

void CampaignRoom::camp(const std::string& id, const std::string& action, const std::string& key,
                        double epoch, double revision) {
  if (bossMode()) return;
  Player* p = findPlayer(id);
  if (!p || phase_ != Phase::Cleared || levelIndex_ + 1 >= campaignLevels().size() || epoch != epoch_) return;
  auto& run = p->run;
  if (revision != run.revision) return;
  if (action == "next") {
    if (p->name == host_) startLevel(levelIndex_ + 1, combatTime());
    return;
  }
  // 在副本上校验并结算，校验失败时既不扣款也不换装。
  Run r = run;
  const auto& c = gameConfig().campaign;
  int cost = 0;
  if (action == "ready") {
    r.ready = !r.ready;
  } else {
    r.ready = false;
    if (key == "blade" || key == "focus" || key == "armor" || key == "wind") {
      cost = changeGear(r, key);
      if (cost < 0 || action != (cost == 0 ? "equip" : "buy")) return;
    } else if (action == "buy") {
      if (key == "pulse" && !r.pulse) { cost = c.runeCost; r.pulse = true; }
      else if (key == "bloom" && !r.bloom) { cost = c.runeCost; r.bloom = true; }
      else if (key == "tonic" && !r.tonic) { cost = c.tonicCost; r.tonic = true; }
      else if (key == "feather" && !r.feather) { cost = c.featherCost; r.feather = true; }
      else return;
    } else return;
  }
  if (cost > r.shards) return;
  r.shards -= cost;
  ++r.revision;
  run = r;
  applyRun(*p);
  broadcastCampaignIfChanged();
}

void CampaignRoom::afterSkill(Player& p, Clock::time_point now) {
  const auto& r = p.run;
  if (r.perks.has("grace")) healPlayer(p, 1);
  if (r.pulse) explode({p.id, p.faction}, p.x, p.y, 125, pulseDamage(r), 18, now);
  if (r.bloom) {
    for (auto& ally : players_) {
      if (std::hypot(ally.x - p.x, ally.y - p.y) <= 180) healPlayer(ally, bloomHeal(r));
    }
  }
}

void CampaignRoom::afterDamage(Player& p) {
  if (p.run.tonic && p.hp * 3 <= p.maxHp) {
    p.run.tonic = false;
    healPlayer(p, gameConfig().campaign.tonicHeal);
    ++runVersion_;
  }
}

void CampaignRoom::rewardLevelClear() {
  const RewardsConfig& rw = gameConfig().rewards;
  const int diamonds = clearDiamonds();
  const std::string reason = bossMode() ? "征服" + level().name : "完成第 " + std::to_string(levelIndex_ + 1) + " 关";
  for (Player& p : players_) {
    p.run.ready = false;
    if (!p.participation.eligible() || p.run.creditedEpoch == epoch_) continue;
    ++p.run.earnedClears;
    p.run.creditedEpoch = epoch_;
    if (p.account) p.run.clearBatch = accounts().committedBatch() + 1;
    p.run.shards += clearShards();
    accounts().track(p.account, Milestone::Clear);
    if (expedition_) accounts().track(p.account, Milestone::Expedition);
    reward(p, clearGold(), diamonds, reason);
    if (p.account && accounts().claimDailyBonus(*p.account)) reward(p, 0, rw.dailyFirstClearDiamonds, "今日首次通关");
    // 尾关资格一经确认就与本关同批发奖，不在四秒后的胜利展示阶段重新取在线名单。
    if (!startLevel_ && levelIndex_ + 1 == campaignLevels().size() &&
        p.run.earnedClears == static_cast<int>(campaignLevels().size()))
      reward(p, 0, rw.campaignCompleteDiamonds, "通关全部关卡");
  }
  accounts().flushBattle();
}

void CampaignRoom::requestRestart(const std::string& playerId, Clock::time_point now) {
  auto* host = findPlayer(playerId);
  if (phase_ != Phase::Complete || !host || host->name != host_) return;
  disconnected_.clear();
  bossReserve_.clear();
  for (Player& p : players_) {
    p.kills = 0;
    p.run = {};
    loadEquipment(p);
    if (!bossMode())
      p.run.mainRank = p.run.defenseRank = std::min(gameConfig().campaign.maxRank, static_cast<int>(startLevel_) / 6);
  }
  startedAt_ = now;
  startLevel(startLevel_, now);
}

// ---------------------------------------------------------------- 怪物 AI

void CampaignRoom::updateMonster(Monster& m, double dt, Clock::time_point now) {
  const MonsterConfig& st = *m.stats;
  Player* nearest = nearestAlivePlayer(m.x, m.y);
  const double nearestDist = nearest ? std::hypot(nearest->x - m.x, nearest->y - m.y) : 0;
  auto target = chooseTarget(m, nearest, nearestDist);
  if (!target) {
    // 等待单人复活时撤销已经过期的攻击，避免复活后突袭。
    m.windup.reset();
    return;
  }
  if (!checkAggro(m, nearest, nearestDist, now)) {
    wander(m, dt, now);
    return;
  }

  const double dx = target->x - m.x, dy = target->y - m.y;
  const double dist = std::sqrt(dx * dx + dy * dy);

  // 首领残血狂暴：通知客户端变色、提示
  if (st.boss && !m.enraged && m.hp <= m.maxHp * rules::kEnrageHpRatio) {
    m.enraged = true;
    json::Writer w;
    w.beginObject().key("type").string("monsterEnraged").key("id").string(m.id).endObject();
    broadcast(w.str());
  }
  if (m.type == MonsterType::Dragon) {
    if (trial_.dragon.action == DragonAction::Hunt) chase(m, *target, dt);
    return;
  }
  const bool zodiacBoss = st.boss && level().challenge.zodiac;
  // 生肖蓄力时锁定动作，移动及伤害由预警落点决定，不能叠加普通狼王的扑袭或狼群。
  if (zodiacBoss && strike_.kind != StrikeKind::Idle) return;
  if (!zodiacBoss && st.summonIntervalMs > 0) summonMinions(m, now);
  if (st.explodeFuseMs > 0) {
    updateBomber(m, *target, dist, dt, now);
    return;
  }

  if (m.type == MonsterType::Prism || m.type == MonsterType::Moth ||
      m.type == MonsterType::Bell || m.type == MonsterType::Astrarch) {
    updatePattern(m, *target, dist, dt, now);
    return;
  }
  // 狼王用冲锋惩罚长距离风筝。扑袭单独计时，落地后仍要等普攻冷却。
  const bool wolf = bossMode() && !zodiacBoss && m.type == MonsterType::WolfKing;
  const bool pounce = wolf && (m.windup || (dist >= 100 && dist <= 490 &&
      now - m.lastBurstAt >= scaledCooldown(m, 4800)));
  if (m.type == MonsterType::Charger || pounce) {
    if (m.windup) {
      updateCharge(m, now, dt);
      return;
    }
    const double range = wolf ? std::clamp(dist + 60, 330., 550.) : st.range;
    const int warningMs = wolf ? 850 : st.warningMs;
    // 贴脸也要预警。蓄力开始后不再追踪目标，路线截断在第一个障碍物前。
    if (dist > range || !clearPath(map_, m.x, m.y, target->x, target->y, st.bodyRadius, world_.tileSize)) {
      chase(m, *target, dt);
      return;
    }
    if (now - m.lastAttackAt < scaledCooldown(m, st.cooldownMs)) return;
    const double angle = std::atan2(dy, dx), ux = std::cos(angle), uy = std::sin(angle);
    double length = 0;
    while (length < range) {
      const double step = std::min(range, length + 4);
      if (circleBlocked(map_, m.x + ux * step, m.y + uy * step, st.bodyRadius, world_.tileSize)) break;
      length = step;
    }
    if (wolf) m.lastBurstAt = now;
    m.windup = Monster::Windup{now + std::chrono::milliseconds(warningMs), angle, length};
    json::Writer w;
    writeMonsterWarning(w, m, warningMs);
    broadcast(w.str());
    return;
  }
  if (st.mendIntervalMs) mendAlly(m, now);
  const bool ready = now - m.lastAttackAt >= scaledCooldown(m, st.cooldownMs);
  const Attacker self{m.id, Faction::Monsters};

  if (st.ranged) {
    // 远程怪：看得见又太近就后退，看不见或太远就靠近，在射程内就开火
    const bool sight = lineOfSight(map_, m.x, m.y, target->x, target->y, world_.tileSize);
    if (sight && dist < st.keepDistance) {
      retreat(m, target->x, target->y, dt);
    } else if (!sight || dist > st.shootRange) {
      chase(m, *target, dt);
    }
    if (sight && dist <= st.shootRange && ready && dist > 1e-6) {
      m.lastAttackAt = now;
      fireBullet(self, m.x, m.y, dx / dist, dy / dist, st.bulletSpeed, st.bulletRange, st.damage, st.radius);
      if (m.faust && m.hp * 2 <= m.maxHp) {
        for (double offset : {-0.38, 0.38}) {
          const double angle = std::atan2(dy, dx) + offset;
          fireBullet(self, m.x, m.y, std::cos(angle), std::sin(angle), st.bulletSpeed * .85, st.bulletRange,
                     st.damage, st.radius);
        }
      }
    }
  } else if (dist <= st.radius + target->radius + st.range) {
    // 近战怪：够得着就停下攻击，否则追上去。打水晶时同样播放挥砍动画（顺带打中站在扇形里的玩家）
    if (ready && dist > 1e-6) {
      m.lastAttackAt = now;
      meleeAttack(self, m.x, m.y, st.radius, dx / dist, dy / dist, st.range, st.arcDeg, st.damage, st.knockback, now);
      if (!target->player) damageCrystal(st.damage);
    }
  } else {
    chase(m, *target, dt);
  }

  // 范围弹幕：目标靠近时，每隔一段时间向四周均匀发射一圈子弹，每次的角度错开半格
  if (st.burstIntervalMs > 0 && dist < st.burstRange + 100 &&
      now - m.lastBurstAt >= scaledCooldown(m, st.burstIntervalMs)) {
    m.lastBurstAt = now;
    const double offset = m.faust ? m.bursts++ * 0.45 : (m.bursts++ % 2) * std::numbers::pi / st.burstBullets;
    for (int i = 0; i < st.burstBullets; i++) {
      const double angle = offset + 2 * std::numbers::pi * i / st.burstBullets;
      fireBullet(self, m.x, m.y, std::cos(angle), std::sin(angle), st.burstSpeed, st.burstRange, st.burstDamage,
                 st.radius);
      if (bossMode() && m.faust && trial_.kind == LevelFeature::Mirror) {
        // 第二层从第一层的空隙穿出，速度更慢，给玩家两次借镜反击的机会。
        const double echo = angle + std::numbers::pi / st.burstBullets;
        fireBullet(self, m.x, m.y, std::cos(echo), std::sin(echo), st.burstSpeed * .62, st.burstRange,
                   st.burstDamage, st.radius);
      }
    }
  }
}

CampaignRoom::Player* CampaignRoom::tauntTarget(Monster& m) {
  if (m.tauntedBy.empty()) return nullptr;
  if (m.tauntedUntil > now_) {
    if (auto* p = findPlayer(m.tauntedBy); p && p->alive) return p;
  }
  m.tauntedBy.clear();
  return nullptr;
}

auto CampaignRoom::chooseTarget(Monster& m, Player* nearest, double nearestDist) -> std::optional<Target> {
  if (auto* p = tauntTarget(m)) return Target{p->x, p->y, gameConfig().playerRadius, p};
  const bool distracted = nearest && nearestDist <= rules::kCrystalDistractRange + m.stats->radius;
  if (crystal_ && crystal_->hp > 0 && !distracted) {
    return Target{crystal_->x, crystal_->y, rules::kCrystalRadius, nullptr};
  }
  if (!nearest) return std::nullopt;
  return Target{nearest->x, nearest->y, gameConfig().playerRadius, nearest};
}

bool CampaignRoom::checkAggro(Monster& m, const Player* target, double dist, Clock::time_point now) {
  if (!m.aggro) {
    const bool spotted = target && dist <= rules::kMonsterAggroRange;
    // 机关关卡让敌人在第一轮预警后进场，避免玩家站在镜阵或炮台上空等。
    const int waitMs = trial_.kind == LevelFeature::None ? rules::kWaveAggroAllMs : 6000;
    const bool tooLong = now - waveStartedAt_ >= std::chrono::milliseconds(waitMs);
    if (!spotted && !tooLong) return false;
    m.aggro = true;
  }
  if (m.alertSent) return true;
  // 刚发现玩家（包括刚挨了打）：头顶冒感叹号，并惊动附近还在游荡的同伴（它们下一帧发现自己被惊动，再惊动更远的）
  m.alertSent = true;
  json::Writer w;
  w.beginObject().key("type").string("monsterAlert").key("id").string(m.id).endObject();
  broadcast(w.str());
  for (Monster& other : monsters_) {
    if (!other.alive || other.aggro) continue;
    const double ox = other.x - m.x, oy = other.y - m.y;
    if (ox * ox + oy * oy <= rules::kAggroAlertRange * rules::kAggroAlertRange) other.aggro = true;
  }
  return true;
}

void CampaignRoom::wander(Monster& m, double dt, Clock::time_point now) {
  if (now >= m.nextWanderAt) {
    std::tie(m.wanderX, m.wanderY) = spotNear(m.homeX, m.homeY, rules::kWanderRadiusTiles);
    std::uniform_int_distribution<int> pause(1500, 3500);
    m.nextWanderAt = now + std::chrono::milliseconds(pause(rng_));
  }
  stepToward(m, m.wanderX, m.wanderY, m.stats->speed * rules::kWanderSpeedScale * dt);
}

void CampaignRoom::updateBomber(Monster& m, const Target& target, double dist, double dt, Clock::time_point now) {
  const MonsterConfig& st = *m.stats;
  if (m.fuseLitAt) {
    // 引信烧着时站着不动，给玩家逃开的时间
    if (now - *m.fuseLitAt < std::chrono::milliseconds(st.explodeFuseMs)) return;
    explode({m.id, Faction::Monsters}, m.x, m.y, st.explodeRadius, st.explodeDamage, st.explodeKnockback, now);
    // 炸完自己也没了；不算任何玩家的击败，也不掉落
    killMonster(m, m.id);
    return;
  }
  if (dist <= st.explodeRadius * kFuseTriggerScale + target.radius) {
    m.fuseLitAt = now;
    // 地面上提前画出爆炸范围，引信烧完时正好填满
    json::Writer w;
    w.beginObject().key("type").string("telegraph").key("id").string(m.id);
    w.key("x").number(std::round(m.x * 10) / 10).key("y").number(std::round(m.y * 10) / 10);
    w.key("radius").number(st.explodeRadius).key("ms").integer(st.explodeFuseMs).endObject();
    broadcast(w.str());
    return;
  }
  chase(m, target, dt);
}

void CampaignRoom::updateCharge(Monster& m, Clock::time_point now, double dt) {
  auto& route = *m.windup;
  if (now < route.firesAt) return;
  const auto& st = *m.stats;
  const double ux = std::cos(route.angle), uy = std::sin(route.angle);
  const double speed = m.type == MonsterType::WolfKing ? 610 : st.chargeSpeed;
  double budget = speed * dt * (now < m.slowUntil ? rules::kSlowFactor : 1);
  // 冲锋按小步检测，调高速度也不会一步跨过玩家。碰到第一个目标就停。
  for (;;) {
    for (auto& p : players_) {
      if (!p.alive || std::hypot(p.x - m.x, p.y - m.y) > st.radius + gameConfig().playerRadius) continue;
      damagePlayer(p, st.damage, {m.id, Faction::Monsters}, now, ux * st.knockback, uy * st.knockback);
      route.remaining = 0;
      break;
    }
    if (route.remaining <= 0) break;
    if (crystal_ && std::hypot(crystal_->x - m.x, crystal_->y - m.y) <= st.radius + rules::kCrystalRadius) {
      damageCrystal(st.damage);
      break;
    }
    if (budget <= 0) return;
    const double step = std::min({4.0, route.remaining, budget});
    if (circleBlocked(map_, m.x + ux * step, m.y + uy * step, st.bodyRadius, world_.tileSize)) break;
    m.x += ux * step;
    m.y += uy * step;
    m.moved = true;
    route.remaining -= step;
    budget -= step;
  }
  m.windup.reset();
  m.lastAttackAt = now;
}

void CampaignRoom::updatePattern(Monster& m, const Target& target, double dist, double dt, Clock::time_point now) {
  const auto& st = *m.stats;
  if (m.windup) {
    const auto& cast = *m.windup;
    if (now < cast.firesAt) return;
    if (cast.outer > 0) {
      // 与预警边界一致，以脚下中心点为准。环内空心区域不会被误伤。
      json::Writer w;
      writeMonsterWarning(w, m, 0);
      broadcast(w.str());
      auto hit = [&](double x, double y) {
        const auto d = std::hypot(m.x - x, m.y - y);
        return d >= cast.inner && d <= cast.outer;
      };
      for (auto& p : players_)
        if (p.alive && hit(p.x, p.y)) damagePlayer(p, st.damage, {m.id, Faction::Monsters}, now);
      if (crystal_ && hit(crystal_->x, crystal_->y)) damageCrystal(st.damage);
    } else {
      for (int i = 0; i < cast.rays; ++i) {
        const double angle = cast.angle + i * cast.step;
        fireBullet({m.id, Faction::Monsters}, m.x, m.y, std::cos(angle), std::sin(angle),
                   st.bulletSpeed, st.bulletRange, st.damage, st.radius);
      }
    }
    m.windup.reset();
    m.lastAttackAt = now;
    return;
  }
  const bool bell = m.type == MonsterType::Bell;
  const bool lord = m.type == MonsterType::Astrarch;
  const double reach = bell ? st.range : st.shootRange;
  const bool ready = now - m.lastAttackAt >= scaledCooldown(m, st.cooldownMs);
  // 天穹之主在追击远程玩家时也能用扇射还击。近身后依次使用外环、内核、弹幕。
  const bool longShot = lord && dist > reach && dist <= st.bulletRange && ready;
  if ((dist > reach && !longShot) || !lineOfSight(map_, m.x, m.y, target.x, target.y, world_.tileSize)) {
    chase(m, target, dt);
    return;
  }
  if (!ready) {
    if (dist < (bell ? st.innerRadius : st.keepDistance)) retreat(m, target.x, target.y, dt);
    else if (lord && dist > st.innerRadius * 1.4) chase(m, target, dt);
    return;
  }
  Monster::Windup cast{now + std::chrono::milliseconds(st.warningMs)};
  const int phase = m.bursts % 3;
  if (m.type == MonsterType::Prism) {
    cast.rays = 4;
    cast.angle = (m.bursts % 2) * std::numbers::pi / 4;
    cast.step = std::numbers::pi / 2;
  } else if (bell || (lord && !longShot && phase < 2)) {
    const bool core = lord && phase == 1;
    cast.inner = core ? 0 : st.innerRadius;
    cast.outer = core ? st.innerRadius : reach;
  } else {
    // 夜纱蛾三向，天穹之主五向，狂暴后改为十二向全周弹幕。
    cast.rays = lord ? (m.enraged ? 12 : 5) : 3;
    cast.step = m.enraged ? std::numbers::pi / 6 : 0.34;
    cast.angle = std::atan2(target.y - m.y, target.x - m.x) - (cast.rays / 2) * cast.step;
  }
  if (!longShot) ++m.bursts;
  m.windup = cast;
  json::Writer w;
  writeMonsterWarning(w, m, st.warningMs);
  broadcast(w.str());
}

void CampaignRoom::mendAlly(Monster& m, Clock::time_point now) {
  const auto& st = *m.stats;
  if (now - m.lastMendAt < std::chrono::milliseconds(st.mendIntervalMs)) return;
  Monster* patient = nullptr;
  for (auto& ally : monsters_) {
    if (!ally.alive || ally.type == MonsterType::Bloom || ally.stats->boss || ally.hp >= ally.maxHp) continue;
    if (std::hypot(ally.x - m.x, ally.y - m.y) > st.mendRadius) continue;
    if (!lineOfSight(map_, m.x, m.y, ally.x, ally.y, world_.tileSize)) continue;
    if (!patient || double(ally.hp) / ally.maxHp < double(patient->hp) / patient->maxHp) patient = &ally;
  }
  if (!patient) return;
  const int amount = std::min(st.mendAmount, patient->maxHp - patient->hp);
  patient->hp += amount;
  m.lastMendAt = now;
  json::Writer w;
  w.beginObject().key("type").string("monsterMend").key("id").string(m.id).key("target").string(patient->id)
      .key("hp").integer(patient->hp).key("amount").integer(amount).endObject();
  broadcast(w.str());
}

void CampaignRoom::flushSpawns() {
  for (auto& child : pendingSpawns_) {
    monsters_.push_back(std::move(child));
    broadcastMonsterSpawned(monsters_.back());
  }
  pendingSpawns_.clear();
}

void CampaignRoom::splitMonster(const Monster& m, Clock::time_point now) {
  const auto& child = monsterConfig(MonsterType::Slime);
  for (int i = 0; i < m.stats->splitCount; ++i) {
    const double angle = i * 2 * std::numbers::pi / m.stats->splitCount;
    auto [x, y] = slide(m.x, m.y, child.bodyRadius, 19 * std::cos(angle), 19 * std::sin(angle));
    auto slime = makeMonster(MonsterType::Slime, x, y, std::max(1, child.maxHp / 2), now);
    slime.aggro = slime.alertSent = true;
    pendingSpawns_.push_back(std::move(slime));
  }
}

void CampaignRoom::summonMinions(Monster& m, Clock::time_point now) {
  const MonsterConfig& st = *m.stats;
  if (now - m.lastSummonAt < scaledCooldown(m, st.summonIntervalMs)) return;
  m.lastSummonAt = now;
  auto mine = [&](const Monster& other) { return other.alive && other.summoner == m.id; };
  const int existing = static_cast<int>(std::count_if(monsters_.begin(), monsters_.end(), mine) +
                                        std::count_if(pendingSpawns_.begin(), pendingSpawns_.end(), mine));
  const int count = std::min(st.summonCount, st.summonMax - existing);
  const MonsterConfig& minion = monsterConfig(st.summonType);
  for (int i = 0; i < count; i++) {
    auto [x, y] = spotNear(m.x, m.y, 3);
    Monster s = makeMonster(st.summonType, x, y, minion.maxHp, now);
    // 召唤出来就直接扑向玩家
    s.summoner = m.id;
    s.aggro = s.alertSent = true;
    pendingSpawns_.push_back(std::move(s));
  }
}

void CampaignRoom::dismissOrphans() {
  for (Monster& m : monsters_) {
    if (!m.alive || m.summoner.empty()) continue;
    const bool masterAlive = std::any_of(monsters_.begin(), monsters_.end(),
                                         [&](const Monster& other) { return other.alive && other.id == m.summoner; });
    if (!masterAlive) killMonster(m, "");
  }
}

double CampaignRoom::speedOf(const Monster& m) const {
  if (const auto* zodiac = level().challenge.zodiac) {
    // 快攻型首领末阶段可短暂追上基础移速 180 的英雄，蓄力期间则留出走位时间。
    const double pace = m.stats->boss ? zodiac->speed * (1 + .05 * (bossPhase_ - 1)) * (m.enraged ? 1.05 : 1.) : 1.;
    return m.stats->speed * pace * (now_ < m.slowUntil ? rules::kSlowFactor : 1.);
  }
  return m.stats->speed * (1 + levelIndex_ * gameConfig().campaign.speedStepPct / 100) *
         (m.enraged ? rules::kEnrageSpeedScale : 1.0) * (m.elite ? rules::kEliteSpeedScale : 1.0) *
         (now_ < m.slowUntil ? rules::kSlowFactor : 1.0);
}

std::chrono::milliseconds CampaignRoom::scaledCooldown(const Monster& m, int ms) const {
  return std::chrono::milliseconds(m.enraged ? static_cast<long long>(ms * rules::kEnrageCooldownScale) : ms);
}

void CampaignRoom::chase(Monster& m, const Target& target, double dt) {
  const MonsterConfig& st = *m.stats;
  const double ts = world_.tileSize;
  const double step = speedOf(m) * dt;
  const double dx = target.x - m.x, dy = target.y - m.y;
  const double dist = std::sqrt(dx * dx + dy * dy);
  // 停在刚好够得着的位置，不和目标重叠
  const double stopAt = m.type == MonsterType::Dragon ? 70 : st.ranged || m.type == MonsterType::Charger ? 0 : st.radius + target.radius + st.range * 0.5;

  // 会穿墙的怪物、或者离得近又没有障碍：直接冲过去
  if (st.phasing ||
      (dist < kDirectChaseTiles * ts && clearPath(map_, m.x, m.y, target.x, target.y, st.bodyRadius, ts))) {
    stepToward(m, target.x, target.y, std::min(step, dist - stopAt));
    return;
  }
  // 否则沿距离场走向下一格的中心：追玩家用玩家的距离场，冲向水晶用水晶的
  const FlowField* flow = target.player ? &flow_ : &crystalFlow_;
  if (!m.tauntedBy.empty() && target.player) {
    auto [entry, created] = tauntFlows_.try_emplace(m.tauntedBy);
    if (created) entry->second.compute(map_, {{tileOf(target.x), tileOf(target.y)}});
    flow = &entry->second;
  }
  if (auto next = flow->next(tileOf(m.x), tileOf(m.y))) {
    auto [gx, gy] = tileCenter(next->first, next->second);
    stepToward(m, gx, gy, step);
  } else {
    stepToward(m, target.x, target.y, step);
  }
}

void CampaignRoom::retreat(Monster& m, double fromX, double fromY, double dt) {
  double dx = m.x - fromX, dy = m.y - fromY;
  double len = std::sqrt(dx * dx + dy * dy);
  if (len < 1e-6) {
    dx = 1;
    dy = 0;
    len = 1;
  }
  const double step = speedOf(m) * dt;
  stepToward(m, m.x + dx / len * step * 4, m.y + dy / len * step * 4, step);
}

void CampaignRoom::stepToward(Monster& m, double gx, double gy, double maxStep) {
  const double dx = gx - m.x, dy = gy - m.y;
  const double len = std::sqrt(dx * dx + dy * dy);
  if (len < 1e-6 || maxStep <= 0) return;
  const double s = std::min(maxStep, len);
  const double r = m.stats->bodyRadius, ts = world_.tileSize;
  double nx = 0, ny = 0;
  if (m.stats->phasing) {
    std::tie(nx, ny) = clampToWorld(m.x + dx / len * s, m.y + dy / len * s, r);
  } else {
    std::tie(nx, ny) = moveWithCollision(map_, m.x, m.y, r, dx / len * s, dy / len * s, ts);
    // 被卡在拐角（几乎没动）时，先退回所在格子的中心，下一帧再沿距离场走
    if (std::abs(nx - m.x) + std::abs(ny - m.y) < s * 0.2) {
      auto [cx, cy] = tileCenter(tileOf(m.x), tileOf(m.y));
      const double ex = cx - m.x, ey = cy - m.y;
      const double el = std::sqrt(ex * ex + ey * ey);
      if (el > 1e-6) {
        const double es = std::min(s, el);
        std::tie(nx, ny) = moveWithCollision(map_, m.x, m.y, r, ex / el * es, ey / el * es, ts);
      }
    }
  }
  if (nx != m.x || ny != m.y) {
    m.x = nx;
    m.y = ny;
    m.moved = true;
  }
}

void CampaignRoom::separateMonsters() {
  const double ts = world_.tileSize;
  // 推开一只怪物：会穿墙的只受地图边界限制
  auto push = [&](Monster& m, double dx, double dy) {
    if (m.windup) return;
    const double r = m.stats->bodyRadius;
    std::tie(m.x, m.y) =
        m.stats->phasing ? clampToWorld(m.x + dx, m.y + dy, r) : moveWithCollision(map_, m.x, m.y, r, dx, dy, ts);
    m.moved = true;
  };
  for (size_t i = 0; i < monsters_.size(); i++) {
    Monster& a = monsters_[i];
    if (!a.alive) continue;
    for (size_t j = i + 1; j < monsters_.size(); j++) {
      Monster& b = monsters_[j];
      if (!b.alive) continue;
      double dx = b.x - a.x, dy = b.y - a.y;
      // 允许轻微重叠，看起来像一群而不是排队
      const double minDist = (a.stats->radius + b.stats->radius) * 0.8;
      double d2 = dx * dx + dy * dy;
      if (d2 >= minDist * minDist) continue;
      double d = std::sqrt(d2);
      if (d < 1e-6) {
        // 完全重合（同一格刷出）时随便选个方向推开
        dx = 1;
        dy = 0;
        d = 1;
      }
      const double amount = (minDist - std::min(d, minDist)) / 2;
      const double ux = dx / d, uy = dy / d;
      push(a, -ux * amount, -uy * amount);
      push(b, ux * amount, uy * amount);
    }
  }
}

auto CampaignRoom::nearestAlivePlayer(double x, double y) -> Player* {
  Player* best = nullptr;
  double bestD2 = 0;
  for (Player& p : players_) {
    if (!p.alive) continue;
    double dx = p.x - x, dy = p.y - y, d2 = dx * dx + dy * dy;
    if (!best || d2 < bestD2) {
      best = &p;
      bestD2 = d2;
    }
  }
  return best;
}

// ---------------------------------------------------------------- 出生、复活与救援

std::pair<double, double> CampaignRoom::spotNear(double x, double y, int radiusTiles) {
  const int sx = tileOf(x), sy = tileOf(y);
  if (!isWalkableTile(map_, sx, sy)) {
    const int cx = world_.width / 2, cy = world_.height / 2;
    return clearSpot(cx - 2, cx + 2, cy - 2, cy + 2);
  }
  // 从 (sx, sy) 出发 BFS，只收集走得到的空地，避免复活在河对岸或被树围住的角落
  std::vector<std::pair<int, int>> spots;
  std::vector<int> depth(static_cast<size_t>(world_.width) * world_.height, -1);
  std::queue<std::pair<int, int>> queue;
  depth[sy * world_.width + sx] = 0;
  queue.push({sx, sy});
  while (!queue.empty()) {
    auto [tx, ty] = queue.front();
    queue.pop();
    bool clear = true;
    for (int dy = -1; dy <= 1 && clear; dy++) {
      for (int dx = -1; dx <= 1 && clear; dx++) clear = isWalkableTile(map_, tx + dx, ty + dy);
    }
    if (clear) spots.push_back({tx, ty});
    const int d = depth[ty * world_.width + tx];
    if (d == radiusTiles) continue;
    for (const auto& [dx, dy] : kNeighbors) {
      const int nx = tx + dx, ny = ty + dy;
      if (!isWalkableTile(map_, nx, ny) || depth[ny * world_.width + nx] != -1) continue;
      depth[ny * world_.width + nx] = d + 1;
      queue.push({nx, ny});
    }
  }
  if (spots.empty()) return tileCenter(sx, sy);
  std::uniform_int_distribution<size_t> pick(0, spots.size() - 1);
  auto [tx, ty] = spots[pick(rng_)];
  return tileCenter(tx, ty);
}

void CampaignRoom::placeNewPlayer(Player& p, const JoinRequest& req) {
  p.faction = Faction::Heroes;
  if (emptySince_) {
    paused_ += Clock::now() - *emptySince_;
    emptySince_.reset();
    now_ = combatTime();
  }
  if (host_.empty()) host_ = p.name;
  if (auto saved = bossReserve_.extract(p.name)) {
    // 房间已验证同一账号、同一英雄。只替换连接，保留原玩家 ID，飞行中弹药和地雷仍归原主。
    const auto conn = p.conn;
    p = std::move(saved.mapped());
    p.conn = conn;
    p.rescueMs = p.sentRescueTenths = 0;
    p.rescuer.clear();
    const int priorMax = p.maxHp;
    applyRun(p);
    if (p.alive && p.maxHp != priorMax)
      p.hp = std::clamp(static_cast<int>(std::lround(double(p.hp) * p.maxHp / priorMax)), 1, p.maxHp);
    return;
  }
  bool sameLevel = false;
  if (auto it = disconnected_.find(p.name); it != disconnected_.end()) {
    auto& old = it->second.player;
    // 续接成功但 welcome 丢失时，下一次重试仍能认领同一席位；普通进房重新签发。
    if (!req.resumeKey.empty() && req.resumeKey == old.resumeKey) {
      // 已射出的子弹、地雷仍引用原 id。大厅另一端换装不能改变本次续接的战斗配置。
      p.id = old.id;
      p.resumeKey = old.resumeKey;
      p.role = old.role;
      p.skills = old.skills;
      p.skillReadyAt.resize(p.skills.size());
      p.item = old.item;
    }
    p.run = std::move(old.run);
    p.kills = old.kills;
    p.backshotReadyAt = old.backshotReadyAt;
    p.itemReadyAt = old.itemReadyAt;
    for (size_t i = 0; i < p.skills.size(); ++i) {
      const auto pos = std::find(old.skills.begin(), old.skills.end(), p.skills[i]);
      if (pos != old.skills.end()) p.skillReadyAt[i] = old.skillReadyAt[pos - old.skills.begin()];
    }
    sameLevel = it->second.epoch == epoch_;
    if (sameLevel) {
      p.x = old.x;
      p.y = old.y;
      p.hp = old.hp;
      p.alive = old.alive;
      p.downAt = old.downAt;
      p.respawnAt = old.respawnAt;
      if (!p.alive) {
        p.rescueMs = old.rescueMs;
        p.sentRescueTenths = old.sentRescueTenths;
        p.rescuer = old.rescuer;
      }
      p.lastAttackAt = old.lastAttackAt;
      p.healReadyAt = old.healReadyAt;
      p.shieldUntil = old.shieldUntil;
      p.rageUntil = old.rageUntil;
      p.shot = old.shot;
      p.motion = old.motion;
      p.drainReadyAt = old.drainReadyAt;
      p.participation = old.participation;
    }
    disconnected_.erase(it);
  } else {
    // 直接挑战高关或中途加入时给一套基础装备，重连不会反复领取。
    loadEquipment(p);
    if (!bossMode())
      p.run.mainRank = p.run.defenseRank = std::min(gameConfig().campaign.maxRank, static_cast<int>(levelIndex_) / 6);
  }
  p.run.ready = false;
  ++runVersion_;
  applyRun(p);
  if (sameLevel) {
    p.hp = std::clamp(p.hp, 0, p.maxHp);
  } else {
    p.hp = p.maxHp;
    std::tie(p.x, p.y) = respawnPoint(p);
  }
  // 房主点开始之后，大家要从大厅跳到游戏页面再连进来，这期间房间是空的（tick 不推进）。
  // 第一个人进来时开场倒计时重新算，免得一进来怪物就出现
  if (firstArrival_ && phase_ == Phase::Intro && wave_ == 0) {
    firstArrival_ = false;
    const auto now = combatTime();
    setPhase(Phase::Intro, now, rules::kLevelIntroMs);
    beginDraft(now);
    nextMeteorAt_ = now + std::chrono::milliseconds(rules::kLevelIntroMs + rules::kMeteorIntervalMs);
    if (levelIndex_ == startLevel_) startedAt_ = now;
  }
  if (draftOpen_ && p.run.perks.offers.empty()) p.run.perks.deal(rng_);
}

std::pair<double, double> CampaignRoom::respawnPoint(const Player& p) {
  if (!p.alive) return {p.x, p.y};
  // 中途加入靠近队友出生，倒地计时复活则留在原位。
  std::vector<const Player*> mates;
  for (const Player& q : players_) {
    if (q.alive && q.id != p.id) mates.push_back(&q);
  }
  if (!mates.empty()) {
    std::uniform_int_distribution<size_t> pick(0, mates.size() - 1);
    const Player* mate = mates[pick(rng_)];
    return spotNear(mate->x, mate->y, 3);
  }
  const int cx = world_.width / 2, cy = world_.height / 2;
  return clearSpot(cx - 2, cx + 2, cy - 2, cy + 2);
}

void CampaignRoom::onPlayerDown(Player& victim, const Attacker& by, Clock::time_point now) {
  for (auto& m : monsters_) if (m.tauntedBy == victim.id) m.tauntedBy.clear();
  int delay = rules::campaignRespawnDelayMs(players_.size());
  if (victim.run.feather) {
    victim.run.feather = false;
    ++runVersion_;
    delay = 0;
  } else if (players_.size() == 1 && bossPartySize_ <= 1 && secondWind_) {
    secondWind_ = false;
    awaitingRevive_ = true;
    delay = 3000;
  }
  victim.downAt = now;
  victim.killerId = by.id;
  victim.respawnAt = now + std::chrono::milliseconds(delay);
  victim.rescueMs = 0;
  victim.sentRescueTenths = 0;
  json::Writer w;
  w.beginObject().key("type").string("playerKilled").key("id").string(victim.id).key("killerId").string(by.id);
  w.key("respawnMs").integer(delay).endObject();
  broadcast(w.str());
  if (!delay) revive(victim, victim.x, victim.y, victim.maxHp);
}

void CampaignRoom::updateRespawnTimers(Clock::time_point now) {
  using std::chrono::duration_cast;
  using std::chrono::milliseconds;
  const auto delay = milliseconds(rules::campaignRespawnDelayMs(players_.size()));
  for (Player& p : players_) {
    if (p.alive || awaitingRevive_ || p.downAt + delay == p.respawnAt) continue;
    p.respawnAt = p.downAt + delay;
    json::Writer w;
    w.beginObject().key("type").string("respawnTimer").key("id").string(p.id);
    w.key("respawnMs").integer(std::max<long long>(0, duration_cast<milliseconds>(p.respawnAt - now).count()));
    w.endObject();
    broadcast(w.str());
  }
}

void CampaignRoom::updateRescues(double dt) {
  const double r2 = rules::kRescueRadius * rules::kRescueRadius;
  for (Player& p : players_) {
    if (p.alive) continue;
    // 倒下的人上报的位置会被忽略，(x, y) 一直是倒下的地方
    const Player* helper = nullptr;
    for (const Player& q : players_) {
      const double dx = q.x - p.x, dy = q.y - p.y;
      if (q.alive && dx * dx + dy * dy <= r2) {
        helper = &q;
        break;
      }
    }
    // 有人在旁边就累积进度；没人时进度以两倍速度回落，离开一下不会全部白费
    if (helper) {
      p.rescueMs += dt * 1000;
      p.rescuer = helper->id;
    } else {
      p.rescueMs = std::max(0.0, p.rescueMs - dt * 2000);
    }
    if (p.rescueMs >= rules::kRescueMs) {
      p.rescueMs = 0;
      p.sentRescueTenths = 0;
      // 原地站起来，回一半生命值
      if (auto* rescuer = findPlayer(p.rescuer)) accounts().track(rescuer->account, Milestone::Rescue);
      revive(p, p.x, p.y, (p.maxHp + 1) / 2, p.rescuer);
      continue;
    }
    const int tenths = static_cast<int>(p.rescueMs * 10 / rules::kRescueMs);
    if (tenths == p.sentRescueTenths) continue;
    p.sentRescueTenths = tenths;
    json::Writer w;
    w.beginObject().key("type").string("rescue").key("id").string(p.id).key("progress").number(tenths / 10.0);
    w.endObject();
    broadcast(w.str());
  }
}

// ---------------------------------------------------------------- 关卡特色

void CampaignRoom::updateMeteors(Clock::time_point now) {
  // 预警时间到了的陨石落地：不分敌我，玩家和怪物都会被砸到
  std::erase_if(meteors_, [&](const Meteor& m) {
    if (now < m.landsAt) return false;
    explode({rules::kMeteorId, Faction::Nature}, m.x, m.y, rules::kMeteorRadius, rules::kMeteorDamage,
            rules::kMeteorKnockback, now);
    return true;
  });

  if (phase_ != Phase::Fighting || now < nextMeteorAt_) return;
  std::vector<const Player*> alive;
  for (const Player& p : players_) {
    if (p.alive) alive.push_back(&p);
  }
  if (alive.empty()) return;
  // 人越多陨石越密；间隔在平均值上下浮动，节奏不那么死板
  const double scale = 1 + rules::kPartyScaling * (static_cast<double>(players_.size()) - 1);
  std::uniform_real_distribution<double> jitter(0.7, 1.3);
  const int cadence = bossMode() ? (bossPhase_ == 2 ? 2800 : 2100) : rules::kMeteorIntervalMs;
  nextMeteorAt_ = now + std::chrono::milliseconds(static_cast<long long>(cadence / scale * jitter(rng_)));

  // 落点在随机一名玩家附近：站着不动会被砸中，看到红圈跑开就躲得掉
  std::uniform_int_distribution<size_t> pick(0, alive.size() - 1);
  const Player* target = alive[pick(rng_)];
  std::uniform_real_distribution<double> unit(0, 1);
  const double angle = unit(rng_) * 2 * std::numbers::pi;
  const double dist = bossMode() ? 0 : std::sqrt(unit(rng_)) * rules::kMeteorSpread;
  Meteor meteor;
  std::tie(meteor.x, meteor.y) =
      clampToWorld(target->x + std::cos(angle) * dist, target->y + std::sin(angle) * dist, 0);
  meteor.landsAt = now + std::chrono::milliseconds(rules::kMeteorFuseMs);
  meteors_.push_back(meteor);

  json::Writer w;
  w.beginObject().key("type").string("telegraph").key("id").string(rules::kMeteorId);
  w.key("x").number(std::round(meteor.x * 10) / 10).key("y").number(std::round(meteor.y * 10) / 10);
  w.key("radius").number(rules::kMeteorRadius).key("ms").integer(rules::kMeteorFuseMs).endObject();
  broadcast(w.str());
}

int CampaignRoom::crystalMaxHp() const {
  const double scale = 1 + rules::kPartyScaling * (std::max<double>(1, static_cast<double>(players_.size())) - 1);
  return static_cast<int>(std::lround(rules::kCrystalHp * scale));
}

void CampaignRoom::damageCrystal(int amount) {
  // 生命值的变化随 campaign 消息（objective 字段）发给客户端
  if (!crystal_ || crystal_->hp <= 0 || amount <= 0) return;
  crystal_->hp = std::max(0, crystal_->hp - amount);
}

double CampaignRoom::zoneRadius(Clock::time_point now) const {
  if (now >= zoneShrinkEnd_) return zoneTo_;
  if (now <= zoneShrinkStart_) return zoneFrom_;
  const double t = std::chrono::duration<double>(now - zoneShrinkStart_) / (zoneShrinkEnd_ - zoneShrinkStart_);
  return zoneFrom_ + (zoneTo_ - zoneFrom_) * t;
}

void CampaignRoom::updateZone(Clock::time_point now) {
  if (phase_ != Phase::Fighting && phase_ != Phase::Break) return;
  if (now < nextZoneDamageAt_) return;
  nextZoneDamageAt_ = now + std::chrono::milliseconds(rules::kZoneTickMs);
  const double r = zoneRadius(now);
  for (Player& p : players_) {
    const double dx = p.x - zoneX_, dy = p.y - zoneY_;
    if (p.alive && dx * dx + dy * dy > r * r) damagePlayer(p, rules::kZoneDamage, {rules::kZoneId, Faction::Nature}, now);
  }
}

void CampaignRoom::updateBeacons(int dtMs, Clock::time_point now) {
  const auto& cfg = gameConfig().campaign;
  int newlyLit = 0;
  for (auto& beacon : beacons_) {
    if (beacon.heldMs >= cfg.beaconHoldMs) continue;
    Player* keeper = nearestAlivePlayer(beacon.x, beacon.y);
    if (!keeper || std::hypot(keeper->x - beacon.x, keeper->y - beacon.y) > cfg.beaconRadius) continue;
    beacon.heldMs = std::min(cfg.beaconHoldMs, beacon.heldMs + dtMs);
    if (beacon.heldMs < cfg.beaconHoldMs) continue;
    ++newlyLit;
    for (auto& m : monsters_) damageMonster(m, cfg.beaconDamage, {keeper->id, Faction::Heroes});
    for (auto& p : players_) if (p.alive) healPlayer(p, 1);
  }
  if (!newlyLit) return;
  const auto lit = std::count_if(beacons_.begin(), beacons_.end(), [&](const Beacon& b) {
    return b.heldMs == cfg.beaconHoldMs;
  });
  if (lit == static_cast<int>(beacons_.size())) return;
  // 同一帧合力点灯只招来一批追兵。最后一座灯亮时无需清场。
  auto points = spawnCandidates();
  if (points.empty()) return;
  const int count = 3 + static_cast<int>(players_.size());
  for (int i = 0; i < count; ++i) {
    auto type = i == 0 ? (lit == 1 ? MonsterType::Charger : MonsterType::Splitter)
                       : i % 2 ? MonsterType::Bat : MonsterType::Wolf;
    spawnMonster(type, points[i % points.size()], now);
  }
}

void CampaignRoom::updateSurvive(Clock::time_point now) {
  if (now < nextSurviveSpawnAt_) return;
  const double scale = 1 + rules::kPartyScaling * (std::max<double>(1, static_cast<double>(players_.size())) - 1);
  nextSurviveSpawnAt_ = now + std::chrono::milliseconds(static_cast<long long>(rules::kSurviveSpawnMs / scale));
  if (aliveMonsters() + static_cast<int>(pendingSpawns_.size()) >= static_cast<int>(rules::kSurviveMaxAlive * scale)) return;
  // 按权重随机挑一种怪
  const auto& pool = level().waves.front();
  int total = 0;
  for (const WaveSpawn& s : pool) total += s.count;
  std::uniform_int_distribution<int> roll(0, std::max(0, total - 1));
  int r = roll(rng_);
  MonsterType type = pool.front().type;
  for (const WaveSpawn& s : pool) {
    if (r < s.count) {
      type = s.type;
      break;
    }
    r -= s.count;
  }
  auto candidates = spawnCandidates();
  if (!candidates.empty()) spawnMonster(type, candidates.front(), now);
}

void CampaignRoom::updateTreasure(Clock::time_point now) {
  if (now < nextCoinAt_) return;
  nextCoinAt_ = now + std::chrono::milliseconds(rules::kCoinIntervalMs);
  const auto coins = std::count_if(pickups_.begin(), pickups_.end(), [](const Pickup& p) { return p.coin; });
  if (static_cast<size_t>(coins) >= rules::kMaxCoins) return;
  std::vector<const Player*> alive;
  for (const Player& p : players_) {
    if (p.alive) alive.push_back(&p);
  }
  if (alive.empty()) return;
  // 冒在随机一名玩家附近几格、走得到的地方
  std::uniform_int_distribution<size_t> pick(0, alive.size() - 1);
  const Player* p = alive[pick(rng_)];
  auto [x, y] = spotNear(p->x, p->y, 8);
  spawnCoin(x, y, now);
}

void CampaignRoom::spawnCoin(double x, double y, Clock::time_point now) {
  Pickup coin;
  coin.id = ++nextPickupId_;
  coin.x = x;
  coin.y = y;
  coin.coin = true;
  coin.expiresAt = now + std::chrono::milliseconds(rules::kCoinLifetimeMs);
  pickups_.push_back(coin);
  json::Writer w;
  w.beginObject().key("type").string("pickupSpawned").key("pickup");
  writePickup(w, coin);
  w.endObject();
  broadcast(w.str());
}

void CampaignRoom::placeBarrels() {
  // 散布在地图各处：离出生的中心至少 5 格，桶和桶之间至少 3 格
  const int cx = world_.width / 2, cy = world_.height / 2;
  const double ts = world_.tileSize;
  for (int attempt = 0; attempt < 400 && static_cast<int>(barrels_.size()) < rules::kBarrelCount; attempt++) {
    auto [x, y] = clearSpot(1, world_.width - 2, 1, world_.height - 2);
    const double dcx = x / ts - cx, dcy = y / ts - cy;
    if (dcx * dcx + dcy * dcy < 25) continue;
    const bool crowded = std::any_of(barrels_.begin(), barrels_.end(), [&](const Barrel& b) {
      const double dx = (b.x - x) / ts, dy = (b.y - y) / ts;
      return dx * dx + dy * dy < 9;
    });
    if (!crowded) barrels_.push_back({++nextBarrelId_, x, y});
  }
}

void CampaignRoom::explodeBarrel(int id, const Attacker& by) {
  auto it = std::find_if(barrels_.begin(), barrels_.end(), [&](const Barrel& b) { return b.id == id; });
  if (it == barrels_.end()) return;
  const double x = it->x, y = it->y;
  // 先从列表里删掉再爆炸：爆炸会通过 onExplosion 引爆附近的桶，不能再炸到自己
  barrels_.erase(it);
  explode(by, x, y, rules::kBarrelBlastRadius, rules::kBarrelDamage, rules::kBarrelKnockback, now_);
}

bool CampaignRoom::hitObjective(const Bullet& bullet) {
  // 任何人的子弹打中炸药桶都会引爆它；由谁引爆决定炸谁（玩家引爆的只炸怪物）
  for (const Barrel& b : barrels_) {
    const double hitDist = rules::kBarrelRadius + gameConfig().bulletRadius;
    const double dx = bullet.x - b.x, dy = bullet.y - b.y;
    if (dx * dx + dy * dy <= hitDist * hitDist) {
      explodeBarrel(b.id, bullet.owner);
      return true;
    }
  }
  // 只有怪物的子弹会打中水晶；玩家的子弹从水晶上飞过去
  if (!crystal_ || crystal_->hp <= 0 || bullet.owner.faction != Faction::Monsters) return false;
  const double hitDist = rules::kCrystalRadius + gameConfig().bulletRadius;
  const double dx = bullet.x - crystal_->x, dy = bullet.y - crystal_->y;
  if (dx * dx + dy * dy > hitDist * hitDist) return false;
  if (bullet.blastRadius <= 0) damageCrystal(bullet.damage);
  return true;
}

void CampaignRoom::onExplosion(const Attacker& attacker, double x, double y, double radius, int damage) {
  // 爆炸波及的炸药桶连环引爆（先记下 id 再逐个引爆：引爆会修改 barrels_）
  std::vector<int> chain;
  for (const Barrel& b : barrels_) {
    const double reach = radius + rules::kBarrelRadius;
    const double dx = b.x - x, dy = b.y - y;
    if (dx * dx + dy * dy <= reach * reach) chain.push_back(b.id);
  }
  for (int id : chain) explodeBarrel(id, attacker);

  // 爆炸蘑菇在水晶旁边自爆
  if (!crystal_ || attacker.faction != Faction::Monsters) return;
  const double reach = radius + rules::kCrystalRadius;
  const double dx = crystal_->x - x, dy = crystal_->y - y;
  if (dx * dx + dy * dy <= reach * reach) damageCrystal(damage);
}

void CampaignRoom::onMelee(const Attacker& attacker, double x, double y, double radius, double dirX, double dirY,
                           double range, double arcDeg) {
  // 挥砍扫到炸药桶也会引爆（判定和 meleeAttack 一样：桶的圆和扇形有重叠就算）
  const double halfArc = arcDeg / 2 * std::numbers::pi / 180;
  std::vector<int> hit;
  for (const Barrel& b : barrels_) {
    const double dx = b.x - x, dy = b.y - y;
    const double dist = std::sqrt(dx * dx + dy * dy);
    if (dist > radius + range + rules::kBarrelRadius) continue;
    const bool inside = dist <= radius + rules::kBarrelRadius ||
                        std::acos(std::clamp((dx * dirX + dy * dirY) / dist, -1.0, 1.0)) <=
                            halfArc + std::asin(std::min(1.0, rules::kBarrelRadius / dist));
    if (inside) hit.push_back(b.id);
  }
  for (int id : hit) explodeBarrel(id, attacker);
}

// ---------------------------------------------------------------- 掉落

void CampaignRoom::rollRelics(const Monster& m, Clock::time_point /*now*/) {
  const auto& cfg = gameConfig();
  const auto key = m.faust ? "faust" : m.stats->key;
  auto table = std::find_if(cfg.bossLoot.begin(), cfg.bossLoot.end(), [&](const auto& t) { return t.boss == key; });
  if (table == cfg.bossLoot.end()) return;
  std::uniform_int_distribution<int> percent(1, 100);
  for (auto& p : players_) {
    if (!p.account || !p.participation.eligible() || percent(rng_) > table->chance) continue;
    int roll = percent(rng_);
    int tier = roll <= table->legend ? 3 : roll <= table->legend + table->epic ? 2 : 1;
    std::vector<const RelicConfig*> pool;
    for (const auto& gear : cfg.relics) {
      if (gear.tier == tier && !accounts().hasDrop(*p.account, gear.id)) pool.push_back(&gear);
    }
    std::string relic, text;
    if (pool.empty()) {
      int refund = tier * 3;
      reward(p, 0, refund);
      text = "同品质已集齐 · 钻石 +" + std::to_string(refund);
    } else {
      const auto* gear = pool[std::uniform_int_distribution<size_t>(0, pool.size()-1)(rng_)];
      relic = gear->id;
      text = std::string(tier == 3 ? "传说" : tier == 2 ? "史诗" : "稀有") + " · " + gear->name + " 已入背包";
    }
    accounts().queueDrop(*p.account, p.conn, relic, text);
    p.run.loot.push_back({accounts().committedBatch() + 1, text});
    ++runVersion_;
  }
  accounts().flushBattle();
}

void CampaignRoom::dropLoot(const Monster& m, Clock::time_point now) {
  // 只有被玩家击败才掉落（自爆、召唤者倒下而消失的不算）
  if (!findPlayer(m.killedBy)) return;
  if (level().twist == Twist::BloodMoon) {
    const auto& c = gameConfig().campaign;
    const int remaining = std::max(0, static_cast<int>(std::chrono::duration_cast<std::chrono::milliseconds>(phaseEndsAt_ - now).count()));
    const int saved = std::min({remaining, c.bloodmoonKillMs, c.bloodmoonMaxSavedMs - timeSavedMs_});
    timeSavedMs_ += saved;
    phaseEndsAt_ -= std::chrono::milliseconds(saved);
  }
  // 寻宝关卡：怪物还会掉金币
  if (level().feature == LevelFeature::Treasure) {
    std::bernoulli_distribution coin(0.3);
    if (coin(rng_)) spawnCoin(m.x, m.y, now);
  }
  int count = 0;
  if (m.stats->boss) {
    if (bossMode()) return; // 独立首领战只在胜利时发放装备。
    rollRelics(m, now);
    count = rules::kBossHeartDrops;
  } else if (m.type == MonsterType::Bloom) {
    count = 1;
  } else {
    std::bernoulli_distribution drop(rules::kHeartDropChance);
    count = drop(rng_) ? 1 : 0;
  }
  for (int i = 0; i < count; i++) {
    Pickup p;
    p.id = ++nextPickupId_;
    // 多个爱心在原地散开一圈；被障碍物挡住就落在原地
    const double angle = 2 * std::numbers::pi * i / std::max(1, count);
    const double spread = count > 1 ? 26 : 0;
    std::tie(p.x, p.y) = slide(m.x, m.y, 8, std::cos(angle) * spread, std::sin(angle) * spread);
    p.expiresAt = now + std::chrono::milliseconds(rules::kPickupLifetimeMs);
    pickups_.push_back(p);

    json::Writer w;
    w.beginObject().key("type").string("pickupSpawned").key("pickup");
    writePickup(w, p);
    w.endObject();
    broadcast(w.str());
  }
}

void CampaignRoom::updatePickups(Clock::time_point now) {
  const double r2 = rules::kPickupRadius * rules::kPickupRadius;
  std::erase_if(pickups_, [&](const Pickup& pickup) {
    // 满血的人走过去不会捡起爱心，留给受伤的队友；金币谁碰到都能捡
    Player* taker = nullptr;
    for (Player& p : players_) {
      const double dx = p.x - pickup.x, dy = p.y - pickup.y;
      if (p.alive && (pickup.coin || p.hp < p.maxHp) && dx * dx + dy * dy <= r2) {
        taker = &p;
        break;
      }
    }
    if (!taker && now < pickup.expiresAt) return false;

    json::Writer w;
    w.beginObject().key("type").string("pickupTaken").key("id").integer(pickup.id);
    if (taker && pickup.coin) {
      w.key("by").string(taker->id);
    } else if (taker) {
      taker->hp = std::min(taker->maxHp, taker->hp + rules::kHeartHeal);
      w.key("by").string(taker->id).key("hp").integer(taker->hp);
    }
    w.endObject();
    broadcast(w.str());
    if (taker && pickup.coin) {
      reward(*taker, rules::kCoinGold, 0);
      if (level().twist == Twist::CoinBurst)
        explode({taker->id, taker->faction}, pickup.x, pickup.y, 175, 8, 48, now);
    }
    return true;
  });
}

void CampaignRoom::writePickup(json::Writer& w, const Pickup& p) const {
  w.beginObject().key("id").integer(p.id);
  if (p.coin) w.key("kind").string("coin");
  w.key("x").number(std::round(p.x * 10) / 10).key("y").number(std::round(p.y * 10) / 10).endObject();
}

// ---------------------------------------------------------------- 消息

void CampaignRoom::writeWelcomeExtras(json::Writer& w) const {
  w.key("epoch").integer(epoch_);
  w.key("campaign");
  writeCampaign(w);
  w.key("pickups").beginArray();
  for (const Pickup& p : pickups_) writePickup(w, p);
  w.endArray();
}

void CampaignRoom::writeCampaign(json::Writer& w) const {
  using std::chrono::duration_cast;
  using std::chrono::milliseconds;
  const auto now = combatTime();
  const LevelDef& lv = level();
  // 战斗阶段一般没有倒计时；坚守关卡的战斗阶段倒数到过关
  const bool timed = phase_ != Phase::Complete && (phase_ != Phase::Fighting || lv.surviveMs > 0);
  const long long phaseMs = timed ? std::max<long long>(0, duration_cast<milliseconds>(phaseEndsAt_ - now).count()) : 0;
  const auto end = phase_ == Phase::Complete ? finishedAt_ : now;

  w.beginObject();
  w.key("partyId").string(id_);
  if (expedition_) w.key("expedition").boolean(true).key("draftOpen").boolean(draftOpen_);
  w.key("host").string(host_).key("epoch").integer(epoch_);
  w.key("gold").integer(clearGold()).key("diamonds").integer(clearDiamonds()).key("shards").integer(clearShards());
  w.key("runs").beginArray();
  for (const auto& p : players_) writeRun(w, p);
  w.endArray();
  w.key("level").integer(static_cast<long long>(levelIndex_) + 1);
  w.key("levelCount").integer(static_cast<long long>(levelsFor(bossPartySize_).size()));
  if (bossMode()) w.key("bossPhase").integer(bossPhase_);
  w.key("startLevel").integer(static_cast<long long>(startLevel_) + 1);
  w.key("levelName").string(lv.name).key("levelDesc").string(lv.desc);
  const auto activeFeature = bossMode() && trial_.kind != LevelFeature::None ? trial_.kind : lv.feature;
  if (const char* feature = featureName(activeFeature)) w.key("feature").string(feature);
  if (trial_.kind != LevelFeature::None) writeTrial(w, now);
  if (lv.twist == Twist::BloodMoon) w.key("timeSavedMs").integer(timeSavedMs_);
  if (!beacons_.empty()) {
    const auto& c = gameConfig().campaign;
    w.key("beacons").beginArray();
    for (const auto& b : beacons_) {
      w.beginObject().key("x").number(b.x).key("y").number(b.y).key("radius").integer(c.beaconRadius)
          .key("progress").integer(100 * b.heldMs / c.beaconHoldMs).endObject();
    }
    w.endArray();
  }
  if (crystal_) {
    w.key("objective").beginObject();
    w.key("x").number(crystal_->x).key("y").number(crystal_->y).key("radius").number(rules::kCrystalRadius);
    w.key("hp").integer(crystal_->hp).key("maxHp").integer(crystal_->maxHp);
    w.endObject();
  }
  if (lv.feature == LevelFeature::Shrink || lv.twist == Twist::ClosingRing) {
    // 客户端按 shrinkMs 从 radius 线性缩到 target，和服务端算的一样
    w.key("zone").beginObject();
    w.key("x").number(zoneX_).key("y").number(zoneY_).key("radius").number(std::round(zoneRadius(now)));
    w.key("target").number(std::round(zoneTo_));
    w.key("shrinkMs").integer(std::max<long long>(0, duration_cast<milliseconds>(zoneShrinkEnd_ - now).count()));
    w.endObject();
  }
  if (lv.feature == LevelFeature::Barrels) {
    w.key("barrels").beginArray();
    for (const Barrel& b : barrels_) w.beginObject().key("id").integer(b.id).key("x").number(b.x).key("y").number(b.y).endObject();
    w.endArray();
  }
  w.key("wave").integer(wave_).key("waveCount").integer(static_cast<long long>(lv.waves.size()));
  w.key("enemiesLeft").integer(aliveMonsters());
  w.key("phase").string(phaseName(phase_)).key("phaseMs").integer(phaseMs);
  w.key("elapsedMs").integer(duration_cast<milliseconds>(end - startedAt_).count());
  w.endObject();
}

std::vector<std::string> CampaignRoom::playerNames() const {
  std::vector<std::string> names;
  if (hasPlayer(host_)) names.push_back(host_);
  for (const Player& p : players_) if (p.name != host_) names.push_back(p.name);
  return names;
}

std::string CampaignRoom::campaignKey() const {
  std::string objective = std::to_string(timeSavedMs_) + "/";
  // 即使停留在营地、没有任何操作，写锁解除后也要推送到账和掉落。
  const auto batch = accounts().committedBatch();
  for (const auto& p : players_) {
    if (p.run.clearBatch > batch || (!p.run.loot.empty() && p.run.loot.back().batch > batch))
      objective += "pending/";
  }
  if (bossMode()) objective += std::to_string(bossPhase_) + "/";
  if (trial_.kind != LevelFeature::None) objective += std::to_string(trial_.version) + "/";
  for (const auto& b : beacons_) objective += std::to_string(20 * b.heldMs / gameConfig().campaign.beaconHoldMs) + "/";
  return objective + std::to_string(runVersion_) + "/" + std::to_string(levelIndex_) + "/" + std::to_string(wave_) + "/" + phaseName(phase_) + "/" +
         std::to_string(aliveMonsters()) + "/" + (crystal_ ? std::to_string(crystal_->hp) : "") + "/" +
         std::to_string(static_cast<int>(zoneTo_)) + "/" + std::to_string(barrels_.size());
}

void CampaignRoom::broadcastCampaignIfChanged() {
  std::string key = campaignKey();
  if (key == lastCampaignKey_) return;
  lastCampaignKey_ = key;
  json::Writer w;
  w.beginObject().key("type").string("campaign").key("campaign");
  writeCampaign(w);
  w.endObject();
  broadcast(w.str());
}

}  // namespace game
