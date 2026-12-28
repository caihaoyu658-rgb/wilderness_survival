<script setup lang="ts">
import { computed, ref } from 'vue'
import type { SiegeUnit, TowerAction } from '../../../shared/siege'
import { towerPaths } from '@/game/siege/guard'
import SiegeIcon from './SiegeIcon.vue'

const props=defineProps<{tower:SiegeUnit;blocked:boolean;funds:number}>()
const emit=defineEmits<{select:[action:TowerAction]}>()
const open=ref(false)
const lack=computed(()=>Math.max(0,(props.tower.upgradeCost??0)-props.funds))
const routes=computed(()=>towerPaths(props.tower))
function pick(action:TowerAction) {
  if (props.blocked || lack.value) return
  open.value=false
  emit('select',action)
}
</script>

<template>
  <button type="button" class="upgrade" :aria-expanded="open" @click="open=!open">
    {{open?'收起':'进化'}} <span><SiegeIcon kind="source"/>{{tower.upgradeCost}}</span>
  </button>
  <div v-if="open" role="group" class="fork" aria-label="建筑进化" @keydown.esc.stop="open=false">
    <div class="caption">择一进化 · 耐久 +50% · <strong v-if="lack">还差 {{lack}} 生命源</strong><template v-else>消耗 {{tower.upgradeCost}} 生命源</template></div>
    <button v-for="(entry,i) in routes" :key="entry[0]" type="button" :disabled="blocked || !!lack"
      :class="i===0?'path-a':'path-b'" @click="pick(i===0?'pathA':'pathB')">
      <b>{{i===0?'◆':'✧'}} {{entry[0]}}</b>
      <small>{{entry[1]}}</small>
    </button>
    <button type="button" class="classic" :disabled="blocked || !!lack" @click="pick('upgrade')">
      常规强化 · {{tower.kind==='wall'?'仅提高耐久':'基础效能也提高约 50%'}}
    </button>
  </div>
</template>

<style scoped>
.fork { position:absolute; z-index:4; right:5px; bottom:calc(100% + 5px); width:min(365px,94vw);
  display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:6px; padding:9px; max-height:63vh; overflow:auto;
  border:1px solid #a3b9ba; border-radius:13px; background:linear-gradient(150deg,#173b48fa,#171931fa);
  box-shadow:0 6px 24px #030d1b90; font-size:12px }
.fork .caption,.fork .classic { grid-column:1/-1; color:#f2deab; text-align:center; padding:3px 0; font-size:12px; background:none; border:0; display:block }
.fork button:not(.btn) { display:flex; flex-direction:column; align-items:center; justify-content:center; white-space:normal;
  height:auto; min-height:40px; font-size:13px; color:#a5fff2; background:#103743; border:1px solid #4e908b; gap:4px; padding:6px }
.fork button.path-b { color:#f0ccff; background:#2e254b; border-color:#a27bbe }
.fork button.classic { color:#efdaac; background:#242938; border-color:#786043; min-height:32px }
.fork button:hover:not(:disabled),.fork button:focus-visible { border-color:#ffe488 }
.fork strong { color:#ff9579 }
.fork small { font-size:12px; line-height:1.35; color:#d6e9f2 }
</style>
