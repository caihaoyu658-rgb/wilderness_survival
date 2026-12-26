#include "accounts.hpp"

#include <algorithm>
#include <cmath>
#include <ctime>

namespace game {
namespace {

using M = Milestone;
constexpr size_t idx(M key) { return static_cast<size_t>(key); }
constexpr const char* names[] = {"entered", "kills", "rescues", "clears", "expeditions",
                                "arena", "arenaWins", "siege", "siegeWins", "claimed",
                                "siegeStarts", "siegeDrops", "siegeAgain", "duelDone", "duelAttackWin", "soloDone", "soloWin", "siegeFirst", "siegeFirstDone"};
static_assert(std::size(names) == idx(M::Count));
constexpr size_t history = 8;

struct Goal {
  const char* id;
  const char* title;
  const char* detail;
  bool daily;
  M metric;
  int target, gold, diamonds;

  long long progress(const Counts& counts) const {
    // 一关、一次竞技场正常结算、一次水晶攻防正常结算各算一次。
    if (metric == M::Count) return counts[idx(M::Clear)] + counts[idx(M::Arena)] + counts[idx(M::Siege)];
    return counts[idx(metric)];
  }
};

// id 是存档中的领取凭据，调整展示顺序不会重复发奖。
constexpr Goal goals[] = {
    {"patrol", "营地巡逻", "通关 1 关，或打完 1 局竞技、攻防", true, M::Count, 1, 20, 0},
    {"hunt", "荒野猎手", "在联机战斗中累计击败 6 个敌人（不含攻防）", true, M::Kill, 6, 25, 0},
    {"double", "再战一程", "通关或打完竞技、攻防，合计 2 次", true, M::Count, 2, 0, 1},
    {"dawn", "穿过黎明", "首次完成闯关中的任意一关", false, M::Clear, 1, 30, 0},
    {"spark", "星火相传", "在星火远征中累计通关 5 次", false, M::Expedition, 5, 0, 4},
    {"lifeline", "生死之交", "在闯关中亲手救起 3 次队友", false, M::Rescue, 3, 50, 0},
    {"duelist", "决胜一刻", "赢得 1 局正常结算的好友竞技", false, M::ArenaWin, 1, 0, 2},
    {"crystal", "水晶战将", "赢得 1 局水晶攻防，人机也计入", false, M::SiegeWin, 1, 0, 2},
    {"hundred", "百战之刃", "联机战斗累计击败 100 个敌人（不含攻防）", false, M::Kill, 100, 0, 5},
};

bool contains(const std::vector<std::string>& ids, std::string_view id) {
  return std::find(ids.begin(), ids.end(), id) != ids.end();
}

void writeCounts(json::Writer& w, const Counts& counts, const std::vector<std::string>& ids) {
  w.key("counts").beginObject();
  for (size_t i = 0; i < counts.size(); ++i) w.key(names[i]).integer(counts[i]);
  w.endObject().key("ids").beginArray();
  for (const auto& id : ids) w.string(id);
  w.endArray();
}

bool readCounts(const json::Value& value, Counts& counts, std::vector<std::string>& ids) {
  const auto* totals = value.get("counts");
  const auto* entries = value.get("ids");
  if (!totals || !totals->isObject() || !entries || !entries->array()) return false;
  for (size_t i = 0; i < counts.size(); ++i) {
    const auto* field = totals->get(names[i]);
    // RC4 账号没有攻防专项统计，不追溯；旧必填字段仍严格校验。
    if (!field && i >= idx(M::SiegeStart)) { counts[i] = 0; continue; }
    if (!field) return false;
    const auto n = field->number();
    if (!n || *n < 0 || *n > 1000000000000LL || std::trunc(*n) != *n) return false;
    counts[i] = static_cast<long long>(*n);
  }
  for (const auto& entry : *entries->array()) {
    auto id = entry.string();
    if (!id || id->empty() || id->size() > 64 || contains(ids, *id)) return false;
    ids.push_back(*id);
  }
  return true;
}

bool validDate(const std::string& date) {
  if (date.size() != 10 || date[4] != '-' || date[7] != '-') return false;
  for (size_t i = 0; i < date.size(); ++i)
    if (i != 4 && i != 7 && (date[i] < '0' || date[i] > '9')) return false;
  using namespace std::chrono;
  return (year{std::stoi(date.substr(0, 4))} / std::stoi(date.substr(5, 2)) / std::stoi(date.substr(8))).ok();
}

}  // namespace

std::string journeyDate(int offset) {
  auto t = std::time(nullptr);
  std::tm tm{};
#ifdef _WIN32
  localtime_s(&tm, &t);
#else
  localtime_r(&t, &tm);
#endif
  if (offset) {
    tm.tm_hour = 12;
    tm.tm_mday += offset;
    tm.tm_isdst = -1;
    std::mktime(&tm);
  }
  char date[16]{};
  std::strftime(date, sizeof date, "%Y-%m-%d", &tm);
  return date;
}

const Journey::Day* Journey::find(const std::string& date) const {
  for (const auto& day : days) if (day.date == date) return &day;
  return nullptr;
}

Journey::Day& Journey::record(const std::string& date, M event) {
  auto current = std::find_if(days.begin(), days.end(), [&](const Day& day) { return day.date == date; });
  if (current == days.end()) {
    if (days.size() >= history) days.erase(days.begin());
    days.emplace_back().date = date;
    current = days.end() - 1;
  }
  // 领取成就不算参战；跨日继续战斗则由首次有效战斗事件补记当天。
  if (event != M::Claimed && !current->counts[idx(M::Enter)]) {
    current->counts[idx(M::Enter)] = 1;
    ++totals[idx(M::Enter)];
  }
  if (event != M::Enter) {
    ++current->counts[idx(event)];
    ++totals[idx(event)];
  }
  return *current;
}

void Journey::save(json::Writer& w) const {
  w.beginObject().key("version").integer(1).key("registered").string(registered);
  writeCounts(w, totals, earned);
  w.key("days").beginArray();
  for (const auto& day : days) {
    w.beginObject().key("date").string(day.date);
    writeCounts(w, day.counts, day.claimed);
    w.endObject();
  }
  w.endArray().endObject();
}

bool Journey::load(const json::Value& v) {
  const auto* version = v.get("version");
  const auto* created = v.get("registered");
  const auto* log = v.get("days");
  if (!version || version->number() != 1 || !created || !created->string() ||
      !log || !log->array() || log->array()->size() > history || !readCounts(v, totals, earned)) return false;
  registered = *created->string();
  if (!registered.empty() && !validDate(registered)) return false;
  for (const auto& item : *log->array()) {
    const auto* date = item.get("date");
    if (!date || !date->string() || !validDate(*date->string()) || find(*date->string())) return false;
    auto& day = days.emplace_back();
    day.date = *date->string();
    if (!readCounts(item, day.counts, day.claimed) || day.counts[idx(M::Enter)] > 1) return false;
  }
  return true;
}

void Journey::writeGoals(json::Writer& w) const {
  const auto date = journeyDate();
  const Day empty{};
  const auto* current = find(date);
  const auto& day = current ? *current : empty;
  w.beginObject().key("day").string(date).key("goals").beginArray();
  for (const auto& g : goals) {
    const auto score = g.progress(g.daily ? day.counts : totals);
    w.beginObject().key("id").string(g.id).key("title").string(g.title).key("detail").string(g.detail)
        .key("daily").boolean(g.daily).key("target").integer(g.target).key("progress").integer(score)
        .key("gold").integer(g.gold).key("diamonds").integer(g.diamonds)
        .key("claimed").boolean(contains(g.daily ? day.claimed : earned, g.id)).endObject();
  }
  w.endArray().endObject();
}

void AccountStore::track(Account* a, Milestone event) {
  if (!a || event == M::Count || event == M::Claimed) return;
  const auto date = journeyDate();
  const auto* day = a->journey.find(date);
  if (event == M::Enter && day && day->counts[idx(M::Enter)]) return;
  // 再开必须是本日有效完赛后的下一次实际开战，不用按钮点击或连续过关推算。
  if (event == M::SiegeStart && day && day->counts[idx(M::Siege)] && !day->counts[idx(M::SiegeAgain)])
    a->journey.record(date, M::SiegeAgain);
  a->journey.record(date, event);
  markDirty(*a);
}

std::optional<std::string> AccountStore::claimGoals(Account& a, const std::string& date,
                                                     const std::string& id, GoalGrant& grant) {
  grant = {};
  if (date != journeyDate()) return "服务器日期已更新，请查看新任务";
  auto& j = a.journey;
  auto before = a;
  for (const auto& g : goals) {
    if (id != "all" && id != g.id) continue;
    const auto* d = j.find(date);
    if (g.daily && !d) continue;
    if (contains(g.daily ? d->claimed : j.earned, g.id) ||
        g.progress(g.daily ? d->counts : j.totals) < g.target) continue;
    auto& day = j.record(date, M::Claimed);
    (g.daily ? day.claimed : j.earned).emplace_back(g.id);
    grant.gold += g.gold;
    grant.diamonds += g.diamonds;
    ++grant.count;
  }
  if (!grant.count) return "暂无可领取的奖励，请确认任务进度";
  addCurrency(a, grant.gold, grant.diamonds);
  if (!flush(net::Clock::now(), true)) {
    a = std::move(before);
    grant = {};
    return "存档暂不可用，未领取，请稍后重试";
  }
  return std::nullopt;
}

void AccountStore::writeOperations(json::Writer& w) const {
  w.beginObject().key("accounts").integer(static_cast<long long>(accounts_.size())).key("days").beginArray();
  std::string next;
  for (int i = 0; i < 7; ++i) {
    const auto date = journeyDate(-i);
    Counts sum{};
    long long created = 0, returned = 0, playedTwice = 0, claimed = 0, siegeUsers = 0;
    for (const auto& a : accounts_) {
      const auto& j = a->journey;
      if (j.registered == date) {
        ++created;
        const auto* tomorrow = j.find(next);
        if (tomorrow && tomorrow->counts[idx(M::Enter)]) ++returned;
      }
      const auto* d = j.find(date);
      if (!d) continue;
      for (size_t k = 0; k < sum.size(); ++k) sum[k] += d->counts[k];
      if (d->counts[idx(M::Claimed)]) ++claimed;
      if (d->counts[idx(M::Siege)]) ++siegeUsers;
      if (d->counts[idx(M::Clear)] + d->counts[idx(M::Arena)] + d->counts[idx(M::Siege)] >= 2) ++playedTwice;
    }
    w.beginObject().key("date").string(date).key("newUsers").integer(created)
        .key("active").integer(sum[idx(M::Enter)]).key("repeat").integer(playedTwice)
        .key("clears").integer(sum[idx(M::Clear)]).key("arena").integer(sum[idx(M::Arena)])
        .key("siegeFirst").integer(sum[idx(M::SiegeFirst)]).key("siegeFirstDone").integer(sum[idx(M::SiegeFirstDone)])
        .key("siegeStarts").integer(sum[idx(M::SiegeStart)]).key("siegeDrops").integer(sum[idx(M::SiegeDrop)])
        .key("siegeUsers").integer(siegeUsers).key("siegeAgain").integer(sum[idx(M::SiegeAgain)])
        .key("duelDone").integer(sum[idx(M::DuelDone)]).key("duelAttackWin").integer(sum[idx(M::DuelAttackWin)])
        .key("soloDone").integer(sum[idx(M::SoloDone)]).key("soloWin").integer(sum[idx(M::SoloWin)])
        .key("siege").integer(sum[idx(M::Siege)]).key("claimants").integer(claimed);
    if (i > 0) w.key("nextDay").integer(returned);
    w.endObject();
    next = date;
  }
  w.endArray().endObject();
}

}  // namespace game
