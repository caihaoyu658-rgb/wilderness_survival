#pragma once

#include <algorithm>
#include <functional>
#include <optional>
#include <random>
#include <string>
#include <utility>
#include <vector>

#include "../net/websocket_server.hpp"
#include "../util/json.hpp"
#include "accounts.hpp"
#include "config.hpp"
#include "expedition.hpp"
#include "map.hpp"
#include "rules.hpp"

namespace game {

using net::Clock;
using net::ConnId;

/**
 * 阵营：不同阵营之间才会互相伤害。
 * 团队对战分红蓝两队；闯关模式所有玩家同属 Heroes，与怪物 Monsters 为敌。
 * Nature 是地图本身造成的伤害（陨石），不属于任何一方，玩家和怪物都会被打中。
 */
enum class Faction { Red, Blue, Gold, Heroes, Monsters, Nature };

/** 协议中的队伍名（"red" / "blue"），只对 Red、Blue 有意义 */
const char* teamName(Faction faction);

// 只记录服务端接受的主动操作。短距离坐标舍入、加载、心跳和被动攻击不算参战。
struct Participation {
  double walked = 0;
  bool acted = false;
  bool eligible() const { return acted || walked >= 32; }
};

struct JoinRequest {
  std::string name;
  Role role = Role::Shooter;
  /** 团队对战选择的队伍；为空表示自动分配到人少的一队 */
  std::optional<Faction> team;
  /** 玩家的账号：出战栏的技能和道具从这里读，击败敌人、通关的奖励发到这里 */
  Account* account = nullptr;
  /** 只由攻防房间分配的人机席位，不绑定账号或连接。 */
  bool bot = false;
  std::string resumeKey{};
};

/** 造成伤害的一方：玩家或怪物的 id 和阵营。攻击者离开房间后，飞行中的子弹仍按阵营结算 */
struct Attacker {
  std::string id;
  Faction faction;
};

/**
 * 房间基类：一局游戏里各种模式共用的逻辑——玩家加入离开、移动、攻击（远程子弹 / 近战扇形）、伤害和复活。
 * 不同模式的规则（怎么分队、怎么计分、有没有关卡和怪物）由子类 TeamRoom、CampaignRoom 通过虚函数定制。
 */
class Room {
 public:
  using SendFn = std::function<void(ConnId, const std::string&)>;

  Room(std::string mode, WorldConfig world, SendFn send);
  virtual ~Room() = default;

  const std::string& mode() const { return mode_; }
  size_t playerCount() const { return players_.size(); }
  bool empty() const { return players_.empty(); }

  /** 加入房间并返回玩家 id；向新玩家发送 welcome，向其他人广播 playerJoined */
  std::string join(ConnId conn, const JoinRequest& req);
  void leave(const std::string& playerId, bool voluntary = false);
  // 账号验证后仍需本局凭据；原地换连接，不触发离房、重生或再次发奖。
  bool rebind(const std::string& playerId, ConnId oldConn, ConnId newConn, std::string_view key);
  void syncBackshot(const std::string& playerId);
  void syncItem(const std::string& playerId, std::string_view reason = {});
  bool acceptsEpoch(double epoch) const { return epoch == epoch_; }
  Clock::time_point combatTime(Clock::time_point wall = Clock::now()) const { return wall - paused_; }
  /** epoch 是客户端附带的关卡编号，与当前不一致说明是切换关卡前发出的过期消息 */
  bool move(const std::string& playerId, double x, double y, std::optional<double> epoch);
  /**
   * 按职业攻击：射手发射子弹，法师发射会爆炸的法球，坦克和刺客近战。
   * (fromX, fromY) 是客户端上报的出手位置，比服务端记录的位置新；相差太远时不采信
   */
  void attack(const std::string& playerId, double dirX, double dirY, std::optional<double> fromX,
              std::optional<double> fromY, Clock::time_point now);
  void backshot(const std::string& playerId, double dirX, double dirY, Clock::time_point now);
  /**
   * 释放出战栏第 slot 个技能。(dirX, dirY) 是方向（冲刺用），(fromX, fromY) 和 attack 一样是出手时的实时位置
   */
  void useSkill(const std::string& playerId, int slot, double dirX, double dirY, std::optional<double> fromX,
                std::optional<double> fromY, Clock::time_point now);
  /**
   * 使用出战栏里的道具。(dirX, dirY) 是从自己指向瞄准点的向量（炸弹扔到那里，最远 range），
   * 复活十字只能在倒下时用，其他道具只能活着时用
   */
  bool useItem(const std::string& playerId, double dirX, double dirY, std::optional<double> fromX,
               std::optional<double> fromY, Clock::time_point now);
  /** 玩家请求重新开始；只有闯关模式在通关后响应 */
  virtual void camp(const std::string&, const std::string&, const std::string&, double, double) {}
  virtual void pickPerk(const std::string&, const std::string&, double, double, Clock::time_point) {}
  virtual void ready(const std::string&) {}
  virtual bool active() const { return true; }
  virtual void requestRestart(const std::string& /*playerId*/, Clock::time_point /*now*/) {}
  /** 推进一帧：移动子弹、判定命中、处理复活、广播位置 */
  void refreshBalance();
  virtual void tick(double dt, Clock::time_point now);

