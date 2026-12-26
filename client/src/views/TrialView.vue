<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, shallowRef, triggerRef } from 'vue'
import { useRouter } from 'vue-router'
import { isLoggedIn } from '@/services/auth'
import { localOnly } from '@/services/party'
import { feedback, playCue, resetFrames, sampleFrame } from '@/game/feedback'
import { createFrameGate } from '@/game/quality'
import { TrialRun, events, upgrades, side, maxHp, type Perk, type Point } from '@/game/trial/run'
import { painter } from '@/game/trial/paint'
import BattleSettings from '@/components/BattleSettings.vue'
import AppIcon from '@/components/AppIcon.vue'

const router=useRouter()
const logged=isLoggedIn()
const local=localOnly(location.hostname)
const canvas=ref<HTMLCanvasElement>()
const run=shallowRef(new TrialRun())
const paused=ref(false)
const result=computed(()=>run.value.phase==='won'||run.value.phase==='lost')
const recordKey='wilderness.trial.best.v1'
const best=ref(0)
const record=ref(false)
const shareText=ref('')
const copied=ref(false)
const message=computed(()=>{
  const r=run.value
  if (r.phase==='won') return '石巨人已倒下'
  if (r.phase==='lost') return r.hp?'时间耗尽':'绯羽倒下了'
  if (r.phase==='pick') return r.wave===1?'第一波守住了':'下一波 · 石巨人'
  return '试炼暂停'
})
const objective=computed(()=>{
  const r=run.value
  if (r.blast) return '快移动！离开红圈'
  if (r.boss) return '击败石巨人 · '+r.boss.hp+' / '+r.boss.max
  return r.wave===1?'坚持 15 秒，获得强化':'坚持 15 秒，躲开红圈'
})

function loadBest() {
  best.value=0
  try {
    const data=JSON.parse(localStorage.getItem(recordKey)??'null')
    if (data?.day===run.value.day && Number.isSafeInteger(data.score) && data.score>0) best.value=data.score
  } catch { /* 存储禁用时依然可玩 */ }
}
function finish() {
  const r=run.value
  loadBest()
  record.value=r.score>best.value
  if (record.value) {
    best.value=r.score
    try { localStorage.setItem(recordKey,JSON.stringify({day:r.day,score:r.score})) } catch { /* 仅当局展示 */ }
  }
  playCue(r.phase==='won'?'win':'loss')
}
async function share() {
  const r=run.value
  const text='荒野求生 · 绯羽试炼 '+r.day+'｜'+(r.phase==='won'?'击败石巨人':'第 '+r.wave+' 波')+
    ' · '+r.score+' 分，今天你能超过我吗？ '+new URL('/trial',location.origin).href
  try {
    await navigator.clipboard.writeText(text)
    if (run.value===r) copied.value=true
  } catch { if (run.value===r) shareText.value=text }
}
function leave() { void router.replace({name:logged?'lobby':'login'}) }

