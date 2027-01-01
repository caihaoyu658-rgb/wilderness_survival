import type { Role } from '../../../../shared/protocol'
import type { GuardForm, GuardState, SiegeUnit } from '../../../../shared/siege'

type Art={title:string;detail:string;range:number}
export const arts:Record<Role,Art>={
  tank:{title:'铁壁',range:160,detail:'周围 26 伤，自己减伤 40% 持续 4 秒'},
  shooter:{title:'三连星',range:300,detail:'同时命中最近 3 个敌人，各 32 伤'},
  assassin:{title:'裁决',range:210,detail:'斩击血量比例最低的怪物，75 伤，血量不高于 35% 时 120 伤'},
  mage:{title:'霜环',range:210,detail:'范围 38 伤，冻结 0.9 秒'},
  sniper:{title:'猎王',range:460,detail:'对生命上限最高的目标造成 108 伤'},
  berserker:{title:'浴血',range:160,detail:'范围 48 伤，每命中一个目标回血 8，最多回 32'},
  paladin:{title:'圣佑',range:210,detail:'治疗友军和塔 24，减伤 40% 持续 3 秒'},
  lancer:{title:'贯阵',range:280,detail:'刺向最近敌人，直线穿透 66 伤'},
  gunner:{title:'榴弹',range:300,detail:'轰击最近目标及周围 110 范围内的可见敌人，50 伤'},
  druid:{title:'回春',range:210,detail:'治疗友军和塔 38，倒地队友复活倒计时减少 2 秒'},
  fox:{title:'狐火',range:210,detail:'双目标各 44 伤并点燃'},
  smith:{title:'淬火',range:210,detail:'修复附近建筑 45，攻速或生产速度 +35 个百分点，持续 4.5 秒'},
  sol:{title:'日冕',range:210,detail:'范围 42 伤，治疗附近英雄 18'},
  ember:{title:'焚野',range:210,detail:'范围 31 伤并点燃'},
  tide:{title:'凝潮',range:210,detail:'范围 22 伤，冻结 1.6 秒'},
  kestrel:{title:'风羽',range:300,detail:'最多 4 个目标各 24 伤，自己攻速 +35 个百分点，持续 4 秒'},
}

export const forms:Record<GuardForm,[string,string]>={
  haste:['同心战歌','同职业 · 友军攻速或生产速度 +35 个百分点，持续 5.5 秒'],
  sanctuary:['守护结界','守护系组合 · 治疗 26 并减伤 40%，持续 4.5 秒'],
  blizzard:['霜雷共鸣','冰系组合 · 范围 18 伤并冻结 2.1 秒'],
  thunder:['破阵雷鸣','强攻组合 · 范围 46 伤'],
}
export function linkHint(g:GuardState, self:string) {
  if (!g.form) return ''
  const title=forms[g.form][0]
  if (g.flashMs) return title+' · 能量 +12'
  if (!g.by || !g.windowMs) return ''
  const action=!g.near?'靠近队友':g.by===self?'等队友接招':'用职业技接招'
  return action+' · '+(g.windowMs/1000).toFixed(1)+'s'
}

export const paths={
  bolt:[['引雷塔','跳电至附近两敌，各约 ⅔ 伤'],['贯星塔','威力 +25%，穿透后方最多三敌']],
  frost:[['凝霜塔','冻结单体 0.7 秒，首领 0.3 秒'],['风雪塔','命中点周围 120 范围减速']],
  flare:[['熔火塔','命中的敌人持续燃烧，每 0.6 秒扣 6 血'],['陨星塔','双倍威力，爆炸半径扩大到 108']],
  wall:[['荆棘墙','反弹实受普攻伤害的一半，至少 4'],['圣光墙','每 2.5 秒为周围友军减伤 40%，持续 1.1 秒']],
  spring:[['生命泉','范围扩大到 200，并可修复自身'],['归魂泉','范围扩大到 200，每轮缩短圈内复活时间 1.2 秒']],
  bloom:[['黄金树','每次生产双倍生命源'],['星能树','每次生产额外充能 4 点']],
} as const

export function towerPaths(u?:SiegeUnit) {
  if (u?.level && Object.prototype.hasOwnProperty.call(paths,u.kind)) return paths[u.kind as keyof typeof paths]
}
