#include "websocket_server.hpp"

#include <algorithm>
#include <cctype>
#include <vector>

#include "../util/crypto.hpp"

namespace net {

namespace {

/** 握手请求头最大长度 */
constexpr size_t kMaxHandshake = 8 * 1024;
/** 单条消息最大长度（字节） */
constexpr size_t kMaxMessage = 64 * 1024;
/** 尚未解析的接收数据上限 */
constexpr size_t kMaxInBuffer = 256 * 1024;
/** 待发送数据上限，超过说明对方长期不读，直接断开 */
constexpr size_t kMaxOutBuffer = 8 * 1024 * 1024;

constexpr auto kHandshakeTimeout = std::chrono::seconds(10);
constexpr auto kClosingTimeout = std::chrono::seconds(5);

constexpr const char* kWebSocketGuid = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";

enum Opcode : uint8_t {
  kContinuation = 0x0,
  kText = 0x1,
  kBinary = 0x2,
  kClose = 0x8,
  kPing = 0x9,
  kPong = 0xA,
};

std::string toLower(std::string_view s) {
  std::string out(s);
  std::transform(out.begin(), out.end(), out.begin(), [](unsigned char c) { return std::tolower(c); });
  return out;
}

std::string_view trim(std::string_view s) {
  while (!s.empty() && (s.front() == ' ' || s.front() == '\t')) s.remove_prefix(1);
  while (!s.empty() && (s.back() == ' ' || s.back() == '\t')) s.remove_suffix(1);
  return s;
}

}  // namespace

struct WebSocketServer::Connection {
  enum class State { Handshake, Open, Closing, Dropped };

  ConnId id = 0;
  socket_t sock = kInvalidSocket;
  State state = State::Handshake;
  /** 是否完成过握手（决定断开时是否通知 onClose） */
  bool opened = false;
  bool closeNotified = false;
  /** 数据发完后关闭发送方向，然后等对方断开（或超时）再释放 socket */
  bool closeAfterFlush = false;
  bool sendShutdown = false;
  bool awaitingPong = false;
  Clock::time_point since = Clock::now();

