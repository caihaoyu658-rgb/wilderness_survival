#pragma once

// 屏蔽 Windows（Winsock）与 POSIX socket 接口的差异

#ifdef _WIN32
#ifndef WIN32_LEAN_AND_MEAN
#define WIN32_LEAN_AND_MEAN
#endif
#ifndef NOMINMAX
#define NOMINMAX
#endif
#include <winsock2.h>
#include <ws2tcpip.h>
#else
#include <arpa/inet.h>
#include <fcntl.h>
#include <netinet/in.h>
#include <netinet/tcp.h>
#include <poll.h>
#include <sys/socket.h>
#include <unistd.h>
#endif

#include <cstddef>
#include <cstdint>
#include <string>

namespace net {

#ifdef _WIN32
using socket_t = SOCKET;
using pollfd_t = WSAPOLLFD;
inline constexpr socket_t kInvalidSocket = INVALID_SOCKET;
#else
using socket_t = int;
using pollfd_t = pollfd;
inline constexpr socket_t kInvalidSocket = -1;
#endif

/** 初始化 socket 库（Windows 需要 WSAStartup） */
bool initSockets();
void closeSocket(socket_t s);
/** 关闭发送方向（发 FIN），接收方向保持打开，用于优雅关闭 */
void shutdownSend(socket_t s);
bool setNonBlocking(socket_t s);
/** 上一次 socket 调用是否因为非阻塞而暂时无法完成 */
bool lastErrorWouldBlock();
int pollSockets(pollfd_t* fds, size_t count, int timeoutMs);

/** 返回读取的字节数；0 表示对方关闭；-1 表示出错或暂无数据（用 lastErrorWouldBlock 区分） */
long recvSome(socket_t s, char* buf, size_t size);
long sendSome(socket_t s, const char* buf, size_t size);

/** 在所有网卡上监听 TCP 端口（优先 IPv6 双栈，同时接受 IPv4），失败时返回 kInvalidSocket 并写入原因 */
socket_t listenTcp(uint16_t port, std::string& error, bool local = false);

}  // namespace net
