<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { GAME_CONFIG } from '../../../shared/config'
import type { CampaignState, RunState, CampKey, CampAction, CampStats, GearKey } from '../../../shared/protocol'
import { RELICS } from '@/game/shop'
import AppIcon, { type IconName } from './AppIcon.vue'

const props = defineProps<{ state: CampaignState; run: RunState }>()
const emit = defineEmits<{ command: [action: CampAction, key?: CampKey]; exit: [] }>()
const rules = GAME_CONFIG.campaign
const host = computed(() => props.state.host === props.run.name)
const others = computed(() => props.state.runs.filter(r => r.name !== props.state.host))
const waiting = computed(() => others.value.filter(r => !r.ready).length)
const confirm = ref(false)
const tab = ref(0)
const pages = ['装备强化', '联动技能', '自动补给']
const gear = {
  blade: { name:'赤焰刃', icon:'swords', style:'3、7 级加伤' },
  focus: { name:'星辉法典', icon:'wand', style:'冷却 · 雷环' },
  armor: { name:'磐石甲', icon:'shield', style:'生命 · 回春' },
  wind: { name:'逐风靴', icon:'wind', style:'攻速 · 生命' },
} as const
const stats = [
  { key:'maxHp', label:'生命', unit:'' },
  { key:'damage', label:'普攻', unit:'' },
  { key:'attackMs', label:'间隔', unit:'ms' },
  { key:'skillHaste', label:'冷却缩减', unit:'%' },
] as const

type Change = { label: string; before: number; after: number; unit: string; better: boolean }
function changes(run: RunState, next: CampStats): Change[] {
  return stats.filter(s => run[s.key] !== next[s.key]).map(({key, label, unit}) => ({
    label, before: run[key], after: next[key], unit,
    better: key === 'attackMs' ? next[key] < run[key] : next[key] > run[key],
  }))
}

function option(key: GearKey, active: boolean) {
  const r = props.run
  const rank = r[key]
  const next = r.previews?.[key]
  const cost = next?.cost ?? 0
  const delta = next ? changes(r, next) : []
  // 联动技能只在习得后生效，换装时也要展示失去的加成。
  const target = rank + (cost ? 1 : 0)
  for (const [learned, stat, label] of [[r.pulse, 'pulseDamage', '雷环'], [r.bloom, 'bloomHeal', '回春']] as const) {
    const before = r[stat], after = next?.[stat]
    if (learned && before != null && after != null && before !== after) {
      delta.push({ label, before, after, unit:'', better:after > before })
    }
  }
  return { ...gear[key], key, active, cost, delta, maxed:!next, target }
}
const slots = computed(() => {
  const r = props.run
  return [
    { label:'主手', rank:r.blade, choices:[option('blade', !!r.blade && !r.useFocus), option('focus', r.useFocus)] },
    { label:'防具', rank:r.armor, choices:[option('armor', !!r.armor && !r.useWind), option('wind', r.useWind)] },
  ]
})
type Entry = {key: Exclude<CampKey, GearKey>; name: string; icon: IconName; desc: string; cost: number; owned: boolean}
const entries = computed<Entry[]>(() => {
  const r = props.run
  const pulse = r.pulseDamage ?? rules.pulseDamage
  const bloom = r.bloomHeal ?? rules.bloomHeal
  if (tab.value === 1) return [
    {key:'pulse', name:'雷环', icon:'zap', owned:r.pulse, cost:rules.runeCost,
      desc:'施放技能时击退周围敌人，造成 '+pulse+' 点伤害。星辉法典每 3 级增加 1 点。'},
    {key:'bloom', name:'回春', icon:'heart', owned:r.bloom, cost:rules.runeCost,
      desc:'施放技能时为自己和附近队友回复 '+bloom+' 点生命。磐石甲每 4 级增加 1 点。'},
  ]
  return [
    {key:'tonic', name:'月露药剂', icon:'flask', owned:r.tonic, cost:rules.tonicCost,
      desc:'受到非致命伤害后，若生命不超过三分之一，自动回复 '+rules.tonicHeal+' 点生命。'},
    {key:'feather', name:'不死鸟之羽', icon:'ankh', owned:r.feather, cost:rules.featherCost,
      desc:'倒下时立即原地满血复活，优先于单人免费复活。'},
  ]
})

