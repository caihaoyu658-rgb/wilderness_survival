#pragma once

#include <map>
#include <optional>
#include <unordered_map>
#include <string>
#include <utility>
#include <vector>

#include "levels.hpp"
#include "pathfinding.hpp"
#include "room.hpp"

namespace game {

/**
 * 闯关模式的一个房间开始游戏之后的战斗部分（最多 4 人，可以中途加入）。
 * 从房主选的关卡开始依次挑战：每关有若干波怪物，清完一波来下一波，清完最后一波进入下一关；全队同时倒下则重新挑战本关。
 * 怪物由服务端控制：发现玩家之前在出生点附近游荡，发现之后每帧用 BFS 距离场绕开障碍物，追击离自己最近的玩家。
 * 倒下的玩家可以被队友原地救起，复活时间随小队人数变化；怪物有时会掉落回血的爱心。
 * 部分关卡有特色玩法（见 LevelFeature）：陨石雨、守护水晶、毒圈、坚守、寻宝、精英、炸药桶；迷雾只在客户端处理。
 */
class CampaignRoom : public Room {
  /** 关卡进度的阶段，含义见 shared/protocol.ts 的 CampaignPhase */
  enum class Phase { Intro, Fighting, Break, Cleared, Failed, Complete };

 public:
  /** startLevel 是从第几关开始（从 0 开始数），通关后重新开始也回到这一关 */
  CampaignRoom(std::string id, SendFn send, Clock::time_point now, size_t startLevel = 0,
               std::string host = {}, bool expedition = false, int bossPartySize = 0);

  bool bossMode() const { return bossPartySize_ > 0; }
  const std::string& id() const { return id_; }
  bool fullFor(const std::string& name) const;
  std::vector<std::string> reservedNames() const;
  void expireSuspended(Clock::time_point wall);
  bool complete() const { return phase_ == Phase::Complete; }
  /** 当前关卡，从 1 开始 */
  int currentLevel() const { return static_cast<int>(levelIndex_) + 1; }
  /** 按加入顺序排列的玩家名字（第一个是最早加入的） */
  std::vector<std::string> playerNames() const;

  bool hasPlayer(const std::string& name) const;
  bool canResume(const std::string& name) const { return bossMode() ? bossReserve_.contains(name) : disconnected_.contains(name); }
  bool active() const override { return !draftOpen_ && phase_ != Phase::Cleared && phase_ != Phase::Complete && phase_ != Phase::Failed; }
  void pickPerk(const std::string& id, const std::string& key, double epoch, double wave, Clock::time_point now) override;
  void camp(const std::string& id, const std::string& action, const std::string& key, double epoch, double revision) override;
  void requestRestart(const std::string& playerId, Clock::time_point now) override;
  void tick(double dt, Clock::time_point now) override;

 protected:
  std::string label() const override { return (bossMode() ? "首领战 #" : "闯关房间 #") + id_; }
  void placeNewPlayer(Player& p, const JoinRequest& req) override;
  std::pair<double, double> respawnPoint(const Player& p) override;
  void writeWelcomeExtras(json::Writer& w) const override;
  void onPlayerDown(Player& victim, const Attacker& by, Clock::time_point now) override;
  /** 全队倒下后等待重开本关，期间不单独复活 */
  bool canRespawn() const override { return phase_ != Phase::Failed; }
  bool hitObjective(const Bullet& bullet) override;
  void onExplosion(const Attacker& attacker, double x, double y, double radius, int damage) override;
  void onMelee(const Attacker& attacker, double x, double y, double radius, double dirX, double dirY, double range,
               double arcDeg) override;

 private:
  /** 掉在地上的爱心，走过去就能回血 */
  struct Pickup {
    int id = 0;
    double x = 0;
    double y = 0;
    Clock::time_point expiresAt;
    /** 金币（寻宝关卡）：谁碰到都能捡，捡到加金币；否则是回血的爱心 */
    bool coin = false;
  };

  /** 炸药桶（炸药桶关卡） */
  struct Barrel {
    int id = 0;
    double x = 0;
    double y = 0;
  };