 protected:
  bool isAdventure() const { return mode_ == "campaign" || mode_ == "boss"; }
  struct Run {
    Expedition perks;
    int earnedClears = 0;
    int creditedEpoch = -1;  // 参战后离线错过结算，不应在重连时显示已发奖
    GearBonuses equipment;
    std::optional<GearItem> gearLoot;
    std::string relic;
    size_t clearBatch = 0;
    struct Drop { size_t batch; std::string text; };
    std::vector<Drop> loot;
    int shards = 0;
    int mainRank = 0, defenseRank = 0;
    bool useFocus = false, useWind = false;
    bool pulse = false, bloom = false, tonic = false, feather = false;
    bool ready = false;
    int revision = 0;
    int focusRank() const { return useFocus ? mainRank : 0; }
    int bladeRank() const { return useFocus ? 0 : mainRank; }
    int armorRank() const { return useWind ? 0 : defenseRank; }
    int windRank() const { return useWind ? defenseRank : 0; }
  };
  struct Player {
    // 位移额度按服务器时钟恢复；冲刺、突进和击退只能使用已结算的短时额度。
    struct Motion {
      Clock::time_point checkedAt{}, extraUntil{}, hasteUntil{}, slowUntil{};
      double credit = 0, extra = 0;
      void grant(double distance, Clock::time_point now) {
        if (now >= extraUntil) extra = 0;
        extra = std::min(512.0, extra + distance);
        extraUntil = now + std::chrono::milliseconds(450);
      }
    } motion;
    Participation participation;
    Run run;
    int attackMs = 0;
    int bonusDamage = 0;
    int skillHaste = 0;
    int shot = 0;
    std::string id;
    ConnId conn = 0;
    std::string name;
    std::string resumeKey;
    Role role = Role::Shooter;
    Faction faction = Faction::Red;
    double x = 0;
    double y = 0;
    int hp = 0;
    int maxHp = 0;
    bool alive = true;
    int kills = 0;
    bool ready = false;
    Clock::time_point healReadyAt{}, drainReadyAt{};
    bool moved = false;
    Clock::time_point lastAttackAt{};
    Clock::time_point respawnAt{};
    /** 账号（奖励发到这里，道具从这里扣）和出战栏 */
    Account* account = nullptr;
    std::vector<SkillType> skills;
    /** 每个技能下次可以用的时刻，和 skills 一一对应 */
    std::vector<Clock::time_point> skillReadyAt;
    Clock::time_point backshotReadyAt{};
    std::optional<ItemType> item;
    Clock::time_point itemReadyAt{};
    /** 护盾持续到这个时刻，之前不受伤害 */
    Clock::time_point shieldUntil{};
    /** 狂热持续到这个时刻，之前攻击间隔减半 */
    Clock::time_point rageUntil{};
    Clock::time_point hasteUntil{};
    // ---------- 以下只有闯关模式使用：倒下的时间（复活时间随人数变化，要从它重新算）和被队友救援的进度
    Clock::time_point downAt{};
    std::string killerId;
    double rescueMs = 0;
    /** 上次广播的救援进度（十分之几），进度变化到下一格才广播 */
    int sentRescueTenths = 0;
    std::string rescuer;
  };

