<script lang="ts">
export const siegeMaps = [
  { id: 1, name: '潮汐群岛', art: '/siege/isles.webp', feature: '涉水减速',
    resource: '果树', yieldLabel: '每棵果树', first: '西圣坛',
    attack: '水门八折召唤，西门通北桥、东门通南桥。先抢坛，再绕后。',
    defend: '走中桥抢坛，提防水门绕后。守在出口能挡住落点。' },
  { id: 2, name: '熔火裂谷', art: '/siege/caldera.webp', feature: '周期喷发',
    resource: '晶矿', yieldLabel: '每处晶矿', first: '东圣坛',
    attack: '熔炉八折召唤，生命 +35%。先发重兵，再从中路夹击。',
    defend: '熔炉能强化怪物。等喷发时用冰封把重兵留在熔岩上。' },
  { id:3, name:'霜河哨所', art:'/siege/isles.webp', feature:'冰河 · 秘藏',
    resource:'果树',yieldLabel:'每棵果树',first:'东圣坛',
    attack:'从浮冰两翼穿门奇袭，抢夺限时补给。',defend:'先向东南占坛，留意北岸和南岸出口。' },
  { id:4, name:'赤沙遗城', art:'/siege/caldera.webp', feature:'热砂 · 秘藏',
    resource:'晶矿',yieldLabel:'每处晶矿',first:'西圣坛',
    attack:'高地熔炉强化前排，配合热砂爆发推进。',defend:'东西两翼争坛，北矿与南矿可轮流采集。' },
  { id:5, name:'长夜灯塔', art:'/siege/isles.webp', feature:'夜巡 · 生存',
    resource:'果树',yieldLabel:'每棵果树',first:'东圣坛',
    attack:'真人进攻为自由攻城。改选守灯人和人机进攻者可挑战生存。',defend:'人机进攻触发夜巡，每三波有精英。选 2 守 1 攻可与好友并肩。' },
] as const
</script>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { ledger, crest } from '@/game/siege/pact'
import { historyFor, nights, recordBook } from '@/game/siege/stream'
import { getCurrentUser } from '@/services/auth'
import { GAME_CONFIG } from '../../../shared/config'
import type { CardKind, SiegeCard, SiegeSpell } from '../../../shared/siege'
import { buildings, monsters, skills, skillText, spellInfo, spellsFor, tips } from '@/game/siege/cards'
import AppIcon from './AppIcon.vue'
import SiegeIcon from './SiegeIcon.vue'
import { archive, covenant, faction, letters, letterFor, postscript } from '@/game/siege/dawn'

