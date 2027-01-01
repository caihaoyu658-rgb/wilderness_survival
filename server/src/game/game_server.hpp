#pragma once

#include <deque>
#include <memory>
#include <optional>
#include <string>
#include <unordered_map>
#include <vector>

#include "../net/websocket_server.hpp"
#include "accounts.hpp"
#include "campaign_room.hpp"
#include "arena_room.hpp"
#include "siege_room.hpp"
#include "team_room.hpp"

namespace game {

/**
 * 连接与房间的调度中心：
 * - 新连接先处于「大厅」状态，实时收到团队对战的人数比分和闯关房间列表；
 * - 注册、登录、用令牌认证账号，在商店购买，设置出战栏，都在大厅里完成；
 * - 在大厅里可以创建闯关房间、加入别人的房间，在房间里等房主开始（这时还没有进入游戏）；
 * - 发送 join 后进入团队对战房间，或进入一个已经开始的闯关房间，之后的消息转交给房间处理。
 */
class GameServer : public net::WebSocketHandler {
 public:
  explicit GameServer(net::WebSocketServer& ws);
  ~GameServer() override;

  void balanceChanged();
  void walletChanged(const Account& a);
  void sendBalance(net::ConnId id, const Account& a);
  void onOpen(ConnId id) override;
  void onMessage(ConnId id, std::string_view text) override;
  void onClose(ConnId id) override;

  /** 每个逻辑帧调用一次 */
  void tick(double dt, Clock::time_point now);
  void reportMetrics(long long maxTickLagMs);

 private:
  struct AuthWindow {
    Clock::time_point end{};
    unsigned attempts = 0;
    bool allow(Clock::time_point now, unsigned limit) {
      if (now >= end) {
        end = now + std::chrono::seconds(30);
        attempts = 0;
      }
      if (attempts >= limit) return false;
      ++attempts;
      return true;
    }
  };

  struct Session {
    AuthWindow auth;
    AuthWindow goalRequests;
    Clock::time_point nextGoalRefresh{};
    Clock::time_point nextLatencyProbe{};
    /** 认证过的账号；没登录（或令牌无效）时为空，不能建房间、进游戏 */
    Account* account = nullptr;
    /** 正在玩的游戏房间；还在大厅时为空 */
    Room* room = nullptr;
    // 攻方没有 Player，攻防房间以连接为单位接收指令。
    SiegeRoom* siege = nullptr;
    std::string playerId;
    bool actionEpoch = false;
    // 旧版大厅会在服务重启后自动重连，但无法绘制生肖预警或识别新装备。
    bool legacyLobby = false;
    bool supportsDuo = true;
    /** 在大厅里加入的、还没开始的闯关房间 id */
    std::string waitingRoom;
  };

  /** 等待开始的真人成员，连接仍在大厅。 */
  struct Member {
    ConnId conn = 0;
    JoinRequest profile;
  };

  struct SiegeBots {
    bool attack = false;
    size_t defenders = 0;
    size_t count() const { return defenders + (attack ? 1 : 0); }
    /** 先校验两个阵营的真人席位，再一次性更新。 */
    std::optional<std::string> configure(const json::Value& msg, size_t size, size_t humans, bool humanAttacker);
  };

