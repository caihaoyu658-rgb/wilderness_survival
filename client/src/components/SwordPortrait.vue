<script setup lang="ts">
import { portraitStyle, portraitUrl, type SwordHero } from '@/game/animeHeroes'

defineProps<{ role: SwordHero }>()
</script>

<template>
  <span class="portrait-crop" aria-hidden="true" :style="portraitStyle(role)">
    <img :src="portraitUrl(role)" alt="" decoding="async" draggable="false" />
  </span>
</template>

<style scoped>
.portrait-crop {
  position:relative;
  display:inline-block;
  flex:none;
  aspect-ratio:1;
  overflow:hidden;
  border-radius:var(--crop-radius,50%);
  background:#13233e;
}
img {
  position:absolute;
  left:var(--crop-x,50%);
  top:var(--crop-y,45%);
  width:var(--crop-zoom,390%);
  max-width:none;
  height:auto;
  transform:translate(calc(-1 * var(--face-x)), calc(-1 * var(--face-y)));
  pointer-events:none;
}
</style>
