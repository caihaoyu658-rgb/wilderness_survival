#pragma once

#include <array>
#include <cstdint>
#include <string>
#include <string_view>

namespace util {

/** SHA-1 摘要，仅用于 WebSocket 握手（RFC 6455 规定），不用于安全场景 */
std::array<uint8_t, 20> sha1(std::string_view data);

std::string base64Encode(const uint8_t* data, size_t size);

/** SHA-256 摘要，用于保存账号密码（加盐后反复计算多次，见 accounts.cpp） */
std::array<uint8_t, 32> sha256(std::string_view data);

/** 字节转成小写十六进制字符串 */
std::string toHex(const uint8_t* data, size_t size);

/** bytes 个字节的随机数，转成十六进制（用于盐和登录令牌） */
std::string randomHex(size_t bytes);

}  // namespace util
