<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { arts, linkHint } from '@/game/siege/guard'
import { bindings } from '@/game/bindings'
import type { GuardState, Pact, Ritual, SiegeUnit } from '../../../shared/siege'
import { beaconHint, counterPhase, lords, omens, rituals } from '@/game/siege/pact'
import SiegeIcon from './SiegeIcon.vue'

const props=defineProps<{p:Pact; units:SiegeUnit[]; guard?:GuardState; me?:SiegeUnit; self:string; duo:boolean; disabled:boolean}>()
const emit=defineEmits<{invoke:[spell:Ritual]; ability:[dash:boolean]}>()
const art=computed(()=>props.me?.role?arts[props.me.role]:undefined)
const link=computed(()=>props.guard?linkHint(props.guard,props.self):'')
const open=ref(false)
const boss=computed(()=>props.units.find(u=>u.lord && u.hp))
const waiting=computed(()=>props.p.by===props.self)
const secs=(ms?:number)=>Math.ceil((ms??0)/1000)+'s'
const counter=computed(()=>counterPhase(props.p,!!props.me?.hp && !props.me.dashMs && !props.disabled))
const status=computed(()=>{
  const p=props.p
  if (p.danger && counter.value==='now') return '现在闪避 · 打断首领 '+(Math.ceil(p.danger.ms/100)/10).toFixed(1)+'s'
  if (p.danger && counter.value==='wait') return '等金光再闪避 · '+lords[p.danger.type].name
  if (p.danger) return lords[p.danger.type].tip+' '+secs(p.danger.ms)
  if (p.hopeMs) return '绝境护盾 '+secs(p.hopeMs)+(p.energy===100?' · 满能量':' · 晨晶免伤')
  if (p.beacons?.pads) return beaconHint(p,props.duo)
  if (p.cast) return rituals[p.cast].title+' · 已释放'
  if (p.freezeMs) return '冻结 '+secs(p.freezeMs)
  if (p.beacons?.armed && boss.value) return '破势就绪 · 留闪避打断'
  if (p.event) return omens[p.event]+' '+secs(p.eventMs)
  if (p.chain) return '连斩 × '+p.chain
  if (p.rush) return '决战 · 敌速 +15% · 回能 ×3'
  return ''
})
watch(()=>props.p.seq,()=>{open.value=false})
function invoke(spell:Ritual) {
  open.value=false
  emit('invoke',spell)
}
</script>

<template>
  <div class="pact" role="group" aria-label="夜巡技能" @pointerdown.stop>
    <div class="omens">
      <div v-if="boss?.lord" class="lord" :style="{'--hue':lords[boss.lord].color}">
        <b>{{lords[boss.lord].name}} · {{boss.stage===3?'狂暴':boss.stage===2?'觉醒':'降临'}}</b>
        {{Math.ceil(100*boss.hp/boss.maxHp)}}%
        <i :style="{width:100*boss.hp/boss.maxHp+'%'}"></i>
      </div>
      <div v-if="status" :class="{warn:p.danger || p.hopeMs,lit:counter==='now',signal:p.beacons?.pads && !p.danger && !p.hopeMs}">{{status}}</div>
    </div>
    <div v-if="guard && me && art && !open" class="guard-keys">
      <span v-if="link" :class="{far:guard.windowMs && !guard.near}">{{link}}</span>
      <button type="button" class="art" :title="art.detail+' · 范围 '+art.range"
        :class="{sync:guard.by && guard.by!==self && guard.near}" :disabled="disabled || !me.hp || !!me.artMs"
        @click="emit('ability',false)">
        {{art.title}} <kbd>{{me.artMs?secs(me.artMs):bindings.siege[0]}}</kbd>
      </button>
      <button type="button" class="dodge" :class="{lit:counter==='now'}" :title="counter==='now'?'闪避打断首领并使其冻结':'朝移动方向闪避，静止时向晨晶撤步'" :disabled="disabled || !me.hp || !!me.dashMs"
        @click="emit('ability',true)">
        {{counter==='now'?'破势':'闪避'}} <kbd>{{me.dashMs?secs(me.dashMs):'Shift'}}</kbd>
      </button>
    </div>
    <div class="invoke" @keydown.esc.stop="open=false">
      <div v-if="open && !p.pending" class="grimoire">
        <b>{{duo?'选择合击 · 队友需在 6 秒内确认':'选择奥义 · 满能量时立即施放'}}</b>
        <button v-for="(v,k) in rituals" :key="k" type="button" :disabled="p.energy!==100 || disabled" @click="invoke(k)">
          <SiegeIcon class="gem" :kind="v.icon"/>{{v.title}}<small>{{v.detail}}</small>
        </button>
      </div>
      <button v-if="p.pending" type="button" class="request" :disabled="disabled || waiting" @click="invoke(p.pending)">
        {{waiting?'等队友':'确认'}} · {{rituals[p.pending].title}} {{secs(p.acceptMs)}}
      </button>
      <button v-else type="button" class="power" :class="{charged:p.energy===100}"
        :style="{'--fill':p.energy+'%'}" :aria-expanded="open" @click="open=!open">
        <i></i>{{open?'收起':duo?'合击':'奥义'}} {{p.energy}}
      </button>
    </div>
  </div>