const recent=historyFor(getCurrentUser()?.username??'')
const book=recordBook(recent)
const career=ledger(getCurrentUser()?.username??'')
const badge=crest(career)
const daily=career.board.filter(e=>e.day===career.board[0]?.day).slice(0,6)
const props = defineProps<{
  map: 1 | 2 | 3 | 4 | 5
  expandedMaps: boolean
  locked: boolean
  attacking: boolean
}>()
defineEmits<{ choose: [map: 1 | 2 | 3 | 4 | 5] }>()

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
const expanded = ref(false)
const found = ref(archive())
const note = computed(() => letterFor(props.map===2 || props.map===4 ? 2 : 1, props.attacking))
const collected = (id: string) => found.value.some(l => l.id === id)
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
    <div class="prologue">
      <h3>借来的黎明</h3>
      <p>{{ covenant }}</p>
      <details @toggle="found = archive()">
        <summary>两岸来信 · {{ found.length }}/4 <span>{{ found.length === 4 ? '第八夜已解锁' : '查看信匣' }}</span></summary>
        <p>在两张地图各以攻守双方身份正常完赛，集齐四封信解锁「第八夜」。胜负都算，人机也可以。只保存在本浏览器，需新版主机支持。</p>
        <div v-for="l in letters" :key="l.id" class="letter">
          <small>{{ siegeMaps[l.map - 1].name }} · {{ faction(l.attack) }}</small>
          <strong>{{ collected(l.id) ? l.title : '尚未抵达' }}</strong>
          <p v-if="collected(l.id)">{{ l.text }}</p>
        </div>
        <div v-if="found.length === letters.length" class="letter"><b>尾声 · 第八夜</b><p>{{ postscript }}</p></div>
      </details>
    </div>
    <h2 id="siege-title">{{ locked ? '本局地图' : '选择地图' }}</h2>
    <div class="maps">
      <button v-for="m in siegeMaps.slice(0,expandedMaps?5:2)" :key="m.id" class="map" :aria-pressed="m.id === map"
        :disabled="locked" @click="$emit('choose', m.id)">
        <img v-if="expanded" :src="m.art" alt="" decoding="async" />
        <svg v-else viewBox="0 0 220 96" preserveAspectRatio="xMidYMid slice" aria-hidden="true" class="panorama">
          <g v-if="m.id!==2 && m.id!==4">
            <path fill="#418397" d="M0 44 39 23 67 46 84 36 122 53 182 22 220 37V96H0Z"/>
            <circle cx="135" cy="36" r="18" fill="#ffe1a7"/>
            <path fill="#185069" d="M0 42 42 34 68 55H160L198 27 220 48V96H0Z"/>
            <path fill="#44a3aa" d="M0 55H220V96H0Z"/>
            <path stroke="#ffdda3" stroke-width="2" d="M122 57h26m-11 4h17m-42 4h24m-12 4h26"/>
            <path fill="#102f48" d="M0 52 27 45 54 47 56 25H63L65 50 88 58 0 72ZM51 26 60 18 68 26ZM158 61 198 44 220 42V71Z"/>
            <path fill="#ffdc89" d="M57 28h5v6h-5zM98 53h15l-4 4h-8zM104 39v12h-7z"/>
          </g>
          <g v-else>
            <circle cx="128" cy="34" r="22" fill="#ffc580"/>
            <path fill="#be513d" d="M0 35 50 45 72 28 107 58 160 43 181 22 220 41V96H0Z"/>
            <path fill="#512941" d="M0 33 35 49 53 32 81 39 98 57 150 50 167 20 196 43 220 36V96H0Z"/>
            <path fill="#ff9147" d="M67 38 79 45 76 49 100 62 142 56 162 44 165 33 173 47 161 48 154 56 113 66 162 74 101 90 46 75 92 64 71 55Z"/>
            <path fill="#241d35" d="M0 45 50 54 68 70 97 79 0 96ZM220 50 190 53 172 67 132 88 220 96Z"/>
            <path stroke="#291c30" stroke-width="2" fill="none" d="M43 37Q117 58 181 31M111 46v8h9v-9"/>
          </g>
        </svg>
        <small :class="{ lava: m.id === 2 || m.id === 4 }">
          <AppIcon :name="m.id === 2 || m.id === 4 ? 'flame' : 'waves'" :size="13" />{{ m.feature }}
        </small>
        <span>{{ m.name }}</span>
        <i v-if="m.id === map"><AppIcon name="check" :size="16" /></i>
      </button>
    </div>
    <p><b>{{battlefield.first}}先开放</b>{{ attacking ? battlefield.attack : battlefield.defend }}</p>
    <div class="objective" aria-live="polite">
      <SiegeIcon v-if="expanded" :kind="map===2 || map===4?'furnace':'portal'" class="emblem" />
      <AppIcon v-else :name="attacking?'swords':'shield'" :size="24" />
      <div>
        <strong>{{ attacking ? '逐火人 · 限时击碎晨晶' : '守灯人 · 守到倒计时结束' }}</strong>
        <p class="oath">“{{ note.oath }}”</p>
        <p v-if="attacking">在保护圈外召唤。渡灯出现时，让怪物沿中路护送，抢下灯火可直接伤害晨晶。</p>
        <p v-else>采集{{battlefield.resource}}建塔。渡灯出现时，跟住光圈夺取生命源，或留在晶旁开守护减伤。</p>
      </div>
    </div>
    <button class="atlas-switch" :aria-expanded="expanded" @click="expanded=!expanded">
      {{ expanded ? '收起实景与图鉴' : '查看实景地图与卡牌图鉴' }} {{ expanded ? '−' : '+' }}
    </button>
    <template v-if="expanded">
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
    </template>
    <details v-if="recent.length" class="history">
      <summary>本机战绩 · 近 {{recent.length}} 局 · 限时 {{book.wins}} 胜 / {{book.timed}} 局</summary>
      <p v-if="career.last">本机夜巡 · <b :style="{color:badge.color}">✧ {{badge.title}}</b> · 累计首领 {{career.bosses}} · 最高 {{career.chain}} 连斩
        <br>3 连斩、累计击败 3 名首领、绝境反胜，点亮不同阶的英雄光环，仅改变本机外观。</p>
      <div v-if="daily.length" class="partners">
        <b>每日搭档榜 · {{daily[0]?.day}} · 本机各阵容最高分</b>
        <div v-for="(r,i) in daily" :key="i">{{r.team}} {{r.mate}} · {{r.score}} 分</div>
      </div>
      <p v-if="book.marks.length" class="medals"><span v-for="mark in book.marks" :key="mark">{{mark}}</span></p>
      <div v-if="book.best.some(Boolean)" class="best">
        <b>夜巡最高</b>
        <span v-for="(wave,i) in book.best" v-show="wave" :key="i"> · {{nights[i]}}第 {{wave}} 波</span>
      </div>
      <div v-if="book.partners.length" class="partners">
        <b>双守搭档 · 按共同胜场排序</b>
        <div v-for="(p,i) in book.partners" :key="p.name">
          {{i+1}}. {{p.name}} · {{p.games}} 场 · {{p.wins}} 胜
          <span v-if="p.waves"> · 无尽第 {{p.waves}} 波</span>
        </div>
      </div>
      <div v-for="r in recent" :key="r.time" class="match">
        <time>{{new Date(r.time).toLocaleDateString()}}</time>
        <b>{{r.night===3?'无尽':r.win?'胜':'负'}}</b> {{siegeMaps[r.map-1]?.name}} · {{r.attack?'进攻':'防守'}} · 晨晶 {{r.hp}}
        <span v-if="r.wave!==undefined"> · {{r.night!==undefined && r.night!==3?nights[r.night]:''}}第 {{r.wave}} 波</span>
        <div v-if="r.hits!==undefined">伤害 {{r.hits}}<span v-if="!r.attack"> · 采集 {{r.harvest}}</span>
          <b v-if="r.mvp"> · 守方 MVP</b><span v-if="r.mate"> · 搭档 {{r.mate}}</span>
        </div>
      </div>
    </details>
  </div>