const keys=new Set<string>()
const inputCodes=['KeyW','KeyS','KeyA','KeyD','ArrowUp','ArrowDown','ArrowLeft','ArrowRight']
let stick:{id:number;start:Point;end:Point}|undefined
function clearInput() { keys.clear();stick=undefined }
function keydown(e:KeyboardEvent) {
  if (e.key==='Escape' && run.value.phase==='playing' && !e.repeat) {
    if (paused.value) resume()
    else pause()
  }
  if (e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement) return
  if (!paused.value && run.value.phase==='playing' && inputCodes.includes(e.code)) {
    e.preventDefault()
    keys.add(e.code)
  }
}
function keyup(e:KeyboardEvent) { keys.delete(e.code) }
function point(e:PointerEvent) {
  const box=canvas.value!.getBoundingClientRect()
  return {x:(e.clientX-box.left)*side/box.width,y:(e.clientY-box.top)*side/box.height}
}
function down(e:PointerEvent) {
  if (stick || e.button!==0 || paused.value || run.value.phase!=='playing') return
  canvas.value!.setPointerCapture(e.pointerId)
  const start=point(e)
  stick={id:e.pointerId,start,end:start}
}
function drag(e:PointerEvent) {
  if (!stick || stick.id!==e.pointerId) return
  const p=point(e), dx=p.x-stick.start.x, dy=p.y-stick.start.y
  const scale=Math.max(1,Math.hypot(dx,dy)/32)
  stick.end={x:stick.start.x+dx/scale,y:stick.start.y+dy/scale}
}
function release(e:PointerEvent) { if (stick?.id===e.pointerId) stick=undefined }
const held=(a:string,b:string)=>Number(keys.has(a)||keys.has(b))
const due=createFrameGate()
let frame=0, last=0, pending=0, hudTime=0
let draw:ReturnType<typeof painter>
function tick(now:number) {
  const r=run.value
  pending+=Math.min(.1,(now-last)/1000)
  last=now
  const dx=stick?(stick.end.x-stick.start.x)/32:held('KeyD','ArrowRight')-held('KeyA','ArrowLeft')
  const dy=stick?(stick.end.y-stick.start.y)/32:held('KeyS','ArrowDown')-held('KeyW','ArrowUp')
  const before=r.hp, kills=r.kills, warning=r.blast
  while(pending>=1/60 && r.phase==='playing') {
    r.step(dx,dy)
    pending-=1/60
  }
  if (!warning && r.blast) playCue('warning')
  else if (r.hp<before) playCue('hurt')
  else if (r.kills>kills) playCue('kill')
  if (now>=hudTime || r.phase!=='playing') {
    triggerRef(run)
    hudTime=now+80
  }
  if (due(now,feedback.frameCap) || r.phase!=='playing') {
    draw(r,stick)
    sampleFrame(now)
  }
  if (r.phase!=='playing') {
    clearInput()
    resetFrames()
    if (r.phase==='pick') playCue('pickup')
    else finish()
    return
  }
  frame=requestAnimationFrame(tick)
}
function resume() {
  cancelAnimationFrame(frame)
  paused.value=false
  last=performance.now()
  pending=hudTime=0
  frame=requestAnimationFrame(tick)
}
function pause() {
  if (run.value.phase!=='playing') return
  paused.value=true
  cancelAnimationFrame(frame)
  clearInput()
  resetFrames()
}
function visibility() { if (document.hidden) pause() }
function choose(perk:Perk) {
  if (!run.value.choices.includes(perk)) return
  run.value.choose(perk)
  triggerRef(run)
  playCue('skill')
  resume()
}
function retry() {
  run.value=new TrialRun()
  copied.value=record.value=false
  shareText.value=''
  loadBest()
  resume()
}
onMounted(()=>{
  loadBest()
  draw=painter(canvas.value!)
  draw(run.value)
  window.addEventListener('keydown',keydown)
  window.addEventListener('keyup',keyup)
  window.addEventListener('blur',pause)
  document.addEventListener('visibilitychange',visibility)
  if (document.hidden) pause()
  else resume()
})
onBeforeUnmount(()=>{
  cancelAnimationFrame(frame)
  window.removeEventListener('keydown',keydown)
  window.removeEventListener('keyup',keyup)
  window.removeEventListener('blur',pause)
  document.removeEventListener('visibilitychange',visibility)
})
</script>

<template>
  <main class="trial">
    <header>
      <b>绯羽试炼</b>
      <button v-if="!paused && run.phase==='playing'" class="btn btn-ghost" @click="pause">暂停</button>
      <BattleSettings in-game />
      <button class="btn btn-ghost" @click="leave">{{ logged?'大厅':'登录' }}</button>
    </header>
    <div class="stage">
      <section class="field" aria-label="绯羽试炼战场">
        <canvas ref="canvas" @pointerdown.prevent="down" @pointermove="drag" @pointerup="release"
          @pointercancel="release" @lostpointercapture="release" aria-label="拖动或按方向键移动，自动射击"></canvas>
        <div v-if="paused || run.phase!=='playing'" class="veil">
          <section class="sheet" aria-live="polite">
            <h2>{{ message }}</h2>
            <button v-if="paused" class="btn btn-primary" @click="resume">继续挑战</button>
            <template v-else-if="run.phase==='pick'">
              <p>三选一 · 强化保留到本局结束</p>
              <button v-for="perk in run.choices" :key="perk" class="pick" @click="choose(perk)">
                <strong>{{ upgrades[perk][0] }}</strong><span>{{ upgrades[perk][1] }}</span>
              </button>
            </template>
            <template v-else-if="result">
              <strong>{{ run.score }} 分 · 击败 {{ run.kills }} 只 {{ record?'· 本机新纪录':'' }}</strong>
              <p>{{ run.phase==='won'?'剩余时间和生命已折算为加分。':'保持移动，红圈填满前离开。' }}</p>
              <div class="actions">
                <button class="btn btn-primary" @click="retry">再来一局</button>
                <button class="btn btn-ghost" @click="share">{{ copied?'已复制':'复制挑战书' }}</button>
              </div>
              <textarea v-if="shareText" readonly :value="shareText" aria-label="手动复制挑战书" @focus="($event.target as HTMLTextAreaElement).select()"></textarea>
              <small v-if="local && (copied || shareText)">此链接仅本机可用。分享给好友请改用可访问的服务器地址。</small>
              <button class="online" @click="leave">{{ logged?'返回大厅组队':'登录或注册，和好友一起闯关' }} ›</button>
            </template>
          </section>
        </div>
      </section>
      <aside>
        <div class="line"><b>第 {{ run.wave }} / 3 波</b><strong>{{ Math.ceil(run.seconds) }}s</strong></div>
        <div class="line"><span class="hp"><AppIcon name="heart" :size="14"/> {{ run.hp }} / {{ maxHp }}</span><span>{{ run.score }} 分</span></div>
        <p class="goal" :class="{ danger:run.blast }">{{ objective }}</p>
        <p class="event"><b>{{ events[run.weather][0] }}</b> · {{ events[run.weather][1] }}</p>
        <p>WASD、方向键或按住拖动。自动瞄准，每第三箭齐射。</p>
        <div v-if="run.perks.length" class="perks"><span v-for="id in run.perks" :key="id">{{ upgrades[id][0] }}</span></div>
        <small>每日挑战 {{ run.day }} · 本机最高 {{ best }} 分<br>单机试玩，不计入账号和联机奖励</small>
      </aside>
    </div>
  </main>
