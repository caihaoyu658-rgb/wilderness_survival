<script setup lang="ts">
/**
 * 背包：上面是出战栏（两个技能格 + 一个道具格），下面是买到的技能、道具和特殊角色。
 * 点背包里的技能 / 道具放进出战栏，点出战栏里的格子卸下。改动立即发给服务端保存。
 */
import { computed } from 'vue'
import type { AccountState, ItemId, ShopKind, SkillId } from '../../../shared/protocol'
import { MAX_LOADOUT_SKILLS } from '../../../shared/rules'
import { RELICS, ITEMS, SKILLS, SPECIAL_ROLES, itemInfo, skillInfo } from '@/game/shop'
import AppIcon from './AppIcon.vue'
import ModalShell from './ModalShell.vue'
import WalletChips from './WalletChips.vue'

const props = defineProps<{
  account: AccountState
  busy: boolean
  message: { ok: boolean; text: string } | null
}>()
const emit = defineEmits<{
  close: []
  equipRelic: [id: string]
  setLoadout: [skills: SkillId[], item: ItemId | undefined]
  openShop: [kind: ShopKind]
}>()

const loadout = computed(() => props.account.loadout)
const ownedRelics = computed(() => RELICS.filter(r => props.account.relics?.includes(r.id)))
const ownedSkills = computed(() => SKILLS.filter((s) => props.account.skills.includes(s.id as SkillId)))
const ownedItems = computed(() => ITEMS.filter((i) => (props.account.items[i.id as ItemId] ?? 0) > 0))
const ownedRoles = computed(() => SPECIAL_ROLES.filter((r) => props.account.roles.includes(r.id as never)))
const skillsFull = computed(() => loadout.value.skills.length >= MAX_LOADOUT_SKILLS)

/** 出战栏的两个技能格，空着的是 null */
const skillSlots = computed(() =>
  Array.from({ length: MAX_LOADOUT_SKILLS }, (_, i) => loadout.value.skills[i] ?? null),
)

function toggleSkill(id: SkillId) {
  const skills = loadout.value.skills
  if (skills.includes(id)) emit('setLoadout', skills.filter((s) => s !== id), loadout.value.item)
  else if (!skillsFull.value) emit('setLoadout', [...skills, id], loadout.value.item)
}

function toggleItem(id: ItemId) {
  emit('setLoadout', loadout.value.skills, loadout.value.item === id ? undefined : id)
}
</script>

<template>
  <ModalShell title="背包" @close="emit('close')">
    <template #extra><WalletChips :gold="account.gold" :diamonds="account.diamonds" /></template>

    <h3 class="section">
      出战栏
      <small role="status">
        <template v-if="busy">正在同步背包…</template>
        <template v-else>技能最多 {{ MAX_LOADOUT_SKILLS }} 个、道具只能带 1 种，战斗中按 Q / E 放技能、F 用道具</template>
      </small>
    </h3>
    <div class="loadout">
      <button
        v-for="(id, i) in skillSlots"
        :key="`skill-${i}`"
        class="slot"
        :class="{ empty: !id }"
        :style="id ? { '--c': skillInfo(id).css } : undefined"
        :disabled="busy || !id"
        :title="id ? '点一下卸下' : ''"
        @click="id && toggleSkill(id)"
      >
        <kbd>{{ i === 0 ? 'Q' : 'E' }}</kbd>
        <template v-if="id">
          <AppIcon :name="skillInfo(id).icon" :size="24" />
          <span>{{ skillInfo(id).name }}</span>
        </template>
        <span v-else class="empty-text">技能格</span>
      </button>
      <button
        class="slot item"
        :class="{ empty: !loadout.item }"
        :style="loadout.item ? { '--c': itemInfo(loadout.item).css } : undefined"
        :disabled="busy || !loadout.item"
        :title="loadout.item ? '点一下卸下' : ''"
        @click="loadout.item && toggleItem(loadout.item)"
      >
        <kbd>F</kbd>
        <template v-if="loadout.item">
          <AppIcon :name="itemInfo(loadout.item).icon" :size="24" />
          <span>{{ itemInfo(loadout.item).name }} ×{{ account.items[loadout.item] }}</span>
        </template>
        <span v-else class="empty-text">道具格</span>
      </button>
    </div>
    <p v-if="message" class="message" :class="{ ok: message.ok }" role="status">{{ message.text }}</p>

    <h3 class="section">远征装备 <small>最多穿戴 1 件，新一局闯关生效</small></h3>
    <div v-if="ownedRelics.length" class="grid">
      <button v-for="r in ownedRelics" :key="r.id" class="entry" :disabled="busy"
        :class="{ equipped: account.equippedRelic === r.id }" :style="{ '--c': r.css }"
        @click="emit('equipRelic', account.equippedRelic === r.id ? '' : r.id)">
        <span class="entry-icon"><AppIcon :name="r.icon" :size="20" /></span>
        <span class="entry-body">
          <b>{{ r.name }} · {{ account.equippedRelic === r.id ? '卸下' : '穿戴' }}</b>
          <small>{{ r.desc }}</small>
        </span>
      </button>
    </div>
    <p v-else class="empty">击败首领有机会获得装备，也可以<button class="link" @click="emit('openShop', 'relic')">去商店购买</button></p>

    <h3 class="section">技能</h3>
    <div v-if="ownedSkills.length" class="grid">
      <button
        v-for="s in ownedSkills"
        :key="s.id"
        class="entry"
        :class="{ equipped: loadout.skills.includes(s.id as SkillId) }"
        :style="{ '--c': s.css }"
        :disabled="busy || (!loadout.skills.includes(s.id as SkillId) && skillsFull)"
        @click="toggleSkill(s.id as SkillId)"
      >
        <span class="entry-icon"><AppIcon :name="s.icon" :size="20" /></span>
        <span class="entry-body">
          <b>{{ s.name }}</b>
          <small>{{ loadout.skills.includes(s.id as SkillId) ? '已放进出战栏 · 点一下卸下' : skillsFull ? '技能格满了，先卸下一个' : '点一下放进出战栏' }}</small>
        </span>
      </button>
    </div>
    <p v-else class="empty">还没有技能。<button class="link" @click="emit('openShop', 'skill')">去商店看看</button></p>

    <h3 class="section">道具</h3>
    <div v-if="ownedItems.length" class="grid">
      <button
        v-for="it in ownedItems"
        :key="it.id"
        class="entry"
        :class="{ equipped: loadout.item === it.id }"
        :style="{ '--c': it.css }"
        :disabled="busy"
        @click="toggleItem(it.id as ItemId)"
      >
        <span class="entry-icon"><AppIcon :name="it.icon" :size="20" /></span>
        <span class="entry-body">
          <b>{{ it.name }} ×{{ account.items[it.id as ItemId] }}</b>
          <small>{{ loadout.item === it.id ? '已放进出战栏 · 点一下卸下' : '点一下放进出战栏（换掉原来的道具）' }}</small>
        </span>
      </button>
    </div>
    <p v-else class="empty">背包里没有道具。<button class="link" @click="emit('openShop', 'item')">去商店看看</button></p>

    <h3 class="section">特殊角色</h3>
    <div v-if="ownedRoles.length" class="grid">
      <div v-for="r in ownedRoles" :key="r.id" class="entry static" :style="{ '--c': r.css }">
        <span class="entry-icon"><AppIcon :name="r.icon" :size="20" /></span>
        <span class="entry-body">
          <b>{{ r.name }}</b>
          <small>在大厅的「选择职业」里选它</small>
        </span>
      </div>
    </div>
    <p v-else class="empty">还没有特殊角色。<button class="link" @click="emit('openShop', 'role')">去商店看看</button></p>
  </ModalShell>
