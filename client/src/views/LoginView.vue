<script setup lang="ts">
import { BACKSHOT_KEY_INDEX, bindings } from '@/game/bindings'
import { defineAsyncComponent, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { watchQuery } from '@/game/siege/pact'
import { inviteQuery } from '@/services/party'
import { login, register } from '@/services/auth'
import AppIcon from '@/components/AppIcon.vue'
import ForestBackdrop from '@/components/ForestBackdrop.vue'

import ModalShell from '@/components/ModalShell.vue'
const SiegeLesson = defineAsyncComponent(()=>import('@/components/SiegeLesson.vue'))
const lesson = ref(false)
const guide = ref(false)
const router = useRouter()
const route = useRoute()

/** 登录已有账号，还是注册账号 */
const mode = ref<'login' | 'register'>('login')
const username = ref('')
const password = ref('')
const confirm = ref('')
const showPassword = ref(false)
const loading = ref(false)
const error = ref('')
const shake = ref(false)

async function onSubmit() {
  error.value = ''
  if (mode.value === 'register' && password.value !== confirm.value) {
    fail('两次输入的密码不一样')
    return
  }
  loading.value = true
  try {
    if (mode.value === 'register') await register(username.value, password.value)
    else await login(username.value, password.value)
    await router.replace({ name: 'lobby', query: inviteQuery(route.query) ?? watchQuery(route.query) })
  } catch (e) {
    fail(e instanceof Error ? e.message : '登录失败')
  } finally {
    loading.value = false
  }
}

function fail(message: string) {
  error.value = message
  // 重新触发抖动动画
  shake.value = false
  requestAnimationFrame(() => (shake.value = true))
}

function switchMode(next: 'login' | 'register') {
  mode.value = next
  error.value = ''
}
</script>

<template>
  <main class="login-page">
    <ForestBackdrop />
    <h1 aria-label="荒野求生">
      <svg viewBox="-3 -3 87 26" aria-hidden="true" shape-rendering="crispEdges">
        <defs>
          <linearGradient id="ivory" x2="0" y2="1">
            <stop stop-color="#fffef2"/><stop offset=".62" stop-color="#fff3cf"/>
            <stop offset=".63" stop-color="#ffdf96"/><stop offset="1" stop-color="#ffbf57"/>
          </linearGradient>
          <g id="word" fill-rule="evenodd">
            <path d="M0 2H4V0H7V2H12V0H15V2H19V4H15V5H12V4H7V5H4V4H0Z M0 6H8V5H11V6H19V8H5V10H18V12H2V8H0Z M3 13H6V16H5V18H3V19H0V17H2V16H3Z M8 13H11V19H8Z M13 13H16V17H19V19H13Z"/>
            <path transform="translate(21)" d="M0 1H10V11H6V13H10V15H6V16H10V18H5V19H0V16H4V15H0V13H4V11H0Z M2 3V5H4V3Z M6 3V5H8V3Z M2 7V9H4V7Z M6 7V9H8V7Z M11 1H19V4H18V5H17V6H16V8H19V12H18V13H16V10H15V18H14V19H10V17H12V10H10V8H13V7H12V6H11V4H14V5H15V4H16V3H11Z"/>
            <path transform="translate(42)" d="M0 4H8V0H11V4H19V7H11V9H12V11H14V10H15V8H18V10H17V11H16V12H15V13H16V14H18V15H19V18H17V17H15V16H14V15H13V14H12V13H11V18H10V19H5V17H8V7H0Z M1 8H4V9H5V10H6V12H3V11H2V10H1Z M0 15H2V14H4V13H5V12H7V15H6V16H4V17H2V18H0Z M13 0H16V1H17V3H14V2H13Z"/>
            <path transform="translate(63)" d="M8 0H11V4H18V7H11V10H17V13H11V16H19V19H0V16H8V13H2V10H8V7H5V8H4V9H0V7H1V6H2V4H3V1H6V4H8Z"/>
          </g>
        </defs>
        <use href="#word" y="2" stroke="#101432" stroke-width="2"/>
        <use href="#word" y="1" stroke="#101432" stroke-width="2"/>
        <use href="#word" stroke="#101432" stroke-width="2"/>
        <use href="#word" y="1.1" fill="#c57536"/>
        <use href="#word" fill="url(#ivory)"/>
      </svg>
      <span>WILDERNESS SURVIVAL</span>
    </h1>
    <SiegeLesson v-if="lesson" @close="lesson=false"/>
    <button type="button" class="guide" @click="guide=true"><AppIcon name="flag" :size="16"/>玩法指南</button>
    <ModalShell v-if="guide" title="冒险指南" @close="guide=false">
      <article>
        <h3>水晶攻防 · 借来的黎明</h3>
        <p>两岸共用一颗晨晶。你要守住雾里的航灯，还是率领兽群把光带回对岸？登录后选「水晶攻防」，点「人机速战」独自开局，或创建攻防房间邀朋友对阵。</p>
        <p>守灯人移动采集、建塔守住晨晶；逐火人在保护圈外召怪攻城。渡灯启航时，用英雄或怪物跟住光圈。换边完赛，能读到另一岸的来信。</p>
        <h3>和朋友开一局</h3>
        <p>各自在设备上注册账号，进入同一服务器。选「好友竞技」创建房间，朋友从房间列表加入，满员后由房主开局。想一起打怪就选「组队闯关」，也可以一个人挑战。</p>
        <h3>闯关与竞技 · 电脑操作</h3>
        <p>WASD 移动，鼠标瞄准，按住左键或 1 连续攻击。{{ bindings.battle.slice(0, 2).join(' / ') }} 释放技能，F 使用道具。</p>
        <p>射手专属「回身箭」按 {{ bindings.battle[BACKSHOT_KEY_INDEX] }} 或点金色技能按钮，沿移动方向突进 2 格，同时向后射出一箭。停下时沿上次移动方向突进，尚未移动时沿瞄准方向。冷却 4 秒，每击败一个敌人减少 0.5 秒。</p>
        <h3>闯关与竞技 · 手机操作</h3>
        <p>左摇杆移动，右摇杆拖动瞄准并攻击，轻点自动瞄准，按住中心连续攻击。点技能图标释放，在大厅的背包里可以更换装备。</p>
        <h3>BOSS 挑战与装备</h3>
        <p>在背包里切换英雄，分别配置技能、道具和五个装备部位。新手可先穿上林巡装备。每场 BOSS 战有三个阶段，局内无法升级。击败首领后，每人获得一件带随机词条的装备，回大厅就能换上。</p>
        <h3>水晶攻防 · 操作</h3>
        <p>守灯人用 WASD 或按住空地移动，靠近果树或晶矿采集生命源，在水晶附近建塔。点塔可强化或回收。逐火人在保护圈外召唤怪物，点选带闪电的怪物后按 {{ bindings.siege[0] }} 或点技能按钮施法。</p>
        <p>守护者走进圣坛圈，进攻者在圈内召唤怪物，都能争夺额外生命源和攻速。按 {{ bindings.siege[1] }} 或点指令，再点地图。战鼓加快怪物行军与攻击，冰封能拖住敌军。</p>
      </article>
    </ModalShell>

    <div class="card-enter">
      <form class="login-card panel" :class="{ shake }" @submit.prevent="onSubmit" @animationend="shake = false">
        <div class="crest" aria-hidden="true"><svg viewBox="0 0 20 20" shape-rendering="crispEdges">
          <path fill="#ff803e" d="M4 15V9H6V7H8V4H10V0H12V4H14V9H16V7H17V10H18V15H16V17H6V15Z"/>
          <path fill="#ffdc69" d="M7 16V11H9V9H11V6H12V11H14V16Z"/>
          <path fill="#fff8cd" d="M10 12H12V16H10Z"/>
          <path fill="#ce8853" d="M2 16H6V17H16V16H20V19H14V20H8V19H2Z"/>
        </svg></div>
        <p v-if="inviteQuery(route.query)" class="invited">收到组队邀请 · 登录或注册后确认加入房间</p>
        <div v-else class="try">
          <button type="button" :disabled="loading" @click="lesson=true">
            <b>水晶攻防 · 借来的黎明</b>
            <span>召唤攻城，还是建塔守晶？点此体验教学 ▶</span>
          </button>
          <button type="button" class="trial-link" :disabled="loading" @click="router.push({ name: 'trial' })">其他单机挑战 · 绯羽试炼 →</button>
        </div>
        <div class="tabs" role="tablist">
          <button type="button" role="tab" :aria-selected="mode === 'login'" :class="{ on: mode === 'login' }" @click="switchMode('login')">
            登录
          </button>
          <button type="button" role="tab" :aria-selected="mode === 'register'" :class="{ on: mode === 'register' }" @click="switchMode('register')">
            注册账号
          </button>
        </div>

        <div class="field">
          <label for="username">账号</label>
          <div class="input-wrap">
            <AppIcon name="user" class="input-icon" />
            <input
              id="username"
              v-model="username"
              type="text"
              autocomplete="username"
              :placeholder="mode === 'register' ? '2 ~ 16 个字，注册后不能改' : '请输入账号名'"
              maxlength="16"
              autofocus
            />
          </div>
        </div>

        <div class="field">
          <label for="password">密码</label>
          <div class="input-wrap">
            <AppIcon name="lock" class="input-icon" />
            <input
              id="password"
              v-model="password"
              :type="showPassword ? 'text' : 'password'"
              :autocomplete="mode === 'register' ? 'new-password' : 'current-password'"
              :placeholder="mode === 'login' ? '请输入密码' : '至少 4 位'"
            />
            <button
              type="button"
              class="toggle"
              :aria-label="showPassword ? '隐藏密码' : '显示密码'"
              @click="showPassword = !showPassword"
            >
              <AppIcon :name="showPassword ? 'eye-off' : 'eye'" />
            </button>
          </div>
        </div>

        <div v-if="mode === 'register'" class="field">
          <label for="confirm">确认密码</label>
          <div class="input-wrap">
            <AppIcon name="lock" class="input-icon" />
            <input
              id="confirm"
              v-model="confirm"
              :type="showPassword ? 'text' : 'password'"
              autocomplete="new-password"
              placeholder="再输入一次"
            />
          </div>
        </div>

        <p v-if="error" class="error" role="alert">
          <AppIcon name="alert" :size="16" />
          {{ error }}
        </p>

        <button type="submit" class="btn btn-primary submit" :disabled="loading">
          <span v-if="loading" class="spinner"></span>
          {{ loading ? '正在连接…' : mode === 'register' ? '注册并进入' : '进入荒野' }} <span v-if="!loading" class="arrow">▶</span>
        </button>

        <p class="note">
          {{ mode === 'register' ? '新账号自带冲刺与星芒，注册即可出战' : '首次冒险？点击上方「注册账号」' }}
        </p>
      </form>
    </div>
  </main>
</template>

<style scoped>
.try,.invited {
  display:flex; align-items:center; justify-content:space-between; flex-wrap:wrap; gap:4px;
  color:#9ffbe2; background:linear-gradient(105deg,#113544,#142846);
  border:1px solid #5bbfae77; padding:10px 12px; border-radius:10px; margin:0; font:14px var(--font);
}
.try button { width:100%; background:none; border:0; color:inherit; text-align:left; font:inherit; cursor:pointer; padding:4px 0 }
.try button:hover,.try button:focus-visible { color:#fff4c9 }
.try b { display:block; margin-bottom:5px; font-size:16px }
.try button.trial-link { border-top:1px solid #62959559; color:#c0dded; font-size:12px; padding-top:8px }
.try span { font-size:12px; color:#c0dded }
.login-page { position:relative; min-height:100%; display:grid; align-items:center; justify-items:end; padding:70px 9vw 50px; }
h1 { position:absolute; width:min(38vw,72vh); top:14%; left:32%; transform:translateX(-50%); margin:0; text-align:center; filter: drop-shadow(0 5px 0 #18133340); }
h1 svg { display:block; width:100% }
h1 span { display:flex; gap:1em; align-items:center; justify-content:center; font:bold clamp(11px,1.3vw,23px) var(--mono); letter-spacing:.24em; text-shadow:0 2px #192344, 0 0 6px #15193c; color:#fff2bd }
h1 span::before,h1 span::after { content:""; width:11%; height:3px; background:#ffdb83; box-shadow:0 2px #4d3142 }
.guide { position:absolute; top:22px; right:26px; display:flex; align-items:center; gap:8px; background:#0c1739cb; border:1px solid #8fa9cd88; border-radius:6px; padding:10px 14px; cursor:pointer; font-size:13px }
.guide:hover { color:var(--accent) }
article { padding:10px 28px 24px; line-height:1.8; color:var(--text-muted) }
article h3 { color:var(--accent) }
.card-enter { position:relative; width:min(382px,37vw); animation:rise .5s ease-out both }
.login-card { position:relative; display:flex; flex-direction:column; gap:20px; padding:26px 32px 24px; background:linear-gradient(#1b2b50f7,#0e1a37fa); border:2px solid #e9b75f; border-radius:8px; box-shadow:0 0 0 4px #101532, inset 0 0 0 4px #101532,inset 0 0 0 5px #475373,0 15px 0 -6px #08112b99,var(--shadow) }
.crest { display:flex; align-items:center; gap:14px; justify-content:center; margin-bottom:-6px }
.crest svg { width:40px; height:40px; filter:drop-shadow(0 0 9px #ff863b66) }
.crest::before,.crest::after { content:""; width:28%; height:2px; background:linear-gradient(90deg,transparent,#f2bc62) }
.crest::after { transform:rotate(180deg) }
.arrow { font-size:12px }
@media(max-width:800px), (max-aspect-ratio: 11/10) {
  .login-page { padding:0 18px 28px; display:flex; flex-direction:column; justify-content:flex-end }
  h1 { top:7%; left:50%; width:min(78vw,385px) }
  .card-enter { width:min(100%,380px); margin-top:max(38svh,210px) }
  .login-card { gap:13px; padding:18px 24px }
  .guide { top:9px; right:12px; padding:6px 10px; font-size:12px }
  .login-page :deep(.camp) { background-size:max(100%, 121svh) auto; background-position:28% top }
  .login-page :deep(.camp)::after { content:""; position:absolute; inset:0; background:linear-gradient(transparent 47%,#101c38 68%) }
}
@media(max-height:540px) and (orientation:landscape) {
  .login-page { display:grid; padding:52px 5vw 25px }
  .card-enter { margin:0; width:42vw }
  h1 { width:40vw; left:27% }
  .login-page :deep(.camp) { background-size:cover }
  .login-page :deep(.camp)::after { display:none }
  .crest { display:none }
  .guide { top:10px; left:14px; right:auto; padding:6px 10px }
  .login-page { padding:12px 5vw }
  .login-card { padding:16px 22px; gap:10px }
  .login-card .field { gap:4px }
  .login-card label, .login-card .note { display:none }
  .login-card input, .login-card .submit { padding-block:10px }
  .login-card .tabs button { padding-block:7px }
  h1 { top:18% }
}
@keyframes rise {
  from {
    opacity: 0;
    transform: translateY(14px);
  }
}

.login-card.shake {
  animation: shake 0.4s ease-in-out;
}

@keyframes shake {
  20%,
  60% {
    transform: translateX(-7px);
  }
  40%,
  80% {
    transform: translateX(7px);
  }
}

.tabs {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 4px;
  padding: 4px;
  border-radius: var(--radius-sm);
  background: rgba(0, 0, 0, 0.25);
  border: 1px solid var(--border);
}

.tabs button {
  padding: 10px 0;
  border: none;
  border-radius: 8px;
  background: transparent;
  color: var(--text-muted);
  font: inherit;
  font-size: 15px;
  font-weight: 600;
  cursor: pointer;
}

.tabs button.on {
  background: #304269;
  box-shadow:inset 0 -2px var(--accent);
  color: var(--accent);
}

.field {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

label {
  font-size: 13px;
  font-weight: 500;
  color: var(--text-muted);
}

.input-wrap {
  position: relative;
  display: flex;
  align-items: center;
}

.input-icon {
  position: absolute;
  left: 13px;
  color: var(--text-faint);
  pointer-events: none;
  transition: color 0.15s;
}

input {
  width: 100%;
  padding: 12px 42px 12px 40px;
  border: 1px solid var(--border-strong);
  border-radius: var(--radius-sm);
  background: rgba(0, 0, 0, 0.3);
  font-size: 15px;
  outline: none;
  transition: border-color 0.15s, box-shadow 0.15s, background 0.15s;
}

input::placeholder {
  color: var(--text-faint);
}

input:focus {
  border-color: var(--accent);
  background: rgba(0, 0, 0, 0.4);
  box-shadow: 0 0 0 3px rgba(234, 169, 68, 0.18);
}

.input-wrap:focus-within .input-icon {
  color: var(--accent);
}

.toggle {
  position: absolute;
  right: 6px;
  display: grid;
  place-items: center;
  width: 32px;
  height: 32px;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: var(--text-faint);
  cursor: pointer;
}

.toggle:hover {
  color: var(--text);
  background: rgba(236, 232, 220, 0.06);
}

.error {
  display: flex;
  align-items: center;
  gap: 8px;
  margin: -4px 0 0;
  padding: 9px 12px;
  border-radius: var(--radius-sm);
  background: rgba(240, 128, 107, 0.1);
  border: 1px solid rgba(240, 128, 107, 0.3);
  color: var(--danger);
  font-size: 13px;
}

.submit {
  margin-top: 4px;
  padding: 13px;
  font-size: 17px;
  letter-spacing: 3px;
  font-weight:800;
}

.note {
  margin: 0;
  text-align: center;
  font-size: 12px;
  color: var(--text-faint);
}
</style>