  /** 预警中、还没落地的陨石 */
  struct Meteor {
    double x = 0;
    double y = 0;
    Clock::time_point landsAt;
  };

  /** 守护关卡地图中心的水晶 */
  struct Crystal {
    double x = 0;
    double y = 0;
    int hp = 0;
    int maxHp = 0;
  };

  /** 怪物这一帧的攻击目标：玩家，或者（守护关卡里）水晶 */
  struct Target {
    double x = 0;
    double y = 0;
    /** 目标的受击半径 */
    double radius = 0;
    /** 为空表示目标是水晶 */
    Player* player = nullptr;
  };

  static const char* phaseName(Phase phase);

  const LevelDef& level() const;
  int tileOf(double v) const;
  int aliveMonsters() const;

  // ---------- 关卡流程
  void startLevel(size_t index, Clock::time_point now);
  void setPhase(Phase phase, Clock::time_point now, int durationMs = 0);
  void beginDraft(Clock::time_point now);
  void settleDraft();
  /** 倒计时结束时推进阶段：刷下一波、进入下一关或重开本关 */
  void updatePhase(Clock::time_point now);
  /** 战斗中检查：怪物清完了吗？玩家全倒下了吗？ */
  void checkOutcome(Clock::time_point now);
  void spawnWave(Clock::time_point now);
  /** 刷怪的候选格子（玩家走得到、离玩家足够远），已打乱 */
  std::vector<std::pair<int, int>> spawnCandidates();
  /** 在格子 (tx, ty) 刷一只怪并广播；精英关卡里普通怪是精英 */
  Monster& spawnMonster(MonsterType type, std::pair<int, int> tile, Clock::time_point now);
  /** 关卡完成的奖励：每人金币，首领关额外钻石，每天第一次通关额外钻石 */
  void rewardLevelClear();
  /** 生成一只怪物（还没有加入 monsters_） */
  Monster makeMonster(MonsterType type, double x, double y, int maxHp, Clock::time_point now);
  void broadcastMonsterSpawned(const Monster& m);

  // ---------- 怪物 AI
  void updateMonster(Monster& m, double dt, Clock::time_point now);
  /** 选择攻击目标：一般是最近的玩家；守护关卡里除非玩家就在身边，否则冲向水晶 */
  Player* tauntTarget(Monster& m);
  std::optional<Target> chooseTarget(Monster& m, Player* nearest, double nearestDist);
  /** 还没发现玩家时：检查要不要开始追击（玩家进入索敌范围、被同伴惊动、这一波拖得太久），否则游荡 */
  bool checkAggro(Monster& m, const Player* target, double dist, Clock::time_point now);
  void wander(Monster& m, double dt, Clock::time_point now);
  /** 自爆怪：靠近目标后点燃引信，引信烧完爆炸 */
  void updateBomber(Monster& m, const Target& target, double dist, double dt, Clock::time_point now);
  void updateCharge(Monster& m, Clock::time_point now, double dt);
  void updatePattern(Monster& m, const Target& target, double dist, double dt, Clock::time_point now);
  void mendAlly(Monster& m, Clock::time_point now);
  void flushSpawns();
  void splitMonster(const Monster& m, Clock::time_point now);
  void summonMinions(Monster& m, Clock::time_point now);
  /** 召唤者已经倒下的手下一起消失 */
  void dismissOrphans();
  void chase(Monster& m, const Target& target, double dt);
  void retreat(Monster& m, double fromX, double fromY, double dt);
  /** 朝 (gx, gy) 走 maxStep 像素：普通怪物绕着障碍物走，会穿墙的直接穿过去 */
  void stepToward(Monster& m, double gx, double gy, double maxStep);
  /** 把挤在一起的怪物推开 */
  void separateMonsters();
  auto nearestAlivePlayer(double x, double y) -> Player*;
  /** (x, y) 附近 radiusTiles 格内、走得到的随机空地 */
  std::pair<double, double> spotNear(double x, double y, int radiusTiles);
  /** 狂暴的首领移动更快、出手更频繁 */
  double speedOf(const Monster& m) const;
  std::chrono::milliseconds scaledCooldown(const Monster& m, int ms) const;

