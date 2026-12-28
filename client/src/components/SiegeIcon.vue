<script setup lang="ts">
import { computed } from 'vue'
import SwordPortrait from './SwordPortrait.vue'
import { isSwordHero } from '@/game/animeHeroes'
import { extraGuardian, region } from '@/game/siege/cards'
const props = defineProps<{ kind: string }>()
const icon = computed(() => {
  const guardian = extraGuardian(props.kind)
  if (guardian) return { backgroundImage: 'url(' + guardian.toDataURL() + ')', backgroundSize: 'contain' }
  const { file,x,y,w,h,width,height } = region(props.kind)
  return {
    backgroundImage: 'url(/siege/' + file + '.webp)',
    backgroundSize: (100*width/w) + '% ' + (100*height/h) + '%',
    backgroundPosition: (100*x/(width-w)) + '% ' + (100*y/(height-h)) + '%',
  }
})
</script>
<template>
  <SwordPortrait v-if="isSwordHero(kind)" :role="kind" class="siege-icon" />
  <span v-else aria-hidden="true" class="siege-icon" :style="icon"></span>
</template>
<style scoped>
.siege-icon { display: inline-block; aspect-ratio: 1; background-repeat: no-repeat; pointer-events: none; flex-shrink: 0 }
</style>