</template>

<style scoped>
.section {
  display: flex;
  align-items: baseline;
  flex-wrap: wrap;
  gap: 4px 10px;
  margin: 18px 0 10px;
  font-size: 13px;
  letter-spacing: 2px;
  color: var(--text-muted);
}

.section:first-child {
  margin-top: 0;
}

.section small {
  font-size: 11.5px;
  letter-spacing: 0;
  color: var(--text-faint);
}

.loadout {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 10px;
}

.slot {
  --c: var(--accent);
  position: relative;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 6px;
  min-height: 92px;
  padding: 12px 8px 10px;
  border-radius: var(--radius-sm);
  border: 1.5px solid var(--c);
  background: color-mix(in srgb, var(--c) 12%, transparent);
  color: var(--c);
  font: inherit;
  font-size: 13px;
  font-weight: 600;
  cursor: pointer;
}

.slot span {
  color: var(--text);
  text-align: center;
}

.slot.empty {
  border-style: dashed;
  border-color: var(--border-strong);
  background: transparent;
  cursor: default;
}

.slot kbd {
  position: absolute;
  top: 6px;
  left: 6px;
  min-width: 20px;
  padding: 1px 5px;
  border-radius: 5px;
  font-family: var(--mono);
  font-size: 11px;
  color: var(--text-muted);
  background: rgba(0, 0, 0, 0.35);
  border: 1px solid var(--border);
}

.empty-text {
  color: var(--text-faint) !important;
  font-weight: 400;
}

.message {
  margin: 10px 0 0;
  font-size: 12.5px;
  color: var(--danger);
}

.message.ok {
  color: var(--success);
}

.grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(220px, 1fr));
  gap: 8px;
}

.entry {
  --c: var(--accent);
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 10px 12px;
  text-align: left;
  border-radius: var(--radius-sm);
  border: 1.5px solid var(--border);
  background: rgba(236, 232, 220, 0.03);
  color: var(--text);
  font: inherit;
  cursor: pointer;
}

.entry:hover:not(:disabled):not(.static) {
  background: rgba(236, 232, 220, 0.07);
}

.entry.equipped {
  border-color: var(--c);
  background: color-mix(in srgb, var(--c) 12%, transparent);
}

.slot:disabled:not(.empty),
.entry:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

.entry.static {
  cursor: default;
}

.entry-icon {
  display: grid;
  place-items: center;
  flex-shrink: 0;
  width: 38px;
  height: 38px;
  border-radius: 10px;
  color: var(--c);
  background: color-mix(in srgb, var(--c) 16%, transparent);
}

.entry-body {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}

.entry-body b {
  font-size: 14px;
}

.entry-body small {
  font-size: 11.5px;
  color: var(--text-faint);
}

.empty {
  margin: 0;
  font-size: 13px;
  color: var(--text-faint);
}

.link {
  border: none;
  background: none;
  padding: 0;
  color: var(--accent);
  font: inherit;
  cursor: pointer;
  text-decoration: underline;
}

@media (max-width: 420px) {
  .loadout {
    gap: 6px;
  }

  .slot {
    font-size: 12px;
  }
}
</style>
