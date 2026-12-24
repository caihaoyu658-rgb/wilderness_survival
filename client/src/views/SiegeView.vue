<script setup lang="ts">
import { computed } from 'vue'
import { useRouter } from 'vue-router'
import type { Role } from '../../../shared/protocol'
import { distance, skills, spellInfo, tips } from '@/game/siege/cards'
import { useSiege } from '@/game/siege/useSiege'
import { prefersTouchControls } from '@/game/input'
import { roleInfo } from '@/game/roles'
import { siegeMaps } from '@/components/SiegeBriefing.vue'
import SiegeIcon from '@/components/SiegeIcon.vue'
import SiegeInspector from '@/components/SiegeInspector.vue'
import AppIcon from '@/components/AppIcon.vue'
import BattleSettings from '@/components/BattleSettings.vue'

const props=defineProps<{party?:string;role:Role}>()
const router=useRouter()
const back=()=>router.replace({name:'lobby'})
const touch=prefersTouchControls()
const { canvas,init,state,config,selected,focus,notice,failure,modal,loaded,loading,attacker,deck,me,target,casters,amount,cap,
  aiming,order,tactics,spells,spell,toggleCommand,building,canManage,confirmSell,manage,
  mini,navigate,wheel,cameraAction,locateSpell,following,panning,zoom,expanded,placementCost,overGate,
  current,details,skill,inspect,select,cast,down,up,pointerMove,resetPointer,leave }=useSiege(props)
