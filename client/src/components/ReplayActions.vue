<script setup lang="ts">
import { ref } from 'vue'
import { useRouter } from 'vue-router'
import { previousTeam, queueReplay, scoreDuel } from '@/services/party'

const props = defineProps<{ party?: string; siegeWinner?: 'attack'|'defend'|'' }>()
const duel = scoreDuel(props.party, props.siegeWinner)
const team = previousTeam(props.party)
const host = team && team.self === team.host
const router = useRouter()
const busy = ref(false)
async function again(swap: boolean) {
  if (!team || busy.value) return
  busy.value = true
  queueReplay(team, swap)
  try { await router.replace({ name: 'lobby' }) } finally { busy.value = false }
}
</script>

<template>
  <div v-if="team" class="replay">
    <strong v-if="duel">好友挑战 · 我 {{duel.mine}} : {{duel.theirs}} 对手 · {{ duel.complete ? (duel.mine === 2 ? '我方胜出' : '对方胜出') : '三局两胜' }}</strong>
    <small v-if="duel && !duel.complete">{{host ? '换边续赛保留比分，同边重开则重新计分' : '跟队加入房主的换边房间续赛'}} · 仅本页记录</small>
    <small v-else-if="team.kind === 'arena' && team.size === 4">{{ host ? '重开 2v2 房间，分好队后再开始' : '跟随房主 ' + team.host + '，回等候室重新分队' }}</small>
    <small v-else-if="team.humans.length > 1">{{ host ? '重开同图公开房，队友可跟队加入' : '跟随房主 ' + team.host + '，等候新房间' }}</small>
    <button class="btn" :class="host && duel && !duel.complete ? 'btn-ghost' : 'btn-primary'" :disabled="busy" @click="again(false)">{{ host ? '再来一局' : '跟队再战' }}</button>
    <button v-if="host && team.kind === 'siege'" class="btn" :class="duel && !duel.complete ? 'btn-primary' : 'btn-ghost'" :disabled="busy" @click="again(true)">{{duel && !duel.complete ? '换边续赛' : '攻守互换'}}</button>
  </div>
</template>

<style scoped>
.replay { display:flex; flex-wrap:wrap; justify-content:center; gap:8px; margin:12px 0; flex:none }
.replay strong { width:100%; color:#ffde94; font-size:15px }
.replay small { width:100%; color:var(--text-muted); overflow-wrap:anywhere }
.replay .btn { margin:0; padding:10px 16px }
</style>