  struct Monster {
    bool faust = false;
    std::string id;
    MonsterType type = MonsterType::Slime;
    /** 指向可实时调节的配置，编辑时数组元素地址保持不变 */
    const MonsterConfig* stats = nullptr;
    /** 复用基础怪物属性的特殊关卡称号，指向生命周期覆盖整场的静态名称。 */
    const char* title = nullptr;
    double x = 0;
    double y = 0;
    int hp = 0;
    int maxHp = 0;
    bool alive = true;
    bool moved = false;
    Clock::time_point lastAttackAt{};
    Clock::time_point lastBurstAt{};
    Clock::time_point lastMendAt{};
    // 预警一旦发出，半血狂暴、换目标等都不会改变这次的方向、弹数或环震边界。
    struct Windup {
      Clock::time_point firesAt;
      double angle = 0, remaining = 0;
      int rays = 0;
      double step = 0;
      double inner = 0, outer = 0;
    };
    std::optional<Windup> windup;
    /** 已经放过几次弹幕，用来让每次弹幕的角度错开 */
    int bursts = 0;
    // ---------- 以下只有闯关模式使用
    /** 发现玩家之前在出生点附近游荡；受到攻击、被同伴惊动或玩家进入索敌范围后一直追击 */
    bool aggro = false;
    std::string tauntedBy;
    Clock::time_point tauntedUntil{};
    double homeX = 0;
    double homeY = 0;
    double wanderX = 0;
    double wanderY = 0;
    Clock::time_point nextWanderAt{};
    /** 自爆怪点燃引信的时间；没点燃时为空 */
    std::optional<Clock::time_point> fuseLitAt;
    Clock::time_point lastSummonAt{};
    /** 召唤者的 id：召唤者被击败时这只怪一起消失；普通刷出来的怪为空 */
    std::string summoner;
    /** 首领生命值过半后狂暴 */
    bool enraged = false;
    /** 已经向客户端广播过"发现玩家"（头顶冒感叹号） */
    bool alertSent = false;
    /** 被谁击败（玩家 id、自爆的怪物自己，或召唤者倒下时为空），alive 为 false 时有效 */
    std::string killedBy;
    /** 精英怪（精英关卡）：生命值更多、跑得更快、击败的金币翻倍 */
    bool elite = false;
    /** 被冰霜新星减速到这个时刻 */
    Clock::time_point slowUntil{};
  };

  /** 埋在地上的地雷：敌人踩上去就爆炸 */
  struct Mine {
    int id = 0;
    Attacker owner;
    double x = 0;
    double y = 0;
    /** 放下后过一会儿才会被踩响，之后一直有效到 expiresAt */
    Clock::time_point armedAt;
    Clock::time_point expiresAt;
  };

  struct Bullet {
    int id = 0;
    Attacker owner;
    double x = 0;
    double y = 0;
    double vx = 0;
    double vy = 0;
    double traveled = 0;
    double range = 0;
    int damage = 1;
    /** 大于 0 表示法球：命中或撞到障碍物时在当前位置爆炸 */
    double blastRadius = 0;
    double knockback = 0;
  };

  // ---------------------------------------------------------------- 由子类实现的模式规则