const feedback = ref('')
let lastSwitch: GearKey | undefined
let switchedAt = 0
function forge(key: GearKey, cost: number) {
  // 换装后按钮会变成付费强化，避免双击时误扣星砂。
  if (!cost) {
    lastSwitch = key
    switchedAt = performance.now()
  } else if (key === lastSwitch && performance.now() - switchedAt < 450) return
  emit('command', cost ? 'buy' : 'equip', key)
}
watch(() => props.run, (r, prev) => {
  if (r.revision === prev.revision) return
  confirm.value = false
  let key: GearKey | undefined
  if (r.blade !== prev.blade || r.useFocus !== prev.useFocus) key = r.useFocus ? 'focus' : 'blade'
  if (r.armor !== prev.armor || r.useWind !== prev.useWind) key = r.useWind ? 'wind' : 'armor'
  if (key) {
    feedback.value = (r[key] === prev[key] ? '已换上' : '已强化') + ' ' + gear[key].name + ' · ' + r[key] + ' 级'
    return
  }
  const item = entries.value.find(e => e.owned && !prev[e.key])
  feedback.value = item ? (tab.value === 1 ? '已习得 ' : '已携带 ') + item.name : ''
})
function depart() {
  if (waiting.value && !confirm.value) { confirm.value = true; return }
  emit('command','next')
}
</script>

<template>
  <div class="veil">
    <section class="camp" role="dialog" aria-modal="true" aria-label="远征营地">
      <header>
        <div>
          <small>第 {{ state.level }} 关 · {{ state.levelName }} 已完成</small>
          <h2>远征营地</h2>
          <div v-if="run.earnedClear === false" class="loot">
            <span>本关未获得过关奖励。请实际参战，并在过关时保持在线。</span>
          </div>
          <div v-else-if="run.rewardPending" class="loot" role="status">
            <span>存档待确认，奖励将在保存成功后到账。</span>
          </div>
          <div v-else class="loot" aria-label="本关奖励">
            <span>金币 +{{ state.gold }}</span>
            <span v-if="state.diamonds">钻石 +{{ state.diamonds }}</span>
            <span>星砂 +{{ state.shards }}</span>
            <span v-for="(drop,i) in run.loot" :key="i" :class="{ legendary: drop.startsWith('传说 · ') }">✦ {{ drop }}</span>
          </div>
        </div>
        <div class="wallet"><AppIcon name="sparkle" :size="17" /> {{ run.shards }} 星砂</div>
      </header>
      <div class="body">
        <slot name="recap" />
        <div class="stats">
          <span v-for="s in stats" :key="s.key">{{ s.label }} <b>{{ run[s.key] }}{{ s.unit }}</b></span>
        </div>
        <nav>
          <button v-for="(label,i) in pages" :key="i" :aria-pressed="tab===i" @click="tab=i; feedback=''">{{ label }}</button>
        </nav>
        <p class="guide" role="status">
          <b v-if="feedback">{{ feedback }}</b>
          <template v-else-if="tab===0">同槽共享等级，锻造后可免费换装。强化仅本局有效。</template>
          <template v-else-if="tab===1">两种被动可同时生效，不占技能栏。数值已计入当前装备。</template>
          <template v-else>每种限带一件，自动使用。未消耗的补给可带到下一关。</template>
        </p>
        <div v-if="tab===0" class="forge">
          <p v-if="!run.previews">请重启并更新游戏服务端，以启用新版营地强化。</p>
          <section v-else v-for="slot in slots" :key="slot.label" class="slot">
            <div class="track">
              <strong>{{ slot.label }}</strong>
              <div class="steps" aria-hidden="true">
                <i v-for="n in run.maxRank" :key="n" :class="{filled:n<=slot.rank}" />
              </div>
              <b>{{ slot.rank }} / {{ run.maxRank }} 级</b>
            </div>
            <div class="cards">
              <article v-for="e in slot.choices" :key="e.key" :class="{active:e.active}">
                <div class="line">
                  <i :class="e.key"><AppIcon :name="e.icon" :size="22"/></i>
                  <div><strong>{{ e.name }}</strong><small>{{ e.style }}</small></div>
                  <small v-if="e.active" class="worn">已装备</small>
                </div>
                <div class="delta">
                  <span v-if="e.maxed">已达到最高等级</span>
                  <span v-else-if="!e.delta.length">属性已达上限，本级暂无提升</span>
                  <span v-for="d in e.delta" :key="d.label">
                    {{ d.label }} {{ d.before }}{{ d.unit }} → <b :class="{loss:!d.better}">{{ d.after }}{{ d.unit }}</b>
                  </span>
                </div>
                <button :class="{swap:!e.cost && !e.maxed}" :disabled="e.maxed || e.cost>run.shards" @click="forge(e.key,e.cost)">
                  <template v-if="e.maxed">已满级</template>
                  <template v-else-if="!e.cost">免费换装 · {{ e.target }} 级</template>
                  <template v-else-if="e.cost>run.shards">{{ e.cost }} 星砂 · 还差 {{ e.cost-run.shards }}</template>
                  <template v-else>{{ slot.rank ? '升至 '+e.target+' 级' : '锻造' }} · {{ e.cost }} 星砂</template>
                </button>
              </article>
            </div>
          </section>
        </div>
        <div v-else class="cards supplies">
          <article v-for="e in entries" :key="e.key" :class="{active:e.owned}">
            <div class="line">
              <i :class="e.key"><AppIcon :name="e.icon" :size="22"/></i>
              <strong>{{ e.name }}</strong>
            </div>
            <p>{{ e.desc }}</p>
            <button :disabled="e.owned || e.cost>run.shards" @click="emit('command','buy',e.key)">
              <template v-if="e.owned">{{ tab===1 ? '已习得' : '已携带' }}</template>
              <template v-else-if="e.cost>run.shards">{{ e.cost }} 星砂 · 还差 {{ e.cost-run.shards }}</template>
              <template v-else>{{ tab===1 ? '学习' : '购买' }} · {{ e.cost }} 星砂</template>
            </button>
          </article>
        </div>
        <p v-if="run.relic" class="guide">远征装备 · {{ RELICS.find(r => r.id === run.relic)?.name }}</p>
        <div v-if="others.length" class="members">
          <span v-for="r in others" :key="r.name" :class="{ready:r.ready}">{{ r.name }} · {{ r.ready ? '已准备' : '整备中' }}</span>
        </div>
      </div>
      <footer>
        <button class="exit" @click="emit('exit')">返回大厅</button>
        <template v-if="host">
          <span v-if="confirm && waiting">还有 {{ waiting }} 人未准备</span>
          <button class="go" @click="depart">{{ confirm && waiting ? '确认出发' : '继续第 '+(state.level+1)+' 关　▶' }}</button>
        </template>
        <template v-else>
          <span>等待房主 {{ state.host }} 出发</span>
          <button class="go" @click="emit('command','ready')">{{ run.ready ? '取消准备' : '准备好了' }}</button>
        </template>
      </footer>
    </section>
  </div>
