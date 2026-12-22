#include "platform.hpp"

#include <cerrno>
#include <cstring>

namespace net {

#ifdef _WIN32

bool initSockets() {
  WSADATA data;
  return WSAStartup(MAKEWORD(2, 2), &data) == 0;
}

void closeSocket(socket_t s) {
  closesocket(s);
}

void shutdownSend(socket_t s) {
  shutdown(s, SD_SEND);
}

bool setNonBlocking(socket_t s) {
  u_long mode = 1;
  return ioctlsocket(s, FIONBIO, &mode) == 0;
}

bool lastErrorWouldBlock() {
  return WSAGetLastError() == WSAEWOULDBLOCK;
}

int pollSockets(pollfd_t* fds, size_t count, int timeoutMs) {
  return WSAPoll(fds, static_cast<ULONG>(count), timeoutMs);
}

long recvSome(socket_t s, char* buf, size_t size) {
  return recv(s, buf, static_cast<int>(size), 0);
}

long sendSome(socket_t s, const char* buf, size_t size) {
  return send(s, buf, static_cast<int>(size), 0);
}

static std::string lastErrorText() {
  return "错误码 " + std::to_string(WSAGetLastError());
}

#else

bool initSockets() {
  return true;
}

void closeSocket(socket_t s) {
  close(s);
}

void shutdownSend(socket_t s) {
  shutdown(s, SHUT_WR);
}

bool setNonBlocking(socket_t s) {
  int flags = fcntl(s, F_GETFL, 0);
  return flags >= 0 && fcntl(s, F_SETFL, flags | O_NONBLOCK) == 0;
}

bool lastErrorWouldBlock() {
  return errno == EAGAIN || errno == EWOULDBLOCK;
}

int pollSockets(pollfd_t* fds, size_t count, int timeoutMs) {
  return poll(fds, count, timeoutMs);
}

long recvSome(socket_t s, char* buf, size_t size) {
  return recv(s, buf, size, 0);
}

long sendSome(socket_t s, const char* buf, size_t size) {
  // MSG_NOSIGNAL：对方已断开时返回错误而不是触发 SIGPIPE 结束进程
  return send(s, buf, size, MSG_NOSIGNAL);
}

static std::string lastErrorText() {
  return std::strerror(errno);
}

#endif

socket_t listenTcp(uint16_t port, std::string& error, bool local) {
  // 先尝试 IPv6 双栈，这样 localhost 无论解析成 ::1 还是 127.0.0.1 都能连上
  socket_t s = local ? kInvalidSocket : socket(AF_INET6, SOCK_STREAM, IPPROTO_TCP);
  bool ipv6 = s != kInvalidSocket;
  if (ipv6) {
    int off = 0;
    setsockopt(s, IPPROTO_IPV6, IPV6_V6ONLY, reinterpret_cast<const char*>(&off), sizeof off);
  } else {
    s = socket(AF_INET, SOCK_STREAM, IPPROTO_TCP);
    if (s == kInvalidSocket) {
      error = "创建 socket 失败：" + lastErrorText();
      return kInvalidSocket;
    }
  }

#ifndef _WIN32
  // Windows 上 SO_REUSEADDR 允许端口被抢占，因此只在 POSIX 上开启（便于重启后立即复用端口）
  int on = 1;
  setsockopt(s, SOL_SOCKET, SO_REUSEADDR, &on, sizeof on);
#endif

  int rc;
  if (ipv6) {
    sockaddr_in6 addr{};
    addr.sin6_family = AF_INET6;
    addr.sin6_addr = in6addr_any;
    addr.sin6_port = htons(port);
    rc = bind(s, reinterpret_cast<sockaddr*>(&addr), sizeof addr);
  } else {
    sockaddr_in addr{};
    addr.sin_family = AF_INET;
    addr.sin_addr.s_addr = htonl(local ? INADDR_LOOPBACK : INADDR_ANY);
    addr.sin_port = htons(port);
    rc = bind(s, reinterpret_cast<sockaddr*>(&addr), sizeof addr);
  }
  if (rc != 0) {
    error = "端口 " + std::to_string(port) + " 绑定失败（可能已被占用）：" + lastErrorText();
    closeSocket(s);
    return kInvalidSocket;
  }
  if (listen(s, SOMAXCONN) != 0 || !setNonBlocking(s)) {
    error = "监听失败：" + lastErrorText();
    closeSocket(s);
    return kInvalidSocket;
  }
  return s;
}

}  // namespace net