  /** 日志中显示的房间名 */
  virtual std::string label() const = 0;
  /** 新玩家加入：决定阵营和出生位置 */
  virtual void placeNewPlayer(Player& p, const JoinRequest& req) = 0;
  /** 复活位置 */
  virtual std::pair<double, double> respawnPoint(const Player& p) = 0;
  /** 往 welcome 消息里写入模式特有的字段 */
  virtual void writeWelcomeExtras(json::Writer& w) const = 0;
  /** 玩家生命值归零之后：计分、安排复活时间、广播 playerKilled */
  virtual void onPlayerDown(Player& victim, const Attacker& by, Clock::time_point now) = 0;
  /** 当前是否允许复活 */
  virtual void onLeaving(const Player&, bool) {}
  virtual bool countsParticipation() const { return true; }
  virtual void afterSkill(Player&, Clock::time_point) {}
  virtual void afterDamage(Player&) {}
  virtual bool bossBraced() const { return false; }
  virtual bool canRespawn() const { return true; }
  /**
   * 子弹有没有打中模式特有的目标（守护关卡的水晶）。打中时返回 true，子弹随即消失；
   * 普通子弹的伤害由子类在这里结算，法球的伤害在随后的爆炸（onExplosion）里结算
   */
  virtual bool hitObjective(const Bullet& /*bullet*/) { return false; }
  /** meleeAttack 结算完之后调用，子类可以结算模式特有目标（炸药桶）受到的挥砍 */
  virtual void onMelee(const Attacker& /*attacker*/, double /*x*/, double /*y*/, double /*radius*/, double /*dirX*/,
                       double /*dirY*/, double /*range*/, double /*arcDeg*/) {}
  /** explode 结算完玩家和怪物之后调用，子类可以结算模式特有目标受到的爆炸伤害 */
  virtual void onExplosion(const Attacker& /*attacker*/, double /*x*/, double /*y*/, double /*radius*/,
                           int /*damage*/) {}

  // ---------------------------------------------------------------- 子类可以使用的工具函数

  Player* findPlayer(const std::string& id);
  void recordKill(Player& killer);
  /**
   * 发射一颗子弹：从射击者（半径 shooterRadius）边缘外侧出发，方向 (dirX, dirY) 须为单位向量。
   * blastRadius 大于 0 时是法球，结束时爆炸（见 explode）
   */
  void fireBullet(const Attacker& owner, double x, double y, double dirX, double dirY, double speed, double range,
                  int damage, double shooterRadius, double blastRadius = 0, double knockback = 0);
  /**
   * 以 (x, y) 为中心爆炸：伤害身体和圆有重叠的所有敌对目标，从中心向外推开 knockback 像素，
   * 并广播爆炸动画和命中列表
   */
  void explode(const Attacker& attacker, double x, double y, double radius, int damage, double knockback,
               Clock::time_point now);
  /**
   * 近战：伤害朝向 (dirX, dirY) 的扇形内所有敌对目标（身体和扇形有重叠就算），把它们推开 knockback 像素，
   * 并广播挥砍动画和命中列表。range 是从攻击者边缘算起的攻击距离
   */
  void meleeAttack(const Attacker& attacker, double x, double y, double radius, double dirX, double dirY,
                   double range, double arcDeg, int damage, double knockback, Clock::time_point now);
  /** (kx, ky) 是击退位移，随 damaged 消息发给客户端，由被打中的玩家的客户端自己推开 */
  void damagePlayer(Player& victim, int amount, const Attacker& by, Clock::time_point now, double kx = 0,
                    double ky = 0);
  /** (kx, ky) 是已经在服务端推开的位移，随 damaged 消息发给客户端用于立即显示 */
  void damageMonster(Monster& victim, int amount, const Attacker& by, double kx = 0, double ky = 0);
  /** 标记怪物被击败（由子类在这一帧结束时统一删除），给击败者记一次击败数，广播 monsterKilled */
  void killMonster(Monster& victim, const std::string& killerId);
  /** 给玩家的账号加金币、钻石，并告诉他本人（reward 消息）。reason 显示在界面上，空的不显示 */
  void reward(Player& p, long long gold, long long diamonds, const std::string& reason = "");
  /** 回复生命值（不超过上限）并广播 healed */
  void loadEquipment(Player& p);
  void awardBossGear(Player& p, int stage);
  bool rollChance(int percent);
  void healOnHit(const Attacker& by);
  void healPlayer(Player& p, int amount);
  /** 原地复活玩家并广播 playerRespawned；by 是把他救起来的队友，自动复活时为空 */
  void revive(Player& p, double x, double y, int hp, const std::string& by = "");
  /** 把怪物推开 (dx, dy)（乘以它的 knockbackTaken，撞到障碍物就停下；会穿墙的怪物只受地图边界限制），返回实际推开的位移 */
  std::pair<double, double> pushMonster(Monster& m, double dx, double dy);
  /** 半径 r 的圆从 (x, y) 沿 (dx, dy) 滑动，每次最多 8 像素，遇到障碍物贴着滑或停下，返回终点 */
  std::pair<double, double> slide(double x, double y, double r, double dx, double dy) const;
  /** 把坐标限制在地图范围内，离边缘至少 margin 像素 */
  std::pair<double, double> clampToWorld(double x, double y, double margin) const;
  /** 在给定的格子范围内随机找一块周围 3×3 都可通行的空地，返回中心坐标 */
  std::pair<double, double> clearSpot(int minTx, int maxTx, int minTy, int maxTy);
  std::pair<double, double> tileCenter(int tx, int ty) const;
  virtual void applyRun(Player& p);
  void broadcast(const std::string& message, ConnId except = 0);
  void writePlayer(json::Writer& w, const Player& p) const;
  void writeMonster(json::Writer& w, const Monster& m) const;
  void writeMonsterWarning(json::Writer& w, const Monster& m, int ms) const;
  void writeWorld(json::Writer& w) const;