</template>

<style scoped>
.trial {
  height:100%; overflow:auto; color:#f5f6ff; padding:12px max(12px,env(safe-area-inset-left));
  background:radial-gradient(ellipse at 32% 42%,#1b4352 0,#102237 45%,#090f22 90%);
}
header,.stage { width:min(100%,850px); margin:auto; display:flex; align-items:center; gap:14px }
header { position:relative; z-index:3; padding-bottom:12px; gap:8px }
header b { margin-right:auto; color:#ffdb8f; font-size:20px; letter-spacing:2px }
.trial .btn { padding:8px 14px; font-size:14px }
.stage { justify-content:center; min-height:calc(100dvh - 95px) }
.field { position:relative; width:min(590px,calc(100dvh - 100px),calc(100% - 250px)); flex:none; aspect-ratio:1 }
canvas { display:block; width:100%; height:100%; touch-action:none; border-radius:16px; outline:2px solid #649c96; box-shadow:0 15px 50px #0007 }
aside { flex:1; max-width:260px; padding:18px; background:#102035ed; border:1px solid #7edcca3d; border-radius:16px; font-size:14px }
.line,.actions,.perks,.hp { display:flex; align-items:center; gap:7px; flex-wrap:wrap }
.line { justify-content:space-between; margin-bottom:10px; font-weight:bold }
.line strong { font:bold 21px var(--mono); color:#ffdc8d }
.hp { color:#ff9d97 }
.goal { color:#9cffd6; font-weight:bold }
.goal.danger { color:#ff9a79 }
.event { border-block:1px solid #74a59c55; padding:10px 0; color:#ffe09e }
p,small { line-height:1.6; color:#c0d6e7 }
small { display:block; margin-top:12px; color:#a3b9d2 }
.perks span { font-size:12px; background:#28434f; color:#b3ffe9; border-radius:5px; padding:3px 7px }
.veil { position:absolute; inset:0; display:grid; place-items:center; overflow:auto; background:#020c17af; border-radius:16px; padding:10px; touch-action:pan-y }
.sheet {
  display:grid; width:min(100%,365px); text-align:center; gap:10px; padding:20px;
  border-radius:14px; background:linear-gradient(145deg,#183447,#101931); border:1px solid #88b7ab75;
}
h2,.sheet p { margin:0 }
h2 { color:#ffdc94; font-size:22px }
.sheet p { font-size:13px }
.pick { display:grid; gap:4px; cursor:pointer; text-align:left; padding:12px; border-radius:10px; background:#14243d; border:1px solid #54868e; color:#a5ffe1 }
.pick:hover,.pick:focus-visible { border-color:#ffcb78; background:#223956 }
.pick strong { font-size:16px }
.pick span { color:#e2eaf8; font-size:13px }
.actions { justify-content:center }
.online { color:#96f5d4; border:0; background:none; font-size:14px; cursor:pointer; padding:8px }
textarea { width:100%; background:#101c30; color:white }
@media(max-width:660px) and (orientation:portrait) {
  .stage { flex-direction:column; min-height:0 }
  .field { width:min(100%,58dvh) }
  aside { width:100%; max-width:none; padding:11px 14px; font-size:13px }
  .line { display:inline-flex; width:50%; padding-right:12px; margin-bottom:3px }
  .line strong { font-size:16px }
  aside p,small { margin:6px 0 }
  .event { padding:4px 0 }
}
@media(max-height:540px) and (orientation:landscape) {
  .trial { padding:6px 10px }
  header { padding-bottom:6px }
  .stage { min-height:0; align-items:flex-start }
  .field { width:min(calc(100dvh - 60px),calc(100% - 170px)) }
  aside { padding:9px; font-size:12px }
  .line,aside p,small { margin:3px 0 }
  .event { padding:4px 0 }
}
@media(max-width:560px),(max-height:505px) {
  .sheet { padding:10px; gap:6px }
  h2,header b { font-size:16px }
  .pick { padding:7px 9px; gap:2px }
  .pick strong { font-size:14px }
  .pick span { font-size:12px }
  .trial .btn { padding:7px 10px; font-size:13px }
}
</style>