  // ---------- 关卡特色
  /** 陨石雨：按间隔挑一名玩家，在他附近预警一颗陨石；到时间的陨石落地爆炸 */
  void updateMeteors(Clock::time_point now);
  /** 守护水晶的最大生命值，随小队人数增加 */
  int crystalMaxHp() const;
  void damageCrystal(int amount);
  /** 毒圈：现在的半径；每秒扣圈外玩家的血 */
  double zoneRadius(Clock::time_point now) const;
  void updateZone(Clock::time_point now);
  /** 同一个圈多人站立不叠速，站不同的圈可以同时蓄能 */
  void updateBeacons(int dtMs, Clock::time_point now);
  // 后半程关卡每波独立重置。地面机关和计时由服务器判定，客户端用剩余时间插值。
  struct Marker {
    double x, y, radius;
    std::string carrier{};
    Clock::time_point expires{};
  };
  // 独立首领的点名与场地机关并行。锁定后即使切换机关也按原落点结算。
  enum class StrikeKind { Idle, Pack, Eclipse, Echo, Chains, ZCircle, ZRing, ZLane };
  struct BossStrike {
    StrikeKind kind = StrikeKind::Idle;
    struct Anchor { double x, y; std::string carrier; };
    std::vector<Anchor> points;
    double radius = 0, inner = 0, angle = 0;
    int period = 0;
    Clock::time_point next{};
    bool followUp = false;
    int step = 0;
    int damage = 2;
  } strike_;
  enum class DragonAction { Hunt, Breath, Blaze, Tail, Sweep, Aim, Dive, Flight, Stunned, Nova, Eruption, Cinder };
  struct DragonCast {
    DragonAction action = DragonAction::Hunt;
    std::string id;
    double x = 0, y = 0, toX = 0, toY = 0, radius = 0, inner = 0, angle = 0;
    int step = 0;
    Clock::time_point syncAt{};
  };
  struct Trial {
    DragonCast dragon;
    LevelFeature kind = LevelFeature::None;
    std::vector<Marker> points;
    int progress = 0, cycle = 0, version = 0, period = 0;
    Clock::time_point next{};
    std::string marked;
    std::unordered_map<std::string, Clock::time_point> hitUntil;
  } trial_;
  void beginTrial(Clock::time_point now);
  bool bossBraced() const override;
  void updateBoss(Clock::time_point now);
  void updateBossStrike(Monster& boss, Clock::time_point now);
  void updateZodiac(Monster& boss, Clock::time_point now);
  bool resolveZodiac(Monster& boss, Clock::time_point now);
  void summonSpirits(const Monster& boss, double x, double y, int count, Clock::time_point now);
  void writeBossStrike(json::Writer& w, Clock::time_point now) const;
  void updateTrial(double dt, Clock::time_point now);
  void updateDragon(Clock::time_point now);
  void writeDragon(json::Writer& w) const;
  void updateTransport(double dt, Clock::time_point now);
  void updateBatteries(Clock::time_point now);
  void updateHunt(Clock::time_point now);
  void writeTrial(json::Writer& w, Clock::time_point now) const;
  /** 坚守：按间隔随机刷怪 */
  void updateSurvive(Clock::time_point now);
  /** 寻宝：按间隔在玩家附近冒出金币 */
  void updateTreasure(Clock::time_point now);
  void spawnCoin(double x, double y, Clock::time_point now);
  /** 炸药桶：开局摆好；被打中时爆炸（by 是引爆的人，决定炸谁），并引爆附近的桶 */
  void placeBarrels();
  void explodeBarrel(int id, const Attacker& by);

  // ---------- 复活、救援、掉落
  /** 小队人数变了，倒下的人的复活时间跟着变，并通知客户端 */
  void updateRespawnTimers(Clock::time_point now);
  void updateRescues(double dt);
  void dropLoot(const Monster& m, Clock::time_point now);
  void updatePickups(Clock::time_point now);
  void writePickup(json::Writer& w, const Pickup& p) const;