  std::string in;
  Outbox out;
  /** 分片消息的拼接缓冲区及其类型（0 表示当前没有未完成的消息） */
  std::string message;
  uint8_t messageOpcode = 0;
};

WebSocketServer::WebSocketServer(std::string path) : path_(std::move(path)) {}

WebSocketServer::~WebSocketServer() {
  for (auto& [id, c] : conns_) {
    if (c->state != Connection::State::Dropped) closeSocket(c->sock);
  }
  if (listener_ != kInvalidSocket) closeSocket(listener_);
}

bool WebSocketServer::listenLocal(uint16_t port, std::string& error, std::string_view page) {
  localHost_ = "127.0.0.1:" + std::to_string(port);
  localPage_ = page;
  listener_ = listenTcp(port, error, true);
  return listener_ != kInvalidSocket;
}

bool WebSocketServer::listen(uint16_t port, std::string& error, bool loopback) {
  listener_ = listenTcp(port, error, loopback);
  return listener_ != kInvalidSocket;
}

void WebSocketServer::poll(int timeoutMs) {
  std::vector<pollfd_t> fds;
  std::vector<ConnId> ids;
  fds.reserve(conns_.size() + 1);

  pollfd_t lp{};
  lp.fd = listener_;
  lp.events = POLLIN;
  fds.push_back(lp);
  for (auto& [id, c] : conns_) {
    pollfd_t p{};
    p.fd = c->sock;
    p.events = static_cast<short>(POLLIN | (c->out.empty() ? 0 : POLLOUT));
    fds.push_back(p);
    ids.push_back(id);
  }

  if (pollSockets(fds.data(), fds.size(), timeoutMs) <= 0) {
    sweepTimeouts();
    removeDropped();
    return;
  }

  batchReadyAt_ = Clock::now();
  if (fds[0].revents & POLLIN) acceptAll();

  for (size_t i = 1; i < fds.size(); i++) {
    auto it = conns_.find(ids[i - 1]);
    if (it == conns_.end()) continue;
    Connection& c = *it->second;
    short re = fds[i].revents;
    // 先读：对方正常关闭时可能同时带有最后的数据和 POLLHUP
    if (re & (POLLIN | POLLHUP)) handleReadable(c);
    if (c.state != Connection::State::Dropped && (re & (POLLERR | POLLNVAL))) drop(c);
    if (c.state != Connection::State::Dropped && (re & POLLOUT)) flush(c);
  }
  sweepTimeouts();
  removeDropped();
}

void WebSocketServer::acceptAll() {
  while (true) {
    socket_t s = accept(listener_, nullptr, nullptr);
    if (s == kInvalidSocket) return;
    if (!setNonBlocking(s)) {
      closeSocket(s);
      continue;
    }
    // 关闭 Nagle 算法，位置同步这类小包立即发出
    int on = 1;
    setsockopt(s, IPPROTO_TCP, TCP_NODELAY, reinterpret_cast<const char*>(&on), sizeof on);

    auto c = std::make_unique<Connection>();
    c->id = nextId_++;
    c->sock = s;
    conns_.emplace(c->id, std::move(c));
  }
}

void WebSocketServer::handleReadable(Connection& c) {
  char buf[16 * 1024];
  while (true) {
    long n = recvSome(c.sock, buf, sizeof buf);
    if (n > 0) {
      c.in.append(buf, static_cast<size_t>(n));
      if (c.in.size() > kMaxInBuffer) {
        drop(c);
        return;
      }
      continue;
    }
    if (n < 0 && lastErrorWouldBlock()) break;
    drop(c);  // n == 0：对方关闭；其他错误同样断开
    return;
  }

  if (c.state == Connection::State::Handshake) handleHandshake(c);
  if (c.state == Connection::State::Open) handleFrames(c);
  if (c.state == Connection::State::Closing) c.in.clear();  // 关闭中不再处理新数据
}

void WebSocketServer::handleHandshake(Connection& c) {
  size_t end = c.in.find("\r\n\r\n");
  auto respond = [&](std::string_view status, std::string_view body, bool html = false) {
    auto& out = c.out.begin();
    out += "HTTP/1.1 ";
    out += status;
    if (html) {
      out += "\r\nCache-Control: no-store\r\nX-Content-Type-Options: nosniff\r\nContent-Security-Policy: "
               "default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'; "
               "style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src ws://" + localHost_;
    }
    out += html ? "\r\nContent-Type: text/html" : "\r\nContent-Type: text/plain";
    out += "; charset=utf-8\r\nContent-Length: ";
    out += std::to_string(body.size());
    out += "\r\nConnection: close\r\n\r\n";
    out += body;
    c.state = Connection::State::Closing;
    c.closeAfterFlush = true;
    c.since = Clock::now();
    flush(c);
  };

  if (end == std::string::npos) {
    if (c.in.size() > kMaxHandshake) respond("431 Request Header Fields Too Large", "请求头过长");
    return;
  }

  std::string_view request(c.in.data(), end);
  size_t lineEnd = request.find("\r\n");
  std::string_view requestLine = request.substr(0, lineEnd);
  std::string_view headers = lineEnd == std::string_view::npos ? std::string_view{} : request.substr(lineEnd + 2);

  // 请求行：GET /ws?x=y HTTP/1.1
  size_t sp1 = requestLine.find(' ');
  size_t sp2 = requestLine.find(' ', sp1 == std::string_view::npos ? sp1 : sp1 + 1);
  if (sp1 == std::string_view::npos || sp2 == std::string_view::npos) {
    respond("400 Bad Request", "请求格式错误");
    return;
  }
  std::string_view method = requestLine.substr(0, sp1);
  std::string_view target = requestLine.substr(sp1 + 1, sp2 - sp1 - 1);
  std::string_view path = target.substr(0, target.find('?'));

  std::string upgrade, key, version, host, origin;
  int hosts = 0, origins = 0;
  while (!headers.empty()) {
    size_t eol = headers.find("\r\n");
    std::string_view line = headers.substr(0, eol);
    headers = eol == std::string_view::npos ? std::string_view{} : headers.substr(eol + 2);
    size_t colon = line.find(':');
    if (colon == std::string_view::npos) continue;
    std::string name = toLower(trim(line.substr(0, colon)));
    std::string_view value = trim(line.substr(colon + 1));
    if (name == "host") { host = value; ++hosts; }
    else if (name == "origin") { origin = value; ++origins; }
    else if (name == "upgrade") upgrade = toLower(value);
    else if (name == "sec-websocket-key") key = value;
    else if (name == "sec-websocket-version") version = value;
  }

  if (!localHost_.empty()) {
    if (hosts != 1 || host != localHost_) return respond("403 Forbidden", "仅限本机");
    if (method == "GET" && path == "/" && upgrade.empty()) return respond("200 OK", localPage_, true);
    if (origins != 1 || origin != "http://" + localHost_) return respond("403 Forbidden", "来源无效");
  }
  if (method != "GET" || path != path_) {
    respond("404 Not Found", "荒野求生服务端：请通过 WebSocket 连接 " + path_);
    return;
  }
  if (upgrade.find("websocket") == std::string::npos || key.empty()) {
    respond("426 Upgrade Required", "荒野求生服务端：请通过 WebSocket 连接 " + path_);
    return;
  }
  if (version != "13") {
    respond("400 Bad Request", "不支持的 WebSocket 版本");
    return;
  }

  auto digest = util::sha1(key + kWebSocketGuid);
  auto& out = c.out.begin();
  out += "HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ";
  out += util::base64Encode(digest.data(), digest.size());
  out += "\r\n\r\n";
  c.in.erase(0, end + 4);
  c.state = Connection::State::Open;
  c.opened = true;
  c.since = Clock::now();
  flush(c);
  if (c.state == Connection::State::Open && handler_) handler_->onOpen(c.id);
}

void WebSocketServer::handleFrames(Connection& c) {
  size_t pos = 0;
  while (c.state == Connection::State::Open) {
    size_t avail = c.in.size() - pos;
    if (avail < 2) break;
    const auto* p = reinterpret_cast<const uint8_t*>(c.in.data() + pos);
    bool fin = p[0] & 0x80;
    uint8_t rsv = p[0] & 0x70;
    uint8_t opcode = p[0] & 0x0F;
    bool masked = p[1] & 0x80;
    uint64_t len = p[1] & 0x7F;
    size_t header = 2;
    if (len == 126) {
      if (avail < 4) break;
      len = (uint64_t(p[2]) << 8) | p[3];
      header = 4;
    } else if (len == 127) {
      if (avail < 10) break;
      len = 0;
      for (int i = 0; i < 8; i++) len = (len << 8) | p[2 + i];
      header = 10;
    }
    // 客户端发来的帧必须带掩码，且未协商任何扩展（RSV 位必须为 0）
    if (rsv || !masked) {
      startClose(c, 1002);
      break;
    }
    if (len > kMaxMessage) {
      startClose(c, 1009);
      break;
    }
    if (avail < header + 4 + len) break;

    const uint8_t* mask = p + header;
    std::string payload(reinterpret_cast<const char*>(p + header + 4), static_cast<size_t>(len));
    for (size_t i = 0; i < payload.size(); i++) payload[i] = static_cast<char>(payload[i] ^ mask[i % 4]);
    pos += header + 4 + static_cast<size_t>(len);

    if (opcode >= 0x8) {
      // 控制帧不能分片，负载不超过 125 字节
      if (!fin || len > 125) {
        startClose(c, 1002);
        break;
      }
      if (opcode == kClose) startClose(c, 1000);
      else if (opcode == kPing) sendFrame(c, kPong, payload);
      else if (opcode == kPong) c.awaitingPong = false;
      else startClose(c, 1002);
      continue;
    }

    if (opcode == kContinuation) {
      if (c.messageOpcode == 0) {
        startClose(c, 1002);
        break;
      }
    } else if (opcode == kText || opcode == kBinary) {
      if (c.messageOpcode != 0) {
        startClose(c, 1002);
        break;
      }
      c.messageOpcode = opcode;
      c.message.clear();
    } else {
      startClose(c, 1002);
      break;
    }

    c.message += payload;
    if (c.message.size() > kMaxMessage) {
      startClose(c, 1009);
      break;
    }
    if (fin) {
      uint8_t op = c.messageOpcode;
      std::string text = std::move(c.message);
      c.message.clear();
      c.messageOpcode = 0;
      // 只处理文本消息，二进制消息忽略
      if (op == kText && handler_) handler_->onMessage(c.id, text);
    }
  }
  if (c.state == Connection::State::Open) c.in.erase(0, pos);
}

void WebSocketServer::send(ConnId id, std::string_view text, Delivery mode) {
  auto it = conns_.find(id);
  if (it == conns_.end() || it->second->state != Connection::State::Open) return;
  sendFrame(*it->second, kText, text, mode);
}

void WebSocketServer::close(ConnId id, uint16_t code) {
  auto it = conns_.find(id);
  if (it != conns_.end()) startClose(*it->second, code);
}

void WebSocketServer::sendFrame(Connection& c, uint8_t opcode, std::string_view payload, Delivery mode) {
  if (c.state == Connection::State::Dropped) return;
  auto& out = c.out.begin(mode);
  size_t n = payload.size();
  out += static_cast<char>(0x80 | opcode);  // FIN + 操作码，服务端发出的帧不加掩码
  if (n < 126) {
    out += static_cast<char>(n);
  } else if (n <= 0xFFFF) {
    out += static_cast<char>(126);
    out += static_cast<char>((n >> 8) & 0xFF);
    out += static_cast<char>(n & 0xFF);
  } else {
    out += static_cast<char>(127);
    for (int i = 7; i >= 0; i--) out += static_cast<char>((uint64_t(n) >> (i * 8)) & 0xFF);
  }
  out += payload;
  if (c.out.pending().size() > kMaxOutBuffer) {
    drop(c);
    return;
  }
  flush(c);
}

void WebSocketServer::flush(Connection& c) {
  while (!c.out.empty()) {
    const auto pending = c.out.pending();
    long n = sendSome(c.sock, pending.data(), pending.size());
    if (n > 0) {
      c.out.consume(static_cast<size_t>(n));
      continue;
    }
    if (n < 0 && lastErrorWouldBlock()) return;  // 等 POLLOUT 后继续发送
    drop(c);
    return;
  }
  // 不直接 close：对方可能还有数据在路上，此时关闭会触发 RST，导致对方读不到最后的关闭帧/响应
  if (c.closeAfterFlush && !c.sendShutdown) {
    shutdownSend(c.sock);
    c.sendShutdown = true;
  }
}

void WebSocketServer::startClose(Connection& c, uint16_t code) {
  if (c.state != Connection::State::Open) return;
  std::string payload{static_cast<char>(code >> 8), static_cast<char>(code & 0xFF)};
  c.state = Connection::State::Closing;
  c.closeAfterFlush = true;
  c.since = Clock::now();
  auto& out = c.out.begin();
  out += static_cast<char>(0x80 | kClose);
  out += static_cast<char>(payload.size());
  out += payload;
  flush(c);
}

void WebSocketServer::drop(Connection& c) {
  if (c.state == Connection::State::Dropped) return;
  closeSocket(c.sock);
  c.state = Connection::State::Dropped;
}

void WebSocketServer::removeDropped() {
  // 连接一离开 Open 状态（开始关闭或已断开）就通知上层，不必等 socket 真正释放；
  // onClose 回调里可能向其他连接发送消息并导致新的断开，因此循环到没有新的通知为止
  while (true) {
    std::vector<ConnId> closed;
    std::vector<ConnId> dropped;
    for (auto& [id, c] : conns_) {
      if (c->opened && !c->closeNotified && c->state != Connection::State::Open) {
        c->closeNotified = true;
        closed.push_back(id);
      }
      if (c->state == Connection::State::Dropped) dropped.push_back(id);
    }
    for (ConnId id : dropped) conns_.erase(id);
    if (closed.empty()) return;
    if (handler_) {
      for (ConnId id : closed) handler_->onClose(id);
    }
  }
}

void WebSocketServer::sweepTimeouts() {
  auto now = Clock::now();
  for (auto& [id, c] : conns_) {
    if (c->state == Connection::State::Handshake && now - c->since > kHandshakeTimeout) drop(*c);
    else if (c->state == Connection::State::Closing && now - c->since > kClosingTimeout) drop(*c);
  }
}

void WebSocketServer::heartbeat() {
  for (auto& [id, c] : conns_) {
    if (c->state != Connection::State::Open) continue;
    if (c->awaitingPong) {
      drop(*c);
    } else {
      c->awaitingPong = true;
      sendFrame(*c, kPing, {});
    }
  }
  removeDropped();
}

}  // namespace net
