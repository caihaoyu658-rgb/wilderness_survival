<script setup lang="ts">
import { computed, ref } from 'vue'
import type { GoalResult, JourneyState } from '../../../shared/protocol'
import { available, readyCount, rewardText } from '@/game/journey'
import AppIcon, { type IconName } from './AppIcon.vue'
import ModalShell from './ModalShell.vue'
import WalletChips from './WalletChips.vue'

const props = defineProps<{
  journey: JourneyState
  gold: number
  diamonds: number
  pending: string
  result: GoalResult | null
}>()
const emit = defineEmits<{ close: []; claim: [key: string] }>()
const icons: Record<string, IconName> = {
  patrol: 'flag', hunt: 'scope', double: 'swords', dawn: 'flame', spark: 'sparkle',
  lifeline: 'heart', duelist: 'crown', crystal: 'shield', hundred: 'trophy',
}
const daily = ref(!props.journey.goals.some(g => !g.daily && available(g)) ||
  props.journey.goals.some(g => g.daily && available(g)))
const visible = computed(() => props.journey.goals.filter(g => g.daily === daily.value))
const tabs = computed(() => [true, false].map(isDaily => {
  const goals = props.journey.goals.filter(g => g.daily === isDaily)
  return {
    isDaily, title: isDaily ? '每日任务' : '永久成就', total: goals.length,
    complete: goals.filter(g => g.claimed || available(g)).length,
    ready: goals.some(available),
  }
}))
const ready = computed(() => readyCount(props.journey))
</script>

<template>
  <ModalShell title="荒野手记" @close="emit('close')">
    <template #extra><WalletChips :gold="gold" :diamonds="diamonds" /></template>
    <div class="journal" :class="{ medals: !daily }">
      <nav aria-label="手记分类">
        <button v-for="tab in tabs" :key="tab.title" class="tab" :aria-pressed="daily === tab.isDaily" @click="daily = tab.isDaily">
          {{ tab.title }} <small>{{ tab.complete }}/{{ tab.total }}</small>
          <i v-if="tab.ready" aria-label="有奖励可领"></i>
        </button>
      </nav>
      <p class="caption">{{ daily ? journey.day + ' · 服务器零点刷新，请在当天领取' : '跨局累计 · 每项成就只能领取一次' }}</p>
      <ul>
        <li v-for="g in visible" :key="g.id" :class="{ ready: available(g), done: g.claimed }">
          <div class="emblem"><AppIcon :name="icons[g.id] ?? 'trophy'" :size="24" /></div>
          <div class="copy">
            <h3>{{ g.title }} <small>{{ Math.min(g.target, g.progress) }} / {{ g.target }}</small></h3>
            <p>{{ g.detail }}</p>
            <div class="track"><span :style="{ width: Math.min(100, 100 * g.progress / g.target) + '%' }"></span></div>
          </div>
          <div class="prize">
            <strong><AppIcon :name="g.gold ? 'coin' : 'gem'" :size="15" />{{ rewardText(g) }}</strong>
            <button v-if="available(g)" class="btn btn-primary" :disabled="!!pending" :aria-label="'领取' + g.title + '奖励'"
              @click="emit('claim', g.id)">{{ pending === g.id ? '领取中…' : '领取' }}</button>
            <span v-else-if="g.claimed"><AppIcon name="check" :size="15" /> 已领取</span>
            <span v-else>进行中</span>
          </div>
        </li>
      </ul>
      <p class="caption">仅统计登录后的联机玩法。每局或每关需实际移动一段距离，或成功攻击、施法、使用道具、建造或召唤。中途退出或取消的竞技、攻防不算完赛。</p>
    </div>
    <template #footer>
      <div class="foot">
        <span role="status" :class="{ success: result?.ok, error: result && !result.ok }">
          <template v-if="result">{{ result.ok ? '已领取 ' + result.count + ' 份奖励：' + rewardText(result) : result.reason }}</template>
          <template v-else>{{ ready ? '每日与成就共 ' + ready + ' 份奖励待领取' : '完成目标后，回到这里领取奖励' }}</template>
        </span>
        <button class="btn btn-primary" :disabled="!!pending || !ready" @click="emit('claim', 'all')">
          {{ pending === 'all' ? '领取中…' : '全部领取' }}
        </button>
      </div>
    </template>
  </ModalShell>
</template>

<style scoped>
.journal { --tint:#78edc8; --wash:#193c40 }
.medals { --tint:#ffce78; --wash:#43362b }
nav,.foot,h3,.prize strong,.prize span,.tab { display:flex; align-items:center; gap:8px }
nav { background:#0c172e; padding:4px; border-radius:12px }
.tab { background:transparent; color:#acc0dc; cursor:pointer; flex:1; justify-content:center; border:0; border-radius:9px; padding:11px 4px; font-size:14px; font-weight:700 }
.tab[aria-pressed=true] { background:var(--wash); color:var(--tint); box-shadow:inset 0 0 0 1px #ffffff18 }
i { background:#ff9866; border-radius:50%; width:7px; height:7px }
p,h3,ul { margin:0 }
p,.foot { font-size:13px; color:var(--text-muted); line-height:1.6 }
.caption { font-size:12px; margin:12px 2px; color:#acc2df }
ul { display:grid; list-style:none; gap:10px; padding:0 }
li { display:grid; align-items:center; grid-template-columns:auto minmax(0,1fr) 110px; gap:16px; padding:15px; background:#101d35; border:1px solid #324567; border-radius:13px }
.ready { border-color:var(--tint); background:linear-gradient(120deg,var(--wash),#101d35 75%) }
.emblem { display:grid; place-items:center; width:44px; height:48px; color:var(--tint); background:var(--wash); clip-path:polygon(50% 0,100% 23%,100% 75%,50% 100%,0 75%,0 23%) }
h3 { font-size:15px; justify-content:space-between; margin-bottom:4px }
h3 small,.done h3 { color:var(--text-muted) }
.track { height:5px; background:#2c3e5c; border-radius:6px; overflow:hidden; margin-top:9px }
.track span { display:block; height:100%; background:var(--tint) }
.prize { display:grid; justify-items:center; gap:7px; color:var(--accent); font-size:13px }
.prize .btn { padding:6px 20px; margin-bottom:3px }
.prize span { color:var(--text-faint) }
.success,.done .prize span { color:var(--success) }
.error { color:var(--danger) }
.foot { justify-content:space-between }
.foot button { flex-shrink:0; margin-bottom:4px }
@media(max-width:540px) {
  li { grid-template-columns:1fr; gap:10px; padding:12px }
  .emblem { display:none }
  .prize { display:flex; justify-content:space-between }
  .foot,.tab { font-size:12px }
}
</style>
