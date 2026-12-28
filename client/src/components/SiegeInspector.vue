<script setup lang="ts">
import { computed } from 'vue'
import type { CardKind, SiegeCard, SiegeInit, SiegeUnit } from '../../../shared/siege'
import { PLAYER_SPEED, ROLE_STATS } from '../../../shared/rules'
import { buildings, flying, price, skills, skillText, tips } from '@/game/siege/cards'
import { towerPaths } from '@/game/siege/guard'
import AppIcon from './AppIcon.vue'
import SiegeIcon from './SiegeIcon.vue'

const props=defineProps<{
  match:SiegeInit
  card?:CardKind
  unit?:SiegeUnit
  cost?:number
  overGate:boolean
  actionHint?:string
}>()
const open=defineModel<boolean>('expanded',{required:true})
const seconds=(ms:number)=>ms/1000+' 秒'
const data=computed(()=>{
  const {card,unit,match}=props
  const c:SiegeCard|undefined=card?match.config[card]:undefined
  const hero=unit?.role?ROLE_STATS[unit.role]:undefined
  if (!hero && !c) return
  const tower=!!card && buildings.includes(card)
  const monster=!!card && !tower
  const aid=card==='spring', farm=card==='bloom', wall=card==='wall'
  const powerName=aid?'治疗':farm?'产出':'伤害'
  const cost=props.cost??c?.cost
  const stats=unit?.stats
  const level=unit?.level
  const power=stats?.power??(hero?hero.damage*4:Math.ceil((c?.power??0)*(level===2?1.5:1)))
  const interval=stats?.intervalMs??hero?.cooldown??c?.intervalMs??0
  const range=stats?.range??(hero?(hero.attack==='ranged'?210:(hero.range??0)+40):c?.range)
  const speed=stats?.speed??(hero?PLAYER_SPEED*hero.speed:c?.speed)
  const sight=stats?.sight??c?.sight
  const path=unit?.path?towerPaths(unit)?.[unit.path-1]:undefined
  const radius=card==='flare' && unit?.path===2?108:c?.radius??(hero?.attack==='ranged'?hero.blastRadius:undefined)
  const forged=unit?.forged || (props.overGate && match.map===2)
  const hp=unit?unit.hp+'/'+unit.maxHp:Math.round((c?.maxHp??0)*(forged?1.35:1))
  const name=path?.[0]??hero?.name??c?.name
  const enemy=monster!==(match.self===match.attacker)
  const team=enemy?'敌方':unit?.name===match.self?'自己':'我方'
  const target=wall?'不攻击，吸引火力':farm?'守方资源池':aid?'附近守护者和其他建筑':
    !monster?'射程内最近的怪物':c?.buildingsOnly?'只攻击建筑和水晶':'守护者、建筑和水晶'
  const tags:string[]=[]
  if (hero) tags.push(hero.attack==='ranged'?'远程守卫':'近战守卫','自动攻击')
  if (monster && card) tags.push(flying(card)?'飞行 · 无视特殊地形':'地面',c?.buildingsOnly?'攻城':'遇敌转火')
  if (tower) tags.push(unit?.armored?'重甲 · 双倍耐久':level===2?'已强化':'防御建筑')
  if (unit?.warded) tags.push('护盾 · 减伤 40%')
  if (unit?.quick) tags.push('加速 +35')
  if (unit?.frozen) tags.push('冻结')
  if (unit?.elite) tags.push('夜巡精英 · 双倍生命')
  if (unit?.boss) tags.push('夜巡首领 · 四倍生命 / 双倍攻击')
  if (forged) tags.push('熔炉 · 生命 +35%')
  if (stats?.suppressed) tags.push('暗幕 · 停机中')
  if (unit?.slowMs) tags.push('减速 '+seconds(Math.ceil(unit.slowMs/100)*100))
  if (unit?.shieldMs) tags.push('岩甲 '+seconds(Math.ceil(unit.shieldMs/100)*100))
  if (radius) tags.push('溅射半径 '+radius)
  if (c?.slowPct) tags.push('减速 '+c.slowPct+'% · '+seconds(c.slowMs??0))
  const values:[string,string|number][]=[['生命',hp]]
  if (cost!==undefined) values.push([unit?'基础费用':'费用',cost])
  if (interval) values.push([powerName,power],['间隔',seconds(interval)])
  if (range) values.push([aid?'治疗范围':'射程',range])
  if (speed) values.push(['移速',Math.round(speed*10)/10])
  if (sight) values.push(['视野',sight])
  const skill=card && c?.skillCost ? {name:skills[card],text:skillText(card,c),cost:c.skillCost,
    cd:seconds(c.skillCooldownMs??0),left:unit?.skillMs?Math.ceil(unit.skillMs/1000)+' 秒后可用':''} : undefined
  let hint=card?tips[card]:hero?.attack==='ranged'?'站在建筑后侧输出，兼顾附近采集点。':'守住狭窄路口，在塔的射程内截住怪物。'
  if (path) hint=path[1]
  if (props.overGate) hint=match.map===1?'水门八折 · 从对侧出口进场':'熔炉八折 · 额外 35% 生命'
  const owner=unit?.name || (tower && unit?.owner!==undefined?(unit.owner||'人机')+' 建造':'')
  return {name,team,enemy,icon:unit?.role??card??'hero',target,owner,level,values,hp,cost,tags,skill,hint,
    power,interval,range,speed,sight}
})
</script>

