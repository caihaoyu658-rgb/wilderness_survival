<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import type { ClientMessage, WaitingRoom } from '../../../shared/protocol'
import { TEAM_NAMES } from '@/game/teams'
import { roleInfo } from '@/game/roles'
import AppIcon from './AppIcon.vue'
import AvatarImage from './AvatarImage.vue'

const props = defineProps<{ room: WaitingRoom; busy: boolean }>()
const swapping = defineModel<boolean>('swapping', { required: true })
const emit = defineEmits<{
  change: [message: Extract<ClientMessage, { type: 'setArenaTeam' | 'swapArenaTeams' }>]
  kick: [id: string]
}>()
const sides = ['red', 'blue'] as const
const teams = computed(() => ({
  red: props.room.members.filter(m => m.team === 'red'),
  blue: props.room.members.filter(m => m.team === 'blue'),
}))
const mine = computed(() => props.room.members.find(m => m.id === props.room.selfId)?.team)
const isHost = computed(() => props.room.hostId === props.room.selfId)
const canSwap = computed(() => isHost.value && sides.every(side => teams.value[side].length > 0))
const selected = ref({ red: '', blue: '' })

// 选人过程中也可能有人离开或自行换队，不能沿用已失效的选择。
watch(canSwap, allowed => {
  if (!allowed) swapping.value = false
})
watch(teams, next => {
  for (const side of sides) {
    if (!next[side].some(member => member.id === selected.value[side])) selected.value[side] = ''
  }
})

function swap() {
  const { red, blue } = selected.value
  if (props.busy || !canSwap.value || !red || !blue) return
  emit('change', { type: 'swapArenaTeams', redId: red, blueId: blue })
  swapping.value = false
}
</script>

<template>
  <section class="duo-room" aria-label="红蓝分队">
    <div class="status" role="status">
      <span v-if="swapping">点击红队、蓝队各一名玩家，再确认交换。</span>
      <span v-else-if="room.members.length < 4">还差 {{ 4 - room.members.length }} 人，四人到齐后由房主开始。</span>
      <span v-else-if="isHost">全员到齐，确认分队后点击「开始游戏」。</span>
      <span v-else>全员到齐，等待房主开始。需要换队可让房主交换队员。</span>
    </div>
    <div class="lineup">
      <section v-for="side in sides" :key="side" class="duo-side" :class="side" :aria-label="TEAM_NAMES[side]">
        <div class="team-title">
          <AppIcon name="shield" :size="18" />
          <strong>{{ TEAM_NAMES[side] }}</strong>
          <span>{{ teams[side].length }}/2</span>
        </div>
        <div v-for="m in teams[side]" :key="m.id" class="seat occupied"
          :class="{ me: m.id === room.selfId, picked: swapping && selected[side] === m.id }">
          <AvatarImage :role="m.role" :size="34" />
          <div class="identity">
            <div class="name">
              <b :title="m.name">{{ m.name }}</b>
              <small v-if="m.id === room.selfId" class="self-tag">我</small>
            </div>
            <div class="role">
              <span v-if="m.id === room.hostId" class="host-tag"><AppIcon name="crown" :size="12" />房主</span>
              <span>{{ roleInfo(m.role).name }}</span>
            </div>
          </div>
          <button v-if="swapping" class="swap-pick" :aria-label="`选择${TEAM_NAMES[side]}的${m.name}`"
            :aria-pressed="selected[side] === m.id" :disabled="busy" @click="selected[side] = m.id">
            <span><AppIcon v-if="selected[side] === m.id" name="check" :size="14" /></span>
          </button>
          <button v-else-if="isHost && m.id !== room.selfId" class="kick" title="请出房间"
            :aria-label="`请 ${m.name} 离开房间`" :disabled="busy" @click="emit('kick', m.id)">
            <AppIcon name="x" :size="14" />
          </button>
        </div>
        <div v-for="i in 2 - teams[side].length" :key="'empty-' + i" class="seat empty">
          <AppIcon name="user" :size="16" />等待加入
        </div>
        <button v-if="!swapping" class="btn change-team" :class="{ current: mine === side }"
          :disabled="busy || mine === side || teams[side].length === 2"
          @click="emit('change', { type: 'setArenaTeam', team: side })">
          <AppIcon v-if="mine === side" name="check" :size="15" />
          {{ mine === side ? '我的队伍' : teams[side].length === 2 ? '队伍已满' : '换到' + TEAM_NAMES[side] }}
        </button>
      </section>
    </div>
    <div v-if="canSwap" class="actions">
      <template v-if="swapping">
        <button class="btn btn-ghost" @click="swapping = false">取消</button>
        <button class="btn btn-primary swap-confirm" :disabled="busy || !selected.red || !selected.blue" @click="swap">
          <AppIcon name="shuffle" :size="16" />确认交换
        </button>
      </template>
      <button v-else class="btn btn-ghost swap-open" :disabled="busy" @click="selected = { red: '', blue: '' }; swapping = true">
        <AppIcon name="shuffle" :size="16" />交换队员
      </button>
    </div>
  </section>
