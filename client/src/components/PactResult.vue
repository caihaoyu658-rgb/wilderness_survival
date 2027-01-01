<script setup lang="ts">
import { ref } from 'vue'
import type { SiegeInit, SiegeState } from '../../../shared/siege'
import { describeResult } from '@/game/siege/stream'
import { dailyResult, challengeQuery, comparison, ledger, crest } from '@/game/siege/pact'

const props=defineProps<{s:SiegeState; match:SiegeInit}>()
const u=describeResult(props.s,props.match,0)
const run=u && dailyResult(u)
const title=crest(ledger(props.match.self))
const copied=ref(false)
const fallback=ref('')
async function share() {
  if(!run) return
  const url=new URL('/lobby',location.origin)
  url.search=new URLSearchParams(challengeQuery(run)).toString()
  try {
    await navigator.clipboard.writeText(url.href)
    copied.value=true
  } catch { fallback.value=url.href }
}
</script>

<template>
  <section v-if="u" class="highlights">
    <b :style="{color:title.color}">✧ {{title.title}}</b> · 击杀 {{u.kills}} · 首领 {{u.bosses}}
    · 最长 {{u.chain}} 连斩 · {{u.team==='双守'?'合击':'奥义'}} {{u.uses}} 次
    <span v-if="s.guard?.form"> · 共鸣 {{s.guard.links}} 次</span>
    <span v-if="s.pact?.beacons?.blocked"> · 截潮 {{s.pact.beacons.blocked}} 路
      <template v-if="s.pact.beacons.pairs"> · 分守 {{s.pact.beacons.pairs}} 次</template>
      · 破势 {{s.pact.beacons.counters}} 次</span>
    <strong v-if="u.saved && u.win">绝境翻盘！</strong>
    <div v-if="run">
      {{run.day}} · {{run.team}} {{run.score}} 分 {{comparison(run)}}
      <button type="button" @click="share">{{copied?'已复制':'复制好友挑战'}}</button>
      <input v-if="fallback" aria-label="手动复制好友挑战" readonly :value="fallback" @focus="($event.target as HTMLInputElement).select()" />
      <small>守住 +10000 · 首领 +1000 · 击杀 +10 · <template v-if="s.pact?.beacons">截潮每路 +40 · </template>剩余晶血等额加分</small>
    </div>
  </section>
</template>

<style scoped>
.highlights { font-size:13px; line-height:1.8; color:#c0e7eb; padding:7px; background:#071e3480; border-radius:9px }
.highlights strong { color:#ffdf78 }
.highlights button { margin-left:6px; border-radius:7px; border:1px solid #6dbfb1; color:#ffeba3; background:#123646; padding:4px 8px; cursor:pointer }
.highlights small { display:block; color:#b7c7df }
.highlights input { width:98%; user-select:text }
</style>