  // ---------- 消息
  void writeCampaign(json::Writer& w) const;
  /** 关卡、波次、阶段、剩余怪物数拼成的字符串，用来判断进度有没有变化 */
  std::string campaignKey() const;
  void broadcastCampaignIfChanged();

  void onLeaving(const Player& p, bool voluntary) override;
  bool countsParticipation() const override { return phase_ == Phase::Fighting; }
  void afterSkill(Player& p, Clock::time_point now) override;
  void afterDamage(Player& p) override;
  void applyRun(Player& p) override;
  struct RunStats { int maxHp, bonusDamage, skillHaste, attackMs; };
  static RunStats runStats(Role role, const Run& r);
  static int pulseDamage(const Run& r);
  static int bloomHeal(const Run& r);
  static int changeGear(Run& r, const std::string& key);
  void rollRelics(const Monster& m, Clock::time_point now);
  int clearGold() const;
  int clearShards() const;
  int clearDiamonds() const;
  double difficulty() const;
  void writeRun(json::Writer& w, const Player& p) const;

  std::string id_;
  bool expedition_ = false;
  bool draftOpen_ = false;
  bool firstArrival_ = true;
  Clock::time_point earliestWave_{};
  std::string host_;
  Clock::time_point hostDeadline_{};
  // 只在本房间内按已认证账号恢复。换关后不再沿用上张地图的位置和生命。
  // 保留席位和临时快照按真实时间过期，不跟随战场暂停。
  struct Suspended {
    Player player;
    int epoch;
    Clock::time_point expires;
    bool reserved;
  };
  std::optional<Clock::time_point> emptySince_;
  std::unordered_map<std::string, Suspended> disconnected_;
  /** 首领战锁定了名单和角色，暂存掉线玩家的血量、出战栏、位置和实际冷却。 */
  std::unordered_map<std::string, Player> bossReserve_;
  int runVersion_ = 0;
  int bossPartySize_ = 0;
  int bossPhase_ = 1;
  bool secondWind_ = true;
  bool awaitingRevive_ = false;
  size_t startLevel_ = 0;
  size_t levelIndex_ = 0;
  /** 当前波次，从 1 开始；0 表示第一波还没开始 */
  int wave_ = 0;
  Phase phase_ = Phase::Intro;
  Clock::time_point phaseEndsAt_;
  Clock::time_point startedAt_;
  Clock::time_point finishedAt_;
  Clock::time_point waveStartedAt_;
  FlowField flow_;
  // 每帧只为需要绕路的嘲讽者生成一次单目标距离场。
  std::unordered_map<std::string, FlowField> tauntFlows_;
  int nextMonsterId_ = 0;
  /** 这一帧召唤出来的怪物：遍历 monsters_ 时不能往里加，等遍历完再加进去 */
  std::vector<Monster> pendingSpawns_;
  std::vector<Pickup> pickups_;
  int nextPickupId_ = 0;
  std::vector<Meteor> meteors_;
  Clock::time_point nextMeteorAt_;
  /** 只有守护关卡有水晶；crystalFlow_ 是以水晶为终点的距离场（地图不变，每关算一次） */
  std::optional<Crystal> crystal_;
  FlowField crystalFlow_;
  /** 这一帧的时刻（没有 now 参数的函数用它：怪物的移动速度、子弹引爆炸药桶） */
  Clock::time_point now_{};
  /** 毒圈：圆心、这一次从多大缩到多大、缩小的起止时刻、下次扣血的时刻 */
  double zoneX_ = 0;
  double zoneY_ = 0;
  double zoneFrom_ = 0;
  double zoneTo_ = 0;
  Clock::time_point zoneShrinkStart_{};
  Clock::time_point zoneShrinkEnd_{};
  Clock::time_point nextZoneDamageAt_{};
  struct Beacon {
    double x, y;
    int heldMs = 0;
  };
  std::vector<Beacon> beacons_;
  int timeSavedMs_ = 0;
  Clock::time_point nextSurviveSpawnAt_{};
  Clock::time_point nextCoinAt_{};
  std::vector<Barrel> barrels_;
  int nextBarrelId_ = 0;
  std::string lastCampaignKey_;
};

}  // namespace game
