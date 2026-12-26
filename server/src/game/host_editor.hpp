#pragma once

#include <cmath>
#include <fstream>
#include <iterator>
#include <variant>

#include "game_server.hpp"
#include "config.hpp"
#include "../util/log.hpp"

namespace game {

// 仅接入独立的回环监听器。在游戏线程处理，写盘成功后才把新数值发布到房间。
class HostEditor final : public net::WebSocketHandler {
  struct Field {
    std::string group, id, name, key, label;
    double min, max, base;
    std::variant<int*, double*> target;
    std::string path() const { return group + "." + id + "." + key; }
    double get() const { return std::visit([](auto p) { return double(*p); }, target); }
    bool integer() const { return std::holds_alternative<int*>(target); }
    bool valid(double n) const {
      return n >= min && n <= max && (!integer() || n == std::floor(n));
    }
    void set(double n) {
      if (integer()) *std::get<int*>(target) = static_cast<int>(n);
      else *std::get<double*>(target) = n;
    }
  };

  net::WebSocketServer& socket_;
  GameServer& server_;
  std::filesystem::path path_;
  GameConfig draft_ = gameConfig();
  std::vector<Field> fields_;
  bool readable_ = true;

  void describe() {
    auto unit = [&](std::string group, auto& u) {
      return [&, group](const char* key, const char* label, auto& value, double min, double max) {
        fields_.push_back({group, u.key, group == "roles" && u.key == "ember" ? "绯月 / 澜音 / 风铃" : u.name, key, label, min, max, double(value), &value});
      };
    };
    for (auto& r : draft_.roles) {
      if (r.key == "tide" || r.key == "kestrel") continue;
      auto add = unit("roles", r);
      add("maxHp", "生命上限", r.maxHp, 1, 1000);
      add("speed", "移速倍率", r.speed, 0.1, 5);
      add("damage", "普攻伤害", r.damage, 0, 1000);
      add("cooldown", "攻击间隔 (ms)", r.cooldownMs, 50, 60000);
      if (r.ranged) add("bulletSpeed", "弹速 (px/s)", r.bulletSpeed, 50, 5000);
    }
    for (auto& m : draft_.monsters) {
      auto add = unit("monsters", m);
      add("maxHp", "基础生命 · 新生成", m.maxHp, 1, 100000);
      add("speed", "移速 (px/s)", m.speed, 0, 1000);
      if (m.explodeFuseMs) {
        add("fuse", "引爆延迟 (ms)", m.explodeFuseMs, 100, 10000);
        add("explodeDamage", "爆炸伤害", m.explodeDamage, 0, 1000);
      } else {
        add("damage", "攻击伤害", m.damage, 0, 1000);
        add("cooldown", "攻击间隔 (ms)", m.cooldownMs, 50, 60000);
      }
      if (m.ranged) add("bulletSpeed", "弹速 (px/s)", m.bulletSpeed, 50, 5000);
      if (m.warningMs) add("warningMs", "出手预警 (ms)", m.warningMs, 250, 5000);
      if (m.chargeSpeed) {
        add("chargeSpeed", "冲锋速度 (px/s)", m.chargeSpeed, 100, 1200);
        add("range", "冲锋距离 (px)", m.range, 40, 500);
      }
      if (m.mendIntervalMs) {
        add("mendAmount", "单次治疗", m.mendAmount, 1, 100);
        add("mendRadius", "治疗范围 (px)", m.mendRadius, 30, 600);
        add("mendInterval", "治疗间隔 (ms)", m.mendIntervalMs, 500, 60000);
      }
      if (m.splitCount) add("splitCount", "分裂数量", m.splitCount, 1, 5);
      if (m.burstIntervalMs) {
        add("burstInterval", "弹幕间隔 (ms)", m.burstIntervalMs, 200, 60000);
        add("burstSpeed", "弹幕速度 (px/s)", m.burstSpeed, 50, 5000);
        add("burstDamage", "弹幕伤害", m.burstDamage, 0, 1000);
      }
      if (m.summonIntervalMs) add("summonInterval", "召唤间隔 (ms)", m.summonIntervalMs, 500, 60000);
    }
    for (auto& u : draft_.siege) {
      auto add = unit("siege", u);
      for (auto& s : u.stats) {
        if (s.min != s.max) add(s.key.c_str(), s.label.c_str(), s.value, s.min, s.max);
      }
    }
  }

