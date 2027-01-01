<script setup lang="ts">
import { BACKSHOT_KEY_INDEX, bindings } from '@/game/bindings'
import { computed, onBeforeUnmount, onMounted, reactive, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import type Phaser from 'phaser'
import type { ArenaState, CampAction, CampKey, CampaignState, GameMode, PerkPick, Team, TeamScores } from '../../../shared/protocol'
import { ROLE_STATS } from '../../../shared/rules'
import { lightEffects, playCue } from '@/game/feedback'
import { newBattleLog, passRelay, relayWindow, recordHit, recordKill } from '@/game/battleLog'
import { trialHint } from '@/game/trials'
import { strikeHint } from '@/game/bossStrikes'
import { createVirtualInput, prefersTouchControls } from '@/game/input'
import { attackKind, attackLabel, roleInfo } from '@/game/roles'
import type { ActionSlot, BossStatus, HudStats, PartyMember, RewardInfo, SelfStatus } from '@/game/scenes/MainScene'
import { ALLY_CSS, TEAM_CSS, TEAM_NAMES } from '@/game/teams'
import { GameClient, JoinRejectedError } from '@/net/GameClient'
import { getCurrentUser } from '@/services/auth'
import { loadProfile } from '@/services/profile'
import AppIcon from '@/components/AppIcon.vue'
import BattleSettings from '@/components/BattleSettings.vue'
import BattleSummary from '@/components/BattleSummary.vue'
import ReplayActions from '@/components/ReplayActions.vue'
import AvatarImage from '@/components/AvatarImage.vue'
import ForestBackdrop from '@/components/ForestBackdrop.vue'
import TouchControls from '@/components/TouchControls.vue'
import { describeGear, gearInfo, GEAR_COLORS } from '@/game/gear'
import GearIcon from '@/components/GearIcon.vue'
import CampaignCamp from '@/components/CampaignCamp.vue'
import ExpeditionDraft from '@/components/ExpeditionDraft.vue'
import { perks } from '@/game/expedition'
import ActionBar from '@/components/ActionBar.vue'
import SiegeView from './SiegeView.vue'

type Status = 'connecting' | 'playing' | 'error'

interface Toast {
  id: number
  text: string
}

/** 闯关阶段的提示横幅 */
interface Banner {
  tone: 'info' | 'good' | 'bad'
  title: string
  desc: string
  count: string
}

const TOAST_DURATION = 3000
const MAX_TOASTS = 4

const router = useRouter()
const route = useRoute()
const playerName = getCurrentUser()?.username ?? '玩家'
const profile = loadProfile()
/** 闯关模式：大厅里选择要加入的小队；不带表示新建一支 */
const partyId = typeof route.query.party === 'string' ? route.query.party : undefined
const touchMode = prefersTouchControls()
const virtualInput = createVirtualInput()
const role = roleInfo(profile.role)
const attackIcon = attackKind(profile.role)
const attackText = attackLabel(profile.role)

const container = ref<HTMLDivElement>()
const status = ref<Status>('connecting')
const errorMsg = ref('')
/** 被服务端拒绝加入（如英雄未解锁、小队已满）时为 true，此时重连没有意义，只提供返回大厅 */
const rejected = ref(false)
const mode = ref<GameMode>(profile.mode)
/** 团队对战中的队伍；闯关模式为 null */
const selfTeam = ref<Team | null>(null)
const arena = ref<ArenaState>()
const scores = ref<TeamScores>({ red: 0, blue: 0 })
const stats = ref<HudStats>({ tileX: 0, tileY: 0, online: 1, kills: 0 })
const selfHp = ref<SelfStatus>({ hp: ROLE_STATS[profile.role].maxHp, maxHp: ROLE_STATS[profile.role].maxHp })
const party = ref<PartyMember[]>([])
const guide = ref('')
function markAlly(id: string) {
  guide.value = guide.value === id ? '' : id
  virtualInput.guideId = guide.value
}
function updateParty(members: PartyMember[]) {
  party.value = members
  if (members.length < 2 || !members.some(m => m.id === report.value.relayBy)) report.value.relayUntil = 0
  if (guide.value && !members.some(m => m.id === guide.value && !m.self)) markAlly('')
}
/** 出战栏（技能栏），由场景通知冷却和道具数量 */
const actions = ref<ActionSlot[]>([])
/** 账号的金币、钻石，以及这次进游戏以来赚到的 */
const wallet = ref({ gold: 0, diamonds: 0 })
const earned = ref({ gold: 0, diamonds: 0 })
const campaign = ref<CampaignState | null>(null)
const run = computed(() => campaign.value?.runs?.find(p => p.name === playerName))
const bossMode = computed(() => mode.value === 'boss')
const loot = computed(() => run.value?.gearLoot)
const inCamp = computed(() => {
  const c = campaign.value
  return mode.value === 'campaign' && c?.phase === 'cleared' && c.level < c.levelCount && !!run.value
})
function command(action: CampAction, key?: CampKey) {
  if (!inCamp.value || !campaign.value || !run.value) return
  client?.send({ type:'camp', action, key, epoch:campaign.value.epoch, revision:run.value.revision })
}
function pickPerk(key: PerkPick) {
  const state = campaign.value
  if (!state?.draftOpen || run.value?.picked) return
  client?.send({ type:'pickPerk', epoch:state.epoch, wave:state.wave, key })
}
const arrivals = ref<string[]>([])
let warningTimer: number | undefined
function clearWarning() {
  window.clearTimeout(warningTimer)
  arrivals.value = []
}
function announceBoss(name: string) {
  playCue('warning')
  // 独立挑战已有开场介绍，战斗开始时要立刻看清龙息等地面预警。
  if (bossMode.value) return
  arrivals.value.push(name)
  window.clearTimeout(warningTimer)
  warningTimer = window.setTimeout(clearWarning, 3000)
}

const boss = ref<BossStatus | null>(null)
const toasts = ref<Toast[]>([])
const pressed = reactive(new Set<string>())
/** 被击败时显示的信息，null 表示存活。endsAt 是预计复活的时刻（本地时钟），rescue 是被队友救援的进度 0 ~ 1 */
const death = ref<{ killer: string; endsAt: number; rescue: number } | null>(null)
/** 闯关阶段倒计时：结束时刻（本地时钟）和当前时刻 */
const phaseEndsAt = ref(0)
const now = ref(Date.now())
// 本地战报不参与关卡任务、积分与掉落判定。
const report = ref(newBattleLog())
const fatalHit = ref('')
function onElimination() {
  recordKill(report.value, !death.value)
  if (!death.value) playCue('kill')
}
const trialEndsAt = ref(0)
let selfId = ''
const strikeText = computed(() => {
  const c = campaign.value
  if (c?.phase !== 'fighting' || !c.trial?.strike || death.value) return ''
  return strikeHint(c.trial.strike, selfId)
})
const objectiveText = computed(() => {
  const c = campaign.value
  if (c?.phase !== 'fighting' || !c.trial) return ''
  return trialHint(c.trial, Math.max(0,trialEndsAt.value-now.value), selfId, bossMode.value)
})

let game: Phaser.Game | null = null
let client: GameClient | null = null
let disposed = false
const lifetime = new AbortController()
const retryDelays = [700, 1500, 3000]
const retryCount = ref(0)
let retryTimer: ReturnType<typeof setTimeout> | undefined
let resumeParty: string | undefined
let resumeKey: string | undefined
let toastId = 0
let clockTimer: ReturnType<typeof setInterval> | undefined

const ringColor = computed(() => (selfTeam.value ? TEAM_CSS[selfTeam.value] : ALLY_CSS))
const hpRatio = computed(() => (selfHp.value.maxHp > 0 ? selfHp.value.hp / selfHp.value.maxHp : 0))
const hpColor = computed(() => (hpRatio.value > 0.6 ? '#7fd45a' : hpRatio.value > 0.3 ? '#f2c14e' : '#f0604f'))
const teammates = computed(() => party.value.filter((m) => !m.self))
const showRescues = computed(() => teammates.value.length > 0 || report.value.rescues > 0)
const ranking = computed(() => [...party.value].sort((a, b) => b.kills - a.kills))
const arenaRanking = computed(() => {
  const state = arena.value
  if (!state) return []
  return [...state.scores].sort((a, b) => {
    if (state.teamScores && a.team !== b.team) return a.team === (state.winnerTeam ?? 'red') ? -1 : 1
    return b.kills - a.kills
  })
})
const arenaResult = computed(() => {
  const state = arena.value
  if (state?.winnerTeam) return TEAM_NAMES[state.winnerTeam] + (state.winnerTeam === selfTeam.value ? '获胜！你赢了' : '获胜')
  if (!state?.winner) return '对局结束'
  return state.winner === playerName ? '你赢了！' : state.winner + ' 获胜'
})
const phaseLeft = computed(() => {
  const left = Math.max(0, Math.ceil((phaseEndsAt.value - now.value) / 1000))
  return campaign.value?.draftOpen ? Math.min(10, left) : left
})
/** 复活倒计时停在 1，等服务端的复活消息再关闭 */
const deathLeft = computed(() => (death.value ? Math.max(1, Math.ceil((death.value.endsAt - now.value) / 1000)) : 0))

/** 队伍列表里倒下的队友：正在被救就显示救援进度，否则显示复活倒计时 */
function downText(m: PartyMember): string {
  if (m.rescue) return `救援 ${Math.round(m.rescue * 100)}%`
  if (m.respawnAt) return `${Math.max(1, Math.ceil((m.respawnAt - now.value) / 1000))} 秒`
  return '倒下'
}

const banner = computed<Banner | null>(() => {
  const c = campaign.value
  if (!c || inCamp.value || c.draftOpen) return null
  const s = phaseLeft.value
  switch (c.phase) {
    case 'intro':
      if (bossMode.value) return { tone: 'info', title: c.levelName, desc: c.levelDesc, count: `${s} 秒后首领出现` }
      return { tone: 'info', title: `第 ${c.level} 关 · ${c.levelName}`, desc: c.levelDesc, count: `${s} 秒后怪物出现` }
    case 'break':
      return { tone: 'info', title: `第 ${c.wave + 1} 波`, desc: `第 ${c.wave} 波已清除，抓紧时间调整位置`, count: `${s} 秒后出现` }
    case 'cleared':
      return {
        tone: 'good',
        title: '关卡完成',
        desc: c.level < c.levelCount ? `准备进入第 ${c.level + 1} 关` : '最后一关已经完成',
        count: `${s} 秒后继续`,
      }
    case 'failed': {
      const crystalLost = !!c.objective && c.objective.hp <= 0
      return {
        tone: 'bad',
        title: crystalLost ? '水晶被摧毁' : '队伍全灭',
        desc: crystalLost ? '优先拦住靠近水晶的怪物' : teammates.value.length
          ? '靠近倒下的队友并停留，就能救起他' : '边移动边攻击，红圈填满前先躲开',
        count: `${s} 秒后重新挑战第 ${c.level} 关`,
      }
    }
    default:
      return null
  }
})

function reconnect() {
  if (disposed) return
  if (!resumeParty || retryCount.value >= retryDelays.length) {
    showError(resumeParty ? '暂时无法重回原房间。请检查网络后重试。' : '与服务器的连接已断开')
    return
  }
  status.value = 'connecting'
  const wait = retryDelays[retryCount.value++]!
  retryTimer = setTimeout(start, wait)
}

async function start() {
  if (disposed) return
  status.value = 'connecting'
  const resuming = !!resumeParty
  try {
    // 攻防走独立 Canvas 管线，不下载整套 Phaser。资源到齐再入房，避免慢网耗掉准备时间。
    const engine = await import('@/game').catch(() => null)
    if (disposed) return
    if (!engine) return showError('战场资源未加载完成，请刷新页面重试')
    const { client: c, welcome } = await GameClient.connect({
      token: getCurrentUser()?.token ?? '',
      mode: profile.mode,
      role: profile.role,
      team: profile.mode === 'team' ? profile.team : undefined,
      party: profile.mode !== 'team' ? resumeParty ?? partyId : undefined,
      resume: resuming || undefined,
      resumeKey: resuming ? resumeKey : undefined,
      actionEpoch: profile.mode === 'campaign' || undefined,
    }, undefined, lifetime.signal)
    // 连接期间页面已被卸载，直接断开
    if (disposed || !container.value) {
      c.close()
      return
    }
    client = c
    retryCount.value = 0
    resumeParty = welcome.mode === 'campaign' || welcome.mode === 'boss' ? welcome.campaign?.partyId : undefined
    if (!resuming) {
      report.value = newBattleLog()
      earned.value = { gold: 0, diamonds: 0 }
    }
    fatalHit.value = ''
    resumeKey = welcome.resumeKey
    client.onClose = (code) => {
      if (disposed || client !== c) return
      if (code === 4001) {
        teardown()
        showError('本局已在新连接中恢复。', true)
        return
      }
      if (campaign.value?.phase === 'complete') resumeParty = undefined
      teardown()
      reconnect()
    }

    mode.value = welcome.mode
    selfId = welcome.selfId
    arena.value = welcome.arena
    const self = welcome.players.find((p) => p.id === welcome.selfId)
    selfTeam.value = self?.team ?? null
    if (self) selfHp.value = { hp: self.hp, maxHp: self.maxHp }
    if (self && !self.alive && welcome.campaign) {
      death.value = { killer: '断线前的敌人', endsAt: Date.now() + (self.respawnMs ?? 0), rescue: self.rescueProgress ?? 0 }
    }
    if (welcome.scores) scores.value = welcome.scores
    wallet.value = { gold: welcome.loadout?.gold ?? 0, diamonds: welcome.loadout?.diamonds ?? 0 }

    game = engine.createGame(container.value, {
      client,
      welcome,
      input: virtualInput,
      touch: touchMode,
      hooks: {
        onStats: (s) => (stats.value = s),
        onElimination,
        onTeamKill: id => passRelay(report.value, id),
        onDamage: (amount, source) => recordHit(report.value, amount, source),
        onRescuedAlly: () => { report.value.rescues++ },
        onArena: (state) => {
          if (state.phase === 'finished' && arena.value?.phase !== 'finished' && (state.winnerTeam || state.winner)) {
            const won = state.winnerTeam ? state.winnerTeam === selfTeam.value : state.winner === playerName
            playCue(won ? 'win' : 'loss')
          }
          arena.value = state
        },
        onScores: (s) => (scores.value = s),
        onNotice: pushToast,
        onBossArrival: announceBoss,
        onDeath: showDeath,
        onRespawnTimer: (ms) => {
          if (death.value) death.value.endsAt = Date.now() + ms
        },
        onRescue: (progress) => {
          if (death.value) death.value.rescue = progress
        },
        onRespawn: () => { report.value.recent = []; fatalHit.value = ''; clearDeath() },
        onSelf: (s) => (selfHp.value = s),
        onParty: updateParty,
        onCampaign: setCampaign,
        onBoss: (b) => (boss.value = b),
        onActions: (slots) => (actions.value = slots),
        onReward,
      },
    })
    status.value = 'playing'
  } catch (err) {
    if (disposed) return
    const connected = !!client
    teardown()
    if (err instanceof JoinRejectedError) showError(err.message, true)
    else if (connected) showError('战场加载失败，请重试或返回大厅')
    else if (resuming) reconnect()
    else showError('无法连接服务器，请确认服务端已启动')
  }
}

function showError(msg: string, isRejected = false) {
  errorMsg.value = msg
  rejected.value = isRejected
  status.value = 'error'
}

function teardown() {
  clearKeys()
  clearWarning()
  Object.assign(virtualInput, createVirtualInput())
  actions.value = []
  report.value.streakUntil = report.value.relayUntil = 0
  game?.destroy(true)
  game = null
  client?.close()
  client = null
  toasts.value = []
  campaign.value = null
  boss.value = null
  party.value = []
  guide.value = ''
  clearDeath()
}

function setCampaign(c: CampaignState) {
  if (campaign.value?.phase === 'complete' && c.epoch !== campaign.value.epoch) {
    report.value = newBattleLog()
    earned.value = { gold: 0, diamonds: 0 }
  }
  if (c.epoch !== campaign.value?.epoch || c.phase !== 'fighting') {
    report.value.streakUntil = report.value.relayUntil = 0
  }
  if (campaign.value?.phase === 'fighting') {
    if (c.phase === 'cleared' || c.phase === 'complete') playCue('win')
    if (c.phase === 'failed') playCue('loss')
  }
  if (campaign.value?.epoch === c.epoch && c.phase === 'fighting') {
    if (c.bossPhase && campaign.value.bossPhase && c.bossPhase > campaign.value.bossPhase && c.trial) {
      pushToast(`阶段 ${c.bossPhase} · ${trialHint(c.trial, c.trial.left, selfId, bossMode.value)}`)
    }
    const next = c.runs?.find(p => p.name === playerName)
    if (run.value?.tonic && next && !next.tonic) pushToast('月露药剂已自动回复生命')
    if (run.value?.feather && next && !next.feather) pushToast('不死鸟之羽让你原地复活')
  }
  if (c.phase !== 'fighting') clearWarning()
  if (campaign.value?.draftOpen && !c.draftOpen && c.phase === 'fighting') {
    const selected = c.runs.find(member => member.name === playerName)?.perks
    if (selected?.length) pushToast('星火 · ' + selected.map(k => perks[k].name).join(' · '))
    playCue('pickup')
  }
  if (c.phase === 'complete' && bossMode.value) toasts.value = []
  campaign.value = c
  // 收到新预警时同步刷新本地时钟，避免将上一次定时刷新的间隔加进剩余时间。
  now.value = Date.now()
  if (c.trial) trialEndsAt.value = now.value + c.trial.left
  // 服务端给的是"还剩多少毫秒"而不是结束时刻：两台电脑的时钟不一定对得上，
  // 换算成本地时钟的结束时刻，之后用本地时钟倒数即可（误差只有消息在路上的那点延迟）
  phaseEndsAt.value = now.value + c.phaseMs
  // 全队倒下时由「队伍全灭」横幅接替个人的死亡提示
  if (c.phase === 'failed' || c.phase === 'cleared' || c.phase === 'complete') clearDeath()
}

/** 获得奖励：更新余额；完成关卡这类有原因的奖励弹一条提示（击败一只怪的小奖励只在画面上飘字） */
function onReward(r: RewardInfo) {
  wallet.value = { gold: r.totalGold, diamonds: r.totalDiamonds }
  earned.value = { gold: earned.value.gold + r.gold, diamonds: earned.value.diamonds + r.diamonds }
  if (!r.reason) return
  const parts = [r.gold > 0 ? `+${r.gold} 金币` : '', r.diamonds > 0 ? `+${r.diamonds} 钻石` : ''].filter(Boolean)
  pushToast(`${r.reason}：${parts.join(' ')}`)
}

/** 点技能栏的格子：和按快捷键一样，交给场景处理 */
function pressAction(index: number) {
  const slot = actions.value[index]
  if (!slot) return
  if (slot.kind === 'item') virtualInput.itemTaps++
  else if (slot.kind === 'backshot') virtualInput.backshot = true
  else virtualInput.skillTaps[index]++
}

function restartCampaign() {
  client?.send({ type: 'restart' })
}

function formatTime(ms: number): string {
  const s = Math.round(ms / 1000)
  return `${Math.floor(s / 60)} 分 ${String(s % 60).padStart(2, '0')} 秒`
}

function showDeath(killer: string, respawnMs: number) {
  report.value.streakUntil = 0
  report.value.falls++
  const at = Date.now()
  report.value.recent = report.value.recent.filter(hit => at - hit.at <= 5000)
  const last = report.value.recent[report.value.recent.length - 1]
  fatalHit.value = last ? last.source + ' −' + last.amount : killer
  // 服务端给的是"还要多久"，和阶段倒计时一样换算成本地时钟的结束时刻
  death.value = { killer, endsAt: Date.now() + respawnMs, rescue: 0 }
}

function clearDeath() {
  death.value = null
}

function pushToast(text: string) {
  const id = ++toastId
  toasts.value = [...toasts.value, { id, text }].slice(-MAX_TOASTS)
  setTimeout(() => {
    toasts.value = toasts.value.filter((t) => t.id !== id)
  }, TOAST_DURATION)
}

// 记录按下的操作键，用于点亮按键提示
const HINT_KEYS: Record<string, string> = {
  KeyW: 'W',
  KeyA: 'A',
  KeyS: 'S',
  KeyD: 'D',
  Digit1: '1',
  Numpad1: '1',
}
function onKeyDown(e: KeyboardEvent) {
  const key = HINT_KEYS[e.code]
  if (key) pressed.add(key)
  if (e.repeat || e.ctrlKey || e.altKey || e.metaKey || e.isComposing || e.defaultPrevented) return
  if (e.target instanceof HTMLElement && e.target.closest('input,textarea,select,[contenteditable]')) return
  const space = e.code === 'Space' || e.key === ' '
  const slot = bindings.battle.indexOf(space ? '空格' : e.key.toUpperCase())
  if (slot === BACKSHOT_KEY_INDEX) {
    if (space && e.target instanceof HTMLElement && e.target.closest('button,summary,a')) return
    if (actions.value.some(slot => slot.kind === 'backshot')) {
      e.preventDefault()
      virtualInput.backshot = true
    }
    return
  }
  if (slot >= 0) virtualInput.skillTaps[slot]++
}
function onKeyUp(e: KeyboardEvent) {
  const key = HINT_KEYS[e.code]
  if (key) pressed.delete(key)
}
function clearKeys() {
  pressed.clear()
  virtualInput.backshot = false
}
// 鼠标左键在游戏画面上按下时点亮提示（HUD 上的按钮会拦下点击，不算攻击）
function onMouseDown(e: MouseEvent) {
  if (e.button === 0 && e.target instanceof HTMLCanvasElement) pressed.add('mouse')
}
function onMouseUp(e: MouseEvent) {
  if (e.button === 0) pressed.delete('mouse')
}

onMounted(() => {
  if (profile.mode === 'siege') return
  window.addEventListener('keydown', onKeyDown)
  window.addEventListener('keyup', onKeyUp)
  window.addEventListener('mousedown', onMouseDown)
  window.addEventListener('mouseup', onMouseUp)
  window.addEventListener('blur', clearKeys)
  clockTimer = setInterval(() => (now.value = Date.now()), bossMode.value ? 100 : 250)
  start()
})

onBeforeUnmount(() => {
  clearWarning()
  disposed = true
  clearTimeout(retryTimer)
  lifetime.abort()
  window.removeEventListener('keydown', onKeyDown)
  window.removeEventListener('keyup', onKeyUp)
  window.removeEventListener('mousedown', onMouseDown)
  window.removeEventListener('mouseup', onMouseUp)
  window.removeEventListener('blur', clearKeys)
  clearInterval(clockTimer)
  if (resumeParty) client?.send({ type: 'leaveMatch' })
  teardown()
})

function backToLobby() {
  router.replace({ name: 'lobby' })
}
</script>

<template>
  <SiegeView v-if="profile.mode === 'siege'" :party="partyId" :role="profile.role" />
  <main v-else class="game-page" :class="{ lean: lightEffects(), camping: inCamp, touch: touchMode, campaign: !!campaign, challenge: bossMode, 'boss-on': !!boss || !!campaign?.objective }">
    <div ref="container" class="game-container"></div>
    <div class="vignette" aria-hidden="true" :class="{ danger: status === 'playing' && !inCamp && !death && hpRatio > 0 && hpRatio <= .3 }"></div>

    <template v-if="status === 'playing'">
      <div v-if="arrivals.length" class="boss-warning" :class="{ still: lightEffects() }" role="alert">
        <div><AppIcon name="skull" :size="22" /> 首领降临 <AppIcon name="skull" :size="22" /></div>
        <strong>{{ arrivals.join('　✦　') }}</strong>
      </div>
      <ExpeditionDraft v-if="campaign?.draftOpen && run" :key="campaign.epoch + ':' + campaign.wave"
        :state="campaign" :run="run" :left="phaseLeft" @pick="pickPerk" @leave="backToLobby" />
      <CampaignCamp v-if="inCamp && campaign && run" :state="campaign" :run="run" @command="command" @exit="backToLobby">
        <template #recap><BattleSummary :log="report" :cooperative="showRescues" /></template>
      </CampaignCamp>
      <section class="hud hud-player panel" aria-label="玩家信息">
        <span class="avatar" :style="{ borderColor: ringColor }">
          <AvatarImage :role="profile.role" :size="36" />
        </span>
        <div class="player-info">
          <div class="player-name">
            <span class="name-text">{{ playerName }}</span>
            <span class="role-tag" :style="{ color: role.css, borderColor: role.css }">
              <AppIcon :name="role.icon" :size="11" />{{ role.name }}
            </span>
            <span v-if="selfTeam && (!arena || arena.teamScores)" class="team-tag" :class="selfTeam">{{ TEAM_NAMES[selfTeam] }}</span>
          </div>
          <div class="hp-row" role="meter" :aria-valuenow="selfHp.hp" :aria-valuemax="selfHp.maxHp" aria-label="生命值">
            <AppIcon name="heart" :size="12" class="hp-icon" />
            <span class="hp-bar"><span class="hp-fill" :style="{ width: `${hpRatio * 100}%`, background: hpColor }"></span></span>
            <span class="hp-text">{{ selfHp.hp }}/{{ selfHp.maxHp }}</span>
          </div>
          <div v-if="bossMode && run" class="run-slots">
            <span><AppIcon name="swords" :size="12" /> 普攻 {{ run.damage }}</span>
            <span>间隔 {{ run.attackMs / 1000 }} 秒</span>
          </div>
          <div v-else-if="run" class="run-slots" aria-label="远征装备">
            <span><AppIcon :name="run.useFocus ? 'wand' : 'swords'" :size="12" /> {{ run.useFocus ? '法典 '+run.focus : run.blade ? '焰刃 '+run.blade : '主手 —' }}</span>
            <span><AppIcon :name="run.useWind ? 'wind' : 'shield'" :size="12" /> {{ run.useWind ? '风靴 '+run.wind : run.armor ? '石甲 '+run.armor : '防具 —' }}</span>
            <AppIcon v-if="run.pulse" name="zap" :size="13" />
            <AppIcon v-if="run.bloom" name="heart" :size="13" />
            <AppIcon v-if="run.tonic" name="flask" :size="13" />
            <AppIcon v-if="run.feather" name="ankh" :size="13" />
            <span v-for="key in run.perks" :key="key" :title="perks[key].name + ' · ' + perks[key].text" :style="{color:perks[key].color}">
              <AppIcon :name="perks[key].icon" :size="14" />
            </span>
          </div>
          <div class="player-meta">
            <span class="online"><i class="online-dot"></i>{{ campaign ? '小队' : '在线' }} {{ stats.online }}</span>
            <span class="sep"></span>
            <span>击败 <b class="kills">{{ stats.kills }}</b></span>
            <span class="sep"></span>
            <span class="money gold" title="金币"><AppIcon name="coin" :size="12" />{{ wallet.gold }}</span>
            <span class="money diamond" title="钻石"><AppIcon name="gem" :size="12" />{{ wallet.diamonds }}</span>
            <span class="sep coords-sep"></span>
            <span class="coords">{{ stats.tileX }}, {{ stats.tileY }}</span>
          </div>
        </div>
      </section>

      <section v-if="campaign && teammates.length" class="hud hud-party panel" aria-label="队友">
        <button v-for="m in teammates" :key="m.id" class="member" :class="{ down: !m.alive }"
          :aria-pressed="guide === m.id" :aria-label="(guide === m.id ? '取消定位' : '定位队友') + m.name"
          :title="guide === m.id ? '再次点击取消定位' : '点亮星路，倒下的队友优先'"
          @pointerdown.stop @click="markAlly(m.id)">
          <span class="member-compass" aria-hidden="true">
            <svg v-if="m.tiles" viewBox="0 0 20 20" :style="{transform:'rotate('+(m.direction ?? 0)*45+'deg)'}">
              <path fill="currentColor" d="M17 10 4 4l3 6-3 6z"/>
            </svg>
            <i v-else></i>
          </span>
          <span class="member-info">
            <span class="member-name">{{ m.name }}</span>
            <span v-if="m.alive" class="mini-bar"><span :style="{ width: `${(m.hp / m.maxHp) * 100}%` }"></span></span>
            <span v-else class="member-down" :class="{ rescuing: m.rescue }">{{ downText(m) }}</span>
          </span>
          <span class="member-range">{{ m.tiles ? m.tiles+' 格' : '身边' }}</span>
        </button>
        <div v-if="report.relayUntil > now && campaign.phase === 'fighting' && !campaign.draftOpen"
          class="relay" :class="{ready:report.relayBy !== selfId}" title="5 秒内由另一位队友击败怪物接棒，不影响积分">
          <AppIcon name="swords" :size="13" />
          {{ report.relayBy === selfId ? '等队友接力' : '轮到你接力' }}
          <b>×{{ report.relay }}</b>
          <i :style="{transform:'scaleX('+Math.min(1,(report.relayUntil-now)/relayWindow)+')'}"></i>
        </div>
      </section>
      <section v-else-if="arena?.teamScores && teammates.length" class="hud hud-party panel" aria-label="队友">
        <div v-for="m in teammates" :key="m.id" class="member" :class="{ down: !m.alive }">
          <AppIcon :name="roleInfo(m.role).icon" :size="13" :style="{ color: roleInfo(m.role).css }" />
          <span class="member-info">
            <span class="member-name">{{ m.name }}</span>
            <span v-if="m.alive" class="mini-bar"><span :style="{ width: `${(m.hp / m.maxHp) * 100}%` }"></span></span>
            <span v-else class="member-down">{{ downText(m) }}</span>
          </span>
          <span v-if="m.alive" class="member-range">{{ m.tiles ? m.tiles+' 格' : '身边' }}</span>
        </div>
      </section>

      <template v-if="arena">
        <section v-if="arena.teamScores" class="hud hud-score panel duo-score" aria-label="2v2 队伍比分">
          <span class="score-team red" :class="{ mine: selfTeam === 'red' }">红队</span>
          <span class="score-num red">{{ arena.teamScores.red }}</span>
          <div class="duo-clock">
            <strong>{{ arena.phase === 'playing' ? Math.floor(arena.seconds/60) + ':' + String(arena.seconds%60).padStart(2,'0') : '2v2' }}</strong>
            <small>{{ arena.target }} 分制</small>
          </div>
          <span class="score-num blue">{{ arena.teamScores.blue }}</span>
          <span class="score-team blue" :class="{ mine: selfTeam === 'blue' }">蓝队</span>
        </section>
        <section v-else class="hud hud-score panel arena-score" aria-label="竞技比分">
          <strong>{{ Math.floor(arena.seconds/60) }}:{{ String(arena.seconds%60).padStart(2,'0') }}</strong>
          <small>{{ arena.target }} 分制</small>
          <span v-for="p in arena.scores" :key="p.name" :style="{color: TEAM_CSS[p.team]}">
            <b>{{ p.name === playerName ? '我' : p.name }}</b>{{ p.kills }}
          </span>
        </section>
        <div v-if="arena.phase === 'countdown' || arena.phase === 'loading'" class="banner">
          <template v-if="arena.teamScores && selfTeam">
            <p class="banner-title">2v2 · 你在{{ TEAM_NAMES[selfTeam] }}</p>
            <p class="banner-desc">队友免伤 · 全队先得 {{ arena.target }} 分获胜</p>
          </template>
          <template v-else>
            <p class="banner-title">{{ arena.scores.length === 3 ? "双溪渡口" : "星湖林地" }}</p>
            <p class="banner-desc">独立计分 · 先得 {{ arena.target }} 分获胜</p>
          </template>
          <p class="banner-count">{{ arena.phase === 'loading' ? '等待玩家就绪…' : arena.seconds }}</p>
        </div>
        <div v-if="arena.phase === 'finished'" class="victory">
          <div class="victory-card panel" role="dialog" aria-label="竞技结算">
            <span class="trophy"><AppIcon name="trophy" :size="30" /></span>
            <h2>{{ arenaResult }}</h2>
            <div v-if="arena.teamScores" class="duo-result">
              <span class="score-num red">红队 {{ arena.teamScores.red }}</span>
              <span class="score-sep">:</span>
              <span class="score-num blue">{{ arena.teamScores.blue }} 蓝队</span>
            </div>
            <p class="victory-time">{{ arena.reason }}</p>
            <p v-if="arena.scores.some(p => p.name === playerName && p.participated === false)" class="victory-time">
              本局未参战，不计任务和成就。下局试试移动或攻击。
            </p>
            <BattleSummary :log="report" />
            <ol class="ranking">
              <li v-for="p in arenaRanking" :key="p.name" :class="{me:p.name===playerName}">
                <span v-if="arena.teamScores" class="team-tag" :class="p.team">{{ TEAM_NAMES[p.team] }}</span>
                <span class="rank-name">{{ p.name }}</span><span class="rank-kills">{{ p.kills }} 分</span>
              </li>
            </ol>
            <ReplayActions :party="partyId" />
            <button class="btn btn-ghost" @click="backToLobby">返回大厅</button>
          </div>
        </div>
      </template>
      <section v-if="mode === 'team'" class="hud hud-score panel" aria-label="队伍比分">
        <span class="score-team red" :class="{ mine: selfTeam === 'red' }">红队</span>
        <span class="score-num red">{{ scores.red }}</span>
        <span class="score-sep">:</span>
        <span class="score-num blue">{{ scores.blue }}</span>
        <span class="score-team blue" :class="{ mine: selfTeam === 'blue' }">蓝队</span>
      </section>

      <section v-else-if="campaign && !banner" class="hud hud-level panel" aria-label="关卡进度">
        <div class="level-title">
          <AppIcon :name="bossMode ? 'skull' : 'flag'" :size="14" />
          <template v-if="bossMode">{{ campaign.levelName }} · 阶段 {{ campaign.bossPhase }}/3</template>
          <template v-else>第 {{ campaign.level }}/{{ campaign.levelCount }} 关 · {{ campaign.levelName }}</template>
        </div>
        <div v-if="campaign.beacons" class="level-meta light-progress">
          <span>站圈点灯 {{ campaign.beacons.filter(b => b.progress === 100).length }}/{{ campaign.beacons.length }}</span>
          <span v-for="(lamp,i) in campaign.beacons" :key="i" class="lamp" :class="{ lit: lamp.progress === 100 }">
            <i :style="{ width: lamp.progress + '%' }"></i>
            <b>{{ lamp.progress === 100 ? '✓' : ['西北','东北','南'][i] }}</b>
          </span>
        </div>
        <div v-else-if="campaign.timeSavedMs !== undefined" class="level-meta">
          <span class="survive">坚守 {{ campaign.phase === 'fighting' ? phaseLeft + ' 秒' : '血月' }}</span>
          <span class="sep"></span>
          <span class="light-progress">全队已缩短 {{ Math.round(campaign.timeSavedMs / 100) / 10 }} 秒</span>
        </div>
        <div v-else-if="objectiveText" class="level-meta">
          <span v-if="strikeText" class="strike-hint">{{ strikeText }}</span>
          <span v-else class="light-progress">{{ objectiveText }}</span>
          <span class="sep"></span>
          <span v-if="campaign.waveCount > 1">{{ campaign.wave }}/{{ campaign.waveCount }} 波</span>
          <span class="enemies"><AppIcon name="skull" :size="12" />{{ campaign.enemiesLeft }}</span>
        </div>
        <div v-else class="level-meta">
          <span v-if="bossMode">BOSS 挑战</span>
          <span v-else>第 {{ Math.max(1, campaign.wave) }}/{{ campaign.waveCount }} 波</span>
          <span class="sep"></span>
          <span class="enemies"><AppIcon name="skull" :size="12" />剩余 {{ campaign.enemiesLeft }}</span>
          <template v-if="campaign.feature === 'survive' && campaign.phase === 'fighting'">
            <span class="sep"></span>
            <span class="survive">坚守 {{ phaseLeft }} 秒</span>
          </template>
        </div>
        <div v-if="boss && campaign.phase !== 'complete'" class="boss" :class="{ braced: campaign.trial?.braced }">
          <div class="boss-head">
            <span>{{ campaign.trial?.braced ? '减伤 · ' : '首领 · ' }}{{ boss.name }}<b v-if="boss.enraged" class="enraged">狂暴</b></span>
            <span class="boss-hp">{{ boss.hp }}/{{ boss.maxHp }}</span>
          </div>
          <span class="boss-bar"><span :style="{ width: `${(boss.hp / boss.maxHp) * 100}%` }"></span></span>
        </div>
        <div v-if="campaign.objective" class="boss crystal">
          <div class="boss-head">
            <span><AppIcon name="gem" :size="12" /> 守护水晶</span>
            <span class="boss-hp">{{ campaign.objective.hp }}/{{ campaign.objective.maxHp }}</span>
          </div>
          <span class="boss-bar">
            <span :style="{ width: `${(campaign.objective.hp / campaign.objective.maxHp) * 100}%` }"></span>
          </span>
        </div>
      </section>

      <div class="hud hud-tools">
        <BattleSettings in-game />
        <button class="hud-exit panel" aria-label="返回大厅" title="返回大厅" @click="backToLobby">
          <AppIcon name="arrow-left" :size="16" />
          <span>大厅</span>
        </button>
        <div v-if="report.streak >= 2 && now < report.streakUntil" class="streak"
          :class="{ blazing: report.streak >= 5 }" aria-label="个人连杀，4 秒内继续击败目标可延长连杀">
          <AppIcon name="flame" :size="16" /> 个人连杀 <b>×{{ report.streak }}</b>
          <small>{{ (Math.min(4000, report.streakUntil - now) / 1000).toFixed(1) }}s</small>
          <i :style="{ transform: 'scaleX(' + Math.min(1, (report.streakUntil - now) / 4000) + ')' }" />
        </div>
      </div>

      <TouchControls v-if="touchMode && !inCamp && !campaign?.draftOpen" :input="virtualInput" :label="attackText" :icon="attackIcon" />
      <ActionBar v-if="actions.length && !campaign?.draftOpen" :slots="actions" :touch="touchMode" @press="pressAction" />

      <section v-else-if="!touchMode" class="hud hud-keys panel" aria-label="操作说明">
        <div class="key-group">
          <div class="keys">
            <kbd :class="{ on: pressed.has('W') }" class="k-w">W</kbd>
            <kbd :class="{ on: pressed.has('A') }" class="k-a">A</kbd>
            <kbd :class="{ on: pressed.has('S') }" class="k-s">S</kbd>
            <kbd :class="{ on: pressed.has('D') }" class="k-d">D</kbd>
          </div>
          <span class="keys-label">移动</span>
        </div>
        <span class="key-divider"></span>
        <div class="key-group">
          <span class="mouse" :class="{ on: pressed.has('mouse') }" aria-hidden="true">
            <AppIcon name="mouse" :size="22" />
          </span>
          <div class="keys-text">
            <span class="keys-label">鼠标瞄准</span>
            <span class="keys-label">左键 / <kbd :class="{ on: pressed.has('1') }" class="k-inline">1</kbd> {{ attackText }}</span>
          </div>
        </div>
      </section>

      <TransitionGroup name="toast" tag="div" class="toasts" aria-live="polite">
        <div v-for="t in toasts" :key="t.id" class="toast panel">{{ t.text }}</div>
      </TransitionGroup>

      <Transition name="banner">
        <div v-if="banner" :key="banner.title" class="banner dispatch" :class="banner.tone" role="status">
          <div class="dispatch-crest" aria-hidden="true">
            <i></i><AppIcon :name="bossMode ? 'skull' : 'flag'" :size="14" />{{ bossMode ? '首领挑战' : '荒野远征' }}<i></i>
          </div>
          <p class="banner-title">{{ banner.title }}</p>
          <p class="banner-desc">{{ banner.desc }}</p>
          <p v-if="campaign?.phase === 'intro' && !bossMode && campaign.level === 1 && !report.falls" class="banner-tip">
            {{ touchMode ? '左手移动，轻点右摇杆自动瞄准，拖动可指定方向' : 'WASD 移动 · 鼠标瞄准 · 左键攻击' }}
          </p>
          <p v-if="campaign?.phase === 'failed' && fatalHit" class="banner-tip">倒下前最后一击：{{ fatalHit }}</p>
          <p class="banner-count">{{ banner.count }}</p>
        </div>
      </Transition>

      <Transition name="death">
        <div v-if="death && arena?.phase !== 'finished'" class="death-overlay" role="status">
          <p class="death-title">{{ campaign ? '你倒下了' : '你被击败了' }}</p>
          <p class="death-by">击败你的是 <strong>{{ death.killer }}</strong></p>
          <div v-if="report.recent.length" class="hit-log">
            <span>倒下前 5 秒 · 最近受击</span>
            <span v-for="(hit,i) in report.recent" :key="i">{{ hit.source }} <b>−{{ hit.amount }}</b></span>
          </div>
          <div v-if="mode === 'team'" class="team-recap"><BattleSummary :log="report" /></div>
          <p class="death-count">
            <span>{{ deathLeft }}</span> 秒后{{ campaign ? '原地复活' : '复活' }}
          </p>
          <p v-if="campaign && teammates.length" class="death-rescue" :class="{ active: death.rescue > 0 }">
            <template v-if="death.rescue > 0">队友正在救你… {{ Math.round(death.rescue * 100) }}%</template>
            <template v-else>队友站到你倒下的地方，就能把你原地救起来</template>
          </p>
        </div>
      </Transition>

      <Transition name="fade">
        <div v-if="campaign?.phase === 'complete'" class="victory">
          <div class="victory-card panel" role="dialog" aria-labelledby="victory-title">
            <span class="trophy"><AppIcon name="trophy" :size="30" /></span>
            <h2 id="victory-title">{{ bossMode ? '首领讨伐成功' : '通关！' }}</h2>
            <p v-if="bossMode" class="victory-time">{{ campaign.levelName }} · 用时 {{ formatTime(campaign.elapsedMs) }}</p>
            <p v-else class="victory-time">
              {{ campaign.startLevel > 1 ? `第 ${campaign.startLevel}~${campaign.levelCount} 关` : `${campaign.levelCount} 关` }}全部完成 · 用时
              {{ formatTime(campaign.elapsedMs) }}
            </p>
            <p v-if="run?.earnedClear === false" class="victory-time">未获得最后一关奖励。请实际参战，并在过关时保持在线。</p>
            <p v-if="run?.rewardPending" class="victory-time" role="status">存档待确认，奖励将在保存成功后到账。</p>
            <BattleSummary :log="report" :cooperative="showRescues" />
            <p v-for="(drop,i) in run?.loot" :key="i" class="drop" :class="{ legendary: drop.startsWith('传说 · ') }">首领掉落 · {{ drop }}</p>
            <div v-if="loot" class="boss-drop" :style="{ '--rarity': GEAR_COLORS[gearInfo(loot.id).tier] }">
              <GearIcon :id="loot.id" :size="54" />
              <div>
                <strong>{{ gearInfo(loot.id).name }}</strong> · 已存入背包
                <div>{{ describeGear(loot) }}</div>
              </div>
            </div>
            <p v-if="earned.gold || earned.diamonds" class="victory-earned">
              这一趟赚到
              <span class="money gold"><AppIcon name="coin" :size="13" />{{ earned.gold }}</span>
              <span class="money diamond"><AppIcon name="gem" :size="13" />{{ earned.diamonds }}</span>
            </p>
            <ol class="ranking">
              <li v-for="(m, i) in ranking" :key="m.id" :class="{ me: m.self }">
                <span class="rank">{{ i + 1 }}</span>
                <AppIcon :name="roleInfo(m.role).icon" :size="14" :style="{ color: roleInfo(m.role).css }" />
                <span class="rank-name">{{ m.name }}</span>
                <span class="rank-kills">击败 {{ m.kills }}</span>
              </li>
            </ol>
            <div class="overlay-actions">
              <button v-if="!campaign.host || campaign.host===playerName" class="btn btn-primary" @click="restartCampaign">
                <AppIcon name="refresh" :size="16" />
                {{ bossMode ? '再次挑战' : '再闯一次' }}
              </button>
              <button v-if="loot" class="btn btn-ghost" @click="router.replace({ name:'lobby', query:{ gear: loot.uid } })">
                回大厅配装
              </button>
              <button v-else class="btn btn-ghost" @click="backToLobby">返回大厅</button>
            </div>
          </div>
        </div>
      </Transition>
    </template>

    <Transition name="fade">
      <div v-if="status !== 'playing'" class="overlay">
        <ForestBackdrop />
        <div class="overlay-card panel">
          <template v-if="status === 'connecting'">
            <span class="spinner big"></span>
            <h2>{{ retryCount ? '正在重回战场' : '正在进入荒野' }}</h2>
            <p role="status">{{ retryCount ? '网络中断，正在重连原房间 · ' + retryCount + '/' + retryDelays.length : '连接服务器中…' }}</p>
            <button v-if="retryCount" class="btn btn-ghost" @click="backToLobby">取消并返回大厅</button>
          </template>
          <template v-else>
            <span class="error-icon"><AppIcon name="alert" :size="26" /></span>
            <h2>{{ rejected ? '无法加入' : '连接失败' }}</h2>
            <p>{{ errorMsg }}</p>
            <div class="overlay-actions">
              <button v-if="!rejected" class="btn btn-primary" @click="start">
                <AppIcon name="refresh" :size="16" />
                重新连接
              </button>
              <button class="btn" :class="rejected ? 'btn-primary' : 'btn-ghost'" @click="backToLobby">
                返回大厅
              </button>
            </div>
          </template>
        </div>
      </div>
    </Transition>
  </main>
</template>

<style scoped>
.game-page {
  position: relative;
  height: 100%;
  overflow: hidden;
  background: var(--bg);
  /* 触屏摇杆离屏幕边缘的距离：随屏幕大小变化，手机横屏和平板上手指不用伸到最边上；技能栏、队友列表跟着摇杆走 */
  --stick-gap-x: clamp(28px, 6vw, 88px);
  --stick-gap-y: clamp(24px, 7vh, 64px);
  /* 禁止触屏上的滚动、缩放和长按菜单，避免操作时页面跟着动 */
  touch-action: none;
  user-select: none;
  -webkit-user-select: none;
  -webkit-touch-callout: none;
}

.game-page.lean :deep(.panel) { backdrop-filter: none; -webkit-backdrop-filter: none }
.game-container {
  position: absolute;
  inset: 0;
}
.game-container :deep(canvas) { display:block; width:100% !important; height:100% !important }

/* 画面四周压暗，增强氛围并让 HUD 更易读 */
.vignette {
  position: absolute;
  inset: 0;
  pointer-events: none;
  background: radial-gradient(ellipse at center, transparent 55%, rgba(5, 8, 6, 0.55) 100%);
}
.vignette.danger {
  background: radial-gradient(ellipse at center, transparent 57%, rgba(155, 21, 36, .48) 100%);
  box-shadow: inset 0 0 16px #ff4b4659;
}

.hud {
  position: absolute;
  z-index: 10;
}

/* 左上：玩家信息 */
.hud-player {
  top: 16px;
  left: 16px;
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 10px 16px 10px 10px;
}

.avatar {
  display: grid;
  place-items: center;
  flex-shrink: 0;
  width: 44px;
  height: 44px;
  border-radius: 50%;
  border: 2.5px solid;
  background: rgba(0, 0, 0, 0.3);
}

.player-name {
  display: flex;
  align-items: center;
  gap: 7px;
  font-weight: 700;
  font-size: 15px;
}

.name-text {
  max-width: 150px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.role-tag,
.team-tag {
  flex-shrink: 0;
  display: inline-flex;
  align-items: center;
  gap: 3px;
  padding: 1px 7px;
  border-radius: 999px;
  font-size: 11px;
  font-weight: 600;
}

.role-tag {
  border: 1px solid;
  background: rgba(0, 0, 0, 0.25);
}

.team-tag.red {
  color: #ffb8ab;
  background: rgba(229, 96, 79, 0.22);
}

.team-tag.blue {
  color: #b0d0ff;
  background: rgba(79, 143, 229, 0.22);
}

.hp-row {
  display: flex;
  align-items: center;
  gap: 6px;
  margin-top: 5px;
}

.hp-icon {
  color: #f0806b;
  flex-shrink: 0;
}

.hp-bar {
  position: relative;
  width: 120px;
  height: 7px;
  border-radius: 999px;
  overflow: hidden;
  background: rgba(0, 0, 0, 0.45);
  border: 1px solid var(--border);
}

.hp-fill {
  position: absolute;
  inset: 0 auto 0 0;
  border-radius: 999px;
  transition: width 0.2s ease, background 0.2s;
}

.hp-text {
  min-width: 36px;
  font-family: var(--mono);
  font-size: 11px;
  font-variant-numeric: tabular-nums;
  color: var(--text-muted);
}

/* 左侧队友列表，闯关时可点击定位。 */
.hud-party {
  top: 112px;
  left: 16px;
  display: flex;
  flex-direction: column;
  gap: 3px;
  padding: 4px;
  width: 168px;
  background: linear-gradient(115deg, #102328f2, #101b21ce);
  border: 1px solid #96ccb442;
  box-shadow: 0 5px 18px #03101745;
}

.member {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 5px 7px;
  border: 1px solid transparent;
  border-radius: 9px;
  color: #e7f8ee;
  background: transparent;
  font-weight: 600; line-height: 1.25;
  font-size: 12px;
  text-align: left;
  --guide: #91d0c3;
}
button.member { cursor:pointer }
button.member:hover, button.member:focus-visible { background:#b6fff112 }
.member[aria-pressed=true] {
  --guide: #77ffde;
  background: linear-gradient(105deg,#21807275,#17374742);
  border-color:#6beace80;
}
.member.down { --guide:#ffd196; background:linear-gradient(105deg,#7a402da6,#53271e48) }
.member-compass {
  display:grid; place-items:center; height:23px; width:23px; border-radius:50%;
  color:var(--guide); border:1px solid currentColor; background:#0a1b22;
  box-shadow: inset 0 0 6px #69f3d524;
}
.relay {
  position:relative; display:flex; align-items:center; gap:5px; overflow:hidden;
  font-size:11px; padding:5px 7px; border-radius:5px; background:#3a3152; color:#f1d7ff;
}
.relay.ready { background:#10493f; color:#88ffdb }
.relay b { margin-left:auto; color:#ffe69b; font:700 14px var(--mono) }
.relay i { position:absolute; left:0; bottom:0; height:2px; width:100%; transform-origin:left; background:currentColor }
.member-compass svg { width:19px; height:19px }
.member-compass i { width:5px; height:5px; border-radius:50%; background:currentColor }
.member-info { flex:1; min-width:0; display:grid; gap:4px }
.member-name { overflow:hidden; white-space:nowrap; text-overflow:ellipsis }
.member-range { color:var(--guide); font-size:11px; font-variant-numeric:tabular-nums }
.mini-bar { position:relative; height:4px; border-radius:4px; overflow:hidden; background:#051313 }
.mini-bar span {
  position:absolute; inset:0 auto 0 0; border-radius:4px;
  background:linear-gradient(90deg,#3db890,#b8fda3); transition:width .16s;
}
.member-down { font-size:11px; color:#ffcc91; font-variant-numeric:tabular-nums }
.member-down.rescuing { color:#97ffcb }
@media(max-height:520px) {
  .hud-party { width:143px; padding:2px; gap:1px }
  .member { padding:2px 4px; gap:5px; font-size:11px }
  .member-info { gap:2px }
  .member-down { font-size:10px }
}
.hud-score {
  top: 16px;
  left: 50%;
  transform: translateX(-50%);
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 8px 16px;
}

.score-team {
  font-size: 13px;
  font-weight: 600;
  color: var(--text-muted);
  padding-bottom: 2px;
  border-bottom: 2px solid transparent;
}

.score-team.mine.red {
  color: #ffb8ab;
  border-color: #e5604f;
}

.score-team.mine.blue {
  color: #b0d0ff;
  border-color: #4f8fe5;
}

.score-num {
  min-width: 24px;
  text-align: center;
  font-family: var(--mono);
  font-size: 22px;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
}

.score-num.red {
  color: #ff9b8c;
}

.score-num.blue {
  color: #8fbcff;
}

.score-sep {
  color: var(--text-faint);
}

/* 顶部居中：关卡进度（闯关模式） */
.hud-level {
  top: 16px;
  left: 50%;
  transform: translateX(-50%);
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 4px;
  padding: 8px 18px;
  min-width: 240px;
}

.level-title {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 14px;
  font-weight: 700;
  white-space: nowrap;
  color: var(--accent);
}

.level-meta {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 12px;
  color: var(--text-muted);
}

.enemies {
  display: inline-flex;
  align-items: center;
  gap: 4px;
}

.boss-warning {
  position:absolute; z-index:12; pointer-events:none; top:27%; left:50%; width:min(94vw,620px);
  text-align:center; padding:9px 8px; color:#ffda99; transform:translateX(-50%);
  background:linear-gradient(90deg,transparent,#4c1019e8 23%,#220d18f5 50%,#4c1019e8 77%,transparent);
  border-block:2px solid; border-image:linear-gradient(90deg,transparent,#eb6238,#ffe79f,#eb6238,transparent) 1;
  text-shadow:0 0 14px #ff572c; animation:arrival 3s both;
}
.boss-warning div { display:flex; align-items:center; justify-content:center; gap:13px; font-size:clamp(17px,3.6vw,24px); font-weight:900; letter-spacing:5px }
.boss-warning strong { color:#fff3de; font-size:clamp(13px,2vw,18px); letter-spacing:2px }
.drop { color:#ffce78; font-weight:700 }
.drop.legendary { color:#ffdf89; text-shadow:0 0 10px #ffac4099 }
.boss-warning.still { animation:none }
@keyframes arrival {
  0% { opacity:0; transform:translateX(-50%) scaleX(.54) }
  9%,80% { opacity:1; transform:translateX(-50%) }
  100% { opacity:0; transform:translate(-50%,-14px) }
}
@media(prefers-reduced-motion:reduce) { .boss-warning { animation:none } }
@media(max-height:480px) { .boss-warning { top:24%; padding:2px; line-height:1.1 } .boss-warning div { font-size:16px } }
.boss {
  width: 100%;
  margin-top: 4px;
}

.boss-head {
  display: flex;
  justify-content: space-between;
  font-size: 12px;
  font-weight: 600;
  color: #ffc9a8;
  margin-bottom: 3px;
}

.enraged {
  margin-left: 6px;
  padding: 0 5px;
  border-radius: 4px;
  font-size: 10.5px;
  color: #fff;
  background: var(--danger);
  animation: enraged-pulse 0.8s ease-in-out infinite alternate;
}

@keyframes enraged-pulse {
  to {
    opacity: 0.55;
  }
}

.boss-hp {
  font-family: var(--mono);
  font-variant-numeric: tabular-nums;
}

.boss-bar {
  position: relative;
  display: block;
  height: 8px;
  border-radius: 999px;
  overflow: hidden;
  background: rgba(0, 0, 0, 0.5);
  border: 1px solid rgba(255, 140, 90, 0.35);
}

.boss-bar span {
  position: absolute;
  inset: 0 auto 0 0;
  background: linear-gradient(90deg, #e2523c, #f2924a);
  transition: width 0.2s;
}

.light-progress { color: #71f6e4; font-size: 12px; white-space: nowrap }
.lamp {
  position: relative; isolation: isolate; overflow: hidden; min-width: 32px; border-radius: 5px;
  background: #0c2137; border: 1px solid #3e757f; text-align: center; line-height: 17px;
}
.lamp i { position: absolute; inset: 0 auto 0 0; z-index: -1; background: #166966; transition: width .11s linear }
.lamp b { font-size: 10px; color: #e6fffe }
.lamp.lit { border-color: #ffd777 }
.lamp.lit i { background: #986028 }
.survive {
  font-family: var(--mono);
  font-weight: 700;
  color: #ff8a7a;
}

.crystal .boss-head {
  color: #a8e6ff;
}

.crystal .boss-head span:first-child {
  display: inline-flex;
  align-items: center;
  gap: 4px;
}

.crystal .boss-bar {
  border-color: rgba(120, 210, 255, 0.4);
}

.crystal .boss-bar span {
  background: linear-gradient(90deg, #3fa8e8, #8fe4ff);
}

.money {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  font-family: var(--mono);
  font-weight: 700;
  font-variant-numeric: tabular-nums;
}

.money.gold {
  color: #f2c14e;
}

.money.diamond {
  color: #8fd4ff;
}

.victory-earned {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 10px;
  margin: 12px 0 0;
  font-size: 13px;
  color: var(--text-muted);
}

.player-meta {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-top: 4px;
  font-size: 12px;
  color: var(--text-muted);
}

.online {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}

.online-dot {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: var(--success);
  box-shadow: 0 0 0 3px rgba(130, 212, 108, 0.18);
}

.sep {
  width: 1px;
  height: 10px;
  background: var(--border-strong);
}

.coords {
  font-family: var(--mono);
  font-variant-numeric: tabular-nums;
}

.kills {
  color: var(--accent);
  font-variant-numeric: tabular-nums;
}

/* 右上：战斗反馈与退出 */
.hud-tools {
  top: 16px;
  right: 16px;
  display: flex;
  align-items: center;
  gap: 6px;
}
.hud-tools:has(.expanded) { z-index:17 }
.streak {
  position: absolute; top: calc(100% + 7px); right: 0; pointer-events: none;
  display: flex; align-items: center; gap: 5px; padding: 4px 10px;
  background: linear-gradient(95deg, #4c271cf0, #1e1724eb); color: #ffce69;
  font-size: 13px; white-space: nowrap; border: 1px solid #f3a94785; border-radius: 8px;
}
.streak b { color: #fff1ba; font: bold 18px var(--mono) }
.streak small { font:11px var(--mono); color:#ffe5c4 }
.streak.blazing { border-color:#ffbd51; background:linear-gradient(95deg,#962e16,#4b201d) }
.streak i { position:absolute; left:4%; width:92%; bottom:0; height:2px; background:#ffe28c; transform-origin:left }
@media(max-width:440px) {
  .streak small { display:none }
  .hud-player .avatar,.hud-player .role-tag { display:none }
  .hud-player { max-width:calc(100vw - 114px) }
  .player-info { min-width:0 }
  .player-meta,.run-slots { flex-wrap:wrap }
  .streak { padding:3px 5px; font-size:11px }
  .streak b { font-size:14px }
}
.hud-exit {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  padding: 9px 14px;
  color: var(--text-muted);
  font-size: 13px;
  cursor: pointer;
  transition: color 0.15s, border-color 0.15s;
}

.hud-exit:hover {
  color: var(--text);
  border-color: var(--border-strong);
}

/* 左下：按键提示 */
.hud-keys {
  left: 16px;
  bottom: 16px;
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 10px 14px;
  animation: settle 1s ease 6s forwards;
}

.hud-keys:hover {
  animation: none;
}

@keyframes settle {
  to {
    opacity: 0.45;
  }
}

.key-group {
  display: flex;
  align-items: center;
  gap: 10px;
}

.key-divider {
  width: 1px;
  align-self: stretch;
  background: var(--border-strong);
}

.k-inline {
  display: inline-grid;
  width: 20px;
  height: 20px;
  border-bottom-width: 2px;
  font-size: 11px;
  vertical-align: middle;
}

.mouse {
  display: grid;
  place-items: center;
  width: 34px;
  height: 46px;
  border-radius: 8px;
  color: var(--text-muted);
  transition: color 0.08s, background 0.08s;
}

.mouse.on {
  color: var(--accent);
  background: rgba(234, 169, 68, 0.12);
}

.keys-text {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.keys {
  display: grid;
  grid-template-columns: repeat(3, 28px);
  grid-template-rows: repeat(2, 28px);
  gap: 4px;
}

.k-w {
  grid-column: 2;
  grid-row: 1;
}
.k-a {
  grid-column: 1;
  grid-row: 2;
}
.k-s {
  grid-column: 2;
  grid-row: 2;
}
.k-d {
  grid-column: 3;
  grid-row: 2;
}

kbd {
  display: grid;
  place-items: center;
  border-radius: 6px;
  border: 1px solid var(--border-strong);
  border-bottom-width: 3px;
  background: rgba(236, 232, 220, 0.06);
  color: var(--text-muted);
  font-family: var(--mono);
  font-size: 12px;
  font-weight: 700;
  transition: background 0.08s, color 0.08s, transform 0.08s, border-color 0.08s;
}

kbd.on {
  background: var(--accent);
  border-color: #b9802a;
  color: var(--accent-ink);
  transform: translateY(1px);
}

.keys-label {
  font-size: 13px;
  color: var(--text-muted);
}

/* 顶部居中：进出提示，放在比分 / 关卡信息下面 */
.toasts {
  position: absolute;
  top: 72px;
  left: 50%;
  z-index: 10;
  transform: translateX(-50%);
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 8px;
  pointer-events: none;
}

.campaign .toasts {
  top: 92px;
}

.campaign.boss-on .toasts {
  top: 132px;
}

.toast {
  padding: 8px 16px;
  font-size: 13px;
  white-space: nowrap;
}

.toast-enter-active,
.toast-leave-active {
  transition: opacity 0.3s, transform 0.3s;
}

.toast-enter-from,
.toast-leave-to {
  opacity: 0;
  transform: translateY(-8px);
}

/* 闯关阶段横幅：不拦截操作 */
.banner {
  position: absolute;
  top: 26%;
  left: 50%;
  z-index: 14;
  transform: translateX(-50%);
  width: max-content;
  max-width: calc(100% - 32px);
  text-align: center;
  pointer-events: none;
}

.banner p {
  margin: 0;
}

.banner-title {
  font-size: 34px;
  font-weight: 800;
  letter-spacing: 4px;
  color: #fff3d6;
  text-shadow: 0 3px 18px rgba(0, 0, 0, 0.7), 0 0 28px rgba(234, 169, 68, 0.45);
}

.banner.good .banner-title {
  color: #d9ffc9;
  text-shadow: 0 3px 18px rgba(0, 0, 0, 0.7), 0 0 28px rgba(130, 212, 108, 0.55);
}

.banner.bad .banner-title {
  color: #ffd2c8;
  text-shadow: 0 3px 18px rgba(0, 0, 0, 0.7), 0 0 28px rgba(240, 96, 79, 0.6);
}

.banner-desc {
  margin-top: 8px !important;
  font-size: 15px;
  color: var(--text);
  text-shadow: 0 2px 8px rgba(0, 0, 0, 0.8);
}
.banner-tip { margin-top:6px !important; color:#aaf6e2; font-size:13px; text-shadow:0 1px 4px #000 }

.banner-count {
  display: inline-block;
  margin-top: 12px !important;
  padding: 5px 14px;
  border-radius: 999px;
  background: rgba(0, 0, 0, 0.45);
  border: 1px solid var(--border-strong);
  font-size: 13px;
  color: var(--accent);
  font-variant-numeric: tabular-nums;
}

.banner-enter-active {
  transition: opacity 0.35s, transform 0.35s cubic-bezier(0.2, 1.4, 0.4, 1);
}

.banner-leave-active {
  transition: opacity 0.25s;
}

.banner-enter-from {
  opacity: 0;
  transform: translateX(-50%) scale(1.2);
}

.banner-leave-to {
  opacity: 0;
}

/* 被击败遮罩：不拦截操作，只做提示 */
.death-overlay {
  position: absolute;
  inset: 0;
  z-index: 15;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 10px;
  padding: 16px;
  text-align: center;
  pointer-events: none;
  background: radial-gradient(ellipse at center, rgba(40, 6, 4, 0.35), rgba(70, 10, 6, 0.75));
}

.death-overlay p {
  margin: 0;
}

.death-title {
  font-size: 36px;
  font-weight: 800;
  letter-spacing: 8px;
  margin-right: -8px;
  color: #ffd9cf;
  text-shadow: 0 4px 24px rgba(240, 80, 50, 0.6);
}

.death-by {
  font-size: 15px;
  color: var(--text-muted);
}

.death-by strong {
  color: var(--text);
}

.team-recap,.hit-log { width:min(340px,100%) }
.hit-log {
  display:flex; align-items:center; flex-wrap:wrap; justify-content:center; gap:4px 10px;
  background:#1f1119c9; color:#ffdfcf; border-radius:8px; padding:6px 10px; font-size:12px;
}
.hit-log b { color:#ff9482; font-family:var(--mono) }
@media (max-height:430px) { .team-recap { display:none } }

.death-count {
  margin-top: 8px !important;
  padding: 8px 18px;
  border-radius: 999px;
  background: rgba(0, 0, 0, 0.35);
  border: 1px solid var(--border-strong);
  font-size: 14px;
  color: var(--text-muted);
}

.death-count span {
  color: var(--accent);
  font-weight: 700;
  font-family: var(--mono);
}

.death-rescue {
  font-size: 13px;
  color: var(--text-muted);
}

.death-rescue.active {
  color: #9be37a;
  font-weight: 700;
}

.death-enter-active {
  transition: opacity 0.35s;
}

.death-enter-active .death-title {
  transition: transform 0.35s cubic-bezier(0.2, 1.4, 0.4, 1);
}

.death-leave-active {
  transition: opacity 0.25s;
}

.death-enter-from,
.death-leave-to {
  opacity: 0;
}

.death-enter-from .death-title {
  transform: scale(1.3);
}

/* 通关结算 */
.victory {
  position: absolute;
  inset: 0;
  z-index: 18;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 16px;
  background: radial-gradient(ellipse at center, rgba(40, 32, 8, 0.45), rgba(5, 8, 6, 0.8));
}

.victory-card {
  width: 100%;
  max-width: 420px;
  max-height: 100%;
  overflow-y: auto;
  touch-action: pan-y;
  display: flex;
  flex-direction: column;
  align-items: center;
  text-align: center;
  padding: 28px 22px 24px;
  background: var(--surface-strong);
  box-shadow: var(--shadow);
}

.trophy {
  flex: none;
  display: grid;
  place-items: center;
  width: 60px;
  height: 60px;
  border-radius: 50%;
  color: var(--accent);
  background: rgba(234, 169, 68, 0.14);
  border: 1px solid rgba(234, 169, 68, 0.4);
  box-shadow: 0 0 32px rgba(234, 169, 68, 0.35);
}

.victory-card h2 {
  margin: 14px 0 4px;
  font-size: 26px;
  letter-spacing: 6px;
  margin-right: -6px;
}

.victory-time {
  margin: 0;
  font-size: 13px;
  color: var(--text-muted);
}

.ranking {
  list-style: none;
  width: 100%;
  margin: 18px 0 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.ranking li {
  display: flex;
  align-items: center;
  gap: 9px;
  padding: 8px 12px;
  border-radius: var(--radius-sm);
  background: rgba(236, 232, 220, 0.04);
  border: 1px solid var(--border);
  font-size: 14px;
}

.ranking li.me {
  border-color: rgba(234, 169, 68, 0.5);
  background: rgba(234, 169, 68, 0.08);
}

.rank {
  width: 18px;
  font-family: var(--mono);
  font-weight: 700;
  color: var(--text-faint);
}

.rank-name {
  flex: 1;
  text-align: left;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.rank-kills {
  font-size: 12px;
  color: var(--text-muted);
  font-variant-numeric: tabular-nums;
}

/* 连接中 / 断线遮罩 */
.overlay {
  position: absolute;
  inset: 0;
  z-index: 20;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 16px;
}

.overlay-card {
  position: relative;
  width: 100%;
  max-width: 360px;
  display: flex;
  flex-direction: column;
  align-items: center;
  text-align: center;
  padding: 32px 24px 28px;
  background: var(--surface-strong);
  box-shadow: var(--shadow);
}

.overlay-card h2 {
  margin: 16px 0 6px;
  font-size: 19px;
  letter-spacing: 1px;
}

.overlay-card p {
  margin: 0;
  font-size: 14px;
  color: var(--text-muted);
}

.spinner.big {
  width: 34px;
  height: 34px;
  border-width: 3px;
  color: var(--accent);
}

.error-icon {
  display: grid;
  place-items: center;
  width: 52px;
  height: 52px;
  border-radius: 50%;
  color: var(--danger);
  background: rgba(240, 128, 107, 0.12);
  border: 1px solid rgba(240, 128, 107, 0.3);
}

.overlay-actions {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: 10px;
  margin-top: 22px;
}

.fade-enter-active,
.fade-leave-active {
  transition: opacity 0.4s;
}

.fade-enter-from,
.fade-leave-to {
  opacity: 0;
}

/* 窄屏：比分 / 关卡信息移到第二行，避免与玩家信息重叠；队友列表移到左下（触屏按键上方） */
@media (max-width: 720px) {
  .hud-score,
  .hud-level {
    top: 96px;
    padding: 6px 14px;
  }

  .score-num {
    font-size: 18px;
  }

  .toasts {
    top: 146px;
  }

  .campaign .toasts {
    top: 166px;
  }

  .campaign.boss-on .toasts {
    top: 204px;
  }

  .hud-party {
    top: auto;
    bottom: calc(var(--stick-gap-y, 20px) + 180px);
    left: 12px;
    min-width: 0;
  }

  .banner {
    top: 34%;
  }

  .banner-title {
    font-size: 26px;
  }

  .coords,
  .coords-sep {
    display: none;
  }
}

@media (max-width: 520px) {
  .hud-player {
    top: 12px;
    left: 12px;
    padding: 8px 12px 8px 8px;
  }

  .hud-tools {
    top: 12px;
    right: 12px;
  }
  .hud-exit { padding: 6px }

  .hud-exit span {
    display: none;
  }

  .name-text {
    max-width: 90px;
  }

  .hp-bar {
    width: 92px;
  }
}
.victory-card .ranking + button { margin-top:18px }
.duo-score { background:linear-gradient(100deg,#391e2df5,#121b30fa 44%,#121b30fa 56%,#162f50f5) }
.duo-clock { display:grid; justify-items:center; padding:0 10px; border-inline:1px solid var(--border); min-width:64px }
.duo-clock strong { color:var(--accent); font:700 16px var(--mono) }
.duo-clock small { font-size:11px; color:var(--text-muted) }
.duo-result { display:flex; align-items:center; justify-content:center; gap:12px; margin:10px 0 }
.arena-score { white-space:nowrap; max-width:96vw; font: bold 16px var(--mono) }
.arena-score strong { color:var(--accent) }
.arena-score span { display:flex; align-items:center; gap:5px }
.arena-score b { font:600 13px var(--font); color:var(--text); overflow:hidden; text-overflow:ellipsis; max-width: min(6em,10vw) }
@media(max-width:1080px) {
  .arena-score,.duo-score { top:96px; gap:8px; padding:7px 10px }
}
@media(max-height:520px) {
  .hud-player { top:8px; left:8px; padding:5px 8px }
  .player-meta,.hud-player .avatar,.hud-player .team-tag,.hud-player .role-tag { display:none }
  .hud-score,.hud-level { top:8px; padding:6px 9px; gap:6px }
  .hud-score small { display:none }
  .arena-score b { max-width:5vw }
  .game-page { --stick-gap-y:12px; --stick-gap-x:20px }
  .hud-tools { top:8px; right:8px }
  .hud-exit { padding:6px }
  .hud-exit span { display:none }
  .victory { overflow:auto; align-items:safe center }
  .victory-card { padding:14px }
  .trophy { display:none }
  .toasts { top:64px }
}
@media(max-width:620px) and (max-height:520px) {
  .hud-score,.hud-level { top:62px }
}
.run-slots,.run-slots span { display:flex; align-items:center; gap:5px; color:#87e6d1; font-size:11px }
.run-slots { gap:10px }
.game-page.camping,.game-page:has(.victory),.game-page:has(.draft) { touch-action:pan-y }
@media (max-height:520px) { .run-slots { display:none } }
@media (max-width:1080px) and (min-height:521px) { .campaign .hud-level { top:114px } }
.challenge .boss-bar { height:11px }

/* 关卡揭幕：和常驻进度共用屏幕顶部，不挡准星、角色、救援和摇杆。 */
.dispatch {
  --foil:#f8d898;
  top:16px; width:min(480px,calc(100% - 730px)); padding:12px 24px 14px;
  border:1px solid #e9c68a9c; border-radius:10px 10px 26px 26px;
  background:radial-gradient(ellipse at 50% -55%, #4d807dd6, transparent 72%),
    linear-gradient(120deg,#0a2229ed,#102432f5 55%,#10232beb);
  box-shadow:0 8px 30px #07172444,inset 0 0 0 3px #0d2029,inset 0 0 0 4px #d4ae643d;
  text-wrap:balance;
}
.challenge .dispatch {
  --foil:#ffe3ac;
  background:radial-gradient(ellipse at 50% -50%,#815184de,transparent 72%),linear-gradient(120deg,#17223af5,#251d39f5);
}
.dispatch.good { --foil:#c6f8b0 }
.dispatch.bad { --foil:#ffaf98 }
.dispatch-crest {
  display:flex; align-items:center; justify-content:center; gap:7px;
  color:var(--foil); font-size:11px; font-weight:700; letter-spacing:3px;
}
.dispatch-crest i { height:1px; flex:1; max-width:70px; background:linear-gradient(90deg,transparent,var(--foil)) }
.dispatch-crest i:last-child { transform:rotate(180deg) }
.dispatch .banner-title { margin-top:4px; font-size:clamp(20px,1.8vw,26px); letter-spacing:2px }
.dispatch .banner-desc { margin-top:4px !important; font-size:14px; line-height:1.55; color:#f4faf4 }
.dispatch .banner-count { margin-top:9px !important; color:var(--foil); padding:3px 14px; border-color:#edcd895e; font-size:12px }
.dispatch .banner-tip { font-size:12px; margin-top:3px !important }
.game-page:has(.banner) .toasts { top:auto; bottom:18%; max-width:60% }
.game-page:has(.dispatch) .hud-level { visibility:hidden }
.game-page.touch:has(.banner) .toasts { bottom:28%; max-width:70% }
@media(max-width:440px) and (min-height:521px) {
  .hud-party { width: min(148px,43vw); left:7px; padding:2px; gap:1px }
  .member { padding:4px; gap:5px; font-size:11px }
  .member-info { gap:2px }
  .member-down { font-size:10px }
  .relay { gap:3px; font-size:10px }
  .game-page.touch:has(.banner) .toasts { display:none }
}
.game-page.touch:has(.banner) .toast { white-space:normal; text-align:center }
.hud-player.panel,.hud-level.panel,.hud-score.panel {
  background:linear-gradient(125deg,#132836f7,#0a1c2eee);
  border-color:#a5d8c644; box-shadow:0 5px 18px #07172555,inset 0 1px #ffe3ab33;
}
@media(max-width:1100px) and (min-height:521px) {
  .dispatch { top:114px; width:min(450px,calc(100% - 40px)); padding:10px 18px }
  .dispatch .banner-title { font-size:20px }
  .dispatch .banner-desc { font-size:13px }
  .game-page:has(.banner) .toasts { bottom:19% }
}
@media(max-height:520px) {
  .dispatch { top:8px; left:calc(50% + 58px); width:min(440px,calc(100% - 346px)); padding:7px 14px; border-radius:10px }
  .dispatch .banner-title { font-size:16px; margin:0 }
  .dispatch .banner-desc { margin-top:2px !important; font-size:12px; line-height:1.3 }
  .dispatch .banner-count { margin-top:3px !important; padding:1px 8px; font-size:11px }
  .dispatch .dispatch-crest,.dispatch .banner-tip { display:none }
  .game-page:has(.banner) .toasts { bottom:5%; left:auto; right:10px; transform:none }
  .touch:has(.banner) .toasts { display:none }
  .hud-party { top:63px; left:8px; bottom:auto }
}
@media(max-width:640px) and (max-height:520px) {
  .dispatch { top:62px; left:50%; width:calc(100% - 20px) }
  .game-page:has(.dispatch) .hud-party { visibility:hidden }
}
@media(prefers-reduced-motion:reduce) {
  .banner-enter-active,.banner-leave-active,.mini-bar span { transition:none }
}
.strike-hint { color:#ffce87; font-weight:700; white-space:nowrap }
.braced .boss-head { color:#a6eaff }
.braced .boss-bar { border-color:#95dfff }
.braced .boss-bar span {
  background:repeating-linear-gradient(120deg,#487fc5 0 7px,#62bce5 7px 10px);
}
.challenge .boss-bar::after { content:''; position:absolute; inset:0; background:linear-gradient(90deg,transparent 33%,#231523 33% 33.8%,transparent 33.8% 66%,#231523 66% 66.8%,transparent 66.8%) }
.challenge .victory { overflow:auto; align-items:safe center; touch-action:pan-y }
.boss-drop {
  display:flex; gap:10px; align-items:center; text-align:left; width:100%;
  padding:12px; margin-top:14px; border:1px solid var(--rarity); border-radius:9px;
  background:linear-gradient(120deg,color-mix(in srgb,var(--rarity) 14%,#0a1025),#0a1025);
  font-size:12px; color:var(--text-muted); line-height:1.8;
}
.boss-drop svg { flex:none }
.boss-drop strong { font-size:17px; color:var(--rarity) }
</style>
