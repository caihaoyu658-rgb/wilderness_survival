<script setup lang="ts">
import { bindings } from '@/game/bindings'
import { arts, forms } from '@/game/siege/guard'
import TowerFork from '@/components/TowerFork.vue'
import { computed } from 'vue'
import { useRouter } from 'vue-router'
import type { Role } from '../../../shared/protocol'
import { forgeAlert } from '@/game/siege/aim'
import { buildings, core, price, skills, spellInfo, tips } from '@/game/siege/cards'
import { feedback } from '@/game/feedback'
import { closingLights } from '@/game/siege/impact'
import { meteorHint, meteorInTime, meteorWindow, spendPreview, wardWindow } from '@/game/siege/resonance'
import DawnCrest from '@/components/DawnCrest.vue'
import { calls, bestGuard, nights } from '@/game/siege/stream'
import { useSiege } from '@/game/siege/useSiege'
import { prefersTouchControls } from '@/game/input'
import { roleInfo } from '@/game/roles'
import { siegeMaps } from '@/components/SiegeBriefing.vue'
import SiegeIcon from '@/components/SiegeIcon.vue'
import SiegeInspector from '@/components/SiegeInspector.vue'
import AppIcon from '@/components/AppIcon.vue'
import BattleSettings from '@/components/BattleSettings.vue'
import ReplayActions from '@/components/ReplayActions.vue'
import PactBar from '@/components/PactBar.vue'
import PactResult from '@/components/PactResult.vue'
import TideDraft from '@/components/TideDraft.vue'
import { battleNote, tideCards, tidePrompt, debrief, hitNote, sourceLabel } from '@/game/siege/tides'
import { ending, faction, ferryMessage, letterFor } from '@/game/siege/dawn'

const props=defineProps<{party?:string;role:Role}>()
const router=useRouter()
const back=()=>router.replace({name:'lobby'})
const touch=prefersTouchControls()
const { guardAction,castPact,call,pingCamera,net,reconnecting,cooperation,canvas,init,state,recap,config,drafting,pickTide,selected,focus,notice,failure,modal,loaded,loading,attacker,deck,me,target,casters,amount,cap,
  aiming,order,tactics,spells,spell,meteorLate,toggleCommand,building,canManage,confirmSell,manage,
  mini,navigate,wheel,front,locateFront,releaseFront,cameraAction,locateSpell,locateFerry,letter,following,scouting,panning,zoom,expanded,placementCost,overGate,
  acted,current,details,skill,skillPreview,cycle,nextCycle,pressure,inspect,select,cast,down,up,pointerMove,resetPointer,lostCapture,leave,gateAim,aimGate,routes }=useSiege(props)
const spend=computed(()=>spendPreview(amount.value,cap.value,placementCost.value??spell.value?.cost??0))
const skillHint=computed(()=>{
  if (!skill.value || !target.value) return ''
  const short=(skill.value.skillCost??0)-amount.value
  return short>0?'还差 '+short:skillPreview.value?.label
})
const turning=computed(()=>state.value && debrief(state.value,attacker.value,recap.value,
  init.value?.gates?.length?init.value.map:undefined))
