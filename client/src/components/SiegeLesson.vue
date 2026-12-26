<script setup lang="ts">
import { computed, onBeforeUnmount, ref } from 'vue'
import { lessonInput, lessonTick, newLesson, nextMove } from '@/game/siege/lesson'
import ModalShell from './ModalShell.vue'
import SiegeIcon from './SiegeIcon.vue'

defineEmits<{ close: [] }>()
const s = ref(newLesson(false))
const unit = computed(()=>s.value.attack ? 'wolf' : 'bolt')
const spell = computed(()=>s.value.attack ? 'drum' : 'ice')
const placed = computed(()=>!['card','place'].includes(s.value.step))
const live = computed(()=>s.value.step==='resolve')
let timer: number | undefined
function reset(attack: boolean) {
  clearInterval(timer)
  s.value=newLesson(attack)
}
function act(target:'unit'|'spell'|'ring') {
  if (!lessonInput(s.value,target) || !live.value) return
  timer=window.setInterval(()=>{
    lessonTick(s.value)
    if (!live.value) clearInterval(timer)
  },180)
}
onBeforeUnmount(()=>clearInterval(timer))
</script>

<template>
  <ModalShell title="水晶攻防 · 初渡" @close="$emit('close')">
    <div class="primer" :class="{ raid:s.attack }">
      <div class="choose">
        <button :aria-pressed="!s.attack" @click="reset(false)">守灯人 · 建塔守晶</button>
        <button :aria-pressed="s.attack" @click="reset(true)">逐火人 · 召唤攻城</button>
      </div>
      <div class="lane">
        <svg viewBox="0 0 600 210" preserveAspectRatio="none" aria-hidden="true">
          <defs>
            <linearGradient id="sea"><stop stop-color="#244544"/><stop offset=".48" stop-color="#136479"/><stop offset="1" stop-color="#13383f"/></linearGradient>
            <pattern id="bridge" width="15" height="44" patternUnits="userSpaceOnUse">
              <rect width="13" height="44" rx="1" fill="#947052" />
            </pattern>
          </defs>
          <rect width="600" height="210" fill="url(#sea)"/>
          <path d="M0 0H164L146 43L185 84L186 135L135 170L145 210H0Z M600 0H426L412 62L342 95L348 145L413 168L418 210H600Z" fill="#3a6054" stroke="#81b7a0" stroke-width="7"/>
          <path d="M30 130H570" stroke="#193645" stroke-width="50" stroke-linecap="round"/>
          <path d="M30 130H570" stroke="url(#bridge)" stroke-width="40" stroke-linecap="round"/>
          <path d="M68 130H470" stroke="#feebae" stroke-width="2" stroke-dasharray="5 9"/>
          <ellipse cx="505" cy="114" rx="158" ry="109" fill="#9ceced18" stroke="#b5fafa" stroke-dasharray="7 7"/>
        </svg>
        <span class="edge">西岸　›　›　›</span>
        <span class="edge end">晨晶保护圈</span>
        <div v-if="live" class="magic"></div>
        <div v-if="s.crystal" class="piece crystal"><SiegeIcon kind="core"/><meter :value="s.crystal" max="24" aria-label="晨晶生命"/></div>
        <div v-if="!s.attack && placed" class="piece tower"><SiegeIcon kind="bolt"/></div>
        <div v-if="s.wolfHp && (!s.attack || placed)" class="piece wolf" :style="{left:s.wolfX+'%'}">
          <SiegeIcon kind="wolf"/><meter :value="s.wolfHp" max="50" aria-label="风狼生命"/>
        </div>
        <button v-if="s.step==='place' || s.step==='aim'" class="mark"
          :class="s.step==='aim'?'center':s.attack?'start':'near'" @click="act('ring')"
          :aria-label="s.step==='aim'?'在桥上施法':s.attack?'在西岸召唤':'在晨晶旁建塔'">＋</button>
      </div>
      <p role="status">{{ nextMove(s) }}</p>
      <div v-if="s.step!=='done'" class="actions">
        <button :disabled="s.step!=='card'" @click="act('unit')">
          <SiegeIcon :kind="unit"/> ① {{s.attack?'风狼':'星矢塔'}}
        </button>
        <button :disabled="s.step!=='spell'" @click="act('spell')">
          <SiegeIcon :kind="spell"/> ② {{s.attack?'战鼓':'冰封'}}
        </button>
      </div>
      <div v-else class="actions">
        <button @click="reset(!s.attack)">换边试试</button>
        <button @click="$emit('close')">结束教学</button>
      </div>
      <small>本地教学沙盘 · 简化路线与数值，不记任务。实战入口：大厅 → 水晶攻防 → 人机速战。</small>
    </div>
  </ModalShell>
</template>

<style scoped>
.primer { --tint:#90f4e4; padding:clamp(10px,3vw,22px); text-align:center; display:grid; gap:14px }
.raid { --tint:#ffca87 }
.choose,.actions { display:flex; gap:8px; justify-content:center }
button { background:#102237; border:1px solid #506174; color:#ccdae9; border-radius:10px; cursor:pointer; min-height:44px; padding:8px 12px }
.choose button { font-size:clamp(12px,2vw,15px); flex:1; padding:6px }
button[aria-pressed="true"], .actions button:not(:disabled), .mark {
  border-color:var(--tint); color:var(--tint); background:#213744; box-shadow:inset 0 0 12px #98fff017
}
.actions button { display:flex; align-items:center; justify-content:center; gap:6px; min-width:36%; font-size:14px }
button:disabled { opacity:.55; cursor:default }
button:hover:not(:disabled) { filter:brightness(1.24) }
.lane { position:relative; isolation:isolate; height:clamp(150px,30vh,265px); overflow:hidden; border:1px solid #8ec6c383; border-radius:13px; box-shadow:0 6px 14px #050b1566 }
svg { position:absolute; inset:0; width:100%; height:100%; z-index:-1 }
.edge { position:absolute; left:3%; top:6%; color:#ffe8aa; font-size:12px; text-shadow:0 2px 2px #061628 }
.edge.end { left:auto; right:3%; color:#dcffff }
.piece,.mark { position:absolute; transform:translate(-50%,-50%); display:grid; place-items:center }
.piece { width:clamp(40px,11%,78px); pointer-events:none }
.piece .siege-icon { width:100%; filter:drop-shadow(0 4px 3px #081423) }
.actions .siege-icon { width:32px }
.crystal { top:53%; left:85% }
.tower,.near { top:41%; left:66% }
.wolf,.start { top:58%; left:12% }
.center { top:60%; left:42% }
.mark { width:48px; height:48px; border-radius:50%; font-size:22px; padding:0; outline:2px dashed var(--tint); outline-offset:5px }
.magic { position:absolute; top:32%; left:24%; width:36%; height:53%; background:#17394d77; border-radius:50%; border:2px solid var(--tint); box-shadow:inset 0 0 22px var(--tint) }
meter { width:88%; height:10px }
p { font-size:15px; color:#ffdfaa; margin:0; line-height:1.6 }
small { font-size:12px; color:#aec5d2; line-height:1.5 }
@media (prefers-reduced-motion:no-preference) {
  .wolf {transition:left .17s linear}
  .mark { animation:shine .8s infinite alternate }
  @keyframes shine { to {outline-offset:10px; background:#415b56} }
}
</style>