</template>

<style scoped>
.duo-room { container-type:inline-size; margin-block:16px }
.status { margin-bottom:10px; color:#ffe0a0; font-size:13px; line-height:1.6 }
.lineup { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:10px }
.duo-side {
  --tone:#ffb0a4;
  --wash:#932f4738;
  --edge:#ed696283;
  display:grid;
  grid-template-columns:minmax(0,1fr);
  gap:7px;
  padding:8px;
  border:1px solid var(--edge);
  border-radius:var(--radius);
  background:linear-gradient(var(--wash),transparent),#101931;
  box-shadow:inset 0 3px var(--edge);
}
.duo-side.blue { --tone:#a9d4ff; --wash:#236bc348; --edge:#589eff8c }
.team-title, .seat, .name, .role, .host-tag, .actions { display:flex; align-items:center; gap:6px }
.team-title { color:var(--tone); padding:4px 4px 2px }
.team-title span { margin-left:auto; font:700 13px var(--mono) }
.seat {
  position:relative;
  min-height:60px;
  padding:6px;
  background:#060f22a1;
  border-radius:var(--radius-sm);
  border:1px solid #bfccff25;
}
.me { background:var(--wash); border-color:var(--edge) }
.empty { justify-content:center; border-style:dashed; background:#0b142842; font-size:12px; color:var(--text-faint) }
.identity { flex:1; min-width:0 }
.name { font-size:14px; gap:4px }
.name b { overflow:hidden; white-space:nowrap; text-overflow:ellipsis }
.self-tag { flex:none; padding:0 3px; font-size:11px; color:var(--accent-ink); background:var(--accent); border-radius:3px }
.role { margin-top:3px; flex-wrap:wrap; gap:2px 5px; font-size:12px; color:var(--text-muted) }
.host-tag { color:var(--accent); gap:2px }
.kick, .swap-pick { cursor:pointer; color:var(--text-muted); background:transparent; padding:0; border:0 }
.kick { flex:none; width:26px; height:32px; display:grid; place-items:center; border-radius:5px }
.kick:hover { background:#ed69621a; color:#ffb0a4 }
.change-team { padding:7px 0; font-size:13px; gap:5px; background:var(--wash); border-color:var(--edge); color:var(--tone) }
.change-team:hover:enabled { border-color:var(--tone) }
.change-team:disabled { cursor:default; border-color:transparent; background:transparent }
.change-team:disabled:not(.current) { color:var(--text-faint) }
.actions { margin-top:10px; justify-content:flex-end; gap:10px }
.actions .btn { padding:8px 13px; font-size:13px }
.swap-pick { position:absolute; inset:0; width:100%; height:100%; border-radius:inherit }
.swap-pick span { position:absolute; right:5px; top:5px; width:17px; height:17px; display:grid; place-items:center; border-radius:50%; background:#0c1b33; border:1px solid var(--text-faint) }
.swap-pick:hover, .picked { box-shadow:inset 0 0 0 1px var(--accent) }
.picked .swap-pick span { background:var(--accent); color:var(--accent-ink); border-color:var(--accent) }
.seat:has(.swap-pick) { padding-right:25px }
@container (max-width: 390px) {
  .lineup { gap:6px }
  .duo-side { padding:6px; gap:5px }
  .seat.occupied { flex-direction:column; text-align:center; gap:3px; padding:5px 2px }
  .seat.empty { min-height:86px }
  .identity { width:100% }
  .name, .role { justify-content:center }
  .name { font-size:13px }
  .role { font-size:11px }
  .kick { position:absolute; top:0; right:0; width:29px }
}
</style>