const impact=computed(()=>config.value && hitNote(state.value?.coreHit,config.value,skills))
const guard=computed(()=>bestGuard(state.value?.contributions??[],init.value?.attacker??''))
const surge=computed(()=>state.value && tidePrompt(state.value,attacker.value))
const map=computed(()=>{
  const match=init.value
  const current=siegeMaps[match?.map===2?1:0]
  const scene=siegeMaps[(match?.variant??match?.map??1)-1]??current
  // 旧主机没有特殊地形，沿用与战场渲染一致的地图和资源说明。
  if (!match || match.zones) return {...scene,id:current.id}
  return {...current,art:'/siege/map'+match.map+'.png',name:match.map===1?'翡翠环庭':'暮霞断谷',
    resource:'树木',yieldLabel:'每棵树'}
})
const seconds=(ms:number)=>Math.ceil(ms/1000)+'秒'
const lights=computed(()=>closingLights(state.value))
const dispatch=computed(()=>{
  const s=state.value
  if (!s?.ferry) return
  const ward=!attacker.value && s.ferry.phase==='crossing' && spells.value.some(spell=>spell.id==='ward')
    ?wardWindow(s,config.value?.spells,!!me.value?.hp,s.ferry.ms,core):undefined
  return ferryMessage(s.ferry,attacker.value,ward)
})
const spellLabels={drum:'群体加速',meteor:'延迟轰击',veil:'建筑停机',ice:'群体减速',ward:'区域减伤',heal:'群体治疗'}
const refund=computed(()=>Math.min(building.value?.refund??0,cap.value-amount.value))
const activeSpell=computed(()=>spells.value.find(s=>s.id===(order.value?.spell??spells.value[0]?.id)))
const enemyCast=computed(()=>{
  const s=state.value, c=config.value
  if(!s || !c?.spells || !s.orders || s.phase!=='playing') return
  const other=attacker.value?s.orders.defend:s.orders.attack
  const id=other.spell
  if(!id || (!other.cooldownMs && !other.ms)) return
  if(id==='meteor' && !meteorInTime(s.ms,other.ms)) return
  const {name}=spellInfo(id,c)
  const risk=id==='meteor' && other.ms>0
    ?meteorWindow(other,other.ms,s.units,buildings,c.spells,s.orders.defend):undefined
  const canWard=wardWindow(s,c.spells,!!me.value?.hp,other.ms)==='ready'
  const reaction={
    drum:'拉开距离，冰封前排',ice:'从圈外分路',
    meteor:risk?meteorHint(risk,canWard,me.value):'',
    veil:'英雄回防，拖住攻城怪',ward:'转火圈外目标',heal:'趁守方法术冷却进攻',
  }[id]
  const title=other.ms?'敌方'+name+' '+(id==='meteor'?(other.ms/1000).toFixed(1)+'秒':seconds(other.ms))
    :'敌方法术冷却 '+seconds(other.cooldownMs)
  return {id,title,hint:other.ms?reaction:attacker.value?'可趁机集结突袭':'可集中火力清怪',
    active:other.ms>0,urgent:risk?.urgent && !!me.value?.hp}
})
const note=computed(()=>{
  const s=state.value
  if (!s || !config.value || !loaded.value || failure.value || enemyCast.value?.active ||
      selected.value || aiming.value || modal.value || focus.value) return
  return battleNote(s,attacker.value,config.value.core.durationMs-s.ms,acted.value)
})
const lava=computed(()=>{
  if (!tactics.value || map.value.id!==2 || !state.value) return
  const ms=state.value.lavaMs
  const duration=Math.min(tactics.value.lavaActiveMs,tactics.value.lavaPeriodMs-1)
  return {
    duration,
    erupting:ms<0,
    warning:ms>=0 && ms<=tactics.value.lavaWarnMs,
    label:ms<0?'喷发中 '+seconds(-ms):seconds(ms)+'后喷发',
  }
})
const shrine=computed(()=>{
  const o=state.value?.objective
  if (!o || !tactics.value || !init.value) return
  const point=init.value.points?.[o.index]
  if (!point) return
  const dx=point.x-800, dy=point.y-500
  const direction=Math.abs(dx)>Math.abs(dy)?(dx>0?'东':'西'):(dy>0?'南':'北')
  const side=o.owner || (o.progress<0?'attack':o.progress>0?'defend':'')
  const team=side==='attack'?'攻方':'守方'
  const pct=o.owner?100:Math.min(99,Math.floor(Math.abs(o.progress)*100))
  const status=o.owner?team+'占领':o.contested?'双方争夺':side?team+' '+pct+'%':'可占领'
  return {...o,side,status,pct,name:direction+'圣坛'}
})
const botSummary=computed(()=>{
  const match=init.value
  if (!match?.bots?.length) return ''
  const attack=match.bots.includes(match.attacker)
  const defenders=match.bots.length-Number(attack)
  return [attack?'进攻方 1 名人机':'',defenders?'守护方 '+defenders+' 名人机':''].filter(Boolean).join(' · ')
})
const endless=computed(()=>init.value?.survival && init.value.night===3)
const richNodes=computed(()=>{
  const s=state.value, base=config.value?.economy.harvest
  return !!(s && base && (init.value?.grove??s.trees).some((t,i)=>
    (init.value?.grove || i!==s.cache) && (t.yield??0)>base))
})
const waveText=computed(()=>{
  const s=state.value
  if (!s || s.wave===undefined) return ''
  const secondsLeft=s.nextWaveMs===undefined?'末波':((s.wave+1)%5===0?'首领 ':'下波 ')+seconds(s.nextWaveMs)
  return nights[init.value?.night??0]+' · '+(s.wave?'第 '+s.wave+' 波':'备战')+' · '+secondsLeft
})
const clock=computed(()=>{
  const s=state.value
  if (endless.value && s?.elapsedMs!==undefined) {
    const t=Math.floor(s.elapsedMs/1000)
    return Math.floor(t/60)+':'+String(t%60).padStart(2,'0')
  }
  const n=Math.ceil((s?.phase==='playing' || s?.phase==='finished' ? s.ms : config.value?.core.durationMs??0)/1000)
  return Math.floor(n/60)+':'+String(n%60).padStart(2,'0')
})
const powerLabel=computed(()=>current.value==='spring'?'治疗':current.value==='bloom'?'产出':'伤害')
const discountOnly=computed(()=>{
  const match=init.value, gate=match?.gates?.[0]
  const prices=new Map<string,number>()
  if (match && attacker.value && gate) for (const k of deck.value) {
    const cost=price(k,gate,match)
    if (amount.value<match.config[k].cost && amount.value>=cost) prices.set(k,cost)
  }
  return prices
})
const actionHint=computed(()=>{
  if (routes.value.length) {
    const bonus=map.value.id===1?'水门直达对侧桥头':'熔炉生命 +35%'
    return (gateAim.value?'再点确认':'点路线预览')+' · '+bonus
  }
  if (!building.value) return
  if (confirmSell.value) return '确认拆除，返还 '+refund.value+' 生命源'
  if (!canManage.value && building.value.owner) return building.value.owner+' 建造'
  if (canManage.value && building.value.upgradeCost && state.value?.guard) return '点进化选路线 · 升级不可叠加'
  if (canManage.value && building.value.upgradeCost) return '强化后生命上限'+(details.value?.power?'和'+powerLabel.value:'')+' +50%'
})
const win=computed(()=>state.value?.winner===(attacker.value?'attack':'defend'))
const forgeWarning=computed(()=>!attacker.value && init.value?.map===2 && state.value
  ? forgeAlert(state.value.units,core) : '')
const guidance=computed(()=>{
  if (!attacker.value) return '靠近'+map.value.resource+'采集，'+(tactics.value?'点建筑可强化或回收':'在水晶周围建塔')
  const bonus=init.value?.gates?.length?(map.value.id===1?' · 水门八折传送':' · 熔炉八折增血'):''
  return '选牌在保护圈外召唤'+bonus
})
function cancelByMouse(e:MouseEvent) {
  // 画布内的右键由 pointerup 区分点击与拖动。触屏长按保留预览。
  if (e.target===canvas.value || modal.value || ('pointerType' in e && e.pointerType==='touch')) return
  inspect('')
}
</script>

