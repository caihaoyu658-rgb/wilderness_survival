#pragma once

#include <optional>
#include <string>
#include <string_view>
#include <utility>
#include <vector>

namespace json {

/** 解析后的 JSON 值，用于读取客户端消息、配置文件和账号存档 */
class Value {
 public:
  enum class Type { Null, Bool, Number, String, Array, Object };

  Type type() const { return type_; }
  bool isObject() const { return type_ == Type::Object; }

  /** 对象成员；不是对象或成员不存在时返回 nullptr */
  const Value* get(std::string_view key) const;
  /** 有限数值；不是数值时返回空 */
  std::optional<double> number() const;
  /** 字符串内容；不是字符串时返回 nullptr */
  const std::string* string() const;
  /** 布尔值；不是 true / false 时返回空 */
  std::optional<bool> boolean() const;
  /** 数组元素；不是数组时返回 nullptr */
  const std::vector<Value>* array() const;

 private:
  friend class Parser;

  Type type_ = Type::Null;
  bool bool_ = false;
  double number_ = 0;
  std::string string_;
  std::vector<Value> array_;
  std::vector<std::pair<std::string, Value>> object_;
};

/** 解析 JSON 文本，格式错误时返回空 */
std::optional<Value> parse(std::string_view text);

/** 按顺序拼接 JSON 文本，用于生成服务端消息 */
class Writer {
 public:
  Writer& beginObject();
  Writer& endObject();
  Writer& beginArray();
  Writer& endArray();
  Writer& key(std::string_view name);
  Writer& string(std::string_view text);
  Writer& number(double value);
  Writer& integer(long long value);
  Writer& boolean(bool value);

  const std::string& str() const { return out_; }

 private:
  void beforeValue();

  std::string out_;
  /** 每层容器是否还没有写入元素，用于决定是否补逗号 */
  std::vector<bool> empty_;
  bool afterKey_ = false;
};

}  // namespace json
