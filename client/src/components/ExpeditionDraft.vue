<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import type { CampaignState, PerkPick, RunState } from '../../../shared/protocol'
import { perks } from '@/game/expedition'
import AppIcon from './AppIcon.vue'

const props = defineProps<{ state: CampaignState; run: RunState; left: number }>()
const emit = defineEmits<{ pick: [key: PerkPick]; leave: [] }>()
const pending = ref(false)
const replace = computed(() => props.run.perks?.length === 3 ? props.run.perks[0] : undefined)
const ready = computed(() => props.state.runs.filter(p => p.picked).length)
function choose(key: PerkPick) {
  if (pending.value || props.run.picked || props.left <= 0) return
  pending.value = true
  emit('pick', key)
}
function onKey(event: KeyboardEvent) {
  if (event.repeat || event.altKey || event.ctrlKey || event.metaKey || event.isComposing) return
  if (!/^[0-3]$/.test(event.key)) return
  const key = event.key === '0' && replace.value ? 'keep' : props.run.offers?.[Number(event.key) - 1]
  if (key) choose(key)
}
onMounted(() => window.addEventListener('keydown', onKey))
onBeforeUnmount(() => window.removeEventListener('keydown', onKey))
</script>

<template>
  <div class="veil">
    <section class="draft" role="dialog" aria-modal="true" aria-labelledby="draft-title">
      <header>
        <span>第 {{ state.level }} 关 · {{ state.levelName }}　/　第 {{ state.wave + 1 }} 波</span>
        <button type="button" @click="emit('leave')">退出远征</button>
      </header>
      <div class="timer" aria-hidden="true"><i :style="{ transform: 'scaleX(' + Math.min(1, left / 10) + ')' }"></i></div>
      <h2 id="draft-title">{{ run.picked ? '强化已锁定' : pending ? '正在确认选择' : '选择你的星火' }} <em :class="{ urgent: left <= 3 }">{{ left }}s</em></h2>
      <p v-if="state.wave === 0" class="objective">{{ state.levelDesc }}</p>
      <p v-if="run.picked" role="status">{{ run.picked === 'keep' ? '保留原组合' : '已获得「' + perks[run.picked].name + '」' }} · 全队 {{ ready }}/{{ state.runs.length }} 已就绪</p>
      <p v-else-if="replace">选新星火将替换最早的「{{ perks[replace].name }}」，超时保留原组合。</p>
      <p v-else>三选一 · 最多携带三枚 · 超时自动选择第一张</p>
      <div class="deck">
        <button v-for="(key, index) in run.offers" :key="key" class="card" type="button"
          :style="{ '--tone': perks[key].color }" :class="{ chosen: key === run.picked }"
          :disabled="pending || !!run.picked || !left" @click="choose(key)">
          <kbd>{{ index + 1 }}</kbd>
          <AppIcon :name="perks[key].icon" :size="29" />
          <b>{{ perks[key].name }}</b><span>{{ perks[key].text }}</span>
        </button>
      </div>
      <footer>
        <span v-if="run.perks?.length">携带：{{ run.perks.map(k => perks[k].name).join(' · ') }}</span>
        <span v-else>仅本次远征生效，重试时回到本关开场前的组合。</span>
        <button v-if="replace && !run.picked" class="keep" type="button" :disabled="pending || !left" @click="choose('keep')"><kbd>0</kbd> 保留原组合</button>
      </footer>
    </section>
  </div>
</template>

<style scoped>
.veil {
  position:absolute; inset:0; z-index:68; display:flex; overflow:auto; touch-action:pan-y;
  padding:12px; background:radial-gradient(ellipse at center,#14274db8,#070e22ed);
}
.draft {
  margin:auto; width:min(100%,690px); border:1px solid #a28c61; border-radius:18px;
  background:linear-gradient(148deg,#192e49fa,#10192ff7); box-shadow:0 16px 48px #050b2099;
  color:#e6f3ff; padding:clamp(14px,3vw,26px); text-align:center;
}
header,footer { display:flex; align-items:center; flex-wrap:wrap; justify-content:space-between; gap:8px; color:#a6c7df; font-size:13px }
button { font:inherit; cursor:pointer; color:inherit; background:none; border:0; padding:5px }
button:disabled { cursor:default }
h2 { color:#ffe4a6; margin:8px 0; letter-spacing:2px }
em { color:#8cf4dc; font:bold 18px var(--mono) }
em.urgent { color:#ffad85 }
.timer { height:3px; margin-top:8px; border-radius:4px; overflow:hidden; background:#48608050 }
.timer i { display:block; height:100%; transform-origin:left; background:linear-gradient(90deg,#feb678,#ffdf9d,#84ecd1) }
.objective { color:#ffdfa1; line-height:1.5; margin-bottom:5px }
kbd { font:12px var(--mono); padding:2px 5px; border:1px solid currentColor; border-radius:4px }
.card kbd { position:absolute; left:8px; top:8px }
@media(pointer:coarse),(max-width:540px) { kbd { display:none } }
p { color:#bfd1e2; font-size:14px; margin:0 }
.deck { display:grid; grid-template-columns:repeat(3,1fr); gap:12px; margin:18px 0 }
.card {
  position:relative; display:flex; flex-direction:column; align-items:center; gap:12px; border:1px solid #496581; border-radius:12px;
  color:var(--tone); background:linear-gradient(#213958,#12223c); padding:22px 14px;
}
.card:not(:disabled):hover,.card:focus-visible,.card.chosen { border-color:var(--tone); box-shadow:inset 0 0 0 1px var(--tone); background:#243f5e }
.card:disabled:not(.chosen) { opacity:.65 }
.card b { font-size:19px }
.card span { font-size:13px; line-height:1.6; color:#e1edfa }
.keep { color:#ffde94; border:1px solid #a28c61; padding:7px 16px; border-radius:9px }
@media(max-width:540px) {
  .deck { grid-template-columns:1fr; gap:8px; margin:12px 0 }
  .card { display:grid; grid-template-columns:30px 40px 1fr; text-align:left; gap:8px; padding:12px 8px }
  .card b { font-size:16px }
}
@media(max-height:460px) {
  .draft { padding:10px 14px }
  h2 { font-size:18px; margin:2px 0 }
  .deck { margin:8px 0 }
  .card { padding:7px; gap:4px }
  .card b { font-size:15px }
  .card span,header,footer,p { font-size:12px }
}
</style>
