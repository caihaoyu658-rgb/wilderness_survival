#include "levels.hpp"

#include "config.hpp"
#include "zodiac.hpp"

namespace game {

const char* featureName(LevelFeature feature) {
  switch (feature) {
    case LevelFeature::Fog:
      return "fog";
    case LevelFeature::Meteors:
      return "meteors";
    case LevelFeature::Defend:
      return "defend";
    case LevelFeature::Shrink:
      return "shrink";
    case LevelFeature::Survive:
      return "survive";
    case LevelFeature::Treasure:
      return "treasure";
    case LevelFeature::Elite:
      return "elite";
    case LevelFeature::Barrels:
      return "barrels";
    case LevelFeature::Beacons:
      return "beacons";
    case LevelFeature::Pearls: return "pearls";
    case LevelFeature::Tide: return "tide";
    case LevelFeature::Escort: return "escort";
    case LevelFeature::Whirlpool: return "whirlpool";
    case LevelFeature::Tiles: return "tiles";
    case LevelFeature::Mirror: return "mirror";
    case LevelFeature::Shade: return "shade";
    case LevelFeature::Bounty: return "bounty";
    case LevelFeature::Buds: return "buds";
    case LevelFeature::Chain: return "chain";
    case LevelFeature::Turrets: return "turrets";
    case LevelFeature::Beam: return "beam";
    case LevelFeature::Dragon: return "dragon";
    case LevelFeature::Zodiac: return "zodiac";
    case LevelFeature::Finale: return "finale";
    case LevelFeature::None:
      break;
  }
  return nullptr;
}

bool hasBoss(const LevelDef& level) {
  for (const auto& wave : level.waves) {
    for (const WaveSpawn& spawn : wave) {
      if (monsterConfig(spawn.type).boss) return true;
    }
  }
  return false;
}

static std::vector<LevelDef> makeBossLevels() {
  using M = MonsterType;
  using F = LevelFeature;
  std::vector<LevelDef> levels = {
      {
          "怒潮猎场", "穿青色浪口，躲开交叉狼影。引狼群入海眼，最后连躲两扑，击杀金冠狼回血并震伤狼王。",
          {45, 39, 32, "campaign-reef-1", "reef"},
          {{{M::WolfKing, 1}}}, F::Tide, 0, Twist::None, {F::Whirlpool, F::Bounty, 2.2},
      },
      {
          "蚀日镜宫", "入镜反弹双层弹幕。蚀印先出圈再回到圆心，烈日时守绿洲反击。最后镜阵每五秒换位。",
          {45, 45, 32, "campaign-ruins-4", "ruins"},
          {{{M::Lich, 1}}}, F::Mirror, 0, Twist::Eclipse, {F::Shade, F::Mirror, 2.8},
      },
      {
          "星陨熔炉", "驻守炮台，脚下出现星链时跑出自己的圈。引陨石和地刺砸向首领，最后躲旋转光束与环震。",
          {43, 43, 32, "campaign-forge-3", "forge"},
          {{{M::Astrarch, 1}}}, F::Turrets, 0, Twist::ClosingRing, {F::Tiles, F::Beam, 2.2},
      },
      {
          "烬翼龙巢", "绕背躲龙息，火种锁定后离开红圈。贴身避扫尾，引龙撞蓝晶，焚天时进入冰阵反击。",
          {35, 35, 32, "dragon-caldera", "volcano"},
          {{{M::Dragon, 1}}}, F::Dragon, 0, Twist::None, {F::Dragon, F::Dragon, 1.0},
      },
  };
  for (const auto& z : zodiacTrials) {
    const auto seed = std::string("campaign-") + z.region + "-" + std::to_string(z.variant);
    levels.push_back({z.name, z.strategy, {37, 37, 32, seed, z.region}, {{{M::WolfKing, 1}}},
                      F::Zodiac, 0, Twist::None, {F::Zodiac, F::Zodiac, z.health, &z}});
  }
  return levels;
}

const std::vector<LevelDef>& bossLevels() {
  static const auto levels = makeBossLevels();
  return levels;
}

const std::vector<LevelDef>& campaignLevels() {
  using M = MonsterType;
  using F = LevelFeature;
  static const std::vector<LevelDef> levels = {
      {
          "花溪栈桥",
          "守住桥头，隔着溪流攻击，别被绕路的狼群包围",
          {36, 36, 32, "campaign-brook"},
          {
              {{M::Slime, 4}},
              {{M::Slime, 4}, {M::Wolf, 2}},
              {{M::Wolf, 4}, {M::Slime, 3}},
          },
      },
      {
          "琥珀峡谷",
          "角兽亮出橙色冲锋路线时横移，趁它停步时反击。留意远处的弓手。",
          {38, 38, 32, "campaign-canyon"},
          {
              {{M::Charger, 1}, {M::Wolf, 2}},
              {{M::Archer, 2}, {M::Slime, 3}},
              {{M::Charger, 1}, {M::Wolf, 3}, {M::Archer, 2}},
          },
      },
      {
          "巨石王座",
          "石巨人守在这里：靠近会被重击，还会放出一圈石弹",
          {40, 40, 32, "campaign-throne"},
          {
              {{M::Archer, 3}, {M::Wolf, 4}},
              {{M::Golem, 1}, {M::Slime, 4}},
          },
      },
      {
          "暮光灯谷",
          "沿两翼绕到花灵背后。它会给同伴回血，打倒它必掉爱心。",
          {34, 30, 32, "campaign-lantern"},
          {
              {{M::Bloom, 1}, {M::Slime, 4}, {M::Bat, 2}},
              {{M::Bloom, 1}, {M::Charger, 1}, {M::Bat, 4}, {M::Archer, 2}},
          },
      },
      {
          "毒菇沼泽",
          "裂晶魔死后分出史莱姆。留好范围技能，躲开爆炸蘑菇的红圈。",
          {44, 44, 32, "campaign-swamp"},
          {
              {{M::Splitter, 1}, {M::Bomber, 3}},
              {{M::Bomber, 4}, {M::Archer, 3}},
              {{M::Splitter, 2}, {M::Bomber, 2}, {M::Wolf, 3}},
          },
      },
      {
          "狼王巢穴",
          "狼王会不断唤来狼群，血量过半还会狂暴。先清狼群，还是直取狼王？",
          {40, 40, 32, "campaign-den"},
          {
              {{M::Wolf, 6}, {M::Archer, 2}},
              {{M::WolfKing, 1}, {M::Wolf, 3}},
          },
      },
      {
          "三灯荒原",
          "沿青色箭头进入灯圈，蓄满即可点灯并震伤全场。可分头行动，点亮三灯直接过关。",
          {38, 34, 32, "campaign-beacons"},
          {
              {{M::Wolf, 3}, {M::Charger, 1}, {M::Archer, 2}},
          },
          LevelFeature::Beacons,
      },
      {
          "巫妖祭坛",
          "石巨人镇守祭坛，巫妖在它身后召唤蝙蝠、降下暗影弹幕",
          {44, 44, 32, "campaign-altar"},
          {
              {{M::Archer, 4}, {M::Bomber, 4}},
              {{M::Golem, 1}, {M::Bat, 4}},
              {{M::Lich, 1}, {M::Bat, 4}, {M::Archer, 2}},
          },
      },
      {
          "幽影密林",
          "浓雾里只看得见队友身边一小圈。幽灵能穿过树木和湖面，随时可能从黑暗里冒出来，别走散了",
          {42, 42, 32, "campaign-mist"},
          {
              {{M::Ghost, 4}, {M::Slime, 4}},
              {{M::Ghost, 5}, {M::Bat, 4}},
              {{M::Ghost, 6}, {M::Archer, 3}, {M::Wolf, 3}},
          },
          LevelFeature::Fog,
      },
      {
          "熔岩火山",
          "哨塔交替发射十字和斜向弹幕。穿过金线间的空隙，把陨石引到怪物脚下。",
          {44, 44, 32, "campaign-volcano", "volcano"},
          {
              {{M::Prism, 1}, {M::Wolf, 3}, {M::Bomber, 2}},
              {{M::Splitter, 2}, {M::Prism, 1}, {M::Bomber, 2}},
              {{M::Golem, 1}, {M::Wolf, 4}},
          },
          LevelFeature::Meteors,
      },
      {
          "冰封圣殿",
          "守住地图中央的水晶！怪物会直奔水晶而去，水晶被打碎就算失败。每波之间水晶会回复一些",
          {40, 40, 32, "campaign-frost", "frost"},
          {
              {{M::Wolf, 5}, {M::Slime, 4}},
              {{M::Bomber, 3}, {M::Archer, 3}, {M::Bat, 4}},
              {{M::Ghost, 3}, {M::Charger, 2}, {M::Archer, 2}},
              {{M::WolfKing, 1}, {M::Bomber, 3}, {M::Bat, 3}},
          },
          LevelFeature::Defend,
      },
      {
          "毒雾峡谷",
          "毒雾从四周包围过来，每一波安全区都会缩小一圈：待在圈外会不停掉血，边打边往中间靠",
          {44, 44, 32, "campaign-toxic", "toxic"},
          {
              {{M::Wolf, 5}, {M::Archer, 3}},
              {{M::Bomber, 3}, {M::Prism, 2}, {M::Bat, 3}},
              {{M::Archer, 4}, {M::Wolf, 5}, {M::Ghost, 3}},
          },
          LevelFeature::Shrink,
      },
      {
          "血月竞速",
          "全队击杀都能缩短倒计时。利用十字路口聚怪，争取提前迎来黎明。",
          {40, 40, 32, "campaign-bloodmoon", "blood"},
          {
              // 坚守关卡只有一项：随机刷怪时各种怪物的权重
              {{M::Wolf, 3}, {M::Bat, 3}, {M::Charger, 1}, {M::Archer, 1}, {M::Bomber, 1}, {M::Splitter, 1}},
          },
          LevelFeature::Survive,
          90000, Twist::BloodMoon,
      },
      {
          "黄金矿洞",
          "矿洞里不断冒出金币，捡到的金币直接存进你的账号！不过守矿的怪物也不少，最后还有石巨人",
          {46, 46, 32, "campaign-goldmine", "desert"},
          {
              {{M::Splitter, 2}, {M::Wolf, 3}},
              {{M::Archer, 4}, {M::Bat, 5}},
              {{M::Golem, 1}, {M::Wolf, 4}},
          },
          LevelFeature::Treasure,
      },
      {
          "精英试炼",
          "这里的怪物全是精英：生命值翻倍、跑得更快，但击败一只的金币也翻倍。狼王在最后等着你",
          {40, 40, 32, "campaign-trial"},
          {
              {{M::Wolf, 3}, {M::Archer, 2}},
              {{M::Bloom, 1}, {M::Charger, 1}, {M::Bomber, 2}, {M::Ghost, 2}},
              {{M::WolfKing, 1}, {M::Archer, 2}},
          },
          LevelFeature::Elite,
      },
      {
          "炸药工坊",
          "工坊里到处是炸药桶，打中就会连环爆炸！你们引爆的只炸怪物，被怪物打爆的会炸到你们。巫妖就在最深处",
          {44, 44, 32, "campaign-workshop", "volcano"},
          {
              {{M::Prism, 2}, {M::Bomber, 3}, {M::Wolf, 3}},
              {{M::Golem, 1}, {M::Bat, 4}},
              {{M::Lich, 1}, {M::Wolf, 4}, {M::Archer, 3}},
          },
          LevelFeature::Barrels,
      },
      {
          "极夜追猎",
          "雪原的雾里潜伏着幽灵。听到狼嚎时，先清掉身边的弓手，再迎战狼王。",
          {38, 38, 32, "campaign-hunt", "frost"},
          {
              {{M::Ghost, 4}, {M::Bat, 6}},
              {{M::Archer, 4}, {M::Wolf, 5}, {M::Ghost, 3}},
              {{M::WolfKing, 1}, {M::Archer, 3}, {M::Ghost, 3}},
          },
          LevelFeature::Fog,
      },
      {
          "双王熔炉",
          "利用陨石清理追兵，最后一波同时迎战石巨人和巫妖。引开石巨人，抢先压制召唤。",
          {42, 42, 32, "campaign-forge", "volcano"},
          {
              {{M::Bomber, 5}, {M::Wolf, 5}},
              {{M::Archer, 4}, {M::Ghost, 3}, {M::Bat, 6}},
              {{M::Golem, 1}, {M::Lich, 1}},
          },
          LevelFeature::Meteors,
      },
      {
          "流金渡口",
          "捡起金币引发金光冲击，伤害周围怪物。把追兵引到桥面，再争夺金币。",
          {31, 23, 32, "arena-tides", "desert"},
          {
              {{M::Charger, 2}, {M::Wolf, 3}, {M::Archer, 3}},
              {{M::Bomber, 5}, {M::Ghost, 4}, {M::Bat, 5}},
              {{M::WolfKing, 1}, {M::Wolf, 4}, {M::Archer, 3}},
          },
          LevelFeature::Treasure, 0, Twist::CoinBurst,
      },
      {
          "星坠要塞",
          "水晶遭到围攻。把落星引向怪群，再冲回水晶身边拦截突袭。",
          {36, 36, 32, "campaign-brook", "frost"},
          {
              {{M::Wolf, 5}, {M::Bat, 6}},
              {{M::Archer, 3}, {M::Bloom, 1}, {M::Bomber, 3}, {M::Splitter, 1}},
              {{M::Golem, 1}, {M::Ghost, 4}, {M::Wolf, 4}},
          },
          LevelFeature::Defend, 0, Twist::Starfall,
      },
      {
          "暮色孤岛",
          "毒雾在一分钟内逼近中心。坚持 75 秒，最后 15 秒守住星盘。",
          {31, 23, 32, "arena-grove", "blood"},
          {{{M::Ghost, 2}, {M::Wolf, 3}, {M::Bat, 3}, {M::Archer, 2}, {M::Bomber, 2}}},
          LevelFeature::Survive, 75000, Twist::ClosingRing,
      },
      {
          "日蚀王座",
          "穿过陨石雨，挑战星蚀领主 Faust。半血后领主改用三向散射，绕到侧面躲避。",
          {38, 38, 32, "campaign-eclipse", "volcano"},
          {
              {{M::Bat, 5}, {M::Ghost, 3}, {M::Prism, 2}, {M::Charger, 1}},
              {{M::Golem, 1}, {M::WolfKing, 1}},
              {{M::Lich, 1}, {M::Ghost, 4}},
          },
          LevelFeature::Meteors, 0, Twist::Eclipse,
      },
      // 珊瑚潮汐
      {
          "拾贝浅湾", "沿指引拾取三颗珍珠，逐颗带回中央贝台。每人能带一颗，倒下时珍珠回到原位。",
          {37, 35, 32, "campaign-reef-1", "reef"},
          {{{M::Moth, 2}, {M::Wolf, 3}, {M::Bat, 4}}}, F::Pearls,
      },
      {
          "逆浪长堤", "巨浪从两侧交替扫过，沿青色缺口穿浪。夜纱蛾锁定你时横移避开扇射。",
          {41, 35, 32, "campaign-reef-2", "reef"},
          {{{M::Moth, 3}, {M::Bat, 4}}, {{M::Charger, 2}, {M::Archer, 3}, {M::Ghost, 3}},
           {{M::Golem, 1}, {M::Moth, 2}}}, F::Tide,
      },
      {
          "引灯海峡", "靠近西岸的航灯，伴它向东渡海。离开光圈航灯就会停下，中途小心伏兵。",
          {43, 37, 32, "campaign-reef-3", "reef"},
          {{{M::Bell, 1}, {M::Bat, 4}, {M::Archer, 3}}}, F::Escort,
      },
      {
          "双眼漩涡", "把追兵引进涡流。两处海眼吸住小怪，脉冲只伤怪物，首领也会受伤。",
          {41, 39, 32, "campaign-reef-4", "reef"},
          {{{M::Splitter, 3}, {M::Wolf, 6}}, {{M::Bell, 2}, {M::Charger, 2}, {M::Ghost, 5}},
           {{M::WolfKing, 1}, {M::Moth, 3}, {M::Wolf, 3}}}, F::Whirlpool,
      },
      // 金砂遗都
      {
          "方碑棋局", "方砖交替升起地刺。橙格变红前跨到邻格，把追兵留在陷阱里。",
          {37, 37, 32, "campaign-ruins-1", "ruins"},
          {{{M::Charger, 3}, {M::Archer, 3}}, {{M::Prism, 2}, {M::Ghost, 4}, {M::Bell, 1}},
           {{M::Golem, 1}, {M::Bomber, 4}}}, F::Tiles,
      },
      {
          "镜砂回廊", "站在镜阵中，把进入镜阵的敌弹反射回去。建议先对付贴身的鸣钟甲。",
          {43, 35, 32, "campaign-ruins-2", "ruins"},
          {{{M::Moth, 3}, {M::Archer, 5}}, {{M::Bell, 2}, {M::Prism, 3}, {M::Bat, 3}},
           {{M::Lich, 1}, {M::Archer, 4}}}, F::Mirror,
      },
      {
          "灼日绿洲", "跟随箭头寻找绿洲，每次烈日爆发时圈外受伤。庇护地会在爆发后转移。",
          {41, 41, 32, "campaign-ruins-3", "ruins"},
          {{{M::Wolf, 6}, {M::Bloom, 2}}, {{M::Charger, 2}, {M::Bell, 2}, {M::Bat, 4}},
           {{M::Moth, 2}, {M::Splitter, 3}, {M::Ghost, 5}}}, F::Shade,
      },
      {
          "金冠悬赏", "追击头顶金冠的怪物。击败它会震伤周围敌人并为全队回血，金冠随后转移。",
          {45, 39, 32, "campaign-ruins-4", "ruins"},
          {{{M::Bloom, 2}, {M::Bell, 2}, {M::Wolf, 5}}, {{M::Golem, 1}, {M::Archer, 4}, {M::Moth, 2}},
           {{M::WolfKing, 1}, {M::Lich, 1}, {M::Bat, 4}}}, F::Bounty,
      },
      // 萤梦花庭
      {
          "荧蕊温室", "击败怪物会留下花蕾，及时踩下可回血。没采摘的花蕾会爆开，注意别被包围。",
          {37, 37, 32, "campaign-bloom-1", "bloom"},
          {{{M::Bloom, 2}, {M::Wolf, 6}}, {{M::Splitter, 3}, {M::Moth, 3}, {M::Charger, 2}},
           {{M::Bell, 2}, {M::Prism, 2}, {M::Ghost, 5}}}, F::Buds,
      },
      {
          "萤火连舞", "全队在五秒内连续击败四只怪物，释放全场雷击。先把怪聚到一起再出手。",
          {39, 35, 32, "campaign-bloom-2", "bloom"},
          {{{M::Bat, 9}, {M::Splitter, 3}}, {{M::Moth, 4}, {M::Ghost, 4}, {M::Wolf, 5}},
           {{M::Golem, 1}, {M::Bell, 2}, {M::Bat, 8}}}, F::Chain,
      },
      {
          "花舟夜渡", "陪伴花舟从南向北穿过花庭，在光圈里才能前进。把陨石引到追兵身上。",
          {39, 43, 32, "campaign-bloom-3", "bloom"},
          {{{M::Charger, 2}, {M::Moth, 3}, {M::Ghost, 4}}}, F::Escort, 0, Twist::Starfall,
      },
      {
          "荆棘王庭", "花蕾盛开前踩碎它们。巫妖召唤的蝙蝠也会落蕾，留一条退路。",
          {43, 39, 32, "campaign-bloom-4", "bloom"},
          {{{M::Bloom, 2}, {M::Prism, 3}, {M::Splitter, 2}}, {{M::WolfKing, 1}, {M::Charger, 2}},
           {{M::Lich, 1}, {M::Bell, 2}, {M::Moth, 2}}}, F::Buds,
      },
      // 雷鸣天工
      {
          "雷铸工坊", "站在炮台旁为它供能，自动射击最近的怪物。多人可分头操作两座炮台。",
          {43, 35, 32, "campaign-forge-1", "forge"},
          {{{M::Charger, 3}, {M::Wolf, 6}}, {{M::Moth, 3}, {M::Bell, 2}, {M::Bat, 6}},
           {{M::Golem, 1}, {M::WolfKing, 1}, {M::Archer, 3}}}, F::Turrets,
      },
      {
          "赤轴回廊", "光束实线通电后会持续旋转。跟随光束绕行，或在炉心青圈内避开电流。",
          {39, 39, 32, "campaign-forge-2", "forge"},
          {{{M::Bell, 1}, {M::Archer, 5}, {M::Ghost, 3}}, {{M::Charger, 3}, {M::Moth, 3}, {M::Bomber, 4}},
           {{M::Lich, 1}, {M::Prism, 2}}}, F::Beam,
      },
      {
          "百炼熔台", "陨石与地刺同时落下。用地刺清掉裂晶魔的分身，再引双王踏入落点。",
          {41, 41, 32, "campaign-forge-3", "forge"},
          {{{M::Splitter, 4}, {M::Charger, 2}, {M::Wolf, 3}}, {{M::Bell, 2}, {M::Bloom, 2}, {M::Moth, 4}},
           {{M::Golem, 1}, {M::WolfKing, 1}, {M::Ghost, 3}}}, F::Tiles, 0, Twist::Starfall,
      },
      // 群星穹顶
      {
          "星港回潮", "穿过星潮的青色缺口，同时避开陨石。最后一波小心鸣钟甲的环震。",
          {45, 37, 32, "campaign-astral-1", "astral"},
          {{{M::Prism, 3}, {M::Moth, 3}}, {{M::WolfKing, 1}, {M::Archer, 4}},
           {{M::Lich, 1}, {M::Bell, 2}, {M::Bat, 4}}}, F::Tide, 0, Twist::Starfall,
      },
      {
          "万象镜宫", "引导星蚀领主的散射穿过镜阵。站进阵内反射弹幕，留意穿墙的幽灵。",
          {43, 41, 32, "campaign-astral-2", "astral"},
          {{{M::Moth, 5}, {M::Ghost, 5}}, {{M::Golem, 1}, {M::Prism, 3}, {M::Bell, 1}},
           {{M::Lich, 1}, {M::Moth, 3}, {M::Archer, 3}}}, F::Mirror, 0, Twist::Eclipse,
      },
      {
          "天穹终章", "先猎取金冠，再借镜阵反弹双王弹幕。迎战天穹之主时，交替躲开旋转光束与环震。",
          {45, 43, 32, "campaign-astral-3", "astral"},
          {{{M::Bell, 2}, {M::Charger, 3}, {M::Bloom, 2}, {M::Ghost, 4}},
           {{M::Lich, 1}, {M::Golem, 1}, {M::Moth, 3}}, {{M::Astrarch, 1}}}, F::Finale,
      },
  };
  return levels;
}

}  // namespace game
