<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
import type { SwordHero } from '@/game/animeHeroes'
import type { createSwordViewer } from '@/game/swordViewer'
import AppIcon from './AppIcon.vue'

const props = defineProps<{ role: SwordHero; name: string }>()
const canvas = ref<HTMLCanvasElement>()
const state = ref<'loading' | 'ready' | 'static'>('loading')
const detail = ref(false)
let viewer: ReturnType<typeof createSwordViewer> | undefined
let current: AbortController | undefined
let prevX = 0

async function load() {
  current?.abort()
  const request = current = new AbortController()
  state.value = 'loading'
  try {
    if (!viewer) {
      const elem = canvas.value!
      const context = elem.getContext('webgl2', { alpha: true, antialias: true })
      if (!context) {
        state.value = 'static'
        return
      }
      const { createSwordViewer } = await import('@/game/swordViewer')
      if (request.signal.aborted) return
      viewer = createSwordViewer(elem, context)
    }
    await viewer.load(props.role, request.signal)
    if (!request.signal.aborted) state.value = 'ready'
  } catch {
    if (!request.signal.aborted) state.value = 'static'
  }
}
function grab(e: PointerEvent) {
  if (e.isPrimary && e.button === 0) {
    canvas.value!.setPointerCapture(e.pointerId)
    prevX = e.clientX
  }
}
function drag(e: PointerEvent) {
  if (!canvas.value!.hasPointerCapture(e.pointerId)) return
  viewer?.rotate((e.clientX - prevX) * Math.PI * 1.5 / canvas.value!.clientWidth)
  prevX = e.clientX
}
function zoom() {
  detail.value = !detail.value
  viewer?.zoom(detail.value)
}
onMounted(load)
watch(() => props.role, load)
onBeforeUnmount(() => {
  current?.abort()
  viewer?.dispose()
})
</script>

<template>
  <div class="viewer" :class="{ detail }">
    <img v-if="state !== 'ready'" :src="'/characters/' + role + '-poster.webp'" :alt="name + '模型渲染图'" />
    <canvas ref="canvas" :aria-label="name + '三维模型，拖动或按左右键转动'" :tabindex="state === 'ready' ? 0 : -1"
            :class="{ ready: state === 'ready' }"
            @webglcontextlost="state = 'static'" @webglcontextrestored="load"
            @pointerdown="grab" @pointermove="drag"
            @keydown.left.prevent.stop="viewer?.rotate(-Math.PI / 8)"
            @keydown.right.prevent.stop="viewer?.rotate(Math.PI / 8)" />
    <div v-if="state === 'ready'" class="controls">
      <button @click="viewer?.reset()"><AppIcon name="refresh" :size="14" />回正</button>
      <span>拖动旋转</span>
      <button @click="zoom"><AppIcon name="scope" :size="14" />{{ detail ? '全身' : '近看' }}</button>
    </div>
    <span v-else class="status" role="status">{{ state === 'loading' ? '模型加载中…' : '当前显示模型渲染图' }}</span>
  </div>
</template>

<style scoped>
.viewer, canvas, img { position:absolute; inset:0; width:100%; height:100% }
.viewer {
  --height:20%;
  --halo:24%;
  --dust:color-mix(in srgb, var(--tone) 58%, #ffe4b8);
  background:radial-gradient(ellipse 20% 1.8% at 50% 89.5%, #070d20a6, transparent),
    radial-gradient(circle at 49% var(--height), transparent calc(var(--halo) - 1px), var(--dust) var(--halo), transparent calc(var(--halo) + 1px)),
    radial-gradient(ellipse at 48% var(--height), var(--dust), color-mix(in srgb, var(--tone) 35%, #1b2439) 36%, #101934 84%);
}
.viewer.detail {
  --height:40%;
  --halo:46%;
}
img { object-fit:contain }
canvas { cursor:grab; touch-action:none; visibility:hidden }
canvas.ready { visibility:visible }
canvas:active { cursor:grabbing }
.controls,.status {
  position:absolute; bottom:2%; left:50%; transform:translateX(-50%); white-space:nowrap;
  display:flex; align-items:center; gap:10px; padding:3px;
  background:#07132de0; color:#d6e2f8; border:1px solid #fff3; border-radius:30px;
  font-size:12px;
}
button {
  color:#fff; display:flex; align-items:center; gap:4px; padding:7px 10px;
  font:inherit; cursor:pointer; background:#ffffff12; border:none; border-radius:30px
}
button:hover { background:#ffffff2e }
.status { padding:6px 12px }
@media(max-height:560px), (max-width:375px) {
  .controls { gap:3px; bottom:1%; font-size:11px }
  .controls span { display:none }
  button { padding:5px 8px }
}
</style>
