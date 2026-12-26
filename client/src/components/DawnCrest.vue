<script setup lang="ts">
import SiegeIcon from './SiegeIcon.vue'
defineProps<{ kind:'drake'|'core'; quiet:boolean; muted:boolean }>()
</script>

<template>
  <div aria-hidden="true" class="dawn-crest" :class="{fire:kind==='drake',quiet,muted}">
    <svg viewBox="0 0 336 106" fill="none" stroke="currentColor" stroke-linejoin="round">
      <g transform="translate(168 54)">
        <circle r="42" stroke-opacity=".35"/>
        <circle r="47" stroke-dasharray="1 5.15" stroke-width="2"/>
        <path d="M0 -51 5 -43 0 -34 -5 -43Z M0 49 4 43 0 37 -4 43Z" fill="var(--ink)"/>
        <g v-for="side in [1,-1]" :key="side" :transform="'scale('+side+' 1)'">
          <path d="M12 -42 A44 44 0 0 1 42 -12 M42 12 A44 44 0 0 1 12 42" stroke-width="2"/>
          <path d="M43 -10 Q80 5 148 -27 Q123 1 69 10 L47 5" fill="currentColor" fill-opacity=".11"/>
          <path d="M52 0 Q90 1 133 -19 M53 10 Q86 20 125 -2 Q93 25 65 22 L48 14" stroke-opacity=".9"/>
          <path d="M39 24 Q61 37 87 25 Q65 43 39 24Z M46 -3 52 2 46 7 40 2Z" fill="currentColor"/>
          <path d="M86 -13 Q117 -22 132 -33 M144 -7 161 -12 M98 22 111 15" stroke-opacity=".55"/>
          <path d="M76 -24 78 -17 85 -15 78 -13 76 -6 74 -13 67 -15 74 -17Z" fill="var(--light)" stroke="none"/>
          <circle cx="118" cy="10" r="1.5" fill="currentColor"/>
          <circle cx="137" cy="-36" r="1"/>
        </g>
      </g>
    </svg>
    <SiegeIcon class="jewel" :kind="kind"/>
  </div>
</template>

<style scoped>
.dawn-crest {
  --light:#9ff6ff; color:#f6ce87; position:relative; display:grid; place-items:center;
  width:min(100%,336px,34dvh); aspect-ratio:336/106; margin:auto;
  background:radial-gradient(ellipse closest-side,color-mix(in srgb,var(--light) 29%,transparent),transparent 98%);
}
.fire { --light:#ffb26f }
.muted { color:#93b4ca; --light:#94bed2 }
svg { position:absolute; width:100%; height:100%; inset:0 }
.jewel { position:relative; width:21%; filter:drop-shadow(0 0 8px color-mix(in srgb,var(--light) 48%,transparent)) }
@media (prefers-reduced-motion:no-preference) {
  .dawn-crest:not(.quiet) svg { animation:unfold .46s ease-out both }
  .dawn-crest:not(.quiet) .jewel { animation:rise .35s ease-out both }
}
@keyframes unfold { from { opacity:0; transform:scaleX(.76) } }
@keyframes rise { from { opacity:.15; transform:translateY(5px) scale(.86) } }
</style>
