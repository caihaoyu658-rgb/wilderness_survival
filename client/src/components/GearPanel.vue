<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { GAME_CONFIG } from '../../../shared/config'
import type { AccountState, GearItem, GearSlot, GearStat, Role } from '../../../shared/protocol'
import { liveRoles } from '@/net/GameClient'
import { roleInfo } from '@/game/roles'
import { FIRST_ZODIAC } from '@/game/zodiac'
import {
  GEAR, GEAR_COLORS, GEAR_SLOTS, GEAR_SOURCES, GEAR_STATS,
  addItem, effectText, gearBonuses, gearInfo, statText, type GearStats,
} from '@/game/gear'
import GearIcon from './GearIcon.vue'
import AppIcon from './AppIcon.vue'

const props = defineProps<{ account: AccountState; role: Role; initialSlot?: GearSlot }>()
const emit = defineEmits<{
  equip: [slot: GearSlot, uid: number]
  salvage: [uid: number]
}>()
const slot = ref<GearSlot>(props.initialSlot ?? 'helmet')
const confirmUid = ref<number>()
watch([slot, () => props.role], () => { confirmUid.value = undefined })

const build = computed(() => props.account.builds?.[props.role])
const inventory = computed(() => props.account.gear ?? [])
const owners = computed(() => {
  const map = new Map<number, Role>()
  for (const [role, record] of Object.entries(props.account.builds ?? {})) {
    for (const uid of Object.values(record.slots)) map.set(uid, role as Role)
  }
  return map
})
const slots = computed(() => (Object.keys(GEAR_SLOTS) as GearSlot[]).map(key => {
  const items = inventory.value.filter(item => gearInfo(item.id).slot === key)
  const worn = items.find(item => item.uid === build.value?.slots[key])
  const starter = GEAR.find(def => def.slot === key && def.tier === 0)!
  return { key, items, worn, def: worn ? gearInfo(worn.id) : starter }
}))
const selected = computed(() => slots.value.find(entry => entry.key === slot.value)!)
const owned = computed(() => new Set(inventory.value.map(item => item.id)))
const classics = computed(() => GEAR.filter(def => def.slot === slot.value && def.tier < FIRST_ZODIAC))
const zodiac = GEAR.filter(def => def.tier >= FIRST_ZODIAC)
const zodiacSlot = computed(() => zodiac.filter(def => def.slot === slot.value))
const zodiacCount = computed(() => zodiac.filter(def => owned.value.has(def.id)).length)

// 预览开局属性。算换装差值时需保留溢出的部分，例如格挡率从 46% 降到 42% 实战没有损失。
const rawStats = computed(() => {
  const stats = gearBonuses(props.account, props.role)
  const hero = liveRoles[props.role]
  const relic = GAME_CONFIG.relics.find(r => r.id === (build.value?.relic ?? props.account.equippedRelic))
  stats.hp += hero.maxHp + (hero.campaignHp ?? 0) + (relic?.hp ?? 0)
  stats.damage += hero.damage + (relic?.damage ?? 0)
  stats.haste += (hero.campaignHaste ?? 0) + (relic?.haste ?? 0)
  stats.skillHaste += relic?.skillHaste ?? 0
  stats.critDamage += 150
  return stats
})
const caps: Partial<GearStats> = { haste: 50, skillHaste: 55, crit: 75, guard: 40, drain: 35 }
function capped(stats: GearStats, stat: GearStat) {
  return Math.min(stats[stat], caps[stat] ?? Infinity)
}
function compare(item: GearItem) {
  const next = { ...rawStats.value }
  if (selected.value.worn) addItem(next, selected.value.worn, -1)
  addItem(next, item)
  return (Object.keys(GEAR_STATS) as GearStat[]).map(stat => ({
    stat, before: capped(rawStats.value, stat), after: capped(next, stat),
  })).filter(({ before, after }) => before !== after)
}
const choices = computed(() => selected.value.items.map(item => {
  const owner = owners.value.get(item.uid)
  const current = owner === props.role
  const order = current ? 0 : owner ? 2 : 1
  return { item, owner, current, order, def: gearInfo(item.id), changes: owner ? [] : compare(item) }
}).sort((a, b) => a.order - b.order || b.item.uid - a.item.uid))

function salvage(uid: number) {
  confirmUid.value = undefined
  emit('salvage', uid)
}
</script>

