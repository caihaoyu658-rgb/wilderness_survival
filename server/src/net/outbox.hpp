#pragma once

#include <string>
#include <string_view>

namespace net {

// 只能覆盖尾部同一通道、尚未写出一个字节的完整快照。
// 半帧、控制帧、增量位置、伤害特效、结算等都必须保持发送顺序。
enum class Delivery { Reliable, Lobby, Siege };

class Outbox {
 public:
  bool empty() const { return bytes_.empty(); }
  std::string_view pending() const { return std::string_view(bytes_).substr(head_); }

  std::string& begin(Delivery mode = Delivery::Reliable) {
    if (mode != Delivery::Reliable && tail_ == mode) bytes_.resize(tailAt_);
    tail_ = mode;
    tailAt_ = bytes_.size();
    return bytes_;
  }

  void consume(size_t n) {
    head_ += n;
    if (head_ > tailAt_) tail_ = Delivery::Reliable;
    if (head_ == bytes_.size()) {
      if (bytes_.capacity() > 256 * 1024) std::string().swap(bytes_);
      else bytes_.clear();
      head_ = tailAt_ = 0;
      tail_ = Delivery::Reliable;
    } else if (head_ >= 64 * 1024 && head_ >= bytes_.size() / 2) {
      // 只在累积出足够大的前缀时搬移，避免弱网每次部分写入都复制整个队列。
      bytes_.erase(0, head_);
      tailAt_ = tail_ == Delivery::Reliable ? 0 : tailAt_ - head_;
      head_ = 0;
    }
  }

 private:
  std::string bytes_;
  size_t head_ = 0, tailAt_ = 0;
  Delivery tail_ = Delivery::Reliable;
};

}  // namespace net
