<script setup lang="ts">
import { computed, ref } from 'vue'
import type { WaitingRoom } from '../../../shared/protocol'
import { inviteLink, localOnly } from '@/services/party'

const props = defineProps<{ room: WaitingRoom }>()
const link = computed(() => inviteLink(location.origin, props.room))
const local = localOnly(location.hostname)
const manual = ref(false)
const copied = ref(false)
async function copy() {
  try {
    await navigator.clipboard.writeText(link.value)
    copied.value = true
    manual.value = false
  } catch {
    copied.value = false
    manual.value = true
  }
}
function select(e: Event) { (e.target as HTMLInputElement).select() }
</script>

<template>
  <div class="invite">
    <button class="btn btn-ghost" @click="copy">{{ copied ? '已复制 · 再复制' : '复制邀请链接' }}</button>
    <small v-if="local">当前地址仅本机可用。请用好友能访问的局域网或公网地址打开大厅。</small>
    <small v-else>好友登录后可直接看到本房间，点一下加入。</small>
    <input v-if="manual" :value="link" readonly aria-label="邀请链接，点击全选后手动复制" @focus="select" @click="select" />
    <small v-if="manual" role="status">浏览器不支持自动复制，请手动复制上方链接。</small>
  </div>
</template>

<style scoped>
.invite { display:flex; flex-wrap:wrap; align-items:center; gap:8px; margin:10px 0 }
.invite .btn { font-size:13px; padding:7px 11px; color:#89f3d6 }
.invite small { flex:1 1 130px; color:var(--text-muted); line-height:1.5 }
.invite input { width:100%; min-width:0; padding:8px; color:#d8f2ff; background:#0d1830; border:1px solid #699ead; border-radius:6px }
</style>
