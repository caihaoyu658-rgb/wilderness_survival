#include "json.hpp"

#include <charconv>
#include <cmath>

namespace json {

const Value* Value::get(std::string_view key) const {
  if (type_ != Type::Object) return nullptr;
  for (const auto& [k, v] : object_) {
    if (k == key) return &v;
  }
  return nullptr;
}

std::optional<double> Value::number() const {
  if (type_ != Type::Number || !std::isfinite(number_)) return std::nullopt;
  return number_;
}

const std::string* Value::string() const {
  return type_ == Type::String ? &string_ : nullptr;
}

std::optional<bool> Value::boolean() const {
  if (type_ != Type::Bool) return std::nullopt;
  return bool_;
}

const std::vector<Value>* Value::array() const {
  return type_ == Type::Array ? &array_ : nullptr;
}

// ---------------------------------------------------------------- 解析

namespace {

constexpr int kMaxDepth = 32;

void appendUtf8(std::string& out, unsigned cp) {
  if (cp < 0x80) {
    out += static_cast<char>(cp);
  } else if (cp < 0x800) {
    out += static_cast<char>(0xC0 | (cp >> 6));
    out += static_cast<char>(0x80 | (cp & 0x3F));
  } else if (cp < 0x10000) {
    out += static_cast<char>(0xE0 | (cp >> 12));
    out += static_cast<char>(0x80 | ((cp >> 6) & 0x3F));
    out += static_cast<char>(0x80 | (cp & 0x3F));
  } else {
    out += static_cast<char>(0xF0 | (cp >> 18));
    out += static_cast<char>(0x80 | ((cp >> 12) & 0x3F));
    out += static_cast<char>(0x80 | ((cp >> 6) & 0x3F));
    out += static_cast<char>(0x80 | (cp & 0x3F));
  }
}

}  // namespace

class Parser {
 public:
  explicit Parser(std::string_view text) : s_(text) {}

  std::optional<Value> run() {
    Value v;
    skipWs();
    if (!parseValue(v, 0)) return std::nullopt;
    skipWs();
    if (i_ != s_.size()) return std::nullopt;
    return v;
  }

 private:
  void skipWs() {
    while (i_ < s_.size() && (s_[i_] == ' ' || s_[i_] == '\t' || s_[i_] == '\n' || s_[i_] == '\r')) i_++;
  }

  bool consume(char c) {
    if (i_ < s_.size() && s_[i_] == c) {
      i_++;
      return true;
    }
    return false;
  }

  bool literal(std::string_view word) {
    if (s_.substr(i_, word.size()) != word) return false;
    i_ += word.size();
    return true;
  }

  bool parseValue(Value& v, int depth) {
    if (depth > kMaxDepth || i_ >= s_.size()) return false;
    switch (s_[i_]) {
      case '{':
        return parseObject(v, depth);
      case '[':
        return parseArray(v, depth);
      case '"':
        v.type_ = Value::Type::String;
        return parseString(v.string_);
      case 't':
        v.type_ = Value::Type::Bool;
        v.bool_ = true;
        return literal("true");
      case 'f':
        v.type_ = Value::Type::Bool;
        return literal("false");
      case 'n':
        return literal("null");
      default:
        return parseNumber(v);
    }
  }

  bool parseObject(Value& v, int depth) {
    v.type_ = Value::Type::Object;
    i_++;  // {
    skipWs();
    if (consume('}')) return true;
    while (true) {
      std::string key;
      skipWs();
      if (i_ >= s_.size() || s_[i_] != '"' || !parseString(key)) return false;
      skipWs();
      if (!consume(':')) return false;
      skipWs();
      Value child;
      if (!parseValue(child, depth + 1)) return false;
      v.object_.emplace_back(std::move(key), std::move(child));
      skipWs();
      if (consume('}')) return true;
      if (!consume(',')) return false;
    }
  }

  bool parseArray(Value& v, int depth) {
    v.type_ = Value::Type::Array;
    i_++;  // [
    skipWs();
    if (consume(']')) return true;
    while (true) {
      skipWs();
      Value child;
      if (!parseValue(child, depth + 1)) return false;
      v.array_.push_back(std::move(child));
      skipWs();
      if (consume(']')) return true;
      if (!consume(',')) return false;
    }
  }

  bool parseHex4(unsigned& out) {
    if (i_ + 4 > s_.size()) return false;
    out = 0;
    for (int k = 0; k < 4; k++) {
      char c = s_[i_++];
      out <<= 4;
      if (c >= '0' && c <= '9') out |= c - '0';
      else if (c >= 'a' && c <= 'f') out |= c - 'a' + 10;
      else if (c >= 'A' && c <= 'F') out |= c - 'A' + 10;
      else return false;
    }
    return true;
  }