<template>
  <div v-if="data" class="inspector" :class="{enemy:data.enemy}">
    <button class="overview" :aria-expanded="open" title="查看详细属性（I）" @click="open=!open">
      <SiegeIcon :kind="data.icon" class="icon"/>
      <span class="lines">
        <span class="headline">
          <b>{{data.name}}<template v-if="data.level"> · {{data.level}}级</template></b>
          <span v-if="data.cost!==undefined" class="cost" :class="{discount:overGate}">
            <SiegeIcon kind="source"/>{{data.cost}}
          </span>
          <span v-if="unit" class="team">{{data.team}}</span>
          <span class="hint">{{actionHint || data.hint}}</span>
        </span>
        <span class="stats">
          <span><AppIcon name="heart" :size="13"/>{{data.hp}}</span>
          <span v-if="data.interval"><AppIcon :name="card==='spring'?'plus':card==='bloom'?'sparkle':'swords'" :size="13"/>{{data.power}} / {{data.interval/1000}}s</span>
          <span v-if="data.range">{{card==='spring'?'治疗范围':'射程'}} {{data.range}}</span>
          <span v-if="data.speed">移速 {{Math.round(data.speed)}}</span>
          <span v-if="data.sight">视野 {{data.sight}}</span>
        </span>
        <span v-if="data.skill" class="ability">{{data.skill.name}} · {{data.skill.text}} · 消耗 {{data.skill.cost}} · 冷却 {{data.skill.cd}}</span>
      </span>
      <span class="more">{{open?'收起':'详情'}}<svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true"><path d="M2 8 6 4l4 4" stroke="currentColor" stroke-width="1.6" fill="none"/></svg></span>
    </button>
    <section v-if="open" class="sheet" aria-label="详细属性">
      <div class="intro">
        <SiegeIcon :kind="data.icon"/>
        <div>
          <strong>{{data.name}} <small>{{data.team}} {{data.owner}}</small></strong>
          <p>{{data.hint}}</p>
        </div>
        <button aria-label="收起属性" @click="open=false"><AppIcon name="x" :size="17"/></button>
      </div>
      <dl>
        <div v-for="[label,value] in data.values" :key="label">
          <dt>{{label}}</dt><dd>{{value}}</dd>
        </div>
      </dl>
      <p><b>目标</b>{{data.target}}</p>
      <p v-if="data.tags.length"><b>特性</b>{{data.tags.join(' · ')}}</p>
      <p v-if="data.skill" class="skill"><b>{{data.skill.name}}</b>{{data.skill.text}}<br/>
        {{data.skill.cost}} 生命源 · 冷却 {{data.skill.cd}}
        <em v-if="unit"> · {{data.skill.left || '已就绪'}}</em>
      </p>
      <p v-if="!unit && card && match.gates?.length && !buildings.includes(card)">
        <b>{{match.map===1?'水门':'熔炉'}}</b>在远端圆圈内召唤仅需 {{price(card,match.gates[0],match)}} 生命源，{{match.map===1?'从对侧出口进场。':'生命额外提高 35%。'}}
      </p>
      <p v-if="actionHint">{{actionHint}}</p>
    </section>
  </div>
