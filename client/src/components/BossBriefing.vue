<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { GEAR, GEAR_COLORS, BOSS_NAMES, GEAR_SLOTS, effectText, zodiacGear } from '@/game/gear'
import { FIRST_ZODIAC, ZODIAC, zodiacAt } from '@/game/zodiac'
import { renderZodiac } from '@/game/zodiacArt'
import { renderFaust, renderMonster } from '@/game/monsters'
import GearIcon from './GearIcon.vue'

const props = defineProps<{ stage: number; locked: boolean; gear?: { id: string }[] }>()
const emit = defineEmits<{ choose: [stage: number] }>()
const stages = [
  { boss: '狼王', art: renderMonster('wolfking'), steps: '穿越潮墙 · 诱敌入涡 · 猎取金冠',
    tip: '穿过青色浪口，跑出两条狼影夹出的红线。引狼入涡，末阶段连躲两扑，再猎金冠狼回血。' },
  { boss: '星蚀领主', art: renderFaust(), steps: '双镜反弹 · 烈日追逐 · 镜阵换位',
    tip: '入镜反弹弹幕。蚀印锁定后先出红圈，再回到青色圆心。烈日时守绿洲反击，最后镜阵每 5 秒换位。' },
  { boss: '天穹之主', art: renderMonster('astrarch'), steps: '炮台齐射 · 陨石地刺 · 旋转光束',
    tip: '跑出自己的金圈拉断星链，等队友也断链再集中攻击。用炮台、陨石和地刺反击，炉心只挡光束。' },
  { boss: '永烬魔龙', art: renderMonster('dragon'), steps: '龙息扫尾 · 引龙撞晶 · 焚天大劫',
    tip: '绕背躲龙息，火种锁定后跑出红圈。贴身避扫尾，引龙撞蓝晶，冲撞锁定后侧移。焚天时进冰阵。' },
].map(({ art, ...stage }) => ({ ...stage, portrait: art.toDataURL() }))
const loot = computed(() => GEAR.filter(g => g.tier === props.stage))
const sign = computed(() => zodiacAt(props.stage))
const prize = computed(() => zodiacGear(props.stage))
const owned = computed(() => new Set(props.gear?.map(g => g.id)))
const signs = computed(() => ZODIAC.map(z => ({
  ...z, art: renderZodiac(z.stage).toDataURL(), prize: zodiacGear(z.stage),
})))
const details = ref<HTMLElement>()
watch(() => props.stage, () => {
  if (props.locked || !details.value || !window.matchMedia('(max-width: 760px)').matches) return
  // 小屏下让出底部固定的开始按钮，只在主动选中关卡时补足滚动距离。
  details.value.scrollIntoView({ block: 'nearest' })
}, { flush: 'post' })
</script>

<template>
  <section class="brief" :style="{ '--theme': GEAR_COLORS[stage] }" aria-label="BOSS 挑战">
    <div class="headline"><b>{{ locked ? '房主选择的关卡' : '选择挑战' }}</b>
      <span v-if="sign">已持有 {{ signs.filter(z => owned.has(z.prize.id)).length }} / 12 件生肖装备</span>
      <span v-else>单场决胜 · 无局内升级</span>
    </div>
    <div class="series" role="group" aria-label="挑战系列">
      <button type="button" :aria-pressed="!sign" :disabled="locked" @click="sign && emit('choose', 1)">四大首领</button>
      <button type="button" :aria-pressed="!!sign" :disabled="locked" @click="!sign && emit('choose', FIRST_ZODIAC)">
        十二生肖 <small>高难</small>
      </button>
    </div>
    <template v-if="sign">
      <div class="sign-grid" role="group" aria-label="十二生肖">
        <button v-for="z in signs" :key="z.stage" type="button" :disabled="locked"
          :title="z.name + ' · ' + z.prize.name" :aria-label="z.name + (owned.has(z.prize.id) ? '，已拥有装备' : '')"
          :aria-pressed="stage === z.stage" :style="{ '--tone': z.color }" @click="emit('choose', z.stage)">
          <img :src="z.art" alt="" /><b>{{ z.animal }}</b>
          <span v-if="owned.has(z.prize.id)" class="collected" aria-hidden="true">✓</span>
        </button>
      </div>
      <section ref="details" class="strategy sign-info" aria-live="polite">
        <div class="sign-title">
          <b>{{ sign.name }}</b><span>{{ sign.skill }}</span>
        </div>
        <p>{{ sign.tip }}</p>
        <div class="reward">
          <GearIcon :id="prize.id" :size="38" />
          <div>
            <b>{{ prize.name }}</b> · {{ GEAR_SLOTS[prize.slot] }}
            <div>{{ effectText(prize) }} · 3 条随机词条</div>
          </div>
          <strong>必掉</strong>
        </div>
      </section>
    </template>
    <div v-else class="choices">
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
    <div v-if="!sign" class="strategy">
      <p>{{ stages[stage-1]?.tip }}<strong>蓝色血条时首领减伤，转红再开爆发。</strong></p>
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
.series { display:flex; background:#09142a; border-radius:9px; padding:3px; margin:8px 0; border:1px solid var(--border) }
.series button { flex:1; padding:6px 0; border:1px solid transparent; border-radius:6px; color:var(--text-muted); background:none; font:600 14px var(--font) }
.series button[aria-pressed=true] { color:var(--accent); border-color:#c19c535e; background:linear-gradient(#46392f,#302822) }
.series small { margin-left:3px; color:#ffb782; font-size:10px; border:1px solid #e99c6760; border-radius:4px; padding:1px 3px; vertical-align:1px }
.series button:enabled,.sign-grid button:enabled { cursor:pointer }
.series button:enabled:hover { color:var(--accent) }
.sign-grid { display:grid; grid-template-columns:repeat(4,minmax(0,1fr)); gap:5px; container-type:inline-size }
.sign-grid button {
  position:relative; display:flex; align-items:center; justify-content:center; gap:3px;
  background:radial-gradient(ellipse at 25% 80%,color-mix(in srgb,var(--tone) 20%,#0c1a2e),#0b162b 90%);
  border:1px solid var(--border); border-radius:8px; padding:3px 2px; color:var(--text);
  font:600 13px var(--font);
}
.sign-grid button[aria-pressed=true],.sign-grid button:enabled:hover { border-color:var(--tone); color:var(--tone) }
.sign-grid button[aria-pressed=true] { box-shadow:inset 0 0 0 1px var(--tone), inset 0 -8px 24px color-mix(in srgb,var(--tone) 18%,transparent) }
.sign-grid img { width:clamp(32px,12cqi,56px); aspect-ratio:1; filter:drop-shadow(0 2px 3px #020817b0) }
.collected { position:absolute; top:0; right:3px; color:var(--success); font:bold 11px var(--mono) }
@container (max-width:345px) {
  .sign-grid button { flex-direction:column; font-size:12px; gap:0 }
}
.sign-info { border:1px solid color-mix(in srgb,var(--theme) 32%,transparent); scroll-margin-bottom:calc(90px + env(safe-area-inset-bottom)) }
.sign-title,.reward { display:flex; align-items:center; gap:8px }
.sign-title { margin-bottom:3px }
.sign-title b { font-size:16px; color:var(--theme) }
.sign-title span { border-left:1px solid var(--border-strong); padding-left:8px; color:var(--text) }
.reward { padding-top:7px; border-top:1px solid var(--border); line-height:1.45 }
.reward b { color:var(--theme); font-size:14px }
.reward strong { margin-left:auto; padding:2px 6px; color:var(--accent); border:1px solid #ffda7355; border-radius:5px; white-space:nowrap }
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