  std::string mode_;
  WorldConfig world_;
  TileMap map_;
  SendFn send_;
  Clock::duration paused_{};
  std::vector<Player> players_;
  std::vector<Monster> monsters_;
  std::vector<Bullet> bullets_;
  int nextBulletId_ = 0;
  std::vector<Mine> mines_;
  int nextMineId_ = 0;
  /** 闯关模式每开始一关加 1，用来识别上一关残留的移动消息 */
  int epoch_ = 0;
  std::mt19937 rng_;

 private:
  std::string newPlayerId();
  /** 闪电按次跳跃，光束沿瞄准方向贯穿。职业被动和主动技能共用命中判定。 */
  struct Strike {
    double range, radius;
    int damage, jumps = 0;
  };
  void strikePath(const Attacker& by, double x, double y, double dx, double dy, Strike cast, Clock::time_point now);
  void clearEnemyBullets(Faction side, double x, double y, double radius);
  void slowEnemies(Faction side, double x, double y, double radius, int durationMs, Clock::time_point now);
  /** 出手位置：客户端上报的实时位置和服务端记录的相差不远就用前者（见 attack） */
  std::pair<double, double> actionOrigin(const Player& p, std::optional<double> fromX, std::optional<double> fromY) const;
  void writeLoadout(json::Writer& w, const Player& p) const;
  void finishSkill(Player& p, Clock::time_point now);
  void sendWelcome(const Player& p) const;
  void announceJoin(const Player& p);
  static void writeBullet(json::Writer& w, const Bullet& b);
  void stepBullets(double dt, Clock::time_point now);
  /** 找出被子弹击中的敌对玩家 / 怪物，没有则返回 nullptr */
  Player* findPlayerHit(const Bullet& bullet);
  Monster* findMonsterHit(const Bullet& bullet);
  void processRespawns(Clock::time_point now);
  /** 地雷：有敌人踩上就爆炸，过期的消失 */
  void updateMines(Clock::time_point now);
  void placeMine(Player& p, double x, double y, Clock::time_point now);
  void broadcastMineRemoved(int id);
  void broadcastPositions();
};

}  // namespace game
