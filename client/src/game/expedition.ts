import type { PerkKey } from '../../../shared/protocol'
import type { IconName } from '@/components/AppIcon.vue'

// 描述与服务端的 expedition.hpp、room.cpp、campaign_room.cpp 对应。
export const perks = {
  storm:   { name: '引雷', icon: 'zap', color: '#9edcff', text: '每第 4 次普攻引雷，最多连锁 3 个目标，各造成 2 点伤害。' },
  frost:   { name: '霜环', icon: 'snowflake', color: '#8aeef9', text: '每第 3 次普攻让身边可见的小怪减速 50%，持续 1.2 秒。' },
  wind:    { name: '疾风', icon: 'wind', color: '#a1f9cc', text: '普攻间隔缩减再加 12 个百分点，合计上限 50%。' },
  ember:   { name: '焰击', icon: 'flame', color: '#ffad85', text: '每第 3 次普攻主击伤害 +2，与英雄的第三击效果叠加。' },
  grace:   { name: '月露', icon: 'sparkle', color: '#debdff', text: '施放技能回复 1 点生命，技能冷却缩减再加 12 个百分点，上限 55%。' },
  harvest: { name: '汲取', icon: 'heart', color: '#ff9bab', text: '累计每击败 4 只怪物，回复 1 点生命。' },
} as const satisfies Record<PerkKey, { name:string; icon:IconName; color:string; text:string }>