</template>

<style scoped>
.inspector { flex:1; min-width:0; --relation:#91efff }
.enemy { --relation:#ffac91 }
button { cursor:pointer; touch-action:manipulation; background:none; border:none; color:inherit; padding:0 }
.overview,.intro,.headline,.more,.cost,.stats,.stats span { display:flex; align-items:center }
.overview { width:100%; gap:8px; text-align:left; font:inherit; line-height:1.45 }
.icon { width:calc(var(--foot)*.72) }
.lines { display:grid; flex:1; min-width:0 }
.lines>span { overflow:hidden; white-space:nowrap }
.headline { gap:7px }
.hint,.ability { text-overflow:ellipsis; overflow:hidden }
b,.ability,.intro strong { color:var(--gold) }
.headline b { font-weight:800 }
.cost { color:#93ffda; font-weight:700 }
.cost .siege-icon { width:17px }
.cost.discount { color:#fff686 }
.team,.intro small { color:var(--relation) }
.stats,.ability { font-size:clamp(12px,.94vw,15px) }
.stats { gap:12px; color:#d2e4ee; line-height:1.55 }
.stats span { gap:4px }
.stats span:first-child svg { color:#ff9387 }
.stats span:nth-child(2) svg { color:#9deedf }
.more { gap:2px; color:#a8ddff; white-space:nowrap; border-radius:7px; background:#081529; padding:7px }
.overview:hover .more { color:var(--gold) }
.overview[aria-expanded=true] .more svg { transform:rotate(180deg) }
.sheet {
  width:min(420px,100%); position:absolute; left:0; bottom:calc(100% + 6px); z-index:3;
  max-height:min(65dvh,440px); overflow:auto; overscroll-behavior:contain; padding:14px;
  background:linear-gradient(135deg,#213851fa,#0c182bfc 78%); color:#ecf2ff; font-size:13px;
  border-radius:14px; border:1px solid #c9ab72; box-shadow:0 6px 24px #02132dac,inset 0 0 0 3px #121b2e;
}
.sheet p { line-height:1.55; margin:6px 0 0 }
.sheet b { margin-right:10px }
.intro { gap:10px }
.intro .siege-icon { width:48px }
.intro strong { font-size:16px; overflow-wrap:anywhere }
.intro small { font-size:12px }
.intro p { margin:2px 0 0; color:#c1d3e5 }
.intro button { margin-left:auto; min-width:32px; height:32px; border-radius:8px; background:#102036; display:grid; place-items:center }
dl { display:grid; grid-template-columns:repeat(4,minmax(0,1fr)); gap:6px; margin:10px 0 }
dl div { background:#07162cb3; border:1px solid #a3d6ff1c; border-radius:7px; text-align:center; padding:6px 2px }
dt { color:#adbed6; font-size:12px }
dd { margin:1px 0 0; font-weight:700; color:#f4f8ff }
.sheet .skill { padding-top:7px; border-top:1px solid #ffffff24 }
.skill em { color:#9af2d4; font-style:normal }
@media (max-height:650px), (max-width:1040px) {
  .overview { gap:5px; line-height:1.32 }
  .more { font-size:12px; padding:6px 4px }
  .headline,.stats { gap:6px }
  .stats span { gap:2px }
  .ability { font-size:11px }
}
@media (max-height:510px), (max-aspect-ratio:6/5) {
  .icon { display:none }
}
@media (max-height:510px), (max-width:540px) {
  .overview { gap:2px }
  .stats { font-size:11px; gap:5px }
  .stats span:nth-child(n+4),.ability { display:none }
  .sheet { max-height:calc(100dvh - var(--foot) - var(--head) - 22px); padding:10px }
}
@media (max-width:540px) {
  .sheet { max-height:calc(61vw + var(--head)) }
  .hint,.more svg,.stats span:nth-child(3) { display:none }
  .more { padding:8px 4px; font-size:11px }
  .headline { gap:4px }
}
@media (max-width:360px) {
  .inspector:not(.enemy) .team { display:none }
}
</style>