<template>
  <main class="siege" :class="{attacker,touch,still:feedback.reduced}" :style="{ '--land':'url('+map.art+')' }"
    @contextmenu.prevent="cancelByMouse">
    <div class="layout" :inert="!!modal || drafting || !!failure || state?.phase==='finished'">
      <header v-if="state && config">
        <button type="button" class="health" :class="{critical:state.hp<=config.core.maxHp*.3}"
          :disabled="state.phase!=='playing' || drafting || !!modal || !!failure"
          :aria-label="'定位晨晶，生命 '+state.hp+' / '+config.core.maxHp+(impact?'，'+impact.text:'')"
          :title="(impact?impact.text+' · ':'')+'定位晨晶（C）'" @click="cameraAction('core')">
          <SiegeIcon kind="core" class="gem"/>
          <span class="meter">
            <span><b>晨晶</b> {{state.hp}} / {{config.core.maxHp}}</span>
            <span class="track vitality" :style="{'--hp':100*state.hp/config.core.maxHp+'%'}">
              <i class="echo"></i><i></i>
            </span>
            <span v-if="impact" class="core-line struck" :class="{blocked:impact.blocked}">
              <span v-if="impact.side" class="from">{{impact.side}}</span>
              <span class="who">{{impact.short}}</span><strong>{{impact.value}}</strong>
            </span>
            <span v-else class="core-line">
              <span v-if="state.regenMs">恢复 {{Math.ceil(state.regenMs/1000)}}s</span>
              <span v-else>定位晨晶</span><kbd>C</kbd>
            </span>
          </span>
        </button>
        <div class="timer" :class="{urgent:pressure>0,lanterns:lights}" :style="{'--remaining':Math.max(0,Math.min(1,state.ms/30000))}">
          <strong>{{clock}}</strong>
          <small v-if="lava" class="lava" :class="{warning:lava.warning,erupting:lava.erupting}" :title="map.name">
            <AppIcon name="flame" :size="13"/>{{lava.label}}
          </small>
          <small v-else>{{map.name}}</small>
          <span v-if="lights" class="light-line" :class="{last:lights<=3}" aria-hidden="true">
            <i v-for="n in 10" :key="n" :class="{lit:n<=lights}"></i>
          </span>
        </div>
        <div class="supply">
          <SiegeIcon kind="source" class="drop"/>
          <div class="meter">
            <div><b>生命源</b><strong>{{amount}}<small> / {{cap}}</small></strong></div>
            <div class="track balance">
              <i :style="{width:(cap?100*amount/cap:0)+'%'}"></i>
              <span v-if="spend" class="reserved" :class="{short:spend.short}" :style="{left:spend.left+'%',width:spend.width+'%'}"></span>
            </div>
            <small v-if="spend" :class="{short:spend.short}">{{spend.short?'还差 '+spend.short+' 生命源':'使用后剩余 '+(amount-(placementCost??spell?.cost??0))+' 生命源'}}</small>
            <small v-else-if="attacker">+{{state.income}} / {{config.economy.incomeMs/1000}} 秒 · {{Math.ceil(state.incomeMs/1000)}} 秒后获得</small>
            <small v-else-if="state.tides?.aid">补给 +{{state.tides.aid}} / {{config.economy.incomeMs/1000}} 秒 · 采集 +{{config.economy.harvest}}</small>
            <small v-else>{{map.yieldLabel}} +{{config.economy.harvest}} · {{config.economy.harvestMs/1000}} 秒采集<template v-if="richNodes"> · 远端双倍</template></small>
          </div>
        </div>
        <div class="tools">
          <BattleSettings in-game />
          <button aria-label="玩法说明" title="玩法说明" @click="modal='help'">?</button>
          <button aria-label="退出对局" title="退出对局" @click="modal='leave'"><AppIcon name="logout" /></button>
        </div>
      </header>
      <section class="court">
        <div class="board" :class="{placing:selected || aiming,panning,draggable:attacker,finale:pressure>0}"
          :style="{'--pressure':pressure}">
          <canvas ref="canvas" aria-label="水晶攻防战场" @pointerdown.prevent="down" @pointermove="pointerMove"
            @pointerup="up" @pointercancel="resetPointer" @lostpointercapture="lostCapture" @pointerleave="leave" @wheel.prevent="wheel"></canvas>
          <PactBar v-if="state?.pact && state.phase==='playing' && init && !drafting"
            :p="state.pact" :guard="state.guard" :me="me" @ability="guardAction" :units="state.units" :self="init.self" :duo="!!cooperation"
            :disabled="!!reconnecting || (!me?.hp && !state.pact.hopeMs && !state.pact.pending)" @invoke="castPact" />
          <div v-if="state?.phase==='playing'" class="field-status">
            <span v-if="waveText" :class="{invasion:state.units.some(u=>u.boss)}">{{waveText}}</span>
            <span v-if="state.substitute">{{state.substitute}} 暂由人机接管</span>
            <span v-if="feedback.fps && net.ping">{{net.ping}} ms · 抖动 {{net.jitter}} ms{{net.limited?' · 自动降载':''}}</span>
          </div>
          <nav v-if="cooperation && state?.phase==='playing' && !drafting" class="team-calls" aria-label="小队信号">
            <button v-if="state.call" class="locate" @click="pingCamera">定位 · {{calls[state.call.kind]}}</button>
            <button v-for="(label,key) in calls" :key="key" :title="label" @click="call(key)">{{key==='push'?'进攻':key==='back'?'回防':label.slice(-2)}}</button>
          </nav>
          <div v-if="reconnecting && !failure" class="rejoining" role="status">正在重连 · 席位最多保留 30 秒</div>
          <div v-if="surge || (state?.ferry && dispatch)" class="signals">
            <div v-if="surge" class="surge" role="status">{{ surge }}</div>
            <div v-if="state?.ferry && dispatch" class="ferry-signal" :class="state.ferry.leader">
              <div>
                <b>{{ dispatch.title }}</b> {{ dispatch.text }}
                <div v-if="state.ferry.phase==='crossing'" class="tug" aria-hidden="true">
                  <i :style="{ width: 100 * state.ferry.threshold/state.ferry.limit + '%' }"></i>
                  <em :style="{ left: (50+50*state.ferry.charge/state.ferry.limit)+'%' }"></em>
                </div>
              </div>
              <button v-if="dispatch.focusCore" aria-label="定位晨晶" @click="cameraAction('core')">看晨晶</button>
              <button v-else-if="state.ferry.phase!=='result'" aria-label="定位渡灯航线" @click="locateFerry">定位</button>
            </div>
          </div>
          <div v-if="!enemyCast?.urgent && (notice || me?.respawnMs)" class="notice" role="status">
            {{notice || ('守护者将在 '+Math.ceil((me?.respawnMs||0)/1000)+' 秒后复活')}}
          </div>
          <div v-else-if="scouting && !enemyCast?.urgent" class="notice field-note scout-note">
            <b>侦察中</b>松开返回
          </div>
          <div v-else-if="note" class="notice field-note" role="status">
            <b>{{state?.partner?'队友':'起手'}}</b>{{note}}
          </div>
          <div v-else-if="enemyCast" class="enemy-cast" :class="{active:enemyCast.active}">
            <SiegeIcon :kind="enemyCast.id"/><b>{{enemyCast.title}}</b>
            <span>{{enemyCast.hint}}</span>
            <button v-if="enemyCast.active" title="定位对方法术（空格）" @click="locateSpell">定位</button>
          </div>
        </div>
      </section>
      <aside v-if="state && config">
        <div class="camera">
          <canvas ref="mini" width="320" height="200" aria-label="小地图，点击或拖动定位" title="点击或拖动小地图定位"
            @pointerdown.prevent="navigate" @pointermove="navigate" @pointerup="navigate" @pointercancel="navigate" @lostpointercapture="lostCapture"></canvas>
          <div class="lens">
            <button aria-label="缩小" title="缩小（−）" @click="cameraAction('out')">−</button>
            <button aria-label="放大" title="放大（+）" @click="cameraAction('in')">+</button>
            <button title="全景（0）" @click="cameraAction('fit')">全景</button>
            <button :title="(attacker?'回到水晶':'跟随角色')+'（Home）'" :aria-pressed="!attacker && following"
              @click="cameraAction('reset')">{{attacker?'回中':'跟随'}}</button>
          </div>
          <small>{{Math.round(zoom*100)}}%</small>
          <div class="front-controls" :class="{urgent:front.urgent, approaching:front.count}"
            @pointerup="releaseFront" @pointercancel="releaseFront" @lostpointercapture="releaseFront" @contextmenu.prevent>
            <button class="front" :disabled="!front.lead" @pointerdown="locateFront(false,$event)"
              @click="!$event.detail && locateFront()"
              :title="(attacker?'定位最前面的攻城单位':'定位距晨晶最近的敌人')+'（G） · 长按松开返回 · 数字为近晶攻城单位数'">
              <svg viewBox="0 0 24 24" aria-hidden="true">
                <circle cx="12" cy="12" r="8"/><path d="M12 1v6m0 10v6M1 12h6m10 0h6"/>
                <path d="m12 8 4 4-4 4-4-4z" fill="currentColor" stroke="none"/>
              </svg>
              <span>{{front.lead ? (front.side+' · '+(attacker?'先锋':'迎敌')) : (attacker?'等待召唤':'防线平静')}}</span>
              <b v-if="front.count">{{front.count}}</b>
              <kbd v-if="!touch">G</kbd>
            </button>
            <button v-if="!attacker && front.ally" class="ally" :class="{wounded:front.ally.hp*3<=front.ally.maxHp}" @pointerdown="locateFront(true,$event)" @click="!$event.detail && locateFront(true)"
              :title="'定位队友 '+front.ally.name+'（V） · 长按松开返回'" :aria-label="'定位队友 '+front.ally.name">
              <span>{{front.ally.hp*3<=front.ally.maxHp?'救急':'队友'}}</span><kbd v-if="!touch">V</kbd>
              <i :style="{width: 100*front.ally.hp/Math.max(1,front.ally.maxHp)+'%'}"></i>
            </button>
          </div>
        </div>
        <div v-if="shrine && tactics" class="shrine" :class="[shrine.side,{contested:shrine.contested}]"
          :title="`占领需要 ${tactics.captureMs/1000} 秒。双方同时在场时暂停，倒计时结束后切换圣坛。`">
          <div class="shrine-line">
            <AppIcon name="flag" :size="15"/><strong>{{shrine.name}}</strong>
            <span>{{shrine.status}}</span>
            <time :aria-label="'轮换剩余'+seconds(shrine.ms)"><AppIcon name="refresh" :size="12"/>{{seconds(shrine.ms)}}</time>
          </div>
          <div class="shrine-track"><i :style="{width:shrine.pct+'%'}"></i></div>
          <small v-if="shrine.owner && shrine.boostMs">攻速 +{{tactics.boostPct}}% · 还剩 {{seconds(shrine.boostMs)}}</small>
          <small v-else-if="shrine.owner">增益结束，等待下一轮</small>
          <small v-else-if="shrine.contested">双方都在圈内，进度暂停</small>
          <small v-else>占领 +{{tactics.reward}} 生命源 · 攻速 +{{tactics.boostPct}}%</small>
        </div>
        <h2 class="side"><AppIcon :name="attacker?'swords':'shield'" :size="15"/>{{faction(attacker)}} · {{attacker?'召唤':'建造'}}</h2>
        <div class="deck">
          <button v-for="(k,i) in deck" :key="k" class="card" :data-kind="k"
            :aria-pressed="selected===k" :class="{poor:config[k].cost>amount && !discountOnly.has(k), magic:skills[k]}"
            @click="select(k)" :title="tips[k]">
            <kbd>{{i+1}}</kbd>
            <span class="cost" :class="{discount:(selected===k && overGate) || discountOnly.has(k)}">
              <template v-if="discountOnly.has(k)">{{init?.map===1?'门':'炉'}} {{discountOnly.get(k)}}</template>
              <template v-else><SiegeIcon kind="source"/>{{selected===k?placementCost:config[k].cost}}</template>
            </span>
            <SiegeIcon :kind="k" class="portrait"/>
            <span class="title"><AppIcon v-if="skills[k]" name="zap" :size="13"/>{{config[k].name}}</span>
          </button>
        </div>
        <div v-if="order && tactics" class="magic-bar">
          <div class="spell-status">
            <span v-if="order.ms && activeSpell">{{activeSpell.name}} {{seconds(order.ms)}}</span>
            <span v-else-if="meteorLate">陨星来不及落地</span>
            <span v-else>{{attacker?'进攻法术':'守护法术'}}</span>
            <time :class="{cooling:order.cooldownMs}">{{order.cooldownMs?'冷却 '+seconds(order.cooldownMs):'共用冷却 '+seconds(nextCycle)}}</time>
          </div>
          <div class="spells">
            <div v-if="order.cooldownMs && cycle" class="recharge" aria-hidden="true">
              <i :style="{transform:'scaleX('+Math.max(0,1-order.cooldownMs/cycle)+')'}"></i>
            </div>
            <button v-for="s in spells" :key="s.id" class="command" :style="{'--spell':s.color}"
              :aria-pressed="aiming===s.id" :title="s.name+' · '+s.text+' · 半径 '+s.radius"
              :class="{poor:amount<s.cost,active:order.ms && s.id===activeSpell?.id,
                rescue:s.id==='ward' && dispatch?.highlightWard}"
              :disabled="!!order.cooldownMs || !!me?.respawnMs || (s.id==='meteor' && meteorLate)" @click="toggleCommand(s.id)">
              <kbd>{{s.key}}</kbd>
              <SiegeIcon :kind="s.id" class="command-art"/>
              <span class="label">{{s.name}} <strong><SiegeIcon kind="source"/>{{s.cost}}</strong></span>
              <small>{{aiming===s.id?'点图施放':s.id==='ward' && dispatch?.highlightWard?'保护晨晶':spellLabels[s.id]}}</small>
            </button>
          </div>
        </div>
      </aside>
      <footer v-if="init && state && config">
        <template v-if="spell && tactics">
          <SiegeIcon :kind="spell.id" class="command-art"/>
          <div class="context aim-info">
            <div><b>{{spell.name}} · {{spell.cost}} 生命源</b>{{touch?'拖动瞄准，松手施放':'点地图施放'}} · 半径 {{spell.radius}}</div>
            <small>{{spell.text}}</small>
          </div>
          <button class="cancel" @click="inspect('')">取消</button>
        </template>
        <template v-else-if="current || target">
          <SiegeInspector v-model:expanded="expanded" :match="init" :card="current" :unit="target"
            :over-gate="overGate" :cost="placementCost" :action-hint="actionHint"/>
          <div v-if="routes.length" class="routes" role="group" aria-label="八折路线，点一次预览，再点同一路线确认召唤">
            <button v-for="(route,i) in routes" :key="i" type="button" :aria-pressed="gateAim?.index===i"
              :title="actionHint" :class="{short:amount<route.cost}" @click="aimGate(i)">
              {{route.name}}<span>{{gateAim?.index===i?'确认':'八折'}} {{route.cost}}</span>
            </button>
          </div>
          <div v-if="building && canManage" class="manage">
            <TowerFork v-if="state.guard && building.upgradeCost" :key="building.id" :tower="building"
              :funds="amount" :blocked="!me?.hp || !!reconnecting" @select="manage"/>
            <button v-else-if="building.upgradeCost" class="upgrade" title="强化：提高生命和效能" :disabled="!!me?.respawnMs || amount<building.upgradeCost"
              @click="manage('upgrade')">强化 <span><SiegeIcon kind="source"/>{{building.upgradeCost}}</span></button>
            <button v-if="init?.siegeV2 && building.upgradeCost" class="armor" title="重甲：只提高生命上限至两倍，不能再强化"
              :disabled="!!me?.respawnMs || amount<building.upgradeCost" @click="manage('armor')">重甲 <span>{{building.upgradeCost}}</span></button>
            <button class="sell" :class="{confirm:confirmSell}" :disabled="!!me?.respawnMs" @click="manage('sell')">
              {{confirmSell?'确认回收':'回收'}} <span>+{{refund}}</span>
            </button>
            <button class="cancel" aria-label="收起建筑操作" @click="inspect('')"><AppIcon name="x" :size="15"/></button>
          </div>
          <button v-else-if="skill && target && current" class="cast" @click="cast" :class="{primed:skillPreview?.useful}"
            :title="skills[current]+' · '+skillHint" :disabled="!!target.skillMs || amount<(skill.skillCost||0)">
            <strong><AppIcon name="zap" :size="15"/>{{target.skillMs?Math.ceil(target.skillMs/1000)+' 秒':skills[current]}}
              <span>{{skill.skillCost}}</span><kbd>{{bindings.siege[0]}}</kbd>
            </strong>
            <small>{{skillHint}}</small>
          </button>
          <button v-else class="cancel" @click="inspect('')">{{selected?'取消':'关闭'}}</button>
        </template>
        <template v-else>
          <SiegeIcon class="badge" :kind="attacker?'drake':role"/>
          <div class="context">
            <div><b>{{attacker?'击碎水晶':roleInfo(role).name+' · '+(me?.hp??0)+' / '+(me?.maxHp??0)}}</b> {{guidance}}</div>
            <small v-if="attacker">放大后拖动平移 · 点单位看详情{{touch?'，点技能施放':'，按 '+bindings.siege[0]+' 施放技能'}}</small>
            <small v-else-if="forgeWarning" class="forge-warning">{{forgeWarning}} · 看小地图金圈，留意回防</small>
            <small v-else>{{touch?'按住空地移动':'WASD 移动 · 数字键选牌'}} · 点单位看详情</small>
          </div>
        </template>
        <div v-if="!aiming && !selected && attacker && casters.length" class="casters">
          <button v-for="u in casters" :key="u.id" :aria-pressed="focus===u.id" :title="skills[u.kind]" @click="inspect(u.id)">
            <SiegeIcon :kind="u.kind"/><span v-if="u.skillMs" class="cooldown">{{Math.ceil(u.skillMs/1000)}}</span>
          </button>
        </div>
      </footer>
    </div>
    <div v-if="drafting && state?.tides && !failure" class="veil">
      <TideDraft :shared="!!cooperation" :tides="state.tides" :attacking="attacker" @pick="pickTide"/>
    </div>
    <div v-else-if="failure || !loaded || !state || state.phase!=='playing' || modal" class="veil"
      :class="{counting:loaded && state?.phase==='countdown' && !modal && !failure,
        sunrise:!failure && state?.phase==='finished' && state.concluded && win,
        nightfall:!failure && state?.phase==='finished' && state.concluded && state.winner && !win}">
      <section class="dialog" :class="{result:state?.phase==='finished' && !failure,victory:win && !failure,
        reading:modal==='help' && state?.phase==='playing' && !failure}">
        <div v-if="modal && loaded && !failure && state?.phase==='playing'" class="still-live" :class="{warning:impact && !impact.blocked}">
          <b>战斗未暂停</b><time>{{clock}}</time><span>晨晶 {{state.hp}}</span>
          <span v-if="impact">{{impact.text}}</span>
        </div>
        <template v-if="failure">
          <h2>连接中断</h2><p>{{failure}}</p><button class="btn btn-primary" @click="back">返回大厅</button>
        </template>
        <template v-else-if="state?.phase==='finished'">
          <div class="result-body" tabindex="0" aria-label="对局回顾">
            <DawnCrest :kind="state.winner==='attack'?'drake':'core'" :quiet="feedback.reduced" :muted="!win"/>
            <h2>{{!state.winner?'对局取消':endless && state.concluded?'夜巡结束':win?'胜利':'战败'}}</h2>
            <p>{{state.reason}} · 晨晶剩余 {{state.hp}} 生命</p>
            <p v-if="state.concluded && state.participated === false" class="oath">
              本局未参战，不计任务和成就，也不会收到来信。下局试试{{ attacker ? '召唤怪物或施法' : '移动英雄或建造防御塔' }}。
            </p>
            <div v-else-if="state.concluded" class="afterglow">
              <strong v-if="endless">守至第 {{state.wave}} 波 · 坚守 {{clock}}</strong>
              <strong v-else>{{ ending(map.id,state.winner) }}</strong>
              <PactResult v-if="state.pact && init" :s="state" :match="init"/>
              <small v-if="state.crossings?.length" class="passage" aria-label="渡灯归属">
                <span v-for="(side,i) in state.crossings" :key="i" :class="side">
                  {{ i ? '次航' : '首航' }} · {{ side ? faction(side==='attack') : '双方未得灯' }}
                </span>
              </small>
              <details v-if="letter">
                <summary>收到来信《{{letter.title}}》 · 展开</summary>
                <p>{{letter.text}}</p>
                <small>已存入本机「两岸来信」。两张地图各打完攻守两方，解锁尾声。</small>
              </details>
            </div>
            <dl v-if="state.winner && state.concluded !== false" class="recap" aria-label="我方战报">
              <div v-if="tactics"><dt>我方占坛</dt><dd>{{recap.captures}} 次</dd></div>
              <div v-if="tactics"><dt>我方施法</dt><dd>{{recap.spells}} 次</dd></div>
              <div v-if="attacker"><dt>怪物技能</dt><dd>{{recap.skills}} 次</dd></div>
              <div v-else><dt>我方采集</dt><dd>{{recap.harvest}} 生命源</dd></div>
            </dl>
            <div v-if="turning && config" class="turning">
              <b>本局 {{turning.duration}} · 晨晶累计受损 {{turning.loss}}</b>
              <details v-if="turning.main && turning.sources" class="damage-detail">
                <summary>主要伤害 · {{sourceLabel(turning.main,config,skills)}} <strong>{{turning.main.amount}}</strong></summary>
                <div v-for="item in turning.sources" :key="item.kind+':'+item.skill" class="damage-row">
                  <span>{{sourceLabel(item,config,skills)}}</span>
                  <i aria-hidden="true"><i :style="{width:(100*item.amount/turning.loss)+'%'}"></i></i>
                  <strong>{{item.amount}}</strong>
                </div>
              </details>
              <div v-if="turning.last || state.turns?.prevented || state.turns?.restored" class="crystal-tally">
                <span v-if="turning.last">击碎 · {{sourceLabel(turning.last,config,skills)}} −{{turning.last.amount}}</span>
                <span v-if="state.turns?.prevented">减免 {{state.turns.prevented}}</span>
                <span v-if="state.turns?.restored">自愈 +{{state.turns.restored}}</span>
              </div>
              <div class="turns"><span v-for="entry in turning.entries" :key="entry">{{entry}}</span></div>
              <span v-if="state.tides?.picked.length">潮印 · {{state.tides.picked.map(k=>tideCards[k].name).join(' / ')}}</span>
              <span v-if="state.participated !== false" class="retry-tip">下局试试：{{turning.tip}}</span>
            </div>
            <div v-if="state.contributions?.length" class="tally">
              <b>战局贡献 <template v-if="state.wave!==undefined"> · 夜巡 {{state.wave}} 波</template></b>
              <span v-if="state.combos || state.rescues">冰火连携 {{state.combos??0}} 次 · 救援 {{state.rescues??0}} 次</span>
              <div v-for="p in state.contributions" :key="p.name">
                <strong>{{p.name}} {{p.eligible===false?'· 未计入':p.name===guard?'· 守方 MVP':''}}</strong>
                <span>{{p.name===init?.attacker?'召唤':'建造'}} {{p.built}} · 伤害 {{p.hits}} · 法术 {{p.spells}}
                  <template v-if="p.name!==init?.attacker"> · 采集 {{p.harvest}}</template>
                  <template v-else> · 技能 {{p.skills}}</template>
                </span>
              </div>
            </div>
          </div>
          <div class="result-actions">
            <ReplayActions :party="party" :siege-winner="state.concluded ? state.winner : undefined" />
            <button class="btn btn-ghost" @click="back">返回大厅</button>
          </div>
        </template>
        <template v-else-if="modal==='leave'">
          <h2>退出本局？</h2><p>退出后整局结束，对方获胜。</p>
          <button class="btn btn-ghost" @click="back">退出对局</button>
          <button class="btn btn-primary" @click="modal=undefined">返回战场</button>
        </template>
        <template v-else-if="modal==='help' && config">
          <h2>水晶攻防 · {{map.name}}</h2>
          <div class="guide">
            <p v-if="state?.guard && me?.role"><b>{{bindings.siege[0]}} · {{arts[me.role].title}}</b> {{arts[me.role].detail}}。范围 {{arts[me.role].range}}，冷却 12 秒，冻结首领时间减半。Shift 或点闪避，向移动方向突进 104，静止向晨晶撤步，0.35 秒免伤，冷却 5.2 秒。</p>
            <p v-if="state?.guard?.form"><b>双守 · {{forms[state.guard.form][0]}}</b> 相距不超过 360，3.2 秒内先后放职业技，额外充能 12，以两人中点为圆心触发：{{forms[state.guard.form][1]}}。</p>
            <p v-if="state?.pact?.beacons"><b>双烽截潮</b> 第 3、5 波起，每隔 5 波会有夹击。提前 7 秒亮圈，站满 0.6 秒截住该侧援兵，充能 8。单人可以依次点亮，两人各占一边另加 12 能量、刷新双方闪避。</p>
            <p v-if="state?.pact?.beacons"><b>闪避破势</b> 两烽全亮后，全队存一次破势，不叠加。首领半血蓄力时等闪避键变金（最后 1.2 秒），按 Shift 或点破势即可打断并冻结首领 1.8 秒。提前闪避不会消耗破势，但会进入冷却。</p>
            <p v-if="state?.pact"><b>破晓契约</b> 击杀、采集与救援积攒能量。点左下角预览，满 100 释放。双守需在 6 秒内先后确认，倒地可响应，超时不耗能。晨晶首次被打到 10% 或以下时锁血 4 秒、充满能量并刷新法术，护盾期倒地也能合击。</p>
            <p v-if="state?.tides && init?.survival && init.grove"><b>夜巡潮印</b> 第 1、4、7 波起清场后暂停三选一，共三次。<template v-if="state.pact">久战则最迟于 18、76、120 秒选牌。</template>双人共用选择，先确认者生效。</p>
            <p v-else-if="state?.tides"><b>潮印速战</b> 独自挑战人机，开战第 12、72、132 秒暂停选牌，剩余不足 5 秒不再发牌。晨晶首次降至三成且未被击碎时，{{attacker?'我方攻速 +30%':'晨晶减伤 40%'}}，持续 6 秒。<template v-if="state.tides.aid">本局有初阵补给，敌方定时收入降至六成。</template></p>
            <p v-for="k in state?.tides?.picked" :key="k"><b>{{tideCards[k].name}}</b> {{tideCards[k].detail}}</p>
            <p v-if="botSummary"><b>本局阵容</b> {{botSummary}}</p>
            <p v-if="attacker"><b>限时击碎水晶</b> 点卡牌，在保护圈外召唤。怪物遇敌会转火，攻城怪只攻建筑。点带闪电的怪物或下方头像，再点技能{{touch?'':'或按 '+bindings.siege[0]}}施放。技能按钮会按当前站位提示覆盖目标或预计治疗量。每只怪物独立冷却，收入每 {{config.economy.growthMs/1000}} 秒增长。</p>
            <template v-else>
              <p><b>{{endless?'守到晨晶破碎':'守到倒计时结束'}}</b> {{touch?'按住空地':'用 WASD 或按住空地'}}移动，靠近{{map.resource}}采集，自动攻击。点建筑牌，在水晶周围布防，最多 12 座。放塔时金色短弧标出当前可攻击的首个目标。<template v-if="tactics">{{map.id===1?'水域':'熔岩'}}上不能建造。双守共用生命源和法术冷却。</template><template v-else>双守共用生命源。</template></p>
              <p v-if="tactics"><b>强化与回收</b> 点自己或人机建造的建筑。强化一次，生命上限和伤害、治疗或产出提高 50%。再次点回收确认拆除，返还总投入的一半乘以剩余生命比例。</p>
            </template>
            <p v-if="init?.ferry"><b>渡灯 · 两次过境</b> 提前 5 秒预告。{{attacker?'趁灯还在禁区外，把怪物召到航线上。':'移动英雄跟住灯圈，建筑不计。'}}航行 9 秒，独占光圈才向己方推进，双方同在暂停。船顶刻度为零，左青为守、右橙为攻，达到铜菱才算领先。靠岸时攻方领先会打掉晨晶约 6% 生命，可用守护减伤；守方领先得 {{config.economy.harvest}} 生命源。点「定位」看航线。</p>
            <p><b>镜头</b> {{attacker?'未选牌时拖动画面平移。':'点跟随可锁定自己的角色。'}}{{touch?'双指缩放或拖动。选好牌或法术，按住地图看放大镜，松手落下，拖出地图取消。':'右键或中键拖动平移，滚轮缩放。按 0 看全景，Home 复位。'}}点小地图快速定位。按 G 看最靠近晨晶的攻城单位，外圈亮起的方向有敌军进入 320 范围。双守按 V 找队友，Home 回到自己。G、V 和对应按钮短按定位，长按跟踪该单位，松开回到原镜头。</p>
            <p><b>查看属性</b> 选牌或点场上任意单位，再点底部详情{{touch?'':'或按 I'}}。场上数值会随增益、减速和强化更新。</p>
            <template v-if="tactics">
              <p><b>{{map.feature}}</b>
                <template v-if="map.id===1">水中地面单位移速降低 {{tactics.waterSlowPct}}%，过桥不减速。</template>
                <template v-else-if="lava">每 {{tactics.lavaPeriodMs/1000}} 秒喷发 {{lava.duration/1000}} 秒。熔岩上的地面单位每 {{tactics.lavaTickMs/1000}} 秒受到 {{tactics.lavaDamage}} 点伤害。铁桥和中路始终安全。小地图上带金圈的红点是熔炉强化怪。</template>
                飞行怪不受影响。
              </p>
              <p v-if="init?.siegeV2 && !attacker"><b>塔防分支</b> 强化提高生命和效能，重甲将生命上限翻倍。每座塔只能选一次。双人防守可发信号，虚影只提示队友、不扣资源。</p>
              <p v-if="init?.survival"><b>夜巡 · {{nights[init.night??0]}}</b> {{endless?'每波敌人生命递增，记录最远波次。':'守到计时结束。'}}每三波出现精英。<template v-if="init.grove">每五波出现首领，生命为本波普通同类四倍，攻击翻倍。入场陨星优先瞄准投入最多的建筑，及时开守护减伤。</template></p>
              <p v-if="init?.grove && !attacker"><b>冰火连携</b> 焰爆塔命中被寒霜塔减速的敌人会消耗冰印，本次伤害提高 50%。<template v-if="cooperation">靠近倒下的队友停留 1.6 秒，原地半血救起。</template></p>
              <p v-if="attacker"><b>行军预览</b> 虚线是当前路线，金色短弧标出目标，遇敌后可能转火。{{map.id===1?'蓝点标出沿途的浅水。':'橙点标出沿途的熔岩。'}}</p>
              <p><b>圣坛</b> 每 {{tactics.cycleMs/1000}} 秒换位。{{attacker?'在圈内召唤，怪物会留守争夺。':'英雄走进圈内争夺。'}}独占 {{tactics.captureMs/1000}} 秒，获得 {{tactics.reward}} 生命源，全队攻速提高 {{tactics.boostPct}}%，持续 {{tactics.boostMs/1000}} 秒或至换位。双方同时在场时进度暂停。</p>
              <p v-if="init?.gates?.length"><b>{{map.id===1?'远端水门':'远端熔炉'}}</b> <template v-if="attacker">选牌后点下方路线预览，再点同一路线确认。也可直接在地图选点。</template>在远端圆圈内召唤怪物只需八折，{{map.id===1?'怪物会从对侧出口进场。':'怪物生命额外提高 35%。'}}守方采集附近的{{map.resource}}可获得双倍生命源。</p>
              <p><b>阵营法术</b> 点法术，再点地图施放。本方所有法术共用 {{tactics.orderCooldownMs/1000}} 秒冷却。对方施法时点提示中的「定位」{{touch?'':'或按空格'}}查看落点。</p>
              <p v-for="s in spells" :key="s.id"><b>{{s.name}}{{touch?'':'（'+s.key+'）'}}</b> {{s.text}} · 半径 {{s.radius}} · 消耗 {{s.cost}} 生命源</p>
            </template>
            <p><b>晨晶</b> 点左上角血条{{touch?'':'或按 C'}}定位晨晶，受击时会标出最近一击的方向和来源。{{config.core.regenEnabled?'脱战 '+config.core.regenDelayMs/1000+' 秒后，每 '+config.core.regenIntervalMs/1000+' 秒回复 '+config.core.regenAmount+' 点生命。':'本局不会自动回血。'}}</p>
            <p>{{touch?'按住地图拖动可预览，松手落定。点取消退出选点。':'数字键选牌，按住 Shift 连放。右键或 Esc 取消选点。'}}</p>
          </div>
          <button class="btn btn-primary" @click="modal=undefined">返回战场</button>
        </template>
        <template v-else-if="loaded && state?.phase==='countdown'">
          <span class="light-line" aria-hidden="true">
            <i v-for="n in 3" :key="n" :class="{lit:n<=4-Math.ceil(state.ms/1000)}"></i>
          </span>
          <h2 class="count-number" :key="Math.ceil(state.ms/1000)">{{Math.ceil(state.ms/1000)}}</h2><p>{{faction(attacker)}} · {{attacker?'限时击碎晨晶':endless?'尽量坚持更多波次':'守住晨晶直到天亮'}}</p>
          <p v-if="tactics"><b>{{map.name}}</b> · {{map.feature}} · {{map.first}}先开放</p>
          <p v-if="init?.gates?.length">{{attacker?map.attack:map.defend}}</p>
          <p v-if="init?.survival && init.grove" class="oath">{{nights[init.night??0]}} · 每三波有精英，每五波有首领</p>
          <p v-else-if="state.tides" class="oath">潮印速战 · 先{{attacker?'在禁区外召唤':'在晨晶附近建塔'}}，12 秒后选强化</p>
          <p v-if="botSummary">{{botSummary}}</p>
        </template>
        <template v-else>
          <SiegeIcon kind="core" class="crest"/>
          <h2>{{loaded?'等待其他玩家':loading?'正在加载战场':'正在连接房间'}}</h2>
          <div v-if="loading && !loaded" class="load-meter" role="status">
            <progress :value="loading.ready" :max="loading.total" aria-label="战场资源加载进度"></progress>
            <span>{{ loading.retrying ? '重试未加载的资源' : '战场资源' }} · {{ loading.ready }} / {{ loading.total }}</span>
          </div>
          <p v-if="init" class="oath">{{faction(attacker)}} · “{{letterFor(init.map,attacker).oath}}”</p>
          <p v-if="init">{{guidance}}</p>
          <button class="btn btn-ghost" @click="back">离开房间</button>
        </template>
      </section>
    </div>
  </main>
</template>

<style scoped src="./siege.css"></style>
