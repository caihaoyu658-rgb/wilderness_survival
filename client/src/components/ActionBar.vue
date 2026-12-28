<script setup lang="ts">
import { BACKSHOT_KEY_INDEX, bindings } from '@/game/bindings'
/**
 * 战斗中的技能栏：出战栏的技能和道具（F）。冷却中的格子盖一层由上往下退去的遮罩并显示剩余秒数，
 * 道具显示剩余数量。点格子和按快捷键一样（触屏上就靠点）。
 */
import { onBeforeUnmount, onMounted, ref } from 'vue'
import type { ItemId, SkillId } from '../../../shared/protocol'
import type { ActionSlot } from '@/game/scenes/MainScene'
import { itemInfo, skillInfo } from '@/game/shop'
import AppIcon from './AppIcon.vue'

defineProps<{ slots: ActionSlot[]; touch: boolean }>()
const emit = defineEmits<{ press: [index: number] }>()
const backshot = {
  name: '回身箭', icon: 'backshot', css: '#ffca66',
  desc: '沿移动方向突进 2 格，反向射出一箭。冷却 4 秒，每击败一个敌人减少 0.5 秒。',
} as const

// 冷却遮罩要平滑，用自己的时钟（每 100 毫秒）
const now = ref(Date.now())
let timer: ReturnType<typeof setInterval> | undefined
onMounted(() => (timer = setInterval(() => (now.value = Date.now()), 100)))
onBeforeUnmount(() => clearInterval(timer))

function info(slot: ActionSlot) {
  if (slot.kind === 'backshot') return backshot
  return slot.kind === 'skill' ? skillInfo(slot.id as SkillId) : itemInfo(slot.id as ItemId)
}

function hotkey(slot: ActionSlot, index: number) {
  if (slot.kind === 'backshot') return bindings.battle[BACKSHOT_KEY_INDEX]
  return slot.kind === 'item' ? 'F' : bindings.battle[index]
}

/** 冷却还剩多少（0 ~ 1） */
function cooling(slot: ActionSlot): number {
  const left = slot.readyAt - now.value
  return left > 0 && slot.cooldown > 0 ? Math.min(1, left / slot.cooldown) : 0
}

function secondsLeft(slot: ActionSlot): string {
  const left = (slot.readyAt - now.value) / 1000
  if (slot.kind === 'backshot' && left > 0) return (Math.ceil(Math.min(slot.cooldown / 1000, left) * 10) / 10).toFixed(1)
  return left >= 1 ? String(Math.ceil(left)) : left > 0 ? left.toFixed(1) : ''
}
</script>

<template>
  <div class="action-bar" :class="{ touch }" aria-label="技能栏">
    <button
      v-for="(slot, i) in slots"
      :key="`${slot.kind}-${slot.id}`"
      class="action"
      :class="{ empty: slot.kind === 'item' && !slot.count, cooling: cooling(slot) > 0 }"
      :style="{ '--c': info(slot).css }"
      :title="`${info(slot).name}（${hotkey(slot, i)}）：${info(slot).desc}`"
      :aria-label="info(slot).name"
      @pointerdown.prevent="emit('press', i)"
    >
      <AppIcon :name="info(slot).icon" :size="touch ? 22 : 24" />
      <span class="mask" :style="{ height: `${cooling(slot) * 100}%` }"></span>
      <span v-if="secondsLeft(slot)" class="left">{{ secondsLeft(slot) }}</span>
      <kbd v-if="!touch">{{ hotkey(slot, i) }}</kbd>
      <span v-if="slot.kind === 'item'" class="count">{{ slot.count ?? 0 }}</span>
    </button>
  </div>
</template>

<style scoped>
.action-bar {
  position: absolute;
  z-index: 12;
  left: 50%;
  bottom: 16px;
  transform: translateX(-50%);
  display: flex;
  gap: 10px;
}

/* 触屏：放在攻击摇杆上方 */
.action-bar.touch {
  left: auto;
  right: max(var(--stick-gap-x, 20px), env(safe-area-inset-right));
  bottom: calc(max(var(--stick-gap-y, 20px), env(safe-area-inset-bottom)) + 156px);
  transform: none;
  gap: 8px;
}

.action {
  --c: var(--accent);
  position: relative;
  display: grid;
  place-items: center;
  width: 54px;
  height: 54px;
  border-radius: 14px;
  border: 2px solid color-mix(in srgb, var(--c) 70%, transparent);
  background: #0f1c38ee;
  color: var(--c);
  cursor: pointer;
  overflow: hidden;
  touch-action: none;
  user-select: none;
  -webkit-user-select: none;
  box-shadow: 0 4px 14px rgba(0, 0, 0, 0.35);
}

.touch .action {
  width: 50px;
  height: 50px;
  border-radius: 50%;
}

.action:active {
  transform: scale(0.95);
}

.action.empty {
  opacity: 0.45;
}

/* 冷却遮罩：从上往下盖住，随时间缩短 */
.mask {
  position: absolute;
  inset: 0 0 auto 0;
  background: rgba(0, 0, 0, 0.62);
  transition: height 0.1s linear;
  pointer-events: none;
}

.left {
  position: absolute;
  font-family: var(--mono);
  font-size: 15px;
  font-weight: 700;
  color: #fff;
  text-shadow: 0 1px 3px rgba(0, 0, 0, 0.8);
}

kbd {
  position: absolute;
  top: 2px;
  left: 3px;
  font-family: var(--mono);
  font-size: 10px;
  font-weight: 700;
  color: var(--text-muted);
}

.count {
  position: absolute;
  right: 3px;
  bottom: 1px;
  font-family: var(--mono);
  font-size: 11px;
  font-weight: 700;
  color: #fff;
  text-shadow: 0 1px 3px rgba(0, 0, 0, 0.9);
}

.touch .count {
  right: 8px;
  bottom: 4px;
}
@media(max-height:520px), (max-width:360px) {
  .action-bar.touch { bottom:calc(max(var(--stick-gap-y, 20px), env(safe-area-inset-bottom)) + 126px) }
  .touch .action { width:46px; height:46px }
}
</style>
