<script setup lang="ts">
import { computed } from 'vue'
import { gearInfo } from '@/game/gear'

const props = defineProps<{ id: string; size?: number }>()
const def = computed(() => gearInfo(props.id))
const tier = computed(() => def.value.tier)
// 皮革、潮鳞、紫晶、熔铁与鎏金各用一组暗面、主色、亮面和宝石色。
const palettes = [
  ['#623c32', '#a56841', '#efb25f', '#85e383'],
  ['#15346e', '#19789d', '#53e3e4', '#ffbe63'],
  ['#372468', '#8957ce', '#debaff', '#7ffaea'],
  ['#501f3a', '#b93932', '#ff8844', '#ffe779'],
  ['#873b26', '#da7f29', '#ffda63', '#51ffdd'],
]
const colors = computed(() => {
  const [d, m, l, g] = palettes[tier.value]
  return { '--d': d, '--m': m, '--l': l, '--g': g }
})
</script>

<template>
  <svg viewBox="0 0 32 32" :width="size ?? 40" :height="size ?? 40" :style="colors"
       aria-hidden="true" stroke="#0a1025" stroke-width="1.6" stroke-linejoin="round">
    <template v-if="def.slot === 'weapon'">
      <!-- 戟、剑、杖和巨斧共用斜向握柄。 -->
      <path d="M3 26 17 12l3 3L6 29H3z" fill="var(--d)" />
      <path d="M5 25 18 12" stroke="var(--l)" />
      <path d="m2 26 4 4H2z" fill="var(--g)" />
      <g v-if="tier === 1">
        <path d="m12 14-1-4 9-6-3 6-3 2 1 3 8-10 7-3-3 7-10 8 3 1 2-3 6-3-6 9-4-1-5 1-2-2z" fill="var(--m)" />
        <path d="m15 15 9-10 5-2-13 14zm-3-4 6-5-2 4zm7 8 6-4-4 5z" fill="var(--l)" stroke="none" />
        <path d="m11 18 4-2 1 1-2 4h-3z" fill="var(--g)" />
      </g>
      <g v-else-if="tier === 2">
        <path d="m10 20 1-6 3-9 8-3-5 8 5 5 8-5-3 8-9 3-6 1z" fill="var(--m)" />
        <path d="m13 14 2-8 5-2-4 6 3 6-2 2zm5 5 9-4-2 3z" fill="var(--l)" stroke="none" />
        <path d="m20 9 2-6 7-1-1 7-5 3z" fill="var(--g)" />
        <path d="m23 5 3-1-4 5z" fill="white" stroke="none" />
        <path d="m7 19 6 6-1-5z" fill="var(--g)" />
      </g>
      <g v-else-if="tier === 3">
        <path d="m24 11 5 2-1 8-6 6-8 1 4-6-2-5-6-3-7 4 2-9 6-5 8-1 2 5 7-5z" fill="var(--d)" />
        <path d="m5 15 2-6 6-4 5 1-6 3 6 4-9-2zm12 11 6-5-3-7 5 4 2-4-1 6-5 5z" fill="var(--l)" stroke="none" />
        <path d="m14 14 5-5 4 4-5 5z" fill="var(--g)" />
        <path d="m5 15 2-6 6-4m4 21 6-2 4-6" fill="none" stroke="#fff0ac" />
      </g>
      <g v-else>
        <path :d="tier === 4 ? 'M10 16 21 4l9-2-2 9-12 11z' : 'M10 17 22 7l5-2-2 5-10 12z'"
              :fill="tier === 4 ? 'var(--l)' : '#8cb4cb'" />
        <path d="M12 17 26 6 14 20z" stroke="none" fill="#fff9e0" />
        <path v-if="tier === 4" d="m12 15 12-9 5-3-13 14 6 1-6 2z" fill="white" stroke="none" />
        <path :d="tier === 4 ? 'M4 11h6l4 6 7 5v6l-6-3-8-8z' : 'M5 14h4l9 9v4z'" fill="var(--l)" />
        <path d="m9 19 4-2 2 2-2 4h-3z" fill="var(--g)" />
      </g>
    </template>

    <template v-else-if="def.slot === 'helmet'">
      <path d="m5 14 3-7 8-3 8 3 3 7-2 12-9 3-9-3z" fill="var(--d)" />
      <path d="m6 14 4-7 6-2 6 2 4 7-10 3z" fill="var(--m)" stroke="none" />
      <path d="M8 14h16v11l-8 3-8-3z" fill="#11172d" />
      <g v-for="flip in [false, true]" :key="+flip" :transform="flip ? 'translate(32 0) scale(-1 1)' : undefined">
        <path d="M5 13l11 2v3l-7-1 3 7-6 3z" fill="var(--l)" />
        <path d="m6 17 3 2 1 4-3 2z" fill="var(--m)" stroke="none" />
        <path d="m10 18 5 1v2h-3z" fill="var(--g)" stroke="none" />
        <path v-if="tier === 1" d="M5 15 2 2l9 6-2 6z" fill="var(--l)" />
        <path v-if="tier === 2" d="M11 15 3 6l1 9 5 3z" fill="var(--l)" />
        <path v-if="tier === 3" d="m10 11-3 6-5-6 2-9 2 7z" fill="var(--l)" />
        <path v-if="tier === 4" d="M6 17 1 5l8 5 1-7 6 12-6-2z" fill="var(--l)" />
        <path d="m8 12 3-4 4-1-2 4z" fill="#fff" opacity=".58" stroke="none" />
      </g>
      <path v-if="tier === 0" d="m10 12-5-4-1-6 8 3z" fill="var(--g)" />
      <path v-if="tier === 4 || tier === 2" d="m12 11 4-10 4 10-4 4z" fill="var(--l)" />
      <path d="m13 14 3-3 3 3-3 11z" fill="var(--l)" />
      <path d="m14 14 2-2 2 2-2 4z" fill="var(--g)" stroke="none" />
    </template>

    <template v-else-if="def.slot === 'chest'">
      <path d="M6 8l4-4 6 4 6-4 4 4-3 19-7 2-7-2z" fill="var(--d)" />
      <g v-for="flip in [false, true]" :key="+flip" :transform="flip ? 'translate(32 0) scale(-1 1)' : undefined">
        <path d="M7 7 12 5l4 7v8l-7-3z" fill="var(--m)" />
        <path d="M1 15 4 6l6-2 2 6-4 4z" fill="var(--m)" />
        <path v-if="tier > 0" :d="tier === 4 ? 'M9 14 2 11 1 2l8 4 3 6z' : 'M9 14 2 10 3 4l9 6z'" fill="var(--l)" />
        <path d="M3 11 5 7l4-1-2 3zm6 3 7 3v2l-6-2zm0 5 7 3v2l-6-2z" stroke="none" fill="var(--l)" />
        <path v-if="tier === 2" d="m8 18-4 11 7-3 1-6z" fill="var(--m)" />
        <path v-if="tier === 3" d="M5 12 3 2l7 9z" fill="var(--g)" />
        <path v-if="tier === 4" d="m4 6 6 3-1 3z" fill="#fff6d9" stroke="none" />
      </g>
      <path d="m11 12 5-3 5 3-5 8z" fill="var(--l)" />
      <path d="m13 13 3-2 3 2-3 4z" fill="var(--g)" stroke="none" />
      <path d="M9 25h14" stroke="var(--l)" />
      <path d="M13 23h6v5h-6z" fill="var(--l)" />
    </template>

    <template v-else-if="def.slot === 'pants'">
      <path d="m7 4-3 23 8 2 4-13 4 13 8-2-3-23z" fill="var(--d)" />
      <g v-for="flip in [false, true]" :key="+flip" :transform="flip ? 'translate(32 0) scale(-1 1)' : undefined">
        <path d="M7 7h8l-4 19-6-1z" fill="var(--m)" stroke="none" />
        <path d="M8 10h4L8 22H6zm-3 14 7 2-1 2-6-2z" fill="var(--l)" stroke="none" />
        <path v-if="tier > 0" d="M6 16h8l-2 5-4 2-4-3z" fill="var(--l)" />
        <path v-if="tier === 2 || tier === 4" d="m6 8-4 12 7-5 4-7z" fill="var(--m)" />
        <path v-if="tier === 3 || tier === 4" d="M5 17 3 11l5 6 4-3-4 7z" fill="var(--g)" />
      </g>
      <path d="M6 4h20v5H6z" fill="var(--l)" />
      <path d="M12 3h8v7l-4 3-4-3z" fill="var(--d)" />
      <path d="m13 7 3-3 3 3-3 3z" fill="var(--g)" stroke="none" />
    </template>

    <template v-else>
      <g v-for="offset in ['translate(10 -1)', 'translate(1 3)']" :key="offset" :transform="offset">
        <path d="M8 5h11l-2 12 1 8H2v-5l6-4z" fill="var(--d)" />
        <path d="M9 8h8l-2 10-7 3-5-1 7-5z" fill="var(--m)" stroke="none" />
        <path d="M7 4h13v5L8 11z" fill="var(--l)" />
        <path d="M3 20 8 17l4 4H3zm6-8 7 1-1 2-6-1z" fill="var(--l)" stroke="none" />
        <path v-if="tier === 1 || tier === 4" d="M14 16 21 6l-1 8-4 4z" :fill="tier === 4 ? '#fff6d9' : 'var(--l)'" />
        <path v-if="tier === 2 || tier === 3" d="m10 12-2 4 6 4 2-5z" fill="var(--l)" />
        <path d="m11 16 3-3 2 3-3 3z" fill="var(--g)" />
        <path d="M3 23h14" stroke="var(--l)" />
      </g>
    </template>
  </svg>
</template>