<template>
  <div class="stats" aria-label="开局属性" aria-live="polite">
    <div v-for="(name, key) in GEAR_STATS" :key="key">
      {{ name }}<b :class="{ capped: rawStats[key] >= (caps[key] ?? Infinity) }">{{ statText(key, capped(rawStats, key)) }}</b>
    </div>
  </div>
  <div class="guide">
    <span>闯关和 BOSS 开局生效，含远征装备。</span>
    <details>
      <summary>词条说明</summary>
      暴击伤害初始为 150%，暴击率最高 75%。格挡抵消 1 点伤害，概率最高 40%。
      汲取在命中时回复 1 点生命，概率最高 35%，每 2 秒最多触发一次。普攻间隔最多缩短 50%，技能冷却最多缩短 55%。
    </details>
  </div>

  <div class="five" role="group" aria-label="选择装备部位">
    <button v-for="{ key, items, worn, def } in slots" :key="key"
            class="socket" :style="{ '--c': GEAR_COLORS[def.tier] }"
            :aria-pressed="slot === key" @click="slot = key">
      <span>{{ GEAR_SLOTS[key] }}<small v-if="items.length > 1"> ×{{ items.length }}</small></span>
      <GearIcon :id="def.id" :size="44" :class="{ ghost: !worn }" />
      <b v-if="worn">{{ def.name }}</b>
      <span v-else>未穿戴</span>
    </button>
  </div>

  <h3>{{ GEAR_SLOTS[slot] }} <small>拥有 {{ choices.length }} 件</small></h3>
  <article v-for="{ item, def, current, owner, changes } in choices" :key="item.uid"
           :style="{ '--c': GEAR_COLORS[def.tier] }" :class="{ equipped: current }">
    <GearIcon class="art" :id="def.id" :size="50" />
    <div class="body">
      <div class="name">
        <b>{{ def.name }}</b>
        <small v-if="current" class="worn"><AppIcon name="check" :size="13" /> 已穿戴</small>
        <small v-else-if="owner">{{ roleInfo(owner).name }}穿戴中，请先切换角色卸下</small>
        <small v-else>{{ GEAR_SOURCES[def.tier] }}</small>
      </div>
      <div class="effects">
        <span>{{ effectText(def) }}</span>
        <span v-for="(effect, i) in item.affixes" :key="i" class="affix">{{ effectText(effect) }}</span>
      </div>
      <div v-if="!owner" class="compare">
        <template v-if="changes.length">
          穿戴后
          <span v-for="{ stat, before, after } in changes" :key="stat" :class="after > before ? 'gain' : 'loss'">
            {{ GEAR_STATS[stat] }} {{ statText(stat, before) }} → {{ statText(stat, after) }}
          </span>
        </template>
        <template v-else>开局属性不变</template>
      </div>
    </div>
    <div v-if="current || !owner" class="actions">
      <button class="btn" :class="current ? 'btn-ghost' : 'btn-primary'"
              @click="confirmUid = undefined; emit('equip', slot, current ? 0 : item.uid)">
        {{ current ? '卸下' : selected.worn ? '换上' : '穿戴' }}
      </button>
      <button v-if="!owner && def.tier > 0" class="salvage" @click="confirmUid = item.uid">分解</button>
    </div>
    <div v-if="confirmUid === item.uid && !owner" class="confirm" role="alert">
      <span>分解「{{ def.name }}」获得 2 钻石，无法撤销。</span>
      <button class="btn btn-ghost" @click="confirmUid = undefined">取消</button>
      <button class="btn btn-ghost loss" @click="salvage(item.uid)">确认分解</button>
    </div>
  </article>

  <h3>生肖专属 · {{ GEAR_SLOTS[slot] }} <small>全部位已拥有 {{ zodiacCount }}/{{ zodiac.length }} 款</small></h3>
  <div class="five zodiac">
    <div v-for="entry in zodiacSlot" :key="entry.id" class="sample" :style="{ '--c': GEAR_COLORS[entry.tier] }">
      <AppIcon v-if="owned.has(entry.id)" class="collected" name="check" :size="14" />
      <GearIcon :id="entry.id" :size="44" />
      <b>{{ entry.name }}</b>
      <span>{{ effectText(entry) }}</span>
      <small>{{ GEAR_SOURCES[entry.tier] }}必掉</small>
      <small>3 条随机词条</small>
    </div>
  </div>
  <h3>经典{{ GEAR_SLOTS[slot] }}图鉴 <small>BOSS 掉落自带 2–3 条随机词条</small></h3>
  <div class="five">
    <div v-for="entry in classics" :key="entry.id" class="sample" :style="{ '--c': GEAR_COLORS[entry.tier] }">
      <AppIcon v-if="owned.has(entry.id)" class="collected" name="check" :size="14" />
      <GearIcon :id="entry.id" :size="40" />
      <b>{{ entry.name }}</b>
      <span>{{ effectText(entry) }}</span>
      <small>{{ GEAR_SOURCES[entry.tier] }}</small>
    </div>
  </div>
