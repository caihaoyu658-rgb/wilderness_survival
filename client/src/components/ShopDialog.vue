<script setup lang="ts">
/**
 * 商店：特殊角色（钻石）、技能、道具和装备。点「购买」把请求发给服务端，
 * 扣钱和入包都由服务端完成，结果通过 account 消息回来，这里只负责显示。
 */
import { computed } from 'vue'
import AvatarImage from './AvatarImage.vue'
import type { AccountState, ItemId, Role, ShopKind, SkillId } from '../../../shared/protocol'
import { liveRoles as ROLE_STATS } from '@/net/GameClient'
import { GAME_CONFIG } from '../../../shared/config'
import { RELICS, ITEMS, SKILLS, SPECIAL_ROLES, canAfford, type Product } from '@/game/shop'
import AppIcon from './AppIcon.vue'
import ModalShell from './ModalShell.vue'
import WalletChips from './WalletChips.vue'

const props = defineProps<{
  account: AccountState
  tab: ShopKind
  /** 上一次购买的结果 */
  message: { ok: boolean; text: string } | null
  /** 正在等服务端回复，按钮先禁用 */
  busy: boolean
}>()
const emit = defineEmits<{
  close: []
  'update:tab': [tab: ShopKind]
  buy: [kind: ShopKind, id: string, count: number]
}>()

const TABS: { id: ShopKind; name: string }[] = [
  { id: 'role', name: '特殊角色' },
  { id: 'skill', name: '技能' },
  { id: 'item', name: '道具' },
  { id: 'relic', name: '装备' },
]

const products = computed(() => ({ role: SPECIAL_ROLES, skill: SKILLS, item: ITEMS, relic: RELICS })[props.tab])

function owned(p: Product): boolean {
  if (p.kind === 'relic') return !!props.account.relics?.includes(p.id)
  if (p.kind === 'role') return props.account.roles.includes(p.id as Role)
  if (p.kind === 'skill') return props.account.skills.includes(p.id as SkillId)
  return false
}

function itemCount(p: Product): number {
  return props.account.items[p.id as ItemId] ?? 0
}

/** 角色卡片上额外显示的数值 */
function roleStats(id: string): string {
  const s = ROLE_STATS[id as Role]
  return `生命 ${s.maxHp} · 伤害 ${s.damage} · ${s.attack === 'melee' ? '近战' : '远程'}`
}
</script>

<template>
  <ModalShell title="商店" @close="emit('close')">
    <template #extra><WalletChips :gold="account.gold" :diamonds="account.diamonds" /></template>

    <div class="tabs" role="tablist">
      <button
        v-for="t in TABS"
        :key="t.id"
        role="tab"
        :aria-selected="tab === t.id"
        :class="{ on: tab === t.id }"
        @click="emit('update:tab', t.id)"
      >
        {{ t.name }}
      </button>
    </div>

    <p v-if="message" class="message" :class="{ ok: message.ok }" role="status">
      <AppIcon :name="message.ok ? 'check' : 'alert'" :size="14" />{{ message.text }}
    </p>

    <details v-if="tab === 'relic'" class="drop-rates">
      <summary>远征装备 · 每个英雄可穿 1 件，闯关和 BOSS 战生效。查看闯关掉率</summary>
      <div v-for="(table,id) in GAME_CONFIG.bossLoot" :key="id">
        {{ id === 'faust' ? 'Faust' : GAME_CONFIG.monsters[id].name }}　掉落 {{ table.chance }}%　其中史诗 {{ table.epic }}% / 传说 {{ table.legend }}%
      </div>
      每人独立结算，优先获得未拥有的装备。同品质集齐后折为钻石。
    </details>
    <div class="products">
      <article v-for="p in products" :key="p.id" class="product" :style="{ '--c': p.css }">
        <span class="icon"><AvatarImage v-if="p.kind === 'role'" :role="p.id as Role" :size="46" /><AppIcon v-else :name="p.icon" :size="26" /></span>
        <div class="info">
          <h3>{{ p.name }}</h3>
          <p class="desc">{{ p.desc }}</p>
          <p v-if="p.kind === 'role'" class="stats">{{ roleStats(p.id) }}</p>
          <p v-if="p.kind === 'item'" class="stats">背包里有 {{ itemCount(p) }} 个</p>
        </div>
        <div class="buy">
          <span class="price">
            <span v-if="p.price.gold" class="gold"><AppIcon name="coin" :size="13" />{{ p.price.gold }}</span>
            <span v-if="p.price.diamonds" class="diamond"><AppIcon name="gem" :size="13" />{{ p.price.diamonds }}</span>
          </span>
          <span v-if="owned(p)" class="owned"><AppIcon name="check" :size="13" />已拥有</span>
          <template v-else-if="p.kind === 'item'">
            <button class="btn btn-primary small" :disabled="busy || !canAfford(account, p.price)" @click="emit('buy', p.kind, p.id, 1)">
              买 1 个
            </button>
            <button class="btn btn-ghost small" :disabled="busy || !canAfford(account, p.price, 5)" @click="emit('buy', p.kind, p.id, 5)">
              买 5 个
            </button>
          </template>
          <button v-else class="btn btn-primary small" :disabled="busy || !canAfford(account, p.price)" @click="emit('buy', p.kind, p.id, 1)">
            {{ canAfford(account, p.price) ? '购买' : p.price.diamonds ? '钻石不够' : '金币不够' }}
          </button>
        </div>
      </article>
    </div>

    <template #footer>
      <p class="tip">
        金币：击败怪物和敌人、完成关卡获得。钻石：完成首领关、每天第一次通关、从第 1 关打到通关获得。买下的技能和道具在「背包」里放进出战栏才会带进战斗。
      </p>
    </template>
  </ModalShell>
