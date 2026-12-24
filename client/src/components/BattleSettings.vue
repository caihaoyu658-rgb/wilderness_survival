<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { feedback, frameRate, playCue, resetFrames, stopSound, unlockSound } from '@/game/feedback'

defineProps<{ inGame?: boolean }>()
const root = ref<HTMLElement>()
const button = ref<HTMLButtonElement>()
const open = ref(false)
const audioSupported = !!window.AudioContext

function toggleSound() {
  feedback.sound = !feedback.sound
  if (!feedback.sound) return stopSound()
  if (!feedback.volume) feedback.volume = 35
  unlockSound()
  playCue('pickup')
}
function onPointer(e: PointerEvent) {
  unlockSound()
  if (!root.value?.contains(e.target as Node)) open.value = false
}
function onKey(e: KeyboardEvent) {
  if (!e.repeat) unlockSound()
  if (open.value && e.key === 'Escape') {
    e.stopPropagation()
    open.value = false
    button.value?.focus({ preventScroll: true })
  }
}
function onVisibility() {
  resetFrames()
  if (document.hidden) {
    open.value = false
    stopSound()
  }
}

watch(() => feedback.fps, resetFrames)
onMounted(() => {
  document.addEventListener('pointerdown', onPointer, true)
  window.addEventListener('keydown', onKey, true)
  document.addEventListener('visibilitychange', onVisibility)
})
onBeforeUnmount(() => {
  document.removeEventListener('pointerdown', onPointer, true)
  window.removeEventListener('keydown', onKey, true)
  document.removeEventListener('visibilitychange', onVisibility)
  resetFrames()
  stopSound()
})
</script>

<template>
  <div ref="root" class="battle-settings" :class="{ expanded: open }">
    <button ref="button" type="button" class="switcher" aria-label="战斗设置" title="战斗设置"
      :aria-expanded="open" @click="open = !open">
      <span v-if="inGame && feedback.fps" class="fps">{{ frameRate || '–' }}<small>FPS</small></span>
      <svg v-else width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor"
        stroke-width="2" stroke-linecap="round" aria-hidden="true">
        <path d="M3 6h4m4 0h10M3 12h10m4 0h4M3 18h4m4 0h10"/>
        <circle cx="9" cy="6" r="2"/><circle cx="15" cy="12" r="2"/><circle cx="9" cy="18" r="2"/>
      </svg>
    </button>
    <section v-if="open" class="settings-card panel" aria-label="战斗设置" @keydown.stop>
      <strong>战斗设置</strong>
      <label>战斗音效<input type="checkbox" :checked="feedback.sound" :disabled="!audioSupported" @change="toggleSound"/></label>
      <small v-if="!audioSupported">浏览器不支持音效</small>
      <label v-else-if="feedback.sound" class="volume">
        <input v-model.number="feedback.volume" type="range" min="0" max="100" step="5" aria-label="音量"
          @change="playCue('pickup')" />{{ feedback.volume }}%
      </label>
      <label>精简特效<input v-model="feedback.reduced" type="checkbox" /></label>
      <small>减少粒子，关闭震屏，保留攻击预警</small>
      <label>显示战斗帧率<input v-model="feedback.fps" type="checkbox" /></label>
    </section>
  </div>
</template>

<style scoped>
.battle-settings { position: relative; flex: none; display: grid; place-items: center }
.expanded { z-index: 3 }
.switcher {
  display: grid; place-items: center; width: 34px; height: 34px; padding: 0;
  border-radius: 8px; border: 1px solid var(--border-strong);
  background: #101d35; color: var(--text-muted); cursor: pointer;
}
.switcher:hover,.switcher:focus-visible,.expanded .switcher { color: var(--accent); border-color: currentColor }
.fps { font: bold 12px/1 var(--mono); color: var(--success) }
.fps small { display: block; font: 9px/1 var(--mono); margin-top: 1px }
.settings-card {
  position: absolute; top: calc(100% + 10px); right: -34px; width: min(240px, 78vw);
  padding: 14px 16px; background: var(--surface-strong); text-align: left; color: var(--text);
  font: 14px/1.5 var(--font); box-shadow: var(--shadow); max-height: calc(100dvh - 90px); overflow: auto;
}
.settings-card strong { color: var(--accent); letter-spacing: 2px }
.settings-card small { font-size: 11px; color: var(--text-muted) }
label { display: flex; align-items: center; justify-content: space-between; gap: 8px; padding-top: 10px; cursor: pointer }
input { accent-color: var(--accent); cursor: pointer; margin: 0 }
input[type=checkbox] { width: 17px; height: 17px }
.volume { font: 12px var(--mono); color: var(--accent) }
.volume input { min-width: 0; flex: 1 }
@media(max-width:750px), (max-height:520px) {
  .switcher { width: 29px; height: 29px }
}
</style>
