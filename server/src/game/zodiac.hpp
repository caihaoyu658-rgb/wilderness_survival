#pragma once

#include <array>

namespace game {

// 生肖战按子至亥排在原有的四个首领之后。数值以狼王基础属性为准，招式和追击节奏独立。
enum class Zodiac { Rat, Ox, Tiger, Rabbit, Dragon, Snake, Horse, Goat, Monkey, Rooster, Dog, Boar };

struct ZodiacSpec {
  Zodiac sign;
  const char* name;
  const char* skill;
  const char* strategy;
  const char* region;
  int variant;
  double health, speed;
};

inline constexpr std::array<ZodiacSpec, 12> zodiacTrials{{
    {Zodiac::Rat, "子鼠 · 夜行", "百穴夜行", "避开脚下与两侧的鼠穴，先清洞口涌出的幽灵。", "ruins", 1, 2.8, 1.20},
    {Zodiac::Ox, "丑牛 · 撼岳", "撼岳冲锋", "横移躲过牛角直冲，第二阶段起远离落点余震。", "forge", 2, 3.6, 1.09},
    {Zodiac::Tiger, "寅虎 · 裂风", "裂风虎爪", "站进三道爪痕之间的空隙，注意换向追击。", "bloom", 1, 3.2, 1.24},
    {Zodiac::Rabbit, "卯兔 · 追月", "追月连跃", "等落点锁定再移动，末阶段会连续三次追跳。", "astral", 2, 2.9, 1.26},
    {Zodiac::Dragon, "辰龙 · 天雷", "九霄落雷", "分散躲开各自的雷圈，第二阶段起斜移避开十字雷。", "astral", 3, 3.9, 1.12},
    {Zodiac::Snake, "巳蛇 · 蚀骨", "蚀骨蛇阵", "横穿蛇形毒阵，毒圈扩成环时跑出外沿。", "reef", 2, 3.3, 1.17},
    {Zodiac::Horse, "午马 · 奔焰", "烈焰奔袭", "站在火道之间，末阶段会横纵交替奔袭。", "forge", 3, 3.4, 1.30},
    {Zodiac::Goat, "未羊 · 灵祷", "灵祷回响", "留在环心或跑出外圈。尽快清掉幽灵，阻止下次献祭回血。", "bloom", 3, 3.5, 1.08},
    {Zodiac::Monkey, "申猴 · 千影", "千影分身", "躲开交汇的棍影，优先击破包围你的幽灵分身。", "bloom", 4, 3.2, 1.23},
    {Zodiac::Rooster, "酉鸡 · 破晓", "破晓金翎", "远离首领，在羽刃间穿行，注意第二轮错位齐射。", "ruins", 3, 3.5, 1.16},
    {Zodiac::Dog, "戌狗 · 冥猎", "冥犬追魂", "被锁定后持续走位，引开追魂幽灵，别把猎圈带给队友。", "reef", 4, 3.7, 1.27},
    {Zodiac::Boar, "亥猪 · 崩山", "崩山重踏", "先离开地裂中心，再冲回内圈躲避连续扩散的震波。", "forge", 4, 4.3, 1.12},
}};

}  // namespace game