</template>

<style scoped>
.briefing {
  --side: #78eed9;
  container-type: inline-size;
}
.offense { --side: #ffa087 }
.prologue {
  margin:0 0 16px; padding:14px 16px 10px; border:1px solid #d7995252; border-radius:12px;
  background:radial-gradient(ellipse at 90% -50%,#e0a76c44,transparent 65%),linear-gradient(120deg,#1e243c,#0e2036);
}
.prologue h3 { margin:0; font:700 21px/1.3 Georgia,'Songti SC',SimSun,serif; letter-spacing:4px; color:#ffe4ac }
.prologue h3::before { content:'◈'; margin-right:7px; color:var(--side) }
.prologue p,.objective .oath { color:#f2e4c8 }
.prologue details { margin-top:9px; border-top:1px solid #ffd59230 }
.prologue summary { padding:9px 0 2px; cursor:pointer; font-size:13px; color:#ffd492 }
.prologue summary span,.letter small { float:right; color:var(--side); font-size:12px }
.letter { padding:10px 0; border-bottom:1px dashed #ffe0a338; font-size:14px }
.letter p { line-height:1.8; text-wrap:pretty }
.panorama { position:absolute; width:100%; height:100%; background:linear-gradient(#2f627f,#ffd59e) }
.map:nth-child(2) .panorama { background:linear-gradient(#543456,#fe9c5b) }
.map:nth-child(3) :is(img,.panorama) { filter:hue-rotate(68deg) saturate(.72) brightness(1.2) }
.map:nth-child(4) :is(img,.panorama) { filter:sepia(.8) saturate(1.55) }
.map:nth-child(5) :is(img,.panorama) { filter:hue-rotate(135deg) brightness(.62) }
.map:nth-child(5) { grid-column:1/-1; aspect-ratio:5 }
.map[aria-pressed=false] .panorama { opacity:.74 }
.briefing .atlas-switch { display:block; width:100%; margin-bottom:14px; padding:9px; color:var(--side); font-size:13px }
.objective > svg { flex:none; color:var(--side) }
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
.history { color:#c5dfed; font-size:12px; line-height:1.9; margin-top:10px }
.history .match { border-top:1px solid #84aece33; padding:5px 0; overflow-wrap:anywhere }
.history .partners,.history .best { background:#142b40; padding:6px 10px; border-radius:8px; margin:6px 0; overflow-wrap:anywhere }
.history .medals { display:flex; gap:4px; flex-wrap:wrap }
.history .medals span { border:1px solid #f6c16766; background:#52344a; color:#ffe0a4; border-radius:7px; padding:2px 6px }
.history summary { cursor:pointer; color:#ffdc94 }
.history time { float:right; opacity:.75 }
.map { width: 100%; aspect-ratio: 2.3 }
.maps:has(:nth-child(5)) .map { aspect-ratio:3 }
.maps:has(:nth-child(5)) .map:nth-child(5) { aspect-ratio:6 }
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
