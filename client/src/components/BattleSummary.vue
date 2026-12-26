<script setup lang="ts">
import { computed } from 'vue'
import { accolade, type BattleLog } from '@/game/battleLog'
import AppIcon from '@/components/AppIcon.vue'

const props = defineProps<{ log: BattleLog; cooperative?: boolean }>()
const title = computed(() => accolade(props.log))
</script>

<template>
  <section class="summary" aria-label="个人战报">
    <div>个人战报 · 入场后累计
      <strong v-if="title"><AppIcon name="crown" :size="13" />{{ title }}</strong>
    </div>
    <dl>
      <div><dt>造成伤害</dt><dd>{{ log.dealt }}</dd></div>
      <div><dt>承受伤害</dt><dd>{{ log.taken }}</dd></div>
      <div><dt>最高连杀</dt><dd>{{ log.best }}</dd></div>
      <div><dt>{{ cooperative ? '救援' : '击败' }}</dt><dd>{{ cooperative ? log.rescues : log.kills }}</dd></div>
    </dl>
    <div class="duet" v-if="log.bestRelay >= 2">
      <AppIcon name="swords" :size="13" /> 小队最佳接力 <b>×{{ log.bestRelay }}</b>
    </div>
  </section>
</template>

<style scoped>
.summary {
  width:100%; margin:0 0 12px; padding:9px 10px; border:1px solid #739cc544; border-radius:10px;
  color:#b1c7e5; background:linear-gradient(110deg,#102342,#111d35); font-size:12px; flex:none;
}
.summary > div,strong { display:flex; align-items:center; gap:5px; flex-wrap:wrap }
.summary > div { justify-content:space-between }
strong { color:#ffda88 }
.summary .duet { margin-top:6px; padding-top:6px; border-top:1px solid #739cc533; justify-content:center; color:#8ff7db }
.duet b { color:#ffe493 }
dl { display:grid; grid-template-columns:repeat(4,1fr); text-align:center; margin:7px 0 0 }
dl div + div { border-left:1px solid #739cc533 }
dd { color:#f3f7ff; margin:3px 0 0; font:bold 15px var(--mono) }
dl div:first-child dd { color:#8efbe4 }
@media(max-width:440px),(max-height:480px) {
  .summary { padding:5px; font-size:11px; margin-bottom:6px }
  dd { font-size:13px }
}
</style>