</template>

<style scoped>
.pact { position:absolute; inset:0; pointer-events:none; color:#f6e5ba; font-size:clamp(10px,1.55cqw,14px); line-height:1.35 }
.omens { position:absolute; display:grid; justify-items:start; gap:3px; left:7px; top:max(38px,11%); max-width:46% }
.omens div { padding:3px 7px; border-radius:5px; background:#081831e6; border-left:2px solid #78dfdd }
.omens .warn { background:#551733ed; color:#fff6c6; border-color:#ff8582 }
.omens .signal { color:#b3fff1; background:#08303aed; border-color:#67ffe3 }
.omens .lit, .guard-keys button.dodge.lit { color:#352004; background:linear-gradient(115deg,#fff7c0,#ffbf58); border-color:#fff3aa; box-shadow:0 0 12px #ffc14b88 }
.guard-keys .dodge.lit kbd { color:#52300a }
.omens .lord { position:relative; overflow:hidden; border-color:var(--hue); min-width:132px; padding-bottom:6px; color:var(--hue) }
.lord b { color:#fff1da; margin-right:5px }
.lord i { height:3px; position:absolute; bottom:0; left:0; background:linear-gradient(90deg,#e74469,var(--hue)) }
.invoke { position:absolute; bottom:2%; left:1.4%; pointer-events:auto; z-index:2; max-width:95% }
button { border-radius:9px; font:inherit; font-weight:700; color:inherit; cursor:pointer; background:linear-gradient(#143950fa,#09182ff5); border:1px solid #62ada5; padding:.55em .8em }
.power { display:flex; align-items:center; gap:.55em; font-variant-numeric:tabular-nums; min-height:32px }
.power i { width:1.25em; height:1.25em; border:1px solid #edcf89; border-radius:50%; background:conic-gradient(#64f0dd var(--fill),#294665 0) }
.charged,.request,button:enabled:hover { color:#fffada; background:linear-gradient(120deg,#99552b,#623145); border-color:#ffda77; box-shadow:0 0 12px #ffd57855 }
button:disabled { cursor:default }
.request:disabled { background:#233548 }
.grimoire { position:absolute; bottom:calc(100% + 4px); left:0; width:min(360px,89cqw); border:1px solid #d0b87f; border-radius:12px; background:#071728f7; padding:6px; display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:4px; max-height:46cqh; overflow:auto }
.grimoire b { grid-column:1/-1; text-align:center }
.grimoire button { padding:.4em .2em }
.grimoire button:disabled { color:#aac7d3; border-color:#39596d }
.gem { width:1.45em; vertical-align:middle; margin-right:4px }
small { display:block; font-size:.93em; font-weight:400; color:#c1deec }
.guard-keys { position:absolute; bottom:2%; right:1.4%; display:flex; gap:4px; pointer-events:auto; z-index:2 }
.guard-keys button { display:grid; justify-items:center; min-width:4.1em; min-height:34px; padding:.3em .65em; line-height:1.28 }
.guard-keys .art { border-color:#d3a9fc; background:linear-gradient(130deg,#65448c,#252545); color:#fff3da }
.guard-keys kbd { font:600 .92em var(--mono); color:#b1fff0 }
.guard-keys button:disabled { background:#101e30e6; color:#bfd1d7; border-color:#577485 }
.guard-keys .sync { box-shadow:0 0 14px #ffcc69; border-color:#ffe995 }
.guard-keys span { position:absolute; right:0; bottom:calc(100% + 4px); padding:3px 8px; border-radius:6px; background:#123149ed; color:#9afde7; white-space:nowrap; pointer-events:none }
.guard-keys .far { color:#ffca86 }
@container (max-width:550px) {
  .guard-keys button { padding:3px 4px; min-width:36px }
  .omens { top:29px; left:4px }
  .omens div { padding:2px 5px }
  .omens .lord { min-width:0; padding-bottom:4px }
  .power { padding:4px 6px }
  .grimoire { max-height:calc(60cqw - 40px) }
}
</style>
