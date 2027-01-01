<script setup lang="ts">
import { computed } from 'vue'
import { GEAR_COLORS, gearInfo } from '@/game/gear'
import { FIRST_ZODIAC } from '@/game/zodiac'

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
  if (tier.value >= FIRST_ZODIAC) {
    const tone = GEAR_COLORS[tier.value]
    return {
      '--d': 'color-mix(in srgb, ' + tone + ' 30%, #111330)',
      '--m': 'color-mix(in srgb, ' + tone + ' 69%, #251137)',
      '--l': tone,
      '--g': [6, 7, 12, 13].includes(tier.value) ? '#7effef' : '#ffe491',
    }
  }
  const [d, m, l, g] = palettes[tier.value]
  return { '--d': d, '--m': m, '--l': l, '--g': g }
})
</script>

<template>
  <svg viewBox="0 0 32 32" :width="size ?? 40" :height="size ?? 40" :style="colors"
       aria-hidden="true" stroke="#0a1025" stroke-width="1.6" stroke-linejoin="round">
    <!-- 虎爪的三枚刀锋、龙戟的闪电戟刃和金棍的双箍各自有完整轮廓。 -->
    <g v-if="id === 'tigerClaws'">
      <path d="M5 23 3 14 12 5l14 14-8 10-8-1z" fill="var(--d)" />
      <path d="M2 22 10 30l5-6-8-8z" fill="var(--m)" />
      <path d="M5 20 12 27M8 16l8 8" stroke="var(--l)" />
      <g v-for="i in [0,1,2]" :key="i" :transform="`translate(${i*5} ${i*4})`">
        <path d="M5 14 9 6 20 1 14 8 10 17z" fill="var(--l)" />
        <path d="M6 13 10 7 18 3l-6 6z" fill="#fff3ca" stroke="none" />
        <path d="m6 12 4 2-1 3-4-2z" fill="var(--g)" />
      </g>
    </g>
    <g v-else-if="id === 'dragonLance'">
      <path d="m1 31 3-6L21 8l3 3L7 28z" fill="var(--m)" />
      <path d="m5 26 12-12" stroke="var(--l)" />
      <path d="M8 18 6 12 16 4l-2 6 4-1 3-5 10-3-3 10-5 3-1 4 6-2-8 10-6-2 5-4-2-5-5-1z" fill="var(--l)" />
      <path d="M20 13 27 5l-2 5 3-1-9 8 3-6z" fill="#fff" stroke="none" />
      <path d="M10 19 16 14l2 2-5 6z" fill="var(--g)" />
    </g>
    <g v-else-if="id === 'monkeyStaff'" transform="rotate(45 16 16)">
      <path d="M13 -2h6v36h-6z" fill="#ac3640" />
      <path d="M15 6v20" stroke="#ff8466" />
      <g v-for="rotation in [0,180]" :key="rotation" :transform="`rotate(${rotation} 16 16)`">
        <path d="M12 -1 16-4l4 3v7l-4 2-4-2z" fill="var(--l)" />
        <path d="M12 3h8m-7 6h6" stroke="#fff7be" />
        <path d="m16-3 2 3-2 2-2-2z" fill="var(--g)" stroke-width=".8" />
        <path d="M19 6q8-6 9 4-3-3-7 1l-2-1z" fill="var(--l)" />
      </g>
    </g>
    <template v-else-if="def.slot === 'weapon'">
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
      <g v-if="id === 'ratCrown'">
        <g v-for="x in [7,25]" :key="x">
          <circle :cx="x" cy="9" r="6.5" fill="var(--m)" />
          <circle :cx="x" cy="9" r="3.8" fill="#ffafd1" />
        </g>
      </g>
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
      <g v-if="id === 'ratCrown'">
        <path d="M10 10h12l-6-5z" fill="var(--g)" />
        <path d="M11 23 2 21m9 4-8 2m18-4 9-2m-9 4 8 2" stroke="var(--g)" stroke-width="1.2" />
      </g>
      <g v-if="id === 'roosterCrest'">
        <path d="M6 12 1 4l9 2L9 1l8 4L25 1l-2 6 7-2-6 8-7 2z" fill="var(--m)" />
        <path d="M7 9 13 10 12 5l5 4 5-5-1 6 5-2-10 7z" stroke="none" fill="var(--l)" />
        <path d="m12 16 4-4 4 4-4 9z" fill="var(--g)" />
      </g>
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
        <path v-if="id === 'oxPlate'" d="M10 13 4 12Q0 10 2 1l4 6 5 1z" fill="#ffe9b3" />
        <g v-if="id === 'ramRobe'">
          <path d="M8 17 2 30l10-2 2-7z" fill="var(--m)" />
          <path d="M7 3a5 5 0 1 0 4 7Q14 2 7 3z" fill="#fff5dc" />
          <path d="M9 11Q4 11 5 7q2-3 4 0L7 9" fill="none" stroke="var(--d)" />
        </g>
        <path v-if="id === 'boarPlate'" d="m12 19-5 2Q1 17 3 10l6 6 4-1z" fill="#fff2d9" />
      </g>
      <path d="m11 12 5-3 5 3-5 8z" fill="var(--l)" />
      <path d="m13 13 3-2 3 2-3 4z" fill="var(--g)" stroke="none" />
      <path d="M9 25h14" stroke="var(--l)" />
      <path d="M13 23h6v5h-6z" fill="var(--l)" />
      <circle v-if="id === 'oxPlate'" cx="16" cy="18" r="4" fill="var(--d)" stroke="var(--g)" stroke-width="2.5" />
      <g v-if="id === 'boarPlate'">
        <rect x="10" y="13" width="12" height="8" rx="3" fill="var(--l)" />
        <path d="M14 16v3m4-3v3" stroke-width="2.1" />
      </g>
    </template>

    <template v-else-if="def.slot === 'pants'">
      <path d="m7 4-3 23 8 2 4-13 4 13 8-2-3-23z" fill="var(--d)" />
      <g v-for="flip in [false, true]" :key="+flip" :transform="flip ? 'translate(32 0) scale(-1 1)' : undefined">
        <path d="M7 7h8l-4 19-6-1z" fill="var(--m)" stroke="none" />
        <path d="M8 10h4L8 22H6zm-3 14 7 2-1 2-6-2z" fill="var(--l)" stroke="none" />
        <path v-if="tier > 0" d="M6 16h8l-2 5-4 2-4-3z" fill="var(--l)" />
        <path v-if="tier === 2 || tier === 4" d="m6 8-4 12 7-5 4-7z" fill="var(--m)" />
        <path v-if="tier === 3 || tier === 4" d="M5 17 3 11l5 6 4-3-4 7z" fill="var(--g)" />
        <g v-if="id === 'snakeScales'">
          <path d="M6 8h8l-5 7-6-4zm0 6 7 1-4 6-6-4z" fill="var(--m)" />
          <path d="m8 10 3 2-2 2-3-3zm0 7 3 1-2 2-3-2z" fill="var(--g)" stroke="none" />
        </g>
        <g v-if="id === 'houndGreaves'">
          <path d="M4 21 2 10l6 4 5-3-1 10-4 4z" fill="var(--m)" />
          <path d="m4 14 4 3 4-3-4 6z" fill="var(--g)" stroke="none" />
          <path d="m5 21 2 5 1-5 2 5 1-6z" fill="#f6ffff" stroke-width=".7" />
        </g>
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
        <g v-if="id === 'rabbitBoots'">
          <path d="M14 13Q7-2 13 2l3 6q3-9 5-6 2 5-7 11z" fill="#ffe6f5" />
          <path d="M10 14q-1 5 5 4-6 5-7-1z" fill="var(--g)" stroke="none" />
        </g>
        <g v-if="id === 'horseBoots'">
          <path d="M11 17 13 9l3 2 4-9 1 10-5 7z" fill="var(--l)" />
          <path d="M13 17 15 12l1 2 3-6-1 7zM3 21h14v2H3z" fill="var(--g)" stroke="none" />
        </g>
        <path d="m11 16 3-3 2 3-3 3z" fill="var(--g)" />
        <path d="M3 23h14" stroke="var(--l)" />
      </g>
    </template>
  </svg>
</template>
