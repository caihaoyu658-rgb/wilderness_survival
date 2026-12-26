#include "game_server.hpp"

#include <algorithm>
#include <cmath>

#include "levels.hpp"
#include "rules.hpp"

namespace game {

namespace {

constexpr size_t kMaxNameChars = 16;

/**
 * 去掉首尾空白和控制字符，按字符（而非字节）截断，避免切断中文。全是空白时返回空字符串
 */
std::string sanitizeText(const std::string& raw, size_t maxChars) {
  std::string out;
  size_t chars = 0;
  for (size_t i = 0; i < raw.size() && chars < maxChars;) {
    unsigned char c = static_cast<unsigned char>(raw[i]);
    // UTF-8 首字节的高位说明这个字符占几个字节：0xxxxxxx 1 个、110xxxxx 2 个、1110xxxx 3 个（大部分中文）、
    // 11110xxx 4 个（emoji）。右移后和 0b110 / 0b1110 / 0b11110 比较；不合法的字节按 1 个处理，避免死循环
    size_t len = c < 0x80 ? 1 : (c >> 5) == 0x6 ? 2 : (c >> 4) == 0xE ? 3 : (c >> 3) == 0x1E ? 4 : 1;
    if (c >= 0x20 && c != 0x7F) {
      out.append(raw, i, len);
      chars++;
    }
    i += len;
  }
  size_t start = out.find_first_not_of(' ');
  size_t end = out.find_last_not_of(' ');
  return start == std::string::npos ? std::string() : out.substr(start, end - start + 1);
}

/** UTF-8 字符串有几个字符（不算多字节字符的后续字节） */
size_t charCount(const std::string& s) {
  return static_cast<size_t>(std::count_if(s.begin(), s.end(), [](char c) { return (static_cast<unsigned char>(c) & 0xC0) != 0x80; }));
}

std::string str(const json::Value* v) {
  return v && v->string() ? *v->string() : std::string();
}

/** 等待中的成员在协议里的 id：用连接编号，房间里唯一 */
std::string memberId(ConnId conn) {
  return std::to_string(conn);
}

}  // namespace

GameServer::GameServer(net::WebSocketServer& ws)
    : ws_(ws), send_([this](ConnId id, const std::string& msg) { ws_.send(id, msg); }) {
  team_ = std::make_unique<TeamRoom>(send_);
}

static std::string roleStats() {
  json::Writer w;
  w.beginObject().key("type").string("balance").key("roles").beginArray();
  for (const auto& r : gameConfig().roles) {
    w.beginObject().key("id").string(r.key).key("maxHp").integer(r.maxHp).key("damage").integer(r.damage)
        .key("speed").number(r.speed).key("cooldown").integer(r.cooldownMs);
    if (r.ranged) w.key("bulletSpeed").number(r.bulletSpeed);
    w.endObject();
  }
  return w.endArray().endObject().str();
}

void GameServer::balanceChanged() {
  auto stats = roleStats();
  for (const auto& entry : sessions_) ws_.send(entry.first, stats);
  team_->refreshBalance();
  for (const auto& party : parties_) {
    if (party->game) party->game->refreshBalance();
    if (party->arena) party->arena->refreshBalance();
    if (party->siege) party->siege->refreshBalance();
  }
}

void GameServer::walletChanged(const Account& a) {
  for (const auto& [id, session] : sessions_) {
    if (session.account != &a) continue;
    if (!session.room) sendAccount(id, a);
    else {
      json::Writer w;
      w.beginObject().key("type").string("reward").key("gold").integer(0).key("diamonds").integer(0)
          .key("totalGold").integer(a.gold).key("totalDiamonds").integer(a.diamonds).endObject();
      ws_.send(id, w.str());
    }
  }
}

void GameServer::onOpen(ConnId id) {
  sessions_[id] = Session{};
  ws_.send(id, roleStats());
  ws_.send(id, lobbyMessage());
}

void GameServer::onClose(ConnId id) {
  auto it = sessions_.find(id);
  if (it == sessions_.end()) return;
  if (it->second.room) it->second.room->leave(it->second.playerId);
  if (it->second.siege) it->second.siege->leave(id);
  leaveWaitingRoom(id, it->second);
  sessions_.erase(it);
  // 没人的房间在 tick 里统一删除：开始游戏后大家会断开大厅的连接、重新连进游戏，房间要多留一会儿
}

void GameServer::onMessage(ConnId id, std::string_view text) {
  auto it = sessions_.find(id);
  if (it == sessions_.end()) return;
  Session& session = it->second;

  auto msg = json::parse(text);
  if (!msg || !msg->isObject()) return;
  const json::Value* typeValue = msg->get("type");
  const std::string* type = typeValue ? typeValue->string() : nullptr;
  if (!type) return;

  if (session.siege) {
    session.siege->message(id, *msg);
    return;
  }

  // 还在大厅的连接：账号和商店、加入游戏，或者操作闯关房间
  if (!session.room) {
    if (handleAccountMessage(id, session, *type, *msg)) return;
    if (*type == "join") handleJoin(id, session, *msg);
    else handleRoomMessage(id, session, *type, *msg);
    return;
  }

  if (*type == "ready") session.room->ready(session.playerId);
  auto num = [&](const char* key) -> std::optional<double> {
    const json::Value* v = msg->get(key);
    return v ? v->number() : std::nullopt;
  };
  if (*type == "camp") {
    session.room->camp(session.playerId, str(msg->get("action")), str(msg->get("key")),
                       num("epoch").value_or(-1), num("revision").value_or(-1));
    return;
  }
  if (*type == "restart") {
    session.room->requestRestart(session.playerId, Clock::now());
    return;
  }
  if (!session.room->active()) return;
  if (*type == "move") {
    auto x = num("x"), y = num("y");
    if (x && y) session.room->move(session.playerId, *x, *y, num("epoch"));
  } else if (*type == "attack") {
    auto dx = num("dirX"), dy = num("dirY");
    if (dx && dy) session.room->attack(session.playerId, *dx, *dy, num("x"), num("y"), Clock::now());
  } else if (*type == "skill") {
    auto slot = num("slot"), dx = num("dirX"), dy = num("dirY");
    if (slot && dx && dy) {
      session.room->useSkill(session.playerId, static_cast<int>(*slot), *dx, *dy, num("x"), num("y"), Clock::now());
    }
  } else if (*type == "useItem") {
    auto dx = num("dirX"), dy = num("dirY");
    session.room->useItem(session.playerId, dx.value_or(0), dy.value_or(0), num("x"), num("y"), Clock::now());
  }
}

bool GameServer::handleAccountMessage(ConnId id, Session& session, const std::string& type, const json::Value& msg) {
  auto authResult = [&](const std::optional<std::string>& error, const std::string& token) {
    json::Writer w;
    w.beginObject().key("type").string("authResult").key("ok").boolean(!error);
    if (error) w.key("reason").string(*error);
    else w.key("token").string(token).key("username").string(session.account->username);
    w.endObject();
    ws_.send(id, w.str());
    if (!error) sendAccount(id, *session.account);
  };

  if (type == "register" || type == "login") {
    const std::string raw = str(msg.get("username"));
    const std::string username = sanitizeText(raw, kMaxNameChars);
    const std::string password = str(msg.get("password"));
    std::string token;
    std::optional<std::string> error;
    if (type == "register" && charCount(username) < 2) error = "账号名至少 2 个字";
    else if (type == "register") error = accounts().registerUser(username, password, token);
    else error = accounts().login(username, password, token);
    if (!error) session.account = accounts().find(username);
    // 新账号和登录令牌马上存盘（平时最多每秒存一次）
    accounts().flush(Clock::now(), true);
    authResult(error, token);
    return true;
  }
  if (type == "auth") {
    // 大厅连接打开后用登录时拿到的令牌认证（令牌存在浏览器里，刷新页面不用重新登录）
    const std::string token = str(msg.get("token"));
    session.account = accounts().byToken(token);
    authResult(session.account ? std::nullopt : std::optional<std::string>("登录已失效，请重新登录"), token);
    return true;
  }
  if (type != "buy" && type != "equipRelic" && type != "setLoadout" && type != "equipGear" && type != "salvageGear") return false;

  auto shopResult = [&](const std::optional<std::string>& error) {
    json::Writer w;
    w.beginObject().key("type").string("shopResult").key("ok").boolean(!error);
    if (error) w.key("reason").string(*error);
    w.endObject();
    ws_.send(id, w.str());
  };
  if (!session.account) {
    shopResult("请先登录");
    return true;
  }
  std::optional<std::string> error;
  auto role = roleByKey(str(msg.get("role")));
  if ((msg.get("role") || type == "equipGear") && (!role || !session.account->ownsRole(*role))) {
    error = "请选择已拥有的英雄";
  } else if (type == "equipGear" || type == "salvageGear") {
    const double uid = msg.get("uid") ? msg.get("uid")->number().value_or(-1) : -1;
    if (uid < 0 || uid > 1000000000 || uid != std::floor(uid)) error = "装备编号无效";
    else if (type == "salvageGear") error = accounts().salvageGear(*session.account, static_cast<int>(uid));
    else error = accounts().equipGear(*session.account, *role, str(msg.get("slot")), static_cast<int>(uid));
  } else if (type == "equipRelic") {
    error = accounts().equipRelic(*session.account, str(msg.get("id")), role);
  } else if (type == "buy") {
    const auto count = msg.get("count") ? msg.get("count")->number() : std::nullopt;
    error = accounts().buy(*session.account, str(msg.get("kind")), str(msg.get("id")), static_cast<int>(count.value_or(1)));
  } else {
    std::vector<std::string> skills;
    if (const auto* list = msg.get("skills") ? msg.get("skills")->array() : nullptr) {
      for (const json::Value& v : *list) skills.push_back(v.string() ? *v.string() : std::string());
    }
    error = accounts().setLoadout(*session.account, skills, str(msg.get("item")), role);
  }
  // 花了钱的操作马上存盘，免得刚买完服务端就被关掉
  accounts().flush(Clock::now(), true);
  shopResult(error);
  if (!error) sendAccount(id, *session.account);
  return true;
}

void GameServer::sendAccount(ConnId id, const Account& account) {
  json::Writer w;
  w.beginObject().key("type").string("account").key("account");
  AccountStore::writeAccount(w, account);
  w.endObject();
  ws_.send(id, w.str());
}

std::optional<std::string> GameServer::readProfile(const Session& session, const json::Value& msg,
                                                   JoinRequest& req) const {
  if (!session.account) return "请先登录";
  req.name = session.account->username;
  req.account = session.account;
  // 未知的职业名按射手处理；特殊角色要先在商店买下
  req.role = roleByKey(str(msg.get("role"))).value_or(Role::Shooter);
  if (!session.account->ownsRole(req.role)) return "你还没有「" + roleConfig(req.role).name + "」，先去商店买下吧";
  return std::nullopt;
}

void GameServer::handleJoin(ConnId id, Session& session, const json::Value& msg) {
  const std::string mode = str(msg.get("mode"));
  if (mode != "team" && mode != "campaign" && mode != "boss" && mode != "arena" && mode != "siege") {
    sendJoinFailed(id, "未知的游戏模式");
    return;
  }

  // 游戏页是新的连接，用登录时拿到的令牌认证
  session.account = accounts().byToken(str(msg.get("token")));
  if (!session.account) {
    sendJoinFailed(id, "登录已失效，请重新登录");
    return;
  }
  JoinRequest req;
  if (auto error = readProfile(session, msg, req)) {
    sendJoinFailed(id, *error);
    return;
  }

  if (mode == "siege") {
    Party* party = findParty(str(msg.get("party")));
    if (!party || !party->siege || !party->siege->accepts(req.name)) {
      sendJoinFailed(id, "攻防对局已结束或没有你的席位，请回大厅重新组局");
      return;
    }
    leaveWaitingRoom(id, session);
    session.siege = party->siege.get();
    session.siege->join(id, req.name);
    return;
  }
  Room* room = nullptr;
  if (mode == "team") {
    std::string team = str(msg.get("team"));
    if (team == "red") req.team = Faction::Red;
    else if (team == "blue") req.team = Faction::Blue;
    room = team_.get();
  } else if (mode == "arena") {
    Party* party = findParty(str(msg.get("party")));
    if (!party || !party->arena || !party->arena->accepts(req.name)) {
      sendJoinFailed(id, "竞技场已开战或没有你的席位，请回大厅重新组局");
      return;
    }
    room = party->arena.get();
  } else {
    // 不指定房间就新建一个、直接开始；指定了就检查它还能不能加入
    std::string partyId = str(msg.get("party"));
    if (partyId.empty() && mode == "campaign") {
      Party& party = createParty(req.name + "的房间");
      party.game = std::make_unique<CampaignRoom>(party.id, send_, Clock::now());
      party.lastOccupied = Clock::now();
      room = party.game.get();
    } else {
      Party* party = findParty(partyId);
      if (!party) {
        sendJoinFailed(id, "这个房间已经解散了，请回到大厅重新选择");
        return;
      }
      if (!party->game) {
        sendJoinFailed(id, "这个房间还没开始，请在大厅里加入房间，等房主开始游戏");
        return;
      }
      if (party->boss != (mode == "boss")) return sendJoinFailed(id, "房间模式不匹配");
      if (party->boss) {
        auto member = party->bossRoster.find(req.name);
        if (member == party->bossRoster.end() || req.role != member->second)
          return sendJoinFailed(id, "首领战已开始，仅限原队员使用出战英雄重连");
      }
      if (party->game->complete()) {
        sendJoinFailed(id, "这个房间已经通关了，请新建一个房间");
        return;
      }
      if (party->game->hasPlayer(req.name)) {
        sendJoinFailed(id, "此账号已在本局中，请使用另一个账号");
        return;
      }
      if (party->game->full()) {
        sendJoinFailed(id, "房间已满（最多 " + std::to_string(rules::kPartyMaxPlayers) + " 人）");
        return;
      }
      room = party->game.get();
    }
  }

  leaveWaitingRoom(id, session);
  session.room = room;
  session.playerId = room->join(id, req);
}

std::optional<std::string> GameServer::SiegeBots::configure(const json::Value& msg, size_t size,
                                                           size_t humans, bool humanAttacker) {
  if (!size) return "只有水晶攻防可以添加人机";
  const auto* attackField = msg.get("botAttacker");
  const auto* defendField = msg.get("botDefenders");
  const auto wantsAttack = attackField ? attackField->boolean() : std::optional(false);
  const auto count = defendField ? defendField->number() : std::optional(0.);
  if (!wantsAttack || !count) return "人机席位设置无效";
  if (*count != 0 && *count != 1 && *count != 2) return "守护方人机数量无效";
  if (humanAttacker && *wantsAttack) return "进攻席已有玩家";
  const size_t humanDefenders = humans - (humanAttacker ? 1 : 0);
  if (humanDefenders + static_cast<size_t>(*count) > size - 1) return "守护方没有足够的空位";
  attack = *wantsAttack;
  defenders = static_cast<size_t>(*count);
  return std::nullopt;
}

std::vector<JoinRequest> GameServer::Party::botProfiles() const {
  std::vector<JoinRequest> profiles;
  auto add = [&](const std::string& label, Role role) {
    JoinRequest bot;
    bot.bot = true;
    bot.role = role;
    bot.name = label;
    int suffix = 1;
    while (std::any_of(waiting.begin(), waiting.end(), [&](const Member& m) { return m.profile.name == bot.name; })) {
      bot.name = label + std::to_string(++suffix);
    }
    profiles.push_back(std::move(bot));
  };
  if (bots.attack) add("人机·进攻者", Role::Shooter);
  if (bots.defenders >= 1) add("人机·射手", Role::Shooter);
  if (bots.defenders >= 2) add("人机·法师", Role::Mage);
  return profiles;
}

void GameServer::handleRoomMessage(ConnId id, Session& session, const std::string& type, const json::Value& msg) {
  if (type == "createRoom") {
    JoinRequest req;
    if (auto error = readProfile(session, msg, req)) {
      sendRoomError(id, *error);
      return;
    }
    const auto* bossLevel = msg.get("bossLevel");
    if (bossLevel) {
      const auto stage = bossLevel->number().value_or(0);
      if (msg.get("siegeSize") || msg.get("arenaSize") || stage < 1 ||
          stage > bossLevels().size() || stage != std::floor(stage))
        return sendRoomError(id, "请选择有效的首领关卡");
    }
    const auto* size = msg.get("siegeSize");
    if (size && size->number() != 2 && size->number() != 3) return sendRoomError(id, "请选择 1 守 1 攻或 2 守 1 攻");
    const size_t siegeSize = size ? static_cast<size_t>(*size->number()) : 0;
    const auto* attack = msg.get("attacker");
    if (siegeSize && attack && !attack->boolean()) return sendRoomError(id, "请选择房主的阵营");
    const bool humanAttacker = siegeSize && attack && *attack->boolean();
    SiegeBots bots;
    if (msg.get("botAttacker") || msg.get("botDefenders")) {
      if (auto error = bots.configure(msg, siegeSize, 1, humanAttacker)) return sendRoomError(id, *error);
    }
    leaveWaitingRoom(id, session);
    std::string name = sanitizeText(str(msg.get("roomName")), rules::kRoomNameMaxChars);
    Party& party = createParty(name.empty() ? req.name + "的房间" : name);
    if (bossLevel) {
      party.boss = true;
      party.startLevel = static_cast<size_t>(*bossLevel->number()) - 1;
    } else if (siegeSize) {
      party.siegeSize = siegeSize;
      party.bots = bots;
      if (const auto* map = msg.get("siegeMap")) party.startLevel = map->number() == 2 ? 1 : 0;
      if (humanAttacker) party.attacker = req.name;
    } else if (const auto* arenaSize = msg.get("arenaSize")) {
      party.arenaSize = arenaSize->number().value_or(2) == 3 ? 3 : 2;
    }
    party.waiting.push_back({id, req});
    session.waitingRoom = party.id;
    sendRoomState(party);
    return;
  }

  if (type == "joinRoom") {
    JoinRequest req;
    if (auto error = readProfile(session, msg, req)) {
      sendRoomError(id, *error);
      return;
    }
    Party* party = findParty(str(msg.get("room")));
    if (!party) {
      sendRoomError(id, "这个房间已经解散了");
      return;
    }
    if (party->id == session.waitingRoom) return;
    if (party->arena || party->siege || (party->boss && party->started()) ||
        ((party->arenaSize || party->siegeSize || party->boss) && std::any_of(party->waiting.begin(), party->waiting.end(),
        [&](const Member& m) { return m.profile.name == req.name; }))) {
      sendRoomError(id, "对局已开始或账号已在房间中");
      return;
    }
    if (party->game) {
      // 已经开始了：直接去游戏页面中途加入（满员、通关由游戏那边的 join 检查）
      json::Writer w;
      w.beginObject().key("type").string("roomStarted").key("id").string(party->id).endObject();
      ws_.send(id, w.str());
      return;
    }
    if (party->occupied() >= party->capacity()) {
      sendRoomError(id, "房间已满");
      return;
    }
    leaveWaitingRoom(id, session);
    party->waiting.push_back({id, req});
    if (party->siegeSize && !party->bots.attack && party->attacker.empty()) party->attacker = req.name;
    session.waitingRoom = party->id;
    sendRoomState(*party);
    return;
  }

  // 以下操作都要求已经在一个等待中的房间里
  Party* party = findParty(session.waitingRoom);
  if (!party || party->started()) return;
  auto self = std::find_if(party->waiting.begin(), party->waiting.end(), [&](const Member& m) { return m.conn == id; });
  if (self == party->waiting.end()) return;
  const bool isHost = self == party->waiting.begin();

  if (type == "leaveRoom") {
    leaveWaitingRoom(id, session);
  } else if (type == "updateMember") {
    JoinRequest req;
    if (auto error = readProfile(session, msg, req)) {
      sendRoomError(id, *error);
      return;
    }
    if (req.account != self->profile.account) {
      sendRoomError(id, "换账号前请先退出房间");
      return;
    }
    self->profile = req;
    sendRoomState(*party);
  } else if (type == "setSiegeBots") {
    if (!isHost) return sendRoomError(id, "只有房主可以设置人机");
    if (!msg.get("botAttacker") || !msg.get("botDefenders")) return sendRoomError(id, "请指定双方的人机席位");
    if (auto error = party->bots.configure(msg, party->siegeSize, party->waiting.size(), !party->attacker.empty())) {
      return sendRoomError(id, *error);
    }
    sendRoomState(*party);
  } else if (type == "setAttacker" && party->siegeSize && isHost) {
    if (party->bots.attack) return sendRoomError(id, "请先移除进攻方人机");
    const auto target = str(msg.get("id"));
    for (auto& m : party->waiting) {
      if (memberId(m.conn) == target) {
        party->attacker = m.profile.name;
        sendRoomState(*party);
        break;
      }
    }
  } else if (type == "setRoomLevel" && isHost) {
    const json::Value* level = msg.get("level");
    auto n = level ? level->number() : std::nullopt;
    if (!n) return;
    const auto count = party->siegeSize ? 2.0 : static_cast<double>(party->boss ? bossLevels().size() : campaignLevels().size());
    party->startLevel = static_cast<size_t>(std::clamp(*n, 1.0, count) - 1);
    sendRoomState(*party);
  } else if (type == "kickMember" && isHost) {
    const std::string target = str(msg.get("id"));
    auto victim = std::find_if(party->waiting.begin() + 1, party->waiting.end(),
                               [&](const Member& m) { return memberId(m.conn) == target; });
    if (victim == party->waiting.end()) return;
    const ConnId conn = victim->conn;
    party->removeMember(conn);
    if (auto s = sessions_.find(conn); s != sessions_.end()) s->second.waitingRoom.clear();
    json::Writer w;
    w.beginObject().key("type").string("roomClosed").key("reason").string("你被房主请出了房间").endObject();
    ws_.send(conn, w.str());
    sendRoomState(*party);
  } else if (type == "startRoom" && isHost) {
    const auto now = Clock::now();
    if (party->siegeSize) {
      if (party->occupied() != party->siegeSize || (!party->bots.attack && party->attacker.empty())) {
        sendRoomError(id, "等待进攻者和守护者到齐后再开始");
        return;
      }
      // 名单始终以进攻者开头，真人守护者排在人机守护者前。
      const auto bots = party->botProfiles();
      const auto& attacker = party->bots.attack ? bots.front().name : party->attacker;
      std::vector<JoinRequest> roster;
      for (const auto& m : party->waiting) roster.push_back(m.profile);
      roster.insert(roster.end(), bots.begin(), bots.end());
      auto first = std::find_if(roster.begin(), roster.end(), [&](const auto& p) { return p.name == attacker; });
      if (first == roster.end()) return sendRoomError(id, "请指定进攻者");
      std::rotate(roster.begin(), first, first + 1);
      party->siege = std::make_unique<SiegeRoom>(send_, std::move(roster), static_cast<int>(party->startLevel) + 1, now);
    } else if (party->arenaSize) {
      if (party->waiting.size() != party->arenaSize) {
        sendRoomError(id, "等待所有玩家到齐后再开始");
        return;
      }
      std::vector<std::string> roster;
      for (const auto& m : party->waiting) {
        if (std::find(roster.begin(), roster.end(), m.profile.name) != roster.end()) {
          sendRoomError(id, "每位玩家需要独立账号");
          return;
        }
        roster.push_back(m.profile.name);
      }
      party->arena = std::make_unique<ArenaRoom>(send_, std::move(roster), now);
    } else {
      if (party->boss) {
        for (const auto& m : party->waiting) party->bossRoster.emplace(m.profile.name, m.profile.role);
      }
      party->game = std::make_unique<CampaignRoom>(party->id, send_, now, party->startLevel,
          party->waiting.front().profile.name, static_cast<int>(party->bossRoster.size()));
    }
    party->lastOccupied = now;
    // 大家收到后跳到游戏页面、用新连接加入，大厅的连接随之断开
    json::Writer w;
    w.beginObject().key("type").string("roomStarted").key("id").string(party->id).endObject();
    const std::string started = w.str();
    for (const Member& m : party->waiting) {
      ws_.send(m.conn, started);
      if (auto s = sessions_.find(m.conn); s != sessions_.end()) s->second.waitingRoom.clear();
    }
    party->waiting.clear();
  }
}

void GameServer::Party::removeMember(ConnId id) {
  std::erase_if(waiting, [&](const Member& m) {
    if (m.conn != id) return false;
    if (m.profile.name == attacker) attacker.clear();
    return true;
  });
}

void GameServer::leaveWaitingRoom(ConnId id, Session& session) {
  if (session.waitingRoom.empty()) return;
  Party* party = findParty(session.waitingRoom);
  session.waitingRoom.clear();
  if (!party) return;
  party->removeMember(id);
  // 房主离开后由下一个人接替；没人了的房间在 tick 里删除
  if (!party->waiting.empty()) sendRoomState(*party);
}

void GameServer::sendRoomState(const Party& party) {
  const auto& levels = party.boss ? bossLevels() : campaignLevels();
  const auto bots = party.botProfiles();
  const auto& attacker = party.bots.attack ? bots.front().name : party.attacker;
  for (const Member& self : party.waiting) {
    json::Writer w;
    w.beginObject().key("type").string("room").key("room").beginObject();
    w.key("id").string(party.id).key("name").string(party.name);
    w.key("selfId").string(memberId(self.conn)).key("hostId").string(memberId(party.waiting.front().conn));
    w.key("startLevel").integer(static_cast<long long>(party.startLevel) + 1);
    w.key("maxPlayers").integer(party.capacity()).key("arena").boolean(party.arenaSize != 0);
    if (party.boss) w.key("boss").boolean(true);
    if (party.siegeSize) w.key("siege").boolean(true).key("attacker").string(attacker);
    w.key("members").beginArray();
    auto writeMember = [&](const std::string& id, const JoinRequest& profile) {
      w.beginObject().key("id").string(id).key("name").string(profile.name);
      w.key("role").string(roleConfig(profile.role).key);
      if (profile.bot) w.key("bot").boolean(true);
      w.endObject();
    };
    for (const Member& m : party.waiting) writeMember(memberId(m.conn), m.profile);
    for (const auto& bot : bots) {
      writeMember(bot.name == attacker ? "bot-attack" : "bot-" + std::string(roleConfig(bot.role).key), bot);
    }
    w.endArray();
    w.key("levels").beginArray();
    for (const LevelDef& lv : levels) {
      if (party.arenaSize || party.siegeSize) break;
      w.beginObject().key("name").string(lv.name).key("desc").string(lv.desc);
      if (const char* feature = featureName(lv.feature)) w.key("feature").string(feature);
      w.key("boss").boolean(hasBoss(lv)).key("waves").integer(static_cast<long long>(lv.waves.size()));
      w.endObject();
    }
    w.endArray();
    w.endObject().endObject();
    ws_.send(self.conn, w.str());
  }
}

void GameServer::sendJoinFailed(ConnId id, std::string_view reason) {
  json::Writer w;
  w.beginObject().key("type").string("joinFailed").key("reason").string(reason).endObject();
  ws_.send(id, w.str());
}

void GameServer::sendRoomError(ConnId id, std::string_view reason) {
  json::Writer w;
  w.beginObject().key("type").string("roomError").key("reason").string(reason).endObject();
  ws_.send(id, w.str());
}

GameServer::Party* GameServer::findParty(std::string_view partyId) {
  if (partyId.empty()) return nullptr;
  for (auto& party : parties_) {
    if (party->id == partyId) return party.get();
  }
  return nullptr;
}

GameServer::Party& GameServer::createParty(std::string name) {
  auto party = std::make_unique<Party>();
  party->id = std::to_string(++nextPartyId_);
  party->name = std::move(name);
  parties_.push_back(std::move(party));
  return *parties_.back();
}

void GameServer::removeEmptyParties(Clock::time_point now) {
  const auto grace = std::chrono::milliseconds(rules::kRoomEmptyGraceMs);
  std::erase_if(parties_, [&](const std::unique_ptr<Party>& party) {
    if (!party->started()) return party->waiting.empty();
    if ((party->siege && !party->siege->empty()) || (party->arena && !party->arena->empty()) ||
        (party->game && !party->game->empty())) {
      party->lastOccupied = now;
      return false;
    }
    return now - party->lastOccupied >= grace;
  });
}

std::string GameServer::lobbyMessage() const {
  json::Writer w;
  w.beginObject().key("type").string("lobby").key("supportsSiege").boolean(true).key("supportsSiegeBots").boolean(true);
  w.key("team").beginObject();
  w.key("red").integer(team_->teamSize(Faction::Red)).key("blue").integer(team_->teamSize(Faction::Blue));
  w.key("scores").beginObject();
  w.key("red").integer(team_->score(Faction::Red)).key("blue").integer(team_->score(Faction::Blue));
  w.endObject().endObject();
  w.key("rooms").beginArray();
  for (const auto& party : parties_) {
    if (party->arena || party->siege || (party->boss && party->started()) || (!party->game && party->waiting.empty())) continue;
    const auto bots = party->botProfiles();
    std::vector<std::string> members;
    if (party->game) {
      members = party->game->playerNames();
    } else {
      for (const Member& m : party->waiting) members.push_back(m.profile.name);
      for (const auto& bot : bots) members.push_back(bot.name);
    }
    const char* status = !party->game ? "waiting" : party->game->complete() ? "complete" : "playing";
    w.beginObject().key("id").string(party->id).key("name").string(party->name);
    w.key("host").string(members.empty() ? std::string() : members.front());
    w.key("members").beginArray();
    for (const std::string& name : members) w.string(name);
    w.endArray();
    w.key("status").string(status);
    w.key("level").integer(party->game ? party->game->currentLevel() : static_cast<long long>(party->startLevel) + 1);
    const auto levels = party->boss ? bossLevels().size() : campaignLevels().size();
    w.key("levelCount").integer(party->siegeSize ? 2 : static_cast<long long>(levels));
    if (party->boss) w.key("boss").boolean(true);
    if (party->siegeSize) {
      w.key("siege").boolean(true).key("attacker").string(party->bots.attack ? bots.front().name : party->attacker);
      w.key("botCount").integer(static_cast<long long>(bots.size()));
    }
    w.key("maxPlayers").integer(party->capacity()).key("arena").boolean(party->arenaSize != 0);
    w.endObject();
  }
  w.endArray().endObject();
  return w.str();
}

void GameServer::broadcastLobbyIfChanged() {
  std::string lobby = lobbyMessage();
  if (lobby == lastLobby_) return;
  lastLobby_ = lobby;
  for (const auto& [id, session] : sessions_) {
    if (!session.room && !session.siege) ws_.send(id, lobby);
  }
}

void GameServer::tick(double dt, Clock::time_point now) {
  team_->tick(dt, now);
  accounts().flush(now);
  for (auto& party : parties_) {
    if (party->arena) party->arena->tick(dt, now);
    if (party->siege) party->siege->tick(dt, now);
    if (party->game) party->game->tick(dt, now);
  }
  removeEmptyParties(now);
  broadcastLobbyIfChanged();
}

}  // namespace game