  /**
   * 闯关房间：房主在大厅创建，其他人在大厅加入，一起等房主开始；房主点开始后创建 CampaignRoom，
   * 成员们各自跳到游戏页面、用新的连接进入游戏。开始之后还可以中途加入，游戏里没人一段时间后删除房间。
   */
  struct Party {
    std::string id;
    std::string name;
    /** 等待开始的成员，第一个是房主（房主离开后由下一个人接替）；开始后清空 */
    std::vector<Member> waiting;
    /** 从第几关开始（从 0 开始数），由房主选择 */
    size_t startLevel = 0;
    /** 开始之后的游戏；等待中为空 */
    std::unique_ptr<CampaignRoom> game;
    bool expedition = false;
    bool boss = false;
    // 独立首领战按开局名单和职业锁定，断线可用原账号返回。
    std::unordered_map<std::string, Role> bossRoster;
    size_t arenaSize = 0;
    bool duo() const { return arenaSize == 4; }
    size_t arenaTeamSize(Faction team) const;
    std::unique_ptr<ArenaRoom> arena;
    size_t siegeSize = 0;
    int siegeNight = 0;
    // 人机没有大厅连接，不能接任房主，也不能阻止空房间回收。
    SiegeBots bots;
    /** 真人进攻者的账号名。人机名称根据当前真人名单生成，避免重名。 */
    std::string attacker;
    std::vector<JoinRequest> botProfiles() const;
    std::unique_ptr<SiegeRoom> siege;
    bool started() const { return game || arena || siege; }
    size_t capacity() const { return siegeSize ? siegeSize : arenaSize ? arenaSize : rules::kPartyMaxPlayers; }
    size_t occupied() const { return waiting.size() + bots.count(); }
    void removeMember(ConnId id);
    /** 游戏里最近一次有人的时刻：没人超过 kRoomEmptyGraceMs 就删除房间 */
    Clock::time_point lastOccupied;
  };

  void handleJoin(ConnId id, Session& session, const json::Value& msg);
  void handleLagReport(const Session& session, const json::Value& msg, Clock::time_point now);
  /** 账号相关：注册、登录、令牌认证、购买、设置出战栏。不是这几种消息时返回 false */
  bool handleAccountMessage(ConnId id, Session& session, const std::string& type, const json::Value& msg);
  /** 把账号的最新状态（货币、背包、出战栏）发给这个连接 */
  void sendAccount(ConnId id, const Account& account);
  /** 大厅里的房间操作：创建、加入、离开、更换英雄、选关、请人离开、开始 */
  void handleRoomMessage(ConnId id, Session& session, const std::string& type, const json::Value& msg);
  /** 名字取自账号，从消息中读取英雄，没登录或没有这个特殊角色时返回原因 */
  std::optional<std::string> readProfile(const Session& session, const json::Value& msg, JoinRequest& req) const;
  void sendJoinFailed(ConnId id, std::string_view reason);
  void sendRoomError(ConnId id, std::string_view reason);
  Party* findParty(std::string_view partyId);
  Party& createParty(std::string name);
  /** 把这个连接从它所在的等待中的房间里移除 */
  void leaveWaitingRoom(ConnId id, Session& session);
  /** 把等待中的房间状态发给房间里的每个成员 */
  void sendRoomState(const Party& party);
  /** 删除等待中没人、或者游戏里没人太久的房间 */
  void removeEmptyParties(Clock::time_point now);
  std::string lobbyMessage() const;
  /** 房间概况有变化时推送给所有还在大厅的连接 */
  void broadcastLobbyIfChanged();

  net::WebSocketServer& ws_;
  Room::SendFn send_;
  std::unordered_map<ConnId, Session> sessions_;
  size_t received_ = 0;
  size_t corrected_ = 0;
  size_t latencyProbes_ = 0;
  long long maxProbeQueueUs_ = 0;
  long long maxProbeProcessingUs_ = 0;
  struct TickCost {
    Clock::time_point finished;
    long long us;
  };
  std::deque<TickCost> recentTickCosts_;
  std::unordered_map<std::string, AuthWindow> authByName_;
  AuthWindow lagLogWindow_;
  std::unordered_map<std::string, Clock::time_point> nextLagByUser_;
  Clock::time_point nextAuthSweep_{};
  // 小房间全量广播，限制最坏单局开销；单账号跨分场仍然互斥。
  static constexpr size_t teamLimit = 48;
  std::vector<std::unique_ptr<TeamRoom>> teams_;
  TeamRoom* nextTeam() const;
  Clock::time_point nextLobby_{};
  std::vector<std::unique_ptr<Party>> parties_;
  int nextPartyId_ = 0;
  std::string lastLobby_;
};

}  // namespace game