</template>

<style scoped>
.veil { position:absolute; inset:0; background:#040b20bb; backdrop-filter:blur(5px); display:grid; grid-template-columns:minmax(0,1fr); place-items:center; z-index:65; padding:10px; pointer-events:auto; touch-action:pan-y }
.camp { width:min(700px,100%); max-height:calc(100dvh - 20px); min-height:0; display:flex; flex-direction:column; border:1px solid #617399; border-radius:16px; background:#101d38; color:#fff6dd; box-shadow:0 15px 50px #03071b99; overflow:hidden }
header,footer,.line,nav,.members,.loot,.wallet,.stats,.track,.steps,.delta { display:flex; align-items:center; gap:10px }
header,footer { justify-content:space-between; padding:12px 20px; flex:none }
header { background:linear-gradient(90deg,#0c1938fa,#14224280 50%,#0a173735),url('/camp.png') center 62%/cover; border-bottom:1px solid #4b597e }
h2 { font-size:25px; margin:2px 0; letter-spacing:2px }
small,.guide,footer span { font-size:12px; color:#bccbe4 }
.loot { font-size:13px; font-weight:700; color:#ffd47b; flex-wrap:wrap; gap:6px }
.loot span:last-child,.wallet,.guide b,.ready,.delta b,.worn { color:#8efbe4 }
.loot span.legendary { color:#ffdf89; text-shadow:0 0 10px #ffac4099 }
.wallet { padding:8px 12px; background:#0a1938e8; border:1px solid #53b9b5; border-radius:10px; font-weight:700; white-space:nowrap }
.body { overflow:auto; padding:12px 20px 16px; overscroll-behavior:contain; touch-action:pan-y }
.stats { justify-content:space-around; gap:4px; color:#b1c7e5; font-size:13px; margin-bottom:12px; text-align:center }
.stats b { color:#f3f7ff; font-variant-numeric:tabular-nums }
button { background:#24395c; color:#e5edff; padding:9px; font:inherit; font-size:14px; font-weight:700; border:1px solid #425880; border-radius:8px; cursor:pointer; touch-action:manipulation }
button:hover:not(:disabled) { filter:brightness(1.15) }
button:focus-visible { outline:2px solid white; outline-offset:2px }
nav button { flex:1 }
nav button[aria-pressed=true] { color:#ffde93; border-color:#f4be62; background:#443144 }
.guide { margin:8px 0; line-height:1.5; text-align:center }
.track { margin:6px 0; font-size:14px }
.track b { color:#ffdb8f; font-size:12px }
.steps { flex:1; gap:4px }
.steps i { flex:1; height:6px; border-radius:3px; background:#304468 }
.steps .filled { background:linear-gradient(90deg,#e99c46,#ffdf80); box-shadow:0 0 6px #ffce6935 }
.slot + .slot { margin-top:14px }
.cards { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:10px }
article { display:flex; flex-direction:column; border:1px solid #455d82; padding:10px 12px; border-radius:10px; background:linear-gradient(130deg,#22375e,#172848) }
article.active { border-color:#55c9ae; background:linear-gradient(130deg,#184351,#192b4c) }
.line i { width:36px; height:36px; display:grid; place-items:center; background:#08142f99; color:#ffbc67; border-radius:9px }
.line .focus,.line .pulse { color:#c9a0ff }
.line .bloom,.line .tonic { color:#78efc2 }
.line .armor,.line .wind { color:#87dcff }
.line small { display:block }
.worn { margin-left:auto }
article p,.delta { font-size:13px; line-height:1.5; margin:8px 0; color:#d3dff5 }
.delta { flex-wrap:wrap; gap:2px 10px; font-variant-numeric:tabular-nums }
.delta .loss { color:#ffa59a }
article button { margin-top:auto; font-size:13px; color:#132943; border-color:#92ffe1; background:linear-gradient(#9bf5db,#61d9b7) }
article .swap { background:#132542; color:#ffda84; border-color:#b08d57 }
article button:disabled { color:#b3c3dc; border-color:#3c5271; background:#11223c; cursor:default }
.members { flex-wrap:wrap; margin-top:12px; font-size:12px; color:#b8cae5; overflow-wrap:anywhere }
footer { background:#0b162e; border-top:1px solid #33496d }
footer span { overflow-wrap:anywhere; text-align:center }
footer button { flex:none }
.go { background:linear-gradient(#ffe39a,#ffbb56); color:#44250d; border-color:#ffdd8d; padding:11px 18px }
@media(max-width:540px), (min-width:680px) and (max-height:500px) {
  .veil { padding:5px }
  .camp { max-height:calc(100dvh - 10px) }
  header,footer,.body { padding:10px }
  h2 { font-size:21px }
  .wallet { font-size:13px; gap:3px; padding:7px }
  nav,footer,.cards,.line { gap:6px }
  button,article button { font-size:12px; padding:10px 3px }
  .go { padding:10px 8px }
  .stats,.loot,.guide,.line small { font-size:11px }
  .stats b { display:block; font-size:13px }
  article { padding:8px; font-size:14px }
  .line i { width:28px; height:32px }
  .line { position:relative }
  .line .worn { position:absolute; top:-14px; right:-4px; background:#184351; padding:0 3px; border-radius:4px; font-size:10px }
  .delta { font-size:12px }
  .supplies { grid-template-columns:1fr }
}
@media(max-height:500px) {
  header,footer,.body { padding:6px 12px }
  header h2 { display:none }
  button,.go { padding:7px 10px }
  .stats { margin-bottom:5px }
  .guide { margin:4px 0 }
}
@media(min-width:680px) and (max-height:500px) {
  .camp { width:min(950px,100%) }
  header,footer { padding:4px 10px }
  header>div:first-child { display:flex; align-items:center; gap:12px; flex-wrap:wrap }
  .stats { display:none }
  .forge { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:14px }
  .slot { display:flex; flex-direction:column }
  .slot .cards { flex:1 }
  .slot + .slot { margin:0 }
  .track { margin:0 0 7px }
  .supplies { grid-template-columns:repeat(2,minmax(0,1fr)) }
  .delta { margin:5px 0; line-height:1.3 }
  article button { padding:7px 2px }
}
</style>