</template>

<style scoped>
.drop-rates { color:var(--text-muted); font-size:12px; padding:0 0 12px; line-height:1.9 }
.drop-rates summary { color:var(--accent); cursor:pointer }
.tabs {
  flex-wrap:wrap;
  display: flex;
  gap: 6px;
  margin-bottom: 14px;
}

.tabs button {
  padding: 8px 16px;
  border-radius: 999px;
  border: 1.5px solid var(--border-strong);
  background: transparent;
  color: var(--text-muted);
  font: inherit;
  font-size: 13px;
  font-weight: 600;
  cursor: pointer;
}

.tabs button.on {
  border-color: var(--accent);
  color: var(--accent);
  background: rgba(234, 169, 68, 0.12);
}

.message {
  display: flex;
  align-items: center;
  gap: 6px;
  margin: 0 0 12px;
  font-size: 13px;
  color: var(--danger);
}

.message.ok {
  color: var(--success);
}

.products {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(320px, 1fr));
  gap: 10px;
}

.product {
  --c: var(--accent);
  display: flex;
  gap: 12px;
  padding: 14px;
  border-radius: var(--radius-sm);
  border: 1.5px solid var(--border);
  background: rgba(236, 232, 220, 0.03);
}

.icon {
  display: grid;
  place-items: center;
  flex-shrink: 0;
  width: 50px;
  height: 50px;
  border-radius: 14px;
  color: var(--c);
  background: color-mix(in srgb, var(--c) 16%, transparent);
  border: 1px solid color-mix(in srgb, var(--c) 40%, transparent);
}

.info {
  flex: 1;
  min-width: 0;
}

.info h3 {
  margin: 0 0 4px;
  font-size: 15px;
}

.desc {
  margin: 0;
  font-size: 12.5px;
  line-height: 1.55;
  color: var(--text-muted);
}

.stats {
  margin: 6px 0 0;
  font-size: 12px;
  color: var(--text-faint);
}

.buy {
  display: flex;
  flex-direction: column;
  align-items: stretch;
  justify-content: center;
  gap: 6px;
  flex-shrink: 0;
  width: 92px;
}

.price {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 2px;
  font-family: var(--mono);
  font-size: 14px;
  font-weight: 700;
}

.price span {
  display: inline-flex;
  align-items: center;
  gap: 4px;
}

.gold {
  color: #f2c14e;
}

.diamond {
  color: #8fd4ff;
}

.btn.small {
  padding: 7px 8px;
  font-size: 12.5px;
}

.btn:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.owned {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 4px;
  font-size: 12.5px;
  color: var(--success);
}

.tip {
  margin: 0;
  font-size: 12px;
  line-height: 1.6;
  color: var(--text-faint);
}

@media (max-width: 560px) {
  .products {
    grid-template-columns: 1fr;
  }
}
</style>
