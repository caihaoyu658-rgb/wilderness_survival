<script setup lang="ts">
import { computed } from 'vue'
import { GEAR, GEAR_COLORS, BOSS_NAMES, effectText } from '@/game/gear'
import { renderFaust, renderMonster } from '@/game/monsters'
import GearIcon from './GearIcon.vue'

const props = defineProps<{ stage: number; locked: boolean }>()
const emit = defineEmits<{ choose: [stage: number] }>()
const stages = [
  { boss: '狼王', art: renderMonster('wolfking'), steps: '穿越潮墙 · 诱敌入涡 · 猎取金冠',
    tip: '横移躲开扑袭，穿过青色浪口。引狼群进入海眼，最后击杀金冠狼回血，震伤狼王。' },
  { boss: '星蚀领主', art: renderFaust(), steps: '双镜反弹 · 烈日追逐 · 镜阵换位',
    tip: '入镜反弹双层弹幕，烈日爆发时站进绿洲反击首领。最后镜阵每 5 秒换位，留好冲刺。' },
  { boss: '天穹之主', art: renderMonster('astrarch'), steps: '炮台齐射 · 陨石地刺 · 旋转光束',
    tip: '靠近炮台开火，毒雾收缩时引陨石与地刺砸向首领。炉心只挡光束，环震仍需走位。' },
  { boss: '永烬魔龙', art: renderMonster('dragon'), steps: '龙息扫尾 · 引龙撞晶 · 焚天大劫',
    tip: '绕到龙背避开吐息，贴身躲过扫尾。被点名时引龙撞蓝晶，锁定后侧移。焚天时躲进冰阵反击。' },
].map(({ art, ...stage }) => ({ ...stage, portrait: art.toDataURL() }))
const loot = computed(() => GEAR.filter(g => g.tier === props.stage))
</script>

<template>
  <section class="brief" :style="{ '--theme': GEAR_COLORS[stage] }" aria-label="BOSS 挑战">
    <div class="headline"><b>{{ locked ? '房主选择的关卡' : '选择挑战' }}</b><span>单场决胜 · 无局内升级</span></div>
    <div class="choices">
      <button v-for="(entry, i) in stages" :key="entry.boss" :style="{ '--tone': GEAR_COLORS[i+1] }"
        :aria-pressed="i+1 === stage" :disabled="locked" @click="emit('choose', i+1)">
        <span class="portrait" :class="{ dragon: i === 3 }"><img :src="entry.portrait" alt="" /></span>
        <span class="label">
          <b>{{ BOSS_NAMES[i+1] }} <small>{{ entry.boss }}</small></b>
          <span>{{ entry.steps }}</span>
        </span>
        <span class="selection" aria-hidden="true"></span>
      </button>
    </div>
    <div class="strategy">
      <p>{{ stages[stage-1]?.tip }}</p>
      <div class="loot">
        <div class="icons">
          <span v-for="def in loot" :key="def.id" :title="def.name + ' · ' + effectText(def)">
            <GearIcon :id="def.id" :size="28" />
          </span>
        </div>
        <span v-if="stage === 4">必掉 1 件晨曦装备<br /><strong>固定附带 3 条随机词条</strong></span>
        <span v-else>必掉 1 件 · 2–3 条随机词条<br /><strong>{{ stage*5 }}% 几率掉落晨曦系列</strong></span>
      </div>
    </div>
  </section>
</template>

<style scoped>
.brief { margin-top:16px; font-size:12px; color:var(--text-muted) }
.headline, .loot { display:flex; justify-content:space-between; align-items:center; gap:6px; flex-wrap:wrap }
.headline b { color:var(--text); font-size:14px; letter-spacing:.08em }
.choices { display:grid; gap:5px; margin-top:9px }
.choices button {
  display:flex; align-items:center; gap:10px; text-align:left; color:var(--text-muted);
  background:linear-gradient(103deg,color-mix(in srgb,var(--tone) 15%,#0c1831),#0c1831 62%);
  border:1px solid var(--border); border-radius:8px; padding:4px 12px 4px 7px;
}
.choices button:enabled { cursor:pointer }
.choices button[aria-pressed=true], .choices button:enabled:hover { border-color:var(--tone) }
.choices button[aria-pressed=true] { box-shadow:inset 3px 0 var(--tone); background-color:var(--tone) }
.portrait { width:48px; height:48px; overflow:hidden; flex:none; border-radius:50%; background:radial-gradient(color-mix(in srgb,var(--tone) 48%,transparent),transparent 70%) }
.portrait.dragon img { filter:drop-shadow(0 0 4px #ff612a80) }
.portrait img { height:100%; width:auto; max-width:none }
.label { display:grid; gap:2px; line-height:1.4 }
.label b { color:var(--tone); font-size:15px; letter-spacing:.06em }
.label small { margin-left:4px; font-weight:500; color:var(--text); letter-spacing:0 }
.selection { flex:none; margin-left:auto; border:1px solid var(--border-strong); width:11px; height:11px; transform:rotate(45deg) }
[aria-pressed=true] .selection { background:var(--tone); box-shadow:0 0 9px var(--tone); border:2px solid #14203a; outline:1px solid var(--tone) }
.strategy { padding:10px 12px; background:#09152caa; border-radius:8px; margin-top:6px; line-height:1.6 }
.strategy p { margin:0 0 8px; color:var(--text) }
.icons { display:flex; gap:4px }
.icons span { display:grid; place-items:center; border:1px solid color-mix(in srgb,var(--theme) 50%,#14203a); border-radius:5px; background:#1b2a47; padding:2px }
.loot strong { font-weight:500; color:var(--accent) }
@media(max-width:420px) {
  .choices button { gap:6px; padding-right:8px }
  .label span { font-size:11px }
  .portrait { width:38px; height:38px }
  .selection { width:9px; height:9px }
  .loot br { display:none }
  .loot strong { display:block }
}
</style>
