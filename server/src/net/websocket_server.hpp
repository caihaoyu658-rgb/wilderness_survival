#pragma once

#include <chrono>
#include <cstdint>
#include <memory>
#include <string>
#include <string_view>
#include <unordered_map>

#include "platform.hpp"
#include "outbox.hpp"

namespace net {

using ConnId = uint64_t;
using Clock = std::chrono::steady_clock;

/** 连接事件回调。onOpen/onClose 只针对握手成功的连接，且每个连接各调用一次 */
class WebSocketHandler {
 public:
  virtual ~WebSocketHandler() = default;
  virtual void onOpen(ConnId id) = 0;
  virtual void onMessage(ConnId id, std::string_view text) = 0;
  virtual void onClose(ConnId id) = 0;
};

/**
 * 单线程、非阻塞的 WebSocket 服务器（RFC 6455 文本消息子集）。
 * 由调用方循环调用 poll() 驱动；回调都在 poll() 内部触发。
 */
class WebSocketServer {
 public:
  // 构造和析构定义在 .cpp 中：Connection 只在那里是完整类型
  explicit WebSocketServer(std::string path);
  ~WebSocketServer();

  bool listenLocal(uint16_t port, std::string& error, std::string_view page);
  bool listen(uint16_t port, std::string& error, bool loopback = false);
  void setHandler(WebSocketHandler* handler) { handler_ = handler; }

  /** 等待网络事件最多 timeoutMs 毫秒，并处理所有就绪的连接 */
  void poll(int timeoutMs);
  /** 在消息回调内读取，本轮 poll 返回就绪事件的时间，不含等待网络事件的时间。 */
  Clock::time_point batchReadyAt() const { return batchReadyAt_; }
  /** 发送文本消息；连接不存在或已关闭时忽略 */
  void send(ConnId id, std::string_view text, Delivery mode = Delivery::Reliable);
  /** 发送关闭帧，数据发完后断开 */
  void close(ConnId id, uint16_t code = 1000);
  /** 心跳：向所有连接发送 ping，上一轮没有回 pong 的连接直接断开 */
  void heartbeat();

 private:
  struct Connection;

  void acceptAll();
  void handleReadable(Connection& c);
  void handleHandshake(Connection& c);
  void handleFrames(Connection& c);
  void sendFrame(Connection& c, uint8_t opcode, std::string_view payload, Delivery mode = Delivery::Reliable);
  void flush(Connection& c);
  void startClose(Connection& c, uint16_t code);
  /** 断开握手超时、或关闭流程超时的连接 */
  void sweepTimeouts();
  void drop(Connection& c);
  void removeDropped();

  std::string path_;
  std::string localHost_, localPage_;
  socket_t listener_ = kInvalidSocket;
  WebSocketHandler* handler_ = nullptr;
  Clock::time_point batchReadyAt_{};
  std::unordered_map<ConnId, std::unique_ptr<Connection>> conns_;
  ConnId nextId_ = 1;
};

}  // namespace net
