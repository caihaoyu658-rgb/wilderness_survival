<script lang="ts">
import { computed, ref, watchEffect } from 'vue'
import type { Role } from '../../../shared/protocol'
import SwordPortrait from './SwordPortrait.vue'
import { isSwordHero } from '@/game/animeHeroes'
import { heroSheet } from '@/game/heroes'

const sheets = new Map<Role, string>()
function sheet(role: Role) {
  if (isSwordHero(role)) return
  if (!sheets.has(role)) sheets.set(role, heroSheet(role).toDataURL())
  return sheets.get(role)
}
</script>

<script setup lang="ts">
const props = defineProps<{ role: Role; size: number; animated?: boolean }>()
const url = computed(() => sheet(props.role))
const pose = ref(0)
watchEffect(onCleanup => {
  if (!props.animated || isSwordHero(props.role) || matchMedia('(prefers-reduced-motion: reduce)').matches) return
  const cycle = [0,0,0,1,1,1,2,3,4,5,6,7,2,3,4,5,6,7,8,9,10,11,0,0,1,1,1]
  let i = 0
  const timer = window.setInterval(() => { pose.value = cycle[i++ % cycle.length] }, 95)
  onCleanup(() => window.clearInterval(timer))
})
</script>

<template>
  <SwordPortrait v-if="isSwordHero(role)" :role="role" :style="{ width: size+'px' }" />
  <span v-else aria-hidden="true" class="sprite" :style="{
    width: size+'px', height: size+'px', backgroundImage: 'url('+url+')',
    backgroundPositionX: -size*pose+'px'
  }" />
</template>

<style scoped>
.sprite { display:inline-block; flex:none; image-rendering:pixelated; background-size:auto 100%; background-repeat:no-repeat }
</style>
