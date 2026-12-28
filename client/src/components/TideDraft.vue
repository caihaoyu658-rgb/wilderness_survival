<script setup lang="ts">
import type { TideKey, TideState } from '../../../shared/siege'
import { ranks, tiers, tideCards } from '@/game/siege/tides'
import SiegeIcon from './SiegeIcon.vue'

defineProps<{ tides: TideState; attacking: boolean; shared?:boolean }>()
const emit = defineEmits<{ pick: [key: TideKey] }>()
</script>

<template>
  <section class="tides" role="dialog" aria-modal="true" aria-label="选择潮印">
    <div class="edition">借来的黎明 <i>◆</i> 第 {{ tides.round }} 次潮汐</div>
    <h2>{{shared?'双守共选 · 先确认者生效':'留下一枚潮印'}}</h2>
    <p>战场已暂停 · 强化我方至本局结束 · {{ Math.ceil((tides.wait ?? 0)/1000) }} 秒后自动选第一枚</p>
    <div class="options">
      <button v-for="(key, i) in tides.offers" :key="key" :data-rank="ranks[key]??0" type="button" @click="emit('pick',key)">
        <kbd>{{ i + 1 }}</kbd>
        <SiegeIcon class="seal" :kind="tideCards[key].icon"/>
        <b>{{ tideCards[key].name }}</b>
        <strong>{{tiers[ranks[key]??0]}}</strong>
        <span>{{ key === 'stride' ? (attacking ? '兽群移速 +20%' : '英雄移速 +20%') : tideCards[key].detail }}</span>
      </button>
    </div>
    <div class="fuse"><i :style="{width:(tides.wait ?? 0)/100+'%'}"></i></div>
    <small v-if="tides.picked.length">已持有 · {{ tides.picked.map(k=>tideCards[k].name).join(' / ') }}</small>
  </section>
</template>

<style scoped>
.tides { width:min(680px,94vw); max-height:94%; padding:clamp(10px,3vw,24px); overflow:auto; text-align:center;
  color:#f8e3b8; border:1px solid #bb925f; border-radius:18px; background:radial-gradient(ellipse at center top,#214551,#0b1c2d 74%);
  box-shadow:inset 0 0 0 4px #0c1a29, inset 0 0 0 5px #c6925440,0 20px 60px #070b17a0 }
.edition { color:#a1e8e1; letter-spacing:2px; font-size:12px }
.edition i { color:#e9ae67 }
h2 { margin:6px 0; font:700 clamp(18px,3vw,26px) Georgia,'Songti SC',serif; letter-spacing:4px }
p { margin:6px 0 14px; font-size:13px; color:#c2d7df; line-height:1.5 }
.options { display:grid; grid-template-columns:repeat(3,minmax(0,1fr)); gap:10px }
.options button { display:flex; position:relative; flex-direction:column; gap:8px; align-items:center; justify-content:center; min-width:0; padding:12px;
  border-radius:12px; background:linear-gradient(#234350,#122638); color:#ffe1a7; border:1px solid #62948d; cursor:pointer }
.options button:hover,.options button:focus-visible { border-color:#ffe19a; background:linear-gradient(#41575b,#203348); box-shadow:inset 0 0 12px #ffcc7033 }
.seal { width:clamp(42px,9vh,72px); filter:drop-shadow(0 3px 6px #08182f) }
kbd { position:absolute; left:10px; top:8px; font:12px var(--mono); color:#a1e8e1 }
b { font-size:18px; letter-spacing:2px }
.options span { color:#dfebf1; font-size:13px; line-height:1.6 }
.fuse { height:3px; background:#0e1323; margin:14px 0 6px }
.fuse i { display:block; height:100%; background:linear-gradient(90deg,#57c9bf,#ffdc84) }
@media (max-width:520px) {
  .options {grid-template-columns:1fr}
  .options button {flex-direction:row; justify-content:start; text-align:left; padding:7px}
  b { font-size:15px; flex:none }
  kbd { display:none }
}
@media (max-height:420px) {
  .edition {display:none}
  .tides {padding:10px}
  .options button {gap:3px; padding:7px}
  p {margin:3px 0 6px}
}
.options button { --stone:#e1eceb; border-color:var(--stone); box-shadow:inset 0 -28px 42px -45px var(--stone) }
.options [data-rank="1"] { --stone:#6dd6ff }
.options [data-rank="2"] { --stone:#ce9eff }
.options [data-rank="3"] { --stone:#ffce66 }
.options [data-rank="4"] { --stone:#ff8a89 }
.options strong { color:var(--stone); font-size:11px; letter-spacing:2px }
</style>
