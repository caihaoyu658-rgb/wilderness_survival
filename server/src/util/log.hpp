#pragma once

#include <chrono>
#include <cstdio>
#include <ctime>
#include <string_view>

namespace util {

/** 输出一行带时间的日志，并立即刷新（输出被重定向到管道时也能实时看到） */
inline void log(std::string_view text) {
  std::time_t now = std::chrono::system_clock::to_time_t(std::chrono::system_clock::now());
  std::tm tm{};
#ifdef _WIN32
  localtime_s(&tm, &now);
#else
  localtime_r(&now, &tm);
#endif
  std::printf("[%02d:%02d:%02d] %.*s\n", tm.tm_hour, tm.tm_min, tm.tm_sec, static_cast<int>(text.size()), text.data());
  std::fflush(stdout);
}

}  // namespace util
