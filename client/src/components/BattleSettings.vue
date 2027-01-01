<script setup lang="ts">
import { bindings, choices, groups } from '@/game/bindings'
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { feedback, frameRate, playCue, resetFrames, stopSound, unlockSound } from '@/game/feedback'
import { adaptiveScale, frameCaps, presets } from '@/game/quality'
import { clearLowFrameRate, lowFrameRate } from '@/net/lagMonitor'
import { latency } from '@/net/latency'

defineProps<{ inGame?: boolean }>()
const root = ref<HTMLElement>()
const button = ref<HTMLButtonElement>()
const open = ref(false)
const audioSupported = !!window.AudioContext
const sample = computed(() => latency.latest)
const online = computed(() => latency.status !== 'idle')
const delay = computed(() => sample.value ? Math.round(sample.value.rttMs) + ' ms'
  : latency.status === 'timeout' ? '超时' : '测速中')
const quality = computed(() => {
  if (!sample.value) return latency.status === 'timeout' ? 'slow' : 'pending'
  return sample.value.rttMs < 100 ? 'fast' : sample.value.rttMs < 200 ? 'fair' : 'slow'
})
const diagnosis = computed(() => {
  const m = sample.value
  if (!m) return latency.status === 'timeout' ? '本次未收到回复，正在重测' : '正在测量游戏连接…'
  if (m.tickMaxMs >= 50) return '最近有一帧服务端逻辑超过 50 ms'
  if (m.serverMs >= 1 && m.serverMs >= m.networkMs) {
    return m.queueMs > m.processingMs ? '本次主要耗时在服务端排队' : '本次主要耗时在服务端处理'
  }
  if (m.rttMs < 2) return '本次往返不到 2 ms'
  return '本次主要耗时在网络与浏览器'
})
function duration(ms: number | null) {
  if (ms === null) return '—'
  if (ms < 0.01) return '<0.01 ms'
  return (ms < 1 ? ms.toFixed(2) : ms < 10 ? ms.toFixed(1) : Math.round(ms)) + ' ms'
}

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
    <button ref="button" type="button" class="switcher" :class="{ online }" aria-label="战斗设置"
      :aria-description="online ? '网络延迟 ' + delay + '，点击查看详情' : undefined"
      :title="online ? '网络延迟 ' + delay + ' · 查看详情和战斗设置' : '战斗设置'"
      :aria-expanded="open" @click="open = !open">
      <span v-if="online" class="ping" :class="quality">
        <svg width="14" height="13" viewBox="0 0 14 13" fill="currentColor" aria-hidden="true">
          <rect y="9" width="3" height="4" rx=".7"/>
          <rect x="5" y="5" width="3" height="8" rx=".7"/>
          <rect x="10" y="1" width="3" height="12" rx=".7"/>
        </svg>{{ delay }}
      </span>
      <span v-if="inGame && feedback.fps" class="fps" :class="{ slow: frameRate > 0 && frameRate < 25 }">{{ frameRate || '–' }}<small>FPS</small></span>
      <svg v-else width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor"
        stroke-width="2" stroke-linecap="round" aria-hidden="true">
        <path d="M3 6h4m4 0h10M3 12h10m4 0h4M3 18h4m4 0h10"/>
        <circle cx="9" cy="6" r="2"/><circle cx="15" cy="12" r="2"/><circle cx="9" cy="18" r="2"/>
      </svg>
    </button>
    <section v-if="open" class="settings-card panel" aria-label="战斗设置" @keydown.stop>
      <section v-if="online" class="connection" aria-label="连接详情">
        <div class="reading"><b>往返延迟</b><output :class="quality" aria-live="off">{{ delay }}</output></div>
        <p>{{ diagnosis }}</p>
        <template v-if="sample">
          <div class="reading">网络与浏览器（估算）<span>{{ duration(sample.networkMs) }}</span></div>
          <div class="reading">服务端<span>{{ duration(sample.serverMs) }}</span></div>
          <div class="parts">排队 {{ duration(sample.queueMs) }} · 处理 {{ duration(sample.processingMs) }}</div>
          <div class="reading">近 3 秒最慢逻辑帧<span>{{ duration(sample.tickMaxMs) }}</span></div>
        </template>
        <div v-if="latency.samples + latency.timeouts" class="history">
          最近 {{ latency.samples + latency.timeouts }} 次 · 超时 {{ latency.timeouts }} 次
          <div v-if="latency.samples">中位 {{ duration(latency.medianMs) }} · 最高 {{ duration(latency.maxMs) }}</div>
        </div>
      </section>
      <strong>战斗设置</strong>
      <div class="presets" role="group" aria-label="画质">
        <button v-for="(p, id) in presets" :key="id" type="button" :aria-pressed="!lowFrameRate && feedback.quality === id"
          @click="feedback.quality = id; clearLowFrameRate()">{{ p.label }}<small>{{ p.scale * 100 }}%</small></button>
      </div>
      <label>帧率上限
        <select v-model.number="feedback.frameCap">
          <option v-for="cap in frameCaps" :key="cap" :value="cap">{{ cap ? cap + ' FPS' : '跟随屏幕' }}</option>
        </select>
      </label>
      <small v-if="lowFrameRate" class="adaptive">帧率偏低，本局已临时降至 {{ adaptiveScale * 100 }}% 并精简特效。点击画质档位可恢复。</small>
      <small v-else-if="inGame">持续低帧时会临时降低画质</small>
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
      <small>{{ lowFrameRate || feedback.quality === 'smooth' ? '已自动精简，保留攻击预警' : '减少粒子，关闭震屏，保留攻击预警' }}</small>
      <label>显示战斗帧率<input v-model="feedback.fps" type="checkbox" /></label>
      <template v-if="online">
        <label>自动上报卡顿<input v-model="feedback.lagReports" type="checkbox" /></label>
        <small>仅在卡顿时发送帧率、延迟和画质等数据，服务器按游戏账号记录。关闭后仍会自动优化画质。</small>
      </template>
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
.switcher.online { display:flex; align-items:center; justify-content:center; gap:7px; width:106px }
.ping { display:flex; align-items:center; gap:5px; white-space:nowrap; font: bold 12px/1 var(--mono) }
.fast { color:var(--success) }
.fair { color:var(--accent) }
.slow { color:var(--danger) }
.pending { color:var(--text-muted) }
.fair rect:last-child, .slow rect:not(:first-child), .pending rect { opacity:.3 }
.connection { margin-bottom:12px; padding-bottom:10px; border-bottom:1px solid var(--border); font-size:12px }
.reading { display:flex; align-items:baseline; justify-content:space-between; gap:6px; margin-top:4px }
.reading:first-child { font-size:14px; margin:0 }
.reading span { font: 12px var(--mono); white-space:nowrap }
.reading output { font:bold 17px var(--mono) }
.connection p { margin:3px 0 9px; color:var(--text-muted) }
.parts,.history { color:var(--text-muted); font-size:11px; font-variant-numeric:tabular-nums }
.parts { padding-left:8px; border-left:2px solid var(--border-strong); margin:2px 0 5px }
.history { margin-top:8px; background:#0c1930; border-radius:6px; padding:5px 8px }
.fps { font: bold 12px/1 var(--mono); color: var(--success) }
.fps.slow { color:var(--danger) }
.fps small { display: block; font: 9px/1 var(--mono); margin-top: 1px }
.settings-card {
  position: absolute; top: calc(100% + 10px); right: -34px; width: min(278px, 80vw);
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
.settings-card .adaptive { color: var(--accent) }
label { display: flex; align-items: center; justify-content: space-between; gap: 8px; padding-top: 10px; cursor: pointer }
input { accent-color: var(--accent); cursor: pointer; margin: 0 }
input[type=checkbox] { width: 17px; height: 17px }
.volume { font: 12px var(--mono); color: var(--accent) }
.volume input { min-width: 0; flex: 1 }
@media(max-width:750px), (max-height:520px) {
  .switcher { width: 29px; height: 29px }
}
@media(max-width:1000px), (max-height:520px) {
  .switcher.online { width:44px; height:30px; flex-direction:column-reverse; gap:1px }
  .online > svg { width:13px; height:13px }
  .online .fps,.ping { font-size:10px }
  .online .fps small { display:inline; margin-left:2px; font-size:8px }
  .ping svg { display:none }
}
@media(max-width:370px) {
  .settings-card { padding:11px 12px; right:-28px }
}
</style>