</template>

<style scoped>
.stats, .five {
  display: grid;
  grid-template-columns: repeat(5, minmax(0, 1fr));
  gap: 8px;
}
.stats {
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 6px 24px;
  padding: 12px 16px;
  background: #0e1b36;
  border-radius: var(--radius-sm);
  color: var(--text-muted);
  font-size: 12px;
}
.stats div {
  display: flex;
  justify-content: space-between;
  align-items: baseline;
  gap: 2px;
}
.stats b {
  font: bold 15px var(--mono);
  color: var(--text);
}
.stats .capped, summary { color: var(--accent) }
.guide, .effects, .compare, .name, .confirm, h3 {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 4px 10px;
}
.guide {
  justify-content: space-between;
  margin: 6px 0 12px;
  color: var(--text-faint);
  font-size: 12px;
  line-height: 1.6;
}
summary { cursor: pointer }
details[open] { color: var(--text-muted) }
.socket, .sample {
  position: relative;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 3px;
  padding: 8px 1px;
  color: var(--text-muted);
  background: #0e1b36;
  font-size: 12px;
  text-align: center;
  border-radius: var(--radius-sm);
}
.socket { cursor: pointer; border: 1px solid var(--border-strong) }
.socket:hover { border-color: var(--text-muted) }
.socket[aria-pressed=true] {
  color: var(--accent);
  border-color: var(--accent);
  background: linear-gradient(#403344, #242338);
  box-shadow: inset 0 -3px var(--accent);
}
.ghost { opacity: .42; filter: grayscale(1) }
.socket b, .sample b, .name b { color: var(--c) }
.sample, article { border: 1px solid var(--border); margin-top: 6px }
.sample { background: linear-gradient(color-mix(in srgb, var(--c) 13%, transparent), #0e1b36) }
.zodiac { grid-template-columns: none; grid-auto-flow: column; grid-auto-columns: minmax(0,1fr) }
.zodiac .sample { border-color: color-mix(in srgb, var(--c) 38%, var(--border)) }
.sample small, .sample span { font-size: 11px }
.collected { position: absolute; top: 4px; right: 4px; color: var(--success) }
h3 { margin: 16px 0 6px; font-size: 14px }
small, .compare {
  color: var(--text-faint);
  font-size: 12px;
  font-weight: normal;
}
article {
  padding: 10px;
  display: grid;
  grid-template-columns: auto 1fr auto;
  gap: 10px;
  align-items: center;
  border-radius: var(--radius-sm);
  background: #0e1b36;
}
.equipped {
  background: color-mix(in srgb, var(--c) 7%, transparent);
  border-color: color-mix(in srgb, var(--c) 50%, transparent);
}
.art {
  background: color-mix(in srgb, var(--c) 12%, transparent);
  border-radius: var(--radius-sm);
  padding: 4px;
}
.body, .actions { display: grid; gap: 4px }
.compare span, .effects span { white-space: nowrap }
.name { font-size: 15px }
.worn { display: inline-flex; align-items: center; gap: 3px }
.effects { font-size: 13px }
.affix { color: #94ddff }
.gain, .worn { color: var(--success) }
.loss { color: var(--danger) }
.btn { padding: 7px 14px; font-size: 13px }
.salvage {
  background: transparent;
  border: none;
  padding: 6px 4px 2px;
  color: var(--text-faint);
  cursor: pointer;
  font-size: 12px;
}
.salvage:hover { color: var(--danger) }
.confirm {
  grid-column: 1/-1;
  justify-content: flex-end;
  font-size: 13px;
  border-top: 1px solid var(--border);
  padding-top: 8px;
}
.confirm span { margin-right: auto }
@media (max-width: 560px) {
  .stats { padding: 9px 4px; gap: 6px 2px }
  .stats div { flex-direction: column; align-items: center }
  .five { gap: 4px }
  .socket, .sample { font-size: 11px }
  .socket small { font-size: 10px }
  .sample { justify-content: start; padding: 6px 1px }
  .sample span, .sample small { font-size: 10px }
  .sample span { flex-grow: 1; word-break: keep-all }
  .guide { font-size: 11px; gap: 2px }
  article { gap: 7px; padding: 8px }
  .art { width: 36px; height: 36px; padding: 2px }
  .effects { font-size: 12px }
  .btn { padding: 8px 10px }
  .collected { top: 0; right: 0; width: 11px; height: 11px }
}
</style>
