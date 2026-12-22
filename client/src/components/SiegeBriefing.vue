<script lang="ts">
export const siegeMaps = [
  { id: 1, name: '潮汐群岛', art: '/siege/isles.png', feature: '涉水减速',
    resource: '果树', yieldLabel: '每棵果树', first: '西圣坛',
    attack: '水门八折召唤，西门通北桥、东门通南桥。先抢坛，再绕后。',
    defend: '走中桥抢坛，提防水门绕后。守在出口能挡住落点。' },
  { id: 2, name: '熔火裂谷', art: '/siege/caldera.png', feature: '周期喷发',
    resource: '晶矿', yieldLabel: '每处晶矿', first: '东圣坛',
    attack: '熔炉八折召唤，生命 +35%。先发重兵，再从中路夹击。',
    defend: '熔炉能强化怪物。等喷发时用冰封把重兵留在熔岩上。' },
] as const
</script>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { GAME_CONFIG } from '../../../shared/config'
import type { CardKind, SiegeCard, SiegeSpell } from '../../../shared/siege'
import { buildings, monsters, skills, skillText, spellInfo, spellsFor, tips } from '@/game/siege/cards'
import AppIcon from './AppIcon.vue'
import SiegeIcon from './SiegeIcon.vue'

const props = defineProps<{
  map: 1 | 2
  locked: boolean
  attacking: boolean
}>()
defineEmits<{ choose: [map: 1 | 2] }>()

// 大厅用出厂值，主机的实时平衡配置在进入战场时下发。
const units = GAME_CONFIG.siege
const monster = ref<CardKind>('drake')
const building = ref<CardKind>('bolt')
const offense = ref(props.attacking)
const magic = ref<SiegeSpell>()
watch(() => props.attacking, side => { offense.value=side; magic.value=undefined })
const selected = computed(() => offense.value ? monster.value : building.value)
const card = computed<SiegeCard>(()=>units[selected.value])
const battlefield = computed(() => siegeMaps[props.map - 1])
const spell = computed(()=>magic.value && spellInfo(magic.value,units))
const numbers = computed(()=>{
  const k=selected.value, u=card.value
  const stats=[['费用',u.cost],['生命',u.maxHp]]
  if (u.intervalMs) stats.push([k==='spring'?'治疗':k==='bloom'?'产出':'伤害',u.power!],['间隔',u.intervalMs/1000+'s'])
  if (u.range) stats.push([k==='spring'?'半径':'射程',u.range])
  if (u.speed) stats.push(['移速',u.speed])
  if (u.sight) stats.push(['视野',u.sight])
  return stats
})

function preview(kind: CardKind) {
  magic.value=undefined
  if (offense.value) monster.value = kind
  else building.value = kind
}
</script>

<template>
  <div class="briefing" :class="{ offense }">
    <h2 id="siege-title">{{ locked ? '本局地图' : '选择地图' }}</h2>
    <div class="maps">
      <button v-for="m in siegeMaps" :key="m.id" class="map" :aria-pressed="m.id === map"
        :disabled="locked" @click="$emit('choose', m.id)">
        <img :src="m.art" alt="" />
        <small :class="{ lava: m.id === 2 }">
          <AppIcon :name="m.id === 1 ? 'waves' : 'flame'" :size="13" />{{ m.feature }}
        </small>
        <span>{{ m.name }}</span>
        <i v-if="m.id === map"><AppIcon name="check" :size="16" /></i>
      </button>
    </div>
    <p><b>{{battlefield.first}}先开放</b>{{ attacking ? battlefield.attack : battlefield.defend }}</p>
    <div class="objective" aria-live="polite">
      <SiegeIcon :kind="map===1?'portal':'furnace'" class="emblem" />
      <div>
        <strong>{{ attacking ? '进攻者 · 限时击碎水晶' : '守护者 · 守到倒计时结束' }}</strong>
        <p v-if="attacking">在保护圈外召唤。用暗幕压制塔群，或等对方交掉守护再放陨星。</p>
        <p v-else>采集{{battlefield.resource}}建塔，远端收益翻倍。分散布防，留生命源开守护挡陨星。</p>
      </div>
    </div>
    <div class="tabs">
      <button v-for="side in [true,false]" :key="String(side)" :aria-pressed="side===offense"
        @click="offense=side; magic=undefined">{{side?'怪物':'建筑'}}图鉴</button>
      <small>默认属性 · 以对局为准</small>
    </div>
    <div class="deck">
      <button v-for="kind in (offense ? monsters : buildings)" :key="kind"
        :aria-pressed="!magic && kind === selected" @click="preview(kind)">
        <SiegeIcon :kind="kind" class="portrait" />
        {{ units[kind].name }}
        <span v-if="skills[kind]" class="skill" :title="skills[kind]" :aria-label="skills[kind]">
          <AppIcon name="zap" :size="13" />
        </span>
      </button>
    </div>
    <div class="book">
      <button v-for="id in spellsFor(offense)" :key="id" :aria-pressed="id===magic" @click="magic=id">
        <SiegeIcon :kind="id"/>{{spellInfo(id,units).name}}<small>{{spellInfo(id,units).cost}} 生命源</small>
      </button>
    </div>
    <div aria-live="polite" class="detail">
      <template v-if="spell">
        <p><b>{{spell.name}}</b>{{spell.text}}</p>
        <p>半径 {{spell.radius}} · 同阵营三种法术共用 {{units.tactics.orderCooldownMs/1000}} 秒冷却</p>
      </template>
      <template v-else>
        <div class="numbers">
          <span v-for="[label,n] in numbers" :key="label">{{label}} <strong>{{n}}</strong></span>
        </div>
        <p><b>{{card.name}}</b>{{tips[selected]}}<template v-if="offense"> · {{card.buildingsOnly?'只打建筑和水晶':'视野内遇敌转火'}}</template></p>
        <p v-if="skills[selected]"><b>{{skills[selected]}}</b>{{skillText(selected,card)}} · {{card.skillCost}} 生命源 · 冷却 {{(card.skillCooldownMs??0)/1000}} 秒</p>
        <p v-else-if="card.slowPct">减速 {{card.slowPct}}% · 持续 {{(card.slowMs??0)/1000}} 秒</p>
        <p v-else-if="card.radius">命中后对半径 {{card.radius}} 内的其他怪物造成同等伤害</p>
      </template>
    </div>
  </div>
