<script setup lang="ts">
import { bindings, choices, groups } from '@/game/bindings'
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { feedback, frameRate, playCue, resetFrames, stopSound, unlockSound } from '@/game/feedback'
import { frameCaps, presets } from '@/game/quality'

defineProps<{ inGame?: boolean }>()
const root = ref<HTMLElement>()
const button = ref<HTMLButtonElement>()
const open = ref(false)
const audioSupported = !!window.AudioContext

let track: HTMLAudioElement | undefined
let starting = false
function syncMusic() {
  if (feedback.music !== 'forest' || !feedback.volume || document.hidden) {
    track?.pause()
    return
  }
  if (!track) {
    track = new Audio('/forest.mp3')
    track.loop = true
  }
  track.volume = feedback.volume / 100
  if (track.paused && !starting) {
    starting = true
    // 浏览器禁止自动播放时，在下一次点击或按键时重试。
    track.play().catch(() => {}).finally(() => { starting = false })
  }
}
watch(() => [feedback.music, feedback.volume], () => {
  syncMusic()
  if (feedback.music === 'adaptive') unlockSound()
})

function toggleSound() {
  feedback.sound = !feedback.sound
  if (!feedback.sound) {
    if (feedback.music !== 'adaptive') stopSound()
    return
  }
  if (!feedback.volume) feedback.volume = 35
  unlockSound()
  playCue('pickup')
}
function onPointer(e: PointerEvent) {
  unlockSound()
  syncMusic()
  if (!root.value?.contains(e.target as Node)) open.value = false
}
function onKey(e: KeyboardEvent) {
  if (!e.repeat) { unlockSound(); syncMusic() }
  if (open.value && e.key === 'Escape') {
    e.stopPropagation()
    open.value = false
    button.value?.focus({ preventScroll: true })
  }
}
function onVisibility() {
  syncMusic()
  resetFrames()
  if (document.hidden) {
    open.value = false
    stopSound()
  }
}

watch(() => [feedback.fps, feedback.frameCap, feedback.quality], resetFrames)
onMounted(() => {
  syncMusic()
  document.addEventListener('pointerdown', onPointer, true)
  window.addEventListener('keydown', onKey, true)
  document.addEventListener('visibilitychange', onVisibility)
})
onBeforeUnmount(() => {
  track?.pause()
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
      <div class="presets" role="group" aria-label="画质">
        <button v-for="(p, id) in presets" :key="id" type="button" :aria-pressed="feedback.quality === id"
          @click="feedback.quality = id">{{ p.label }}<small>{{ p.scale * 100 }}%</small></button>
      </div>
      <label>帧率上限
        <select v-model.number="feedback.frameCap">
          <option v-for="cap in frameCaps" :key="cap" :value="cap">{{ cap ? cap + ' FPS' : '跟随屏幕' }}</option>
        </select>
      </label>
      <small v-if="inGame">立即生效，卡顿时可切到流畅档</small>
      <label>背景音乐
        <select v-model="feedback.music">
          <option value="off">关闭</option>
          <option value="forest">林间晨光</option>
          <option v-if="audioSupported" value="adaptive">动态战场</option>
        </select>
      </label>
      <label>战斗音效<input type="checkbox" :checked="feedback.sound" :disabled="!audioSupported" @change="toggleSound"/></label>
      <small v-if="!audioSupported">浏览器不支持音效</small>
      <label v-if="feedback.sound || feedback.music !== 'off'" class="volume">
        <input v-model.number="feedback.volume" type="range" min="0" max="100" step="5" aria-label="音量"
          @change="playCue('pickup')" />{{ feedback.volume }}%
      </label>
      <details>
        <summary>技能键位</summary>
        <div v-for="group in groups" :key="group.id">
          <b>{{ group.title }}</b>
          <button type="button" @click="bindings[group.id] = [...group.defaults]">恢复默认</button>
          <label v-for="(label, i) in group.labels" :key="label">{{ label }}
            <select v-model="bindings[group.id][i]">
              <option v-for="key in choices(group, i)" :key="key"
                :disabled="key !== bindings[group.id][i] && bindings[group.id].includes(key)">{{ key }}</option>
            </select>
          </label>
        </div>
      </details>
      <label>精简特效<input v-model="feedback.reduced" type="checkbox" /></label>
      <small>{{ feedback.quality === 'smooth' ? '流畅档已自动精简，保留攻击预警' : '减少粒子，关闭震屏，保留攻击预警' }}</small>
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
  position: absolute; top: calc(100% + 10px); right: -34px; width: min(262px, 74vw);
  padding: 14px 16px; background: var(--surface-strong); text-align: left; color: var(--text); touch-action:pan-y;
  font: 14px/1.5 var(--font); box-shadow: var(--shadow); max-height: calc(100dvh - 90px); overflow: auto;
}
details { margin-top: 10px; padding: 8px 0; border-block: 1px solid var(--border-strong) }
summary { cursor: pointer; color: var(--accent) }
details div { margin-top: 12px; font-size: 13px }
details button { float: right; background: none; color: var(--accent); border: none; cursor: pointer }
details label { padding-top: 5px }
.settings-card strong { color: var(--accent); letter-spacing: 2px }
.presets { display:grid; grid-template-columns:repeat(3,1fr); gap:5px; margin-top:10px }
.presets button,select {
  font: 600 13px var(--font); color: var(--text); background: #0c1930; cursor:pointer;
  border:1px solid var(--border-strong); border-radius:7px; padding:6px 3px;
}
.presets button[aria-pressed=true] { color:var(--accent); border-color:currentColor; background:#453528 }
.presets button small { display:block; font:11px var(--mono); margin-top:2px }
select { padding:4px 7px }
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