  bool load() {
    std::error_code ec;
    if (!std::filesystem::exists(path_, ec)) return !ec;
    std::ifstream in(path_, std::ios::binary);
    if (!in) return false;
    std::string text{std::istreambuf_iterator<char>(in), {}};
    auto doc = json::parse(text);
    if (!doc || !doc->isObject()) return false;
    for (auto& f : fields_) {
      auto field = doc->get(f.path());
      if (!field) continue;
      auto n = field->number();
      if (!n || !f.valid(*n)) return false;
      f.set(*n);
    }
    applyBalance(draft_);
    return true;
  }

  bool persist() const {
    json::Writer w;
    w.beginObject();
    for (const auto& f : fields_) if (f.get() != f.base) w.key(f.path()).number(f.get());
    w.endObject();
    std::error_code ec;
    std::filesystem::create_directories(path_.parent_path(), ec);
    if (ec) return false;
    auto tmp = path_;
    tmp += ".tmp";
    std::ofstream out(tmp, std::ios::binary | std::ios::trunc);
    out << w.str();
    out.close();
    if (!out) return false;
    std::filesystem::rename(tmp, path_, ec);
    return !ec;
  }

  void snapshot(net::ConnId id, const std::string& result = "") {
    json::Writer w;
    w.beginObject().key("result").string(result).key("readable").boolean(readable_).key("fields").beginArray();
    for (const auto& f : fields_) {
      w.beginObject().key("group").string(f.group).key("id").string(f.id).key("name").string(f.name)
        .key("key").string(f.key).key("label").string(f.label).key("min").number(f.min).key("max").number(f.max)
        .key("base").number(f.base).key("integer").boolean(f.integer()).key("value").number(f.get()).endObject();
    }
    w.endArray().key("players");
    accounts().writeBalances(w);
    w.key("operations");
    accounts().writeOperations(w);
    socket_.send(id, w.endObject().str());
  }

  static std::string str(const json::Value& doc, const char* key) {
    auto field = doc.get(key);
    return field && field->string() ? *field->string() : "";
  }

  std::string update(const json::Value& doc) {
    auto group = str(doc, "group"), id = str(doc, "id");
    auto values = doc.get("values"), old = doc.get("old");
    if (!values || !old) return "缺少编辑数据";
    const char* stale = "数据已变化，请先点「重新读取」再修改";
    const char* failed = "保存失败，请检查存档目录是否可写";
    if (group == "players") {
      auto* a = accounts().find(id);
      if (!a) return "找不到该账号";
      auto currency = [](const json::Value* obj, const char* key) {
        auto v = obj->get(key);
        double n = v ? v->number().value_or(-1) : -1;
        return n >= 0 && n <= 1000000000 && n == std::floor(n) ? static_cast<long long>(n) : -1LL;
      };
      if (currency(old, "gold") != a->gold || currency(old, "diamonds") != a->diamonds) return stale;
      auto gold = currency(values, "gold"), diamonds = currency(values, "diamonds");
      if (gold < 0 || diamonds < 0) return "余额必须为 0 至 10 亿的整数";
      if (!accounts().setWallet(*a, gold, diamonds)) return failed;
      server_.walletChanged(*a);
    } else {
      if (!readable_) return "请先修复 balance.json 并重启";
      std::vector<std::pair<Field*, double>> changes;
      for (auto& f : fields_) {
        if (f.group != group || f.id != id) continue;
        auto prior = old->get(f.key), value = values->get(f.key);
        if (!prior || prior->number() != f.get()) return stale;
        if (!value || !value->number() || !f.valid(*value->number())) return f.label + " 超出范围";
        changes.emplace_back(&f, *value->number());
      }
      if (changes.empty()) return "找不到该单位";
      for (auto [f, n] : changes) f->set(n);
      if (!persist()) {
        for (auto& change : changes) change.first->set(*old->get(change.first->key)->number());
        return failed;
      }
      applyBalance(draft_);
      server_.balanceChanged();
    }
    return "ok";
  }

 public:
  HostEditor(net::WebSocketServer& socket, GameServer& server, const std::filesystem::path& path)
      : socket_(socket), server_(server), path_(path) {
    describe();
    readable_ = load();
    if (!readable_) {
      for (auto& f : fields_) f.set(f.base);
      util::log("balance.json 读取失败，使用基础数值，暂停属性写入");
    }
  }
  void onOpen(net::ConnId id) override { snapshot(id); }
  void onClose(net::ConnId) override {}
  void onMessage(net::ConnId id, std::string_view text) override {
    auto doc = json::parse(text);
    if (!doc) return;
    auto type = str(*doc, "type");
    if (type == "refresh") snapshot(id);
    if (type == "save") snapshot(id, update(*doc));
  }
};

}  // namespace game