</template>

<style scoped>
.briefing {
  --side: #78eed9;
  container-type: inline-size;
}
.offense { --side: #ffa087 }
h2 {
  margin: 0 0 12px;
  font-size: 13px;
  font-weight: 600;
  letter-spacing: 2px;
  color: var(--text-muted);
}
h2::before { content: '◆'; font-size: 11px; margin-right: 8px; color: var(--accent) }
p {
  margin: 8px 0 0;
  font-size: 12.5px;
  line-height: 1.6;
  color: var(--text-muted);
}
b { margin-right: 8px; color: var(--side) }
.maps, .deck { display: grid; gap: 8px; grid-template-columns: repeat(2, minmax(0, 1fr)) }
button {
  display: grid;
  justify-items: center;
  position: relative;
  border-radius: var(--radius-sm);
  border: 1px solid var(--border-strong);
  padding: 0;
  overflow: hidden;
  cursor: pointer;
  background: #101c38;
}
button:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px }
button:not(:disabled):hover { border-color: var(--accent) }
button:disabled { cursor: default }
button[aria-pressed=true] { color: var(--accent); border-color: currentColor; box-shadow: 0 0 0 1px currentColor }
.map { width: 100%; aspect-ratio: 2.3 }
.map small {
  position: absolute;
  display: flex;
  align-items: center;
  gap: 3px;
  top: 7px;
  left: 7px;
  border-radius: 4px;
  padding: 3px 5px;
  color: #a7efff;
  background: #07162bda;
  font-size: 11px;
  font-weight: 600;
}
.map small.lava { color: #ffc38d }
.map img { width: 100%; height: 100%; position: absolute; object-fit: cover; transition: transform .25s }
.map:hover:enabled img { transform: scale(1.06) }
.map[aria-pressed=false] img { opacity: .74 }
.map span {
  position: absolute;
  inset: auto 0 0;
  padding: 18px 0 7px;
  letter-spacing: 2px;
  background: linear-gradient(transparent,#071126ed);
  font-weight: 700;
  font-size: 14px;
  text-shadow: 0 1px 2px #070d1a;
}
.map i {
  position: absolute;
  top: 7px;
  right: 7px;
  padding: 3px;
  display: grid;
  color: var(--accent-ink);
  border-radius: 50%;
  background: var(--accent);
  box-shadow: 0 1px 6px #0a112588;
}
.objective {
  display: flex;
  align-items: center;
  gap: 10px;
  margin: 10px 0;
  padding: 8px 10px;
  border-radius: var(--radius-sm);
  background: linear-gradient(105deg, color-mix(in srgb,var(--side) 14%,transparent), #0b1933);
}
.emblem { width: 44px; flex: none; filter: drop-shadow(0 4px 5px #080c25aa) }
.objective strong { font-size: 15px; color: var(--side) }
.objective p { margin-top: 3px }
.deck { grid-template-columns: repeat(6,minmax(0,1fr)); gap: 6px }
.offense .deck { grid-template-columns: repeat(4,minmax(0,1fr)) }
.deck button {
  font-size: 12px;
  font-weight: 600;
  padding: 4px 1px 6px;
  background: radial-gradient(ellipse at 50% 32%,#345277,#11213f 73%);
}
.deck button[aria-pressed=true] { color: var(--side); background: color-mix(in srgb,var(--side) 15%,#142342) }
.skill { display: grid; position: absolute; right: 4px; top: 4px; color: var(--accent) }
.portrait { width: min(100%, 46px); transition: transform .18s }
.offense .portrait { width: min(100%, 48px) }
.tabs,.book,.numbers { display:flex; gap:6px; flex-wrap:wrap; align-items:center; margin:8px 0 }
.tabs small { margin-left:auto; font-size:11px; color:var(--text-muted) }
.tabs button,.book button { padding:5px 10px; font-size:13px; font-weight:600 }
.book button { flex:1; display:flex; align-items:center; justify-content:center; padding:4px; gap:6px }
.book .siege-icon { width:24px }
.book small { font-size:11px; color:var(--text-muted) }
.detail { padding:8px 10px; background:#0c1730; border-radius:var(--radius-sm) }
.detail p { margin:3px 0 0 }
.numbers { margin:0; gap:4px 12px; font-size:12px; color:var(--text-muted); justify-content:flex-start }
.numbers strong { color:#f5fcff }
.numbers span:first-child strong { color:#83f4cf }
@container (max-width: 430px) { .book small { display:none } }
.deck button:hover .portrait { transform: translateY(-2px) }
@container (max-width: 380px) {
  .deck { grid-template-columns: repeat(3,minmax(0,1fr)) }
  .map { aspect-ratio: 1.5 }
  .emblem { width: 40px }
  .objective { gap: 6px; padding: 8px }
  .objective strong { font-size: 14px }
}
</style>
