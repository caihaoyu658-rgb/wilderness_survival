#pragma once

#include <string>
#include <vector>

#include "map.hpp"
#include "rules.hpp"

namespace game {

struct ZodiacSpec;

/** 一波怪物中的一种 */
struct WaveSpawn {
  MonsterType type;
  /** 单人时的数量；多人时普通怪按人数增加，首领始终只有一只（改为增加生命值） */
  int count;
};

/**
 * 关卡特色玩法：
 * - Fog 迷雾：客户端只画出队友身边的一小圈，其他地方一片漆黑（服务端没有区别）；
 * - Meteors 陨石雨：战斗中不断有陨石砸向玩家附近，落地前有预警，玩家和怪物都会被砸到；
 * - Defend 守护水晶：地图中心有一座水晶，怪物会冲过去攻击它，水晶被打碎就算失败；
 * - Shrink 毒圈：安全区每波缩小一圈，待在圈外会持续掉血；
 * - Survive 坚守：不分波次，怪物源源不断地出现，坚持到倒计时结束就过关；
 * - Treasure 寻宝：地图上不断冒出金币，捡到的金币直接加到账号上；
 * - Elite 精英：所有普通怪都是精英（生命值翻倍、更快、金币翻倍）；
 * - Barrels 炸药桶：地图上摆着炸药桶，打中就爆炸并引爆附近的桶，玩家引爆的只炸怪物。
 */
enum class LevelFeature {
  None, Fog, Meteors, Defend, Shrink, Survive, Treasure, Elite, Barrels, Beacons,
  Pearls, Tide, Escort, Whirlpool, Tiles, Mirror, Shade, Bounty, Buds, Chain, Turrets, Beam, Finale, Dragon, Zodiac
};

/** 协议中的名字（"fog" / "meteors" / "defend"），None 返回空指针 */
const char* featureName(LevelFeature feature);

enum class Twist { None, CoinBurst, Starfall, ClosingRing, Eclipse, BloodMoon };

struct LevelDef {
  std::string name;
  std::string desc;
  /**
   * 每关用不同的地图种子和尺寸。种子只能用 ASCII 字符：
   * 客户端（TS）按 UTF-16 编码单元、服务端按字节计算种子哈希，只有 ASCII 时两者相同，地图才会一致。
   */
  WorldConfig world;
  /** 依次出现的各波怪物 */
  std::vector<std::vector<WaveSpawn>> waves;
  LevelFeature feature = LevelFeature::None;
  /** 坚守关卡要坚持多久（毫秒）；这时 waves 只有一项，是随机刷怪的种类和权重 */
  int surviveMs = 0;
  Twist twist = Twist::None;
  /** 独立首领战用同一波敌人打完三阶段。初始机关取 feature，转阶段保留首领和随从。 */
  struct Challenge {
    LevelFeature middle, finale;
    double hpScale;
    const ZodiacSpec* zodiac = nullptr;
  } challenge{};
};

/** 这一关有没有首领 */
bool hasBoss(const LevelDef& level);

/** 闯关模式的全部关卡，按顺序挑战 */
const std::vector<LevelDef>& campaignLevels();

/** 独立选择，胜利即结算。与 40 关远征的关号、装备强化和通关奖励隔离。 */
const std::vector<LevelDef>& bossLevels();

}  // namespace game