  bool parseString(std::string& out) {
    i_++;  // "
    while (i_ < s_.size()) {
      unsigned char c = static_cast<unsigned char>(s_[i_++]);
      if (c == '"') return true;
      if (c < 0x20) return false;
      if (c != '\\') {
        out += static_cast<char>(c);
        continue;
      }
      if (i_ >= s_.size()) return false;
      char e = s_[i_++];
      switch (e) {
        case '"': out += '"'; break;
        case '\\': out += '\\'; break;
        case '/': out += '/'; break;
        case 'b': out += '\b'; break;
        case 'f': out += '\f'; break;
        case 'n': out += '\n'; break;
        case 'r': out += '\r'; break;
        case 't': out += '\t'; break;
        case 'u': {
          unsigned cp;
          if (!parseHex4(cp)) return false;
          // UTF-16 代理对合并成一个码点，落单的代理项替换为 U+FFFD
          if (cp >= 0xD800 && cp <= 0xDBFF) {
            unsigned low;
            if (s_.substr(i_, 2) == "\\u" && (i_ += 2, parseHex4(low)) && low >= 0xDC00 && low <= 0xDFFF) {
              cp = 0x10000 + ((cp - 0xD800) << 10) + (low - 0xDC00);
            } else {
              cp = 0xFFFD;
            }
          } else if (cp >= 0xDC00 && cp <= 0xDFFF) {
            cp = 0xFFFD;
          }
          appendUtf8(out, cp);
          break;
        }
        default:
          return false;
      }
    }
    return false;
  }

  bool parseNumber(Value& v) {
    size_t start = i_;
    consume('-');
    if (consume('0')) {
      // 前导 0 后不能再跟数字
    } else if (i_ < s_.size() && s_[i_] >= '1' && s_[i_] <= '9') {
      while (i_ < s_.size() && isDigit(s_[i_])) i_++;
    } else {
      return false;
    }
    if (consume('.')) {
      if (!digits()) return false;
    }
    if (i_ < s_.size() && (s_[i_] == 'e' || s_[i_] == 'E')) {
      i_++;
      if (!consume('+')) consume('-');
      if (!digits()) return false;
    }
    v.type_ = Value::Type::Number;
    auto [ptr, ec] = std::from_chars(s_.data() + start, s_.data() + i_, v.number_);
    return ec == std::errc() || ec == std::errc::result_out_of_range;
  }

  static bool isDigit(char c) { return c >= '0' && c <= '9'; }

  bool digits() {
    size_t start = i_;
    while (i_ < s_.size() && isDigit(s_[i_])) i_++;
    return i_ > start;
  }

  std::string_view s_;
  size_t i_ = 0;
};

std::optional<Value> parse(std::string_view text) {
  return Parser(text).run();
}

// ---------------------------------------------------------------- 生成

void Writer::beforeValue() {
  if (afterKey_) {
    afterKey_ = false;
    return;
  }
  if (!empty_.empty()) {
    if (!empty_.back()) out_ += ',';
    empty_.back() = false;
  }
}

Writer& Writer::beginObject() {
  beforeValue();
  out_ += '{';
  empty_.push_back(true);
  return *this;
}

Writer& Writer::endObject() {
  out_ += '}';
  empty_.pop_back();
  return *this;
}

Writer& Writer::beginArray() {
  beforeValue();
  out_ += '[';
  empty_.push_back(true);
  return *this;
}

Writer& Writer::endArray() {
  out_ += ']';
  empty_.pop_back();
  return *this;
}

Writer& Writer::key(std::string_view name) {
  string(name);
  out_ += ':';
  afterKey_ = true;
  return *this;
}

Writer& Writer::string(std::string_view text) {
  beforeValue();
  out_ += '"';
  for (char ch : text) {
    unsigned char c = static_cast<unsigned char>(ch);
    switch (c) {
      case '"': out_ += "\\\""; break;
      case '\\': out_ += "\\\\"; break;
      case '\n': out_ += "\\n"; break;
      case '\r': out_ += "\\r"; break;
      case '\t': out_ += "\\t"; break;
      default:
        if (c < 0x20) {
          static const char* hex = "0123456789abcdef";
          out_ += "\\u00";
          out_ += hex[c >> 4];
          out_ += hex[c & 0xF];
        } else {
          out_ += ch;  // 非 ASCII 字符按 UTF-8 原样输出
        }
    }
  }
  out_ += '"';
  return *this;
}

Writer& Writer::number(double value) {
  beforeValue();
  if (!std::isfinite(value)) {
    out_ += "null";
    return *this;
  }
  char buf[32];
  auto [ptr, ec] = std::to_chars(buf, buf + sizeof buf, value);
  out_.append(buf, ptr);
  return *this;
}

Writer& Writer::integer(long long value) {
  beforeValue();
  char buf[24];
  auto [ptr, ec] = std::to_chars(buf, buf + sizeof buf, value);
  out_.append(buf, ptr);
  return *this;
}

Writer& Writer::boolean(bool value) {
  beforeValue();
  out_ += value ? "true" : "false";
  return *this;
}

}  // namespace json