const map=computed(()=>{
  const match=init.value
  const current=siegeMaps[(match?.map ?? 1)-1]
  // 旧主机没有特殊地形，沿用与战场渲染一致的地图和资源说明。
  if (!match || match.zones) return current
  return {...current,art:'/siege/map'+match.map+'.png',name:match.map===1?'翡翠环庭':'暮霞断谷',
    resource:'树木',yieldLabel:'每棵树'}
})
const seconds=(ms:number)=>Math.ceil(ms/1000)+'秒'
const spellLabels={drum:'群体加速',meteor:'延迟轰击',veil:'建筑停机',ice:'群体减速',ward:'区域减伤',heal:'群体治疗'}
const refund=computed(()=>Math.min(building.value?.refund??0,cap.value-amount.value))
const activeSpell=computed(()=>spells.value.find(s=>s.id===(order.value?.spell??spells.value[0]?.id)))
const enemyCast=computed(()=>{
  const s=state.value, c=config.value
  if(!s || !c?.spells || !s.orders || s.phase!=='playing') return
  const other=attacker.value?s.orders.defend:s.orders.attack
  const id=other.spell
  if(!id || (!other.cooldownMs && !other.ms)) return
  const {name}=spellInfo(id,c)
  const defense=s.orders.defend
  const shielded=defense.spell==='ward' && defense.ms>other.ms &&
    distance(defense,other)+c.spells.meteorRadius<=c.spells.wardRadius
  const reaction={
    drum:'拉开距离，冰封前排',ice:'从圈外分路',
    meteor:shielded?'守护已覆盖落点':me.value?.hp && !defense.cooldownMs && amount.value>=c.spells.wardCost?'快用守护挡陨星':'撤出落点',
    veil:'英雄回防，拖住攻城怪',ward:'转火圈外目标',heal:'趁守方法术冷却进攻',
  }[id]
  const title=other.ms?'敌方'+name+' '+(id==='meteor'?(other.ms/1000).toFixed(1)+'秒':seconds(other.ms))
    :'敌方法术冷却 '+seconds(other.cooldownMs)
  return {id,title,hint:other.ms?reaction:attacker.value?'可趁机集结突袭':'可集中火力清怪',active:other.ms>0}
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
const clock=computed(()=>{
  const s=state.value
  const n=Math.ceil((s?.phase==='playing' || s?.phase==='finished' ? s.ms : config.value?.core.durationMs??0)/1000)
  return Math.floor(n/60)+':'+String(n%60).padStart(2,'0')
})
const powerLabel=computed(()=>current.value==='spring'?'治疗':current.value==='bloom'?'产出':'伤害')
const actionHint=computed(()=>{
  if (!building.value) return
  if (confirmSell.value) return '确认拆除，返还 '+refund.value+' 生命源'
  if (!canManage.value && building.value.owner) return building.value.owner+' 建造'
  if (canManage.value && building.value.upgradeCost) return '强化后生命上限'+(details.value?.power?'和'+powerLabel.value:'')+' +50%'
})
const win=computed(()=>state.value?.winner===(attacker.value?'attack':'defend'))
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
  <main class="siege" :class="{attacker,touch}" :style="{ '--land':'url('+map.art+')' }"
    @contextmenu.prevent="cancelByMouse">
    <div class="layout">
      <header v-if="state && config">
        <div class="health" :class="{ critical: state.hp <= config.core.maxHp * .3 }">
          <SiegeIcon kind="core" class="gem"/>
          <div class="meter">
            <div><b>守护水晶</b> {{state.hp}} / {{config.core.maxHp}}</div>
            <div class="track"><i :style="{width:(100*state.hp/config.core.maxHp)+'%'}"></i></div>
          </div>
          <small v-if="state.regenMs">恢复 {{Math.ceil(state.regenMs/1000)}}s</small>
        </div>
        <div class="timer" :class="{urgent:state.phase==='playing' && state.ms<30000}">
          <strong>{{clock}}</strong>
          <small v-if="lava" class="lava" :class="{warning:lava.warning,erupting:lava.erupting}" :title="map.name">
            <AppIcon name="flame" :size="13"/>{{lava.label}}
          </small>
          <small v-else>{{map.name}}</small>
        </div>
        <div class="supply">
          <SiegeIcon kind="source" class="drop"/>
          <div class="meter">
            <div><b>生命源</b><strong>{{amount}}<small> / {{cap}}</small></strong></div>
            <div class="track"><i :style="{width:100*amount/cap+'%'}"></i></div>
            <small v-if="attacker">+{{state.income}} / {{config.economy.incomeMs/1000}} 秒 · {{Math.ceil(state.incomeMs/1000)}} 秒后获得</small>
            <small v-else>{{map.yieldLabel}} +{{config.economy.harvest}} · {{config.economy.harvestMs/1000}} 秒采集<template v-if="init?.gates?.length"> · 远端双倍</template></small>
          </div>
        </div>
        <div class="tools">
          <BattleSettings in-game />
          <button aria-label="玩法说明" title="玩法说明" @click="modal='help'">?</button>
          <button aria-label="退出对局" title="退出对局" @click="modal='leave'"><AppIcon name="logout" /></button>
        </div>
      </header>
      <section class="court">
        <div class="board" :class="{placing:selected || aiming,panning,draggable:attacker}">
          <canvas ref="canvas" aria-label="水晶攻防战场" @pointerdown.prevent="down" @pointermove="pointerMove"
            @pointerup="up" @pointercancel="resetPointer" @pointerleave="leave" @wheel.prevent="wheel"></canvas>
          <div v-if="notice || me?.respawnMs" class="notice" role="status">
            {{notice || ('守护者将在 '+Math.ceil((me?.respawnMs||0)/1000)+' 秒后复活')}}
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
            @pointerdown.prevent="navigate" @pointermove="navigate" @pointerup="navigate" @pointercancel="navigate"></canvas>
          <div class="lens">
            <button aria-label="缩小" title="缩小（−）" @click="cameraAction('out')">−</button>
            <button aria-label="放大" title="放大（+）" @click="cameraAction('in')">+</button>
            <button title="全景（0）" @click="cameraAction('fit')">全景</button>
            <button :title="(attacker?'回到水晶':'跟随角色')+'（Home）'" :aria-pressed="!attacker && following"
              @click="cameraAction('reset')">{{attacker?'回中':'跟随'}}</button>
          </div>
          <small>{{Math.round(zoom*100)}}%</small>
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
        <h2 class="side"><AppIcon :name="attacker?'swords':'shield'" :size="15"/>{{attacker?'进攻者 · 召唤':'守护者 · 建造'}}</h2>
        <div class="deck">
          <button v-for="(k,i) in deck" :key="k" class="card"
            :aria-pressed="selected===k" :class="{poor:(selected===k?placementCost??config[k].cost:config[k].cost)>amount, magic:skills[k]}"
            @click="select(k)" :title="tips[k]">
            <kbd>{{i+1}}</kbd>
            <span class="cost" :class="{discount:selected===k && overGate}"><SiegeIcon kind="source"/>{{selected===k?placementCost:config[k].cost}}</span>
            <SiegeIcon :kind="k" class="portrait"/>
            <span class="title"><AppIcon v-if="skills[k]" name="zap" :size="13"/>{{config[k].name}}</span>
          </button>
        </div>
        <div v-if="order && tactics" class="magic-bar">
          <div class="spell-status">
            <span v-if="order.ms && activeSpell">{{activeSpell.name}} {{seconds(order.ms)}}</span>
            <span v-else>{{attacker?'进攻法术':'守护法术'}}</span>
            <time :class="{cooling:order.cooldownMs}">{{order.cooldownMs?'冷却 '+seconds(order.cooldownMs):'共用冷却 '+seconds(tactics.orderCooldownMs)}}</time>
          </div>
          <div class="spells">
            <button v-for="s in spells" :key="s.id" class="command" :style="{'--spell':s.color}"
              :aria-pressed="aiming===s.id" :title="s.name+' · '+s.text+' · 半径 '+s.radius"
              :class="{poor:amount<s.cost,active:order.ms && s.id===activeSpell?.id}"
              :disabled="!!order.cooldownMs || !!me?.respawnMs" @click="toggleCommand(s.id)">
              <kbd>{{s.key}}</kbd>
              <SiegeIcon :kind="s.id" class="command-art"/>
              <span class="label">{{s.name}} <strong><SiegeIcon kind="source"/>{{s.cost}}</strong></span>
              <small>{{aiming===s.id?'点图施放':spellLabels[s.id]}}</small>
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
          <div v-if="building && canManage" class="manage">
            <button v-if="building.upgradeCost" class="upgrade" :disabled="!!me?.respawnMs || amount<building.upgradeCost"
              @click="manage('upgrade')">强化 <span><SiegeIcon kind="source"/>{{building.upgradeCost}}</span></button>
            <button class="sell" :class="{confirm:confirmSell}" :disabled="!!me?.respawnMs" @click="manage('sell')">
              {{confirmSell?'确认回收':'回收'}} <span>+{{refund}}</span>
            </button>
            <button class="cancel" aria-label="收起建筑操作" @click="inspect('')"><AppIcon name="x" :size="15"/></button>
          </div>
          <button v-else-if="skill && target && current" class="cast" @click="cast"
            :disabled="!!target.skillMs || amount<(skill.skillCost||0)">
            <AppIcon name="zap" :size="16"/>{{target.skillMs?Math.ceil(target.skillMs/1000)+' 秒':skills[current]}}
            <span>{{skill.skillCost}}</span><kbd>Q</kbd>
          </button>
          <button v-else class="cancel" @click="inspect('')">{{selected?'取消':'关闭'}}</button>
        </template>
        <template v-else>
          <SiegeIcon class="badge" :kind="attacker?'drake':role"/>
          <div class="context">
            <div><b>{{attacker?'击碎水晶':roleInfo(role).name+' · '+(me?.hp??0)+' / '+(me?.maxHp??0)}}</b> {{guidance}}</div>
            <small v-if="attacker">放大后拖动平移 · 点单位看详情{{touch?'，点技能施放':'，按 Q 施放技能'}}</small>
            <small v-else>{{touch?'按住空地移动':'WASD 移动 · 数字键选牌'}} · 点单位看详情</small>
          </div>
        </template>
        <div v-if="!aiming && attacker && casters.length" class="casters">
          <button v-for="u in casters" :key="u.id" :aria-pressed="focus===u.id" :title="skills[u.kind]" @click="inspect(u.id)">
            <SiegeIcon :kind="u.kind"/><span v-if="u.skillMs" class="cooldown">{{Math.ceil(u.skillMs/1000)}}</span>
          </button>
        </div>
      </footer>
    </div>
    <div v-if="failure || !loaded || !state || state.phase!=='playing' || modal" class="veil"
      :class="{counting:loaded && state?.phase==='countdown' && !modal && !failure}">
      <section class="dialog">
        <template v-if="failure">
          <h2>连接中断</h2><p>{{failure}}</p><button class="btn btn-primary" @click="back">返回大厅</button>
        </template>
        <template v-else-if="state?.phase==='finished'">
          <SiegeIcon class="crest" :kind="state.winner==='attack'?'drake':'core'"/>
          <h2>{{!state.winner?'对局取消':win?'胜利':'战败'}}</h2>
          <p>{{state.reason}} · 水晶剩余 {{state.hp}} 生命</p>
          <button class="btn btn-primary" @click="back">返回大厅</button>
        </template>
        <template v-else-if="modal==='leave'">
          <h2>退出本局？</h2><p>退出后整局结束，对方获胜。</p>
          <button class="btn btn-ghost" @click="back">退出对局</button>
          <button class="btn btn-primary" @click="modal=undefined">继续战斗</button>
        </template>
        <template v-else-if="modal==='help' && config">
          <h2>水晶攻防 · {{map.name}}</h2>
          <div class="guide">
            <p v-if="botSummary"><b>本局阵容</b> {{botSummary}}</p>
            <p v-if="attacker"><b>限时击碎水晶</b> 点卡牌，在保护圈外召唤。怪物遇敌会转火，攻城怪只攻建筑。点带闪电的怪物或下方头像，再点技能{{touch?'':'或按 Q'}}施放。每只怪物独立冷却，收入每 {{config.economy.growthMs/1000}} 秒增长。</p>
            <template v-else>
              <p><b>守到倒计时结束</b> {{touch?'按住空地':'用 WASD 或按住空地'}}移动，靠近{{map.resource}}采集，自动攻击。点建筑牌，在水晶周围布防，最多 12 座。<template v-if="tactics">{{map.id===1?'水域':'熔岩'}}上不能建造。双守共用生命源和法术冷却。</template><template v-else>双守共用生命源。</template></p>
              <p v-if="tactics"><b>强化与回收</b> 点自己或人机建造的建筑。强化一次，生命上限和伤害、治疗或产出提高 50%。再次点回收确认拆除，返还总投入的一半乘以剩余生命比例。</p>
            </template>
            <p><b>镜头</b> {{attacker?'未选牌时拖动画面平移。':'点跟随可锁定自己的角色。'}}{{touch?'双指缩放和拖动。':'右键或中键拖动平移，滚轮缩放。按 0 看全景，Home 复位。'}}点小地图快速定位。</p>
            <p><b>查看属性</b> 选牌或点场上任意单位，再点底部详情{{touch?'':'或按 I'}}。场上数值会随增益、减速和强化更新。</p>
            <template v-if="tactics">
              <p><b>{{map.feature}}</b>
                <template v-if="map.id===1">水中地面单位移速降低 {{tactics.waterSlowPct}}%，过桥不减速。</template>
                <template v-else-if="lava">每 {{tactics.lavaPeriodMs/1000}} 秒喷发 {{lava.duration/1000}} 秒。熔岩上的地面单位每 {{tactics.lavaTickMs/1000}} 秒受到 {{tactics.lavaDamage}} 点伤害。铁桥和中路始终安全。</template>
                飞行怪不受影响。
              </p>
              <p v-if="attacker"><b>行军预览</b> 虚线显示落地时的路线，遇敌后可能转火。{{map.id===1?'蓝点标出沿途的浅水。':'橙点标出沿途的熔岩。'}}</p>
              <p><b>圣坛</b> 每 {{tactics.cycleMs/1000}} 秒换位。{{attacker?'在圈内召唤，怪物会留守争夺。':'英雄走进圈内争夺。'}}独占 {{tactics.captureMs/1000}} 秒，获得 {{tactics.reward}} 生命源，全队攻速提高 {{tactics.boostPct}}%，持续 {{tactics.boostMs/1000}} 秒或至换位。双方同时在场时进度暂停。</p>
              <p v-if="init?.gates?.length"><b>{{map.id===1?'远端水门':'远端熔炉'}}</b> 在远端圆圈内召唤怪物只需八折，{{map.id===1?'怪物会从对侧出口进场。':'怪物生命额外提高 35%。'}}守方采集附近的{{map.resource}}可获得双倍生命源。</p>
              <p><b>阵营法术</b> 点法术，再点地图施放。本方所有法术共用 {{tactics.orderCooldownMs/1000}} 秒冷却。对方施法时点提示中的「定位」{{touch?'':'或按空格'}}查看落点。</p>
              <p v-for="s in spells" :key="s.id"><b>{{s.name}}{{touch?'':'（'+s.key+'）'}}</b> {{s.text}} · 半径 {{s.radius}} · 消耗 {{s.cost}} 生命源</p>
            </template>
            <p><b>水晶</b> {{config.core.regenEnabled?'脱战 '+config.core.regenDelayMs/1000+' 秒后，每 '+config.core.regenIntervalMs/1000+' 秒回复 '+config.core.regenAmount+' 点生命。':'本局不会自动回血。'}}</p>
            <p>{{touch?'按住地图拖动可预览，松手落定。点取消退出选点。':'数字键选牌，按住 Shift 连放。右键或 Esc 取消选点。'}}</p>
          </div>
          <button class="btn btn-primary" @click="modal=undefined">继续战斗</button>
        </template>
        <template v-else-if="loaded && state?.phase==='countdown'">
          <h2>{{Math.ceil(state.ms/1000)}}</h2><p>{{attacker?'限时击碎水晶':'守护水晶直到计时结束'}}</p>
          <p v-if="tactics"><b>{{map.name}}</b> · {{map.feature}} · {{map.first}}先开放</p>
          <p v-if="init?.gates?.length">{{attacker?map.attack:map.defend}}</p>
          <p v-if="botSummary">{{botSummary}}</p>
        </template>
        <template v-else>
          <SiegeIcon kind="core" class="crest"/>
          <h2>{{loaded?'等待其他玩家':loading?'正在加载战场':'正在连接房间'}}</h2>
          <div v-if="loading && !loaded" class="load-meter" role="status">
            <progress :value="loading.ready" :max="loading.total" aria-label="战场资源加载进度"></progress>
            <span>{{ loading.retrying ? '重试未加载的资源' : '战场资源' }} · {{ loading.ready }} / {{ loading.total }}</span>
          </div>
          <p>{{guidance}}</p>
          <button class="btn btn-ghost" @click="back">离开房间</button>
        </template>
      </section>
    </div>
  </main>
</template>

<style scoped src="./siege.css"></style>
