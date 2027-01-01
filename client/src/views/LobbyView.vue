<script setup lang="ts">
import { computed, defineAsyncComponent, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { soloTides, setSoloTides } from '@/game/siege/tides'
import type {
  AccountState,
  ClientMessage,
  GameMode,
  GoalResult,
  GearSlot,
  ItemId,
  LevelFeature,
  Role,
  RoomInfo,
  ShopKind,
  SkillId,
  TeamChoice,
  WaitingRoom,
} from '../../../shared/protocol'
import { GAME_CONFIG } from '../../../shared/config'
import { liveRoles as ROLE_STATS } from '@/net/GameClient'
import { ROOM_NAME_MAX_CHARS } from '../../../shared/rules'
import AppIcon from '@/components/AppIcon.vue'
import AvatarImage from '@/components/AvatarImage.vue'
import SwordPortrait from '@/components/SwordPortrait.vue'
import SwordGallery from '@/components/SwordGallery.vue'
import { isSwordHero, type SwordHero } from '@/game/animeHeroes'
import BossBriefing from '@/components/BossBriefing.vue'
import GearIcon from '@/components/GearIcon.vue'
import { GEAR_SLOTS, BOSS_NAMES, gearBonuses, gearInfo } from '@/game/gear'
import BagDialog from '@/components/BagDialog.vue'
import JourneyDialog from '@/components/JourneyDialog.vue'
import { readyCount } from '@/game/journey'
import BattleSettings from '@/components/BattleSettings.vue'
import RoomInvite from '@/components/RoomInvite.vue'
import DuoRoom from '@/components/DuoRoom.vue'
import {
  inviteQuery, joinable, locateReplay, rememberRoom, replayAttacker,
  replayRoom, roomKind, takeReplay,
} from '@/services/party'
import { lightEffects } from '@/game/feedback'
import { readChallenge, rememberTarget } from '@/game/siege/pact'
import { nights } from '@/game/siege/stream'
import type { NightMode } from '../../../shared/siege'
import { preloadSheets } from '@/game/siege/art'
import ShopDialog from '@/components/ShopDialog.vue'
import SiegeBriefing, { siegeMaps } from '@/components/SiegeBriefing.vue'
import SiegeIcon from '@/components/SiegeIcon.vue'
import WalletChips from '@/components/WalletChips.vue'
import ForestBackdrop from '@/components/ForestBackdrop.vue'
import { DEFAULT_ROLE, ROLES, attackKind, roleInfo } from '@/game/roles'
import { ownsRole, priceText } from '@/game/shop'
import { ALLY_CSS, TEAM_CSS, TEAM_NAMES } from '@/game/teams'
import { connectLobby, type LobbyConnection, type LobbyInfo, type LobbyStatus } from '@/net/GameClient'
import { getCurrentUser, logout } from '@/services/auth'
import { loadProfile, saveProfile } from '@/services/profile'

const router = useRouter()
const route = useRoute()
// 路由守卫保证进到大厅时已经登录
const user = getCurrentUser()!
const playerName = user.username
const canJoin = (room: RoomInfo) => joinable(room, playerName)

const profile = reactive(loadProfile())
const invite = computed(() => inviteQuery(route.query))
if (invite.value) profile.mode = invite.value.kind
watch(profile, () => saveProfile(profile), { deep: true })

const lobby = ref<LobbyInfo | null>(null)
const status = ref<LobbyStatus>('connecting')
const teamRoom = computed(() => lobby.value?.team)
const arenaSize = computed({
  get: () => profile.arenaSize ?? 2,
  set: (size: 2 | 3 | 4) => { profile.arenaSize = size },
})
const expedition = ref(false)
const bossMode = computed(() => profile.mode === 'boss')
const adventure = computed(() => bossMode.value || profile.mode === 'campaign')
const bossLevel = ref(1)
const arenaMode = computed(() => profile.mode === 'arena')
const duoMode = computed(() => arenaMode.value && arenaSize.value === 4)
const activeMode = computed(() => duoMode.value ? 'duo' : profile.mode)
const needsDuoUpdate = computed(() => duoMode.value && status.value === 'online' && !lobby.value?.supportsDuo)
const siegeMode = computed(() => profile.mode === 'siege')
const needsSiegeUpdate = computed(() => siegeMode.value && status.value === 'online' && !lobby.value?.supportsSiege)
const SiegeLesson = defineAsyncComponent(()=>import('@/components/SiegeLesson.vue'))
const lesson = ref(false)
const tidesEnabled = ref(soloTides)
watch(tidesEnabled, setSoloTides)
const siegeSize = ref<2 | 3>(2)
const nightMode = ref<NightMode>(0)
const siegeMap = ref<1 | 2 | 3 | 4 | 5>(1)
const createAsAttacker = ref(false)
const supportsBots = computed(() => siegeMode.value && lobby.value?.supportsSiegeBots && !needsSiegeUpdate.value)
// 第一个空位始终在房主对面。三人局才有第二位守护者，切回双人局时不计入。
const botSlots = ref([false, false])
const challenge=invite.value?undefined:readChallenge(route.query)
if (challenge) {
  profile.mode='siege'
  siegeMap.value=5
  siegeSize.value=challenge.team==='单守'?2:3
  botSlots.value=[true,challenge.team==='人机搭档']
  rememberTarget(challenge)
}
watch(()=>lobby.value?.supportsSiegeV4,on=>{
  if(on && challenge) nightMode.value=4
  else if(on===false && nightMode.value===4) nightMode.value=0
},{immediate:true})
const chosenNight=computed(()=>siegeMap.value===5 && !createAsAttacker.value &&
  lobby.value?.supportsSiegeV3 && (nightMode.value!==4 || lobby.value.supportsSiegeV4)
  ? nightMode.value : undefined)
function setNight(level:NightMode) {
  nightMode.value=level
  if(level===4) botSlots.value[0]=true
}
const otherSeats = computed(() => {
  const first = createAsAttacker.value ? '守护者' : '进攻者'
  return siegeSize.value === 2 ? [first] : [createAsAttacker.value ? '守护者 1' : first, '守护者 2']
})
const draftBots = computed(() => {
  const botAttacker = !createAsAttacker.value && botSlots.value[0]
  const total = botSlots.value.slice(0, siegeSize.value - 1).filter(Boolean).length
  return { botAttacker, botDefenders: total - Number(botAttacker) }
})
const rooms = computed(() => lobby.value?.rooms.filter(r =>
  !!r.boss === bossMode.value && !!r.arena === arenaMode.value && !!r.siege === siegeMode.value &&
  (!r.arena || (r.maxPlayers === 4) === duoMode.value),
) ?? [])
const arena = GAME_CONFIG.arena
/** 自己所在的等待室。进入房间后以服务器下发的阵营和地图为准。 */
const myRoom = ref<WaitingRoom | null>(null)
const swapping = ref(false)
watch(() => myRoom.value?.id, () => { swapping.value = false })
const myMember = computed(() => myRoom.value?.members.find(m => m.id === myRoom.value?.selfId))
const myArenaTeam = computed(() => myMember.value?.team)
const duoReady = computed(() => {
  const members = myRoom.value?.members ?? []
  return members.filter(m => m.team === 'red').length === 2 && members.filter(m => m.team === 'blue').length === 2
})
watch(() => myRoom.value?.siege, (siege, _, onCleanup) => {
  if (!siege) return
  const release = preloadSheets()
  if (release) onCleanup(release)
})
const attacking = computed(() => siegeMode.value &&
  (myRoom.value ? myRoom.value.attacker === playerName : createAsAttacker.value))
const battlefield = computed(() => Math.max(1,Math.min(5,myRoom.value?.startLevel ?? siegeMap.value)) as 1|2|3|4|5)
/** 创建房间时填的房间名，空着就叫「某某的房间」 */
const roomName = ref('')
const roomError = ref('')
const invitedRoom = computed(() => lobby.value?.rooms.find(r =>
  r.id === invite.value?.invite && roomKind(r) === invite.value?.kind))
const replay = ref(takeReplay(playerName))
const waitingForHost = computed(() => replay.value && replay.value.team.host !== playerName)
const roomBusy = ref(false)
const busy = computed(() => roomBusy.value || !!replay.value)
let autoStart = false
let wantedAttacker: string | undefined
let replayTimer: number | undefined

function selectMode(mode: GameMode | 'duo') {
  if (mode === 'duo') arenaSize.value = 4
  if (mode === 'arena' && arenaSize.value === 4) arenaSize.value = 2
  profile.mode = mode === 'duo' ? 'arena' : mode
  roomError.value = ''
}

function syncArenaSize(room: RoomInfo | WaitingRoom) {
  if (room.arena) arenaSize.value = room.maxPlayers === 4 ? 4 : room.maxPlayers === 3 ? 3 : 2
}

// 邀请链接只带竞技场类型，收到房间列表后再选中对应模式。
watch(invitedRoom, (room, previous) => {
  if (room && room.id !== previous?.id && !myRoom.value && !busy.value && arenaMode.value) syncArenaSize(room)
})

function dismissInvite() {
  if (invite.value) void router.replace({ name: 'lobby' })
}

function cancelReplay() {
  window.clearTimeout(replayTimer)
  replay.value = undefined
}

function resetRequest() {
  cancelReplay()
  roomBusy.value = false
  autoStart = false
  wantedAttacker = undefined
}
const isHost = computed(() => !!myRoom.value && myRoom.value.selfId === myRoom.value.hostId)
const emptySlots = computed(() => (myRoom.value ? Math.max(0, myRoom.value.maxPlayers - myRoom.value.members.length) : 0))
const chosenLevel = computed(() => myRoom.value?.levels[myRoom.value.startLevel - 1])
const chapter = ref(0)
const chapters = computed(() => Array.from({ length: Math.ceil((myRoom.value?.levels.length ?? 0) / 10) }, (_, i) => i * 10))
watch(() => myRoom.value?.startLevel, level => { chapter.value = Math.floor(((level ?? 1) - 1) / 10) * 10 })
const pageLevels = computed(() => myRoom.value?.levels.slice(chapter.value, chapter.value + 10)
  .map((lv, i) => ({ ...lv, number: chapter.value + i + 1 })))
const roomBots = computed(() => myRoom.value?.members.filter(m => m.bot) ?? [])
const botAttacks = computed(() => roomBots.value.some(m => m.name === myRoom.value?.attacker))
const defenderBots = computed(() => roomBots.value.filter(m => m.name !== myRoom.value?.attacker))
const canEditBots = computed(() => supportsBots.value && myRoom.value?.siege && isHost.value)
const changingBots = ref(false)

const MODES = [
  { id: 'siege', name: '水晶攻防', icon: 'gem', desc: '召怪攻城 · 建塔守灯' },
  { id: 'campaign', name: '组队闯关', icon: 'flag', desc: '1–4 人 · 40 关荒野远征' },
  { id: 'arena', name: '好友竞技', icon: 'swords', desc: '双人决斗 · 三人混战' },
  { id: 'duo', name: '2v2 组队战', icon: 'shield', desc: '红蓝各两人 · 房主开局' },
  { id: 'team', name: '自由团战', icon: 'users', desc: '红蓝阵营 · 随时加入' },
  { id: 'boss', name: 'BOSS 挑战', icon: 'skull', desc: '1–4 人 · 十二生肖与四大首领 · 掉落专属装备' },
] as const satisfies readonly { id: GameMode | 'duo'; name: string; icon: string; desc: string }[]

const TEAM_OPTIONS: { value: TeamChoice; label: string }[] = [
  { value: 'red', label: '红队' },
  { value: 'auto', label: '自动分配' },
  { value: 'blue', label: '蓝队' },
]

const FEATURE_NAMES: Record<LevelFeature, string> = {
  fog: '迷雾',
  meteors: '陨石雨',
  defend: '守护水晶',
  shrink: '毒圈',
  survive: '坚守',
  treasure: '寻宝',
  elite: '精英',
  barrels: '炸药桶',
  beacons: '点灯',
  pearls: '运珠', tide: '潮汐', escort: '护送', whirlpool: '涡流',
  tiles: '地刺', mirror: '反弹', shade: '避暑', bounty: '悬赏',
  buds: '采花', chain: '连杀', turrets: '炮台', beam: '光束', finale: '终章', dragon: '龙巢', zodiac: '生肖',
}

const selectedRole = computed(() => roleInfo(profile.role))
const heroStats = computed(() => ROLE_STATS[profile.role])

function heroHp(role: Role) {
  const stats = ROLE_STATS[role]
  // 守方采用独立的战斗倍率，和 SiegeRoom 中的换算一致。
  if (siegeMode.value) return stats.maxHp * 10 + 55
  if (!adventure.value) return stats.maxHp + (arenaMode.value ? arena.bonusHp : 0)
  const a = account.value
  const relic = GAME_CONFIG.relics.find(r => r.id === (a?.builds?.[role]?.relic ?? a?.equippedRelic))
  return stats.maxHp + (stats.campaignHp ?? 0) + (relic?.hp ?? 0) + (a ? gearBonuses(a, role).hp : 0)
}

// ---------------------------------------------------------------- 账号、商店、背包

/** 账号的货币、背包、出战栏，大厅连接认证成功后由服务端推送 */
const account = ref<AccountState | null>(null)
const journalOpen = ref(false)
const goalPending = ref('')
const goalResult = ref<GoalResult | null>(null)
const claimable = computed(() => readyCount(account.value?.journey))
let goalTimer: number | undefined
let journalRefresh: number | undefined

function refreshGoals() {
  if (account.value?.journey && !document.hidden) lobbyConn?.send({ type: 'refreshGoals' })
}

function openJournal() {
  goalResult.value = null
  journalOpen.value = true
  refreshGoals()
}

function claimGoals(id: string) {
  const day = account.value?.journey?.day
  if (!day || !lobbyConn || goalPending.value || status.value !== 'online') return
  goalPending.value = id
  goalResult.value = null
  lobbyConn.send({ type: 'claimGoals', day, id })
  goalTimer = window.setTimeout(() => {
    goalPending.value = ''
    goalResult.value = { ok: false, count: 0, gold: 0, diamonds: 0, reason: '回复超时，正在核对领取状态' }
    refreshGoals()
  }, 8000)
}

function onGoalResult(result: GoalResult) {
  window.clearTimeout(goalTimer)
  goalPending.value = ''
  goalResult.value = result
}
const equipment = computed(() => {
  const a = account.value
  const slots = a?.builds?.[profile.role]?.slots
  return (Object.keys(GEAR_SLOTS) as GearSlot[]).map(slot => ({
    slot, item: a?.gear?.find(item => item.uid === slots?.[slot]),
  }))
})
const shopOpen = ref(false)
const shopTab = ref<ShopKind>('skill')
const bagOpen = ref(false)
const galleryOpen = ref(false)
const initialSlot = ref<GearSlot>()
// 购买、装备和出战栏共用一个 shopResult；出战栏是全量覆盖，必须等最新账号快照再改下一次。
type ShopAction = Extract<ClientMessage, { type: 'buy' | 'equipRelic' | 'setLoadout' | 'equipGear' | 'salvageGear' }>
const shopPending = ref<{ type: ShopAction['type']; confirmed: boolean } | null>(null)
const shopBusy = computed(() => !!shopPending.value)
const shopMessage = ref<{ ok: boolean; text: string } | null>(null)

// 选着的特殊角色还没买（比如在别的账号上选过），换回默认职业
watch(account, (a) => {
  if (a && !ownsRole(a, profile.role)) profile.role = DEFAULT_ROLE
})

function openShop(tab: ShopKind) {
  shopTab.value = tab
  shopMessage.value = null
  bagOpen.value = false
  shopOpen.value = true
}

function openBag() {
  initialSlot.value = undefined
  shopMessage.value = null
  bagOpen.value = true
}

/** 点没买的特殊角色：打开商店的角色页 */
function pickRole(role: Role) {
  if (ownsRole(account.value, role)) profile.role = role
  else openShop('role')
}

function chooseSword(role: SwordHero, equip: boolean) {
  galleryOpen.value = false
  pickRole(role)
  if (equip) openBag()
}

function sendShopAction(action: ShopAction) {
  if (!lobbyConn || !account.value || status.value !== 'online' || shopBusy.value) return
  shopPending.value = { type: action.type, confirmed: false }
  shopMessage.value = null
  lobbyConn.send(action)
}

function buy(kind: ShopKind, id: string, count: number) {
  sendShopAction({ type: 'buy', kind, id, count })
}

function equipRelic(id: string) {
  sendShopAction({ type: 'equipRelic', role: profile.role, id })
}

function equipGear(slot: GearSlot, uid: number) {
  sendShopAction({ type: 'equipGear', role: profile.role, slot, uid })
}

function salvageGear(uid: number) {
  sendShopAction({ type: 'salvageGear', uid })
}

function setLoadout(skills: SkillId[], item: ItemId | undefined) {
  sendShopAction({ type: 'setLoadout', role: profile.role, skills, item })
}

function onShopResult(ok: boolean, reason?: string) {
  if (!shopPending.value) return
  if (ok) shopPending.value.confirmed = true
  else {
    shopPending.value = null
    shopMessage.value = { ok, text: reason ?? '操作失败' }
  }
}

function onAccount(a: AccountState) {
  account.value = a
  if (route.query.gear) {
    const drop = a.gear.find(item => item.uid === Number(route.query.gear))
    if (drop) {
      initialSlot.value = gearInfo(drop.id).slot
      bagOpen.value = true
    }
    router.replace({ name: 'lobby' })
  }
  // 领取奖励、其他设备也会推送账号；只有本次成功回执之后的快照才能解除锁定。
  if (!shopPending.value?.confirmed) return
  if (shopPending.value.type === 'buy' && shopOpen.value) {
    shopMessage.value = { ok: true, text: '购买成功，已放进背包' }
  }
  shopPending.value = null
}

function attackRangeText(role: Role): string {
  if (siegeMode.value) return ROLE_STATS[role].attack === 'melee' ? '近战' : '远程'
  return { melee: '近战', ranged: '远程', magic: '范围' }[attackKind(role)]
}

const previewRing = computed(() => {
  if (duoMode.value && myArenaTeam.value) return TEAM_CSS[myArenaTeam.value]
  if (arenaMode.value) return '#ffce69'
  if (adventure.value) return ALLY_CSS
  return profile.team === 'auto' ? 'var(--accent)' : TEAM_CSS[profile.team]
})
const previewModeText = computed(() => {
  if (duoMode.value) return '2v2 组队战 · ' + (myArenaTeam.value ? TEAM_NAMES[myArenaTeam.value] : '入房后可换队')
  if (arenaMode.value) return (myRoom.value?.maxPlayers ?? arenaSize.value) === 3 ? '双溪渡口 · 三人混战' : '星湖林地 · 双人决斗'
  if (bossMode.value) return BOSS_NAMES[myRoom.value?.startLevel ?? bossLevel.value]
  if (profile.mode === 'campaign') return myRoom.value ? `房间：${myRoom.value.name}` : '创建或加入一个房间'
  return profile.team === 'auto' ? '进入后分到人少的一队' : `加入${TEAM_NAMES[profile.team]}`
})
const startText = computed(() => {
  if (profile.mode === 'team') return '开始游戏'
  if (duoMode.value && !myRoom.value) return '创建 2v2 房间'
  if (duoMode.value && swapping.value) return '请先确认或取消交换'
  if (duoMode.value && myRoom.value && !duoReady.value) return `等待玩家加入（${myRoom.value.members.length}/4）`
  if (bossMode.value && (!myRoom.value || isHost.value)) return myRoom.value ? '开始挑战' : '创建 BOSS 房间'
  if (!myRoom.value) return siegeMode.value ? '创建攻防房间' : arenaMode.value ? '创建竞技房间' : '创建闯关房间'
  if ((myRoom.value.arena || myRoom.value.siege) && emptySlots.value) return '等待玩家加入…'
  return isHost.value ? '开始游戏' : '等待房主开始…'
})
const startDisabled = computed(() => {
  if (status.value !== 'online' || !account.value || busy.value || needsSiegeUpdate.value ||
      needsDuoUpdate.value || changingBots.value) return true
  const room = myRoom.value
  if (!room) return false
  if (!isHost.value) return true
  if (duoMode.value) return !duoReady.value || swapping.value
  return (room.arena || !!room.siege) && emptySlots.value > 0
})

function roomStatusText(room: RoomInfo): string {
  if (room.boss) return '待挑战 · ' + BOSS_NAMES[room.level]
  if (room.siege) return `${siegeMaps[room.level - 1]?.name} · ${room.maxPlayers - 1} 守 1 攻`
  if (room.arena && room.maxPlayers === 4) {
    return room.teamCounts ? `2v2 · 红队 ${room.teamCounts.red} · 蓝队 ${room.teamCounts.blue}` : '2v2 组队战'
  }
  if (room.arena) return room.maxPlayers === 2 ? '双人决斗' : '三人混战'
  if (room.expedition) return '星火远征 · ' + (room.status === 'complete' ? '已通关' : '第 ' + room.level + ' 关')
  if (room.status === 'waiting') return `等待开始 · 从第 ${room.level} 关开始`
  if (room.status === 'playing') return `游戏中 · 第 ${room.level}/${room.levelCount} 关`
  return '已通关'
}

function joinText(room: RoomInfo): string {
  if (room.status === 'complete') return '已通关'
  if (room.members.length >= room.maxPlayers) return '已满'
  if (room.reserved?.includes(playerName)) return '重回战场'
  if (room.reserved?.length && !canJoin(room)) return '预留中'
  return room.status === 'playing' ? '中途加入' : '加入'
}

function teamCount(team: TeamChoice): string {
  if (!teamRoom.value || team === 'auto') return ''
  return `${teamRoom.value[team]} 人`
}

let lobbyConn: LobbyConnection | null = null

/** 房间里显示的自己：名字、英雄 */
function member() {
  return { role: profile.role }
}

function createRoom() {
  if (startDisabled.value) return
  roomBusy.value = true
  roomError.value = ''
  lobbyConn?.send({
    type: 'createRoom',
    ...member(),
    roomName: roomName.value.trim() || undefined,
    expedition: profile.mode === 'campaign' && expedition.value && lobby.value?.supportsExpedition || undefined,
    bossLevel: bossMode.value ? bossLevel.value : undefined,
    arenaSize: arenaMode.value ? arenaSize.value : undefined,
    siegeSize: siegeMode.value ? siegeSize.value : undefined,
    siegeMap: siegeMode.value ? siegeMap.value : undefined,
    siegeNight: siegeMode.value && draftBots.value.botAttacker ? chosenNight.value : undefined,
    attacker: siegeMode.value ? createAsAttacker.value : undefined,
    ...(supportsBots.value ? draftBots.value : {}),
  })
}

function joinRoom(room: RoomInfo) {
  if (busy.value || !account.value || status.value !== 'online' || !canJoin(room) || myRoom.value) return
  profile.mode = roomKind(room)
  syncArenaSize(room)
  if (needsDuoUpdate.value) return
  if (room.boss) bossLevel.value = room.level
  roomError.value = ''
  roomBusy.value = true
  // 已经开始的房间直接进游戏中途加入；等待中的房间先进去等房主开始
  if (room.status === 'playing') enterGame(room.id)
  else lobbyConn?.send({ type: 'joinRoom', room: room.id, ...member() })
}

function leaveRoom() {
  resetRequest()
  lobbyConn?.send({ type: 'leaveRoom' })
  myRoom.value = null
  changingBots.value = false
}

function chooseLevel(level: number) {
  if (isHost.value) lobbyConn?.send({ type: 'setRoomLevel', level })
}

function chooseMap(map: 1 | 2 | 3 | 4 | 5) {
  if (myRoom.value) chooseLevel(map)
  else siegeMap.value = map
}

function assignAttacker(id: string) {
  wantedAttacker = undefined
  if (isHost.value && !botAttacks.value && !changingBots.value) lobbyConn?.send({ type: 'setAttacker', id })
}

function changeBot(attack: boolean, add: boolean) {
  if (!canEditBots.value || changingBots.value) return
  wantedAttacker = undefined
  changingBots.value = true
  lobbyConn?.send({
    type: 'setSiegeBots',
    botAttacker: attack ? add : botAttacks.value,
    botDefenders: defenderBots.value.length + (attack ? 0 : add ? 1 : -1),
  })
}

function kick(id: string) {
  lobbyConn?.send({ type: 'kickMember', id })
}

function updateTeams(message: Extract<ClientMessage, { type: 'setArenaTeam' | 'swapArenaTeams' }>) {
  if (!duoMode.value || !myRoom.value || busy.value || status.value !== 'online') return
  roomError.value = ''
  lobbyConn?.send(message)
}

// 在房间里换英雄，同步给房间里的其他人
const stopRoleSync = watch(() => profile.role, () => {
  if (myRoom.value) lobbyConn?.send({ type: 'updateMember', ...member() })
})

/** 游戏页用 profile 选择模式，用地址里的房间 id 重新连接。 */
function enterGame(roomId: string) {
  // 房主开局时可能还有换英雄请求在路上，按服务端已锁定的角色入场。
  if (duoMode.value && myRoom.value?.id === roomId && myMember.value) {
    stopRoleSync()
    profile.role = myMember.value.role
  }
  rememberRoom(myRoom.value?.id === roomId ? myRoom.value : null)
  saveProfile(profile)
  const target = { name: 'game', query: { party: roomId } }
  if (invite.value) void router.replace(target)
  else void router.push(target)
}

// 只在服务端已确认身份和人机能力后发送一次建房指令。
function quickSiege() {
  if (startDisabled.value || !supportsBots.value || myRoom.value) return
  roomError.value = ''
  roomBusy.value = autoStart = true
  lobbyConn?.send({
    type:'createRoom', ...member(), siegeMap:siegeMap.value, siegeSize:siegeSize.value,
    siegeNight:chosenNight.value,
    attacker:createAsAttacker.value, botAttacker:!createAsAttacker.value,
    botDefenders:siegeSize.value - 1 - Number(!createAsAttacker.value),
  })
}

watch([lobby, account], ([info, a]) => {
  const request = replay.value
  if (!request || !a || !info || myRoom.value || status.value !== 'online') return
  const { team } = request
  profile.mode = team.kind
  if (team.kind === 'arena') arenaSize.value = team.size
  if (needsDuoUpdate.value) {
    cancelReplay()
    return
  }
  if (team.host !== playerName) {
    const room = locateReplay(team, info.rooms)
    if (!room) return
    cancelReplay()
    if (!canJoin(room)) roomError.value = '再战房间已满，请联系原房主。'
    else joinRoom(room)
    return
  }
  cancelReplay()
  if (team.kind === 'siege' && (!info.supportsSiege || (team.bots && !info.supportsSiegeBots) || (team.map>2 && !info.supportsSiegeV2) || (team.night && !info.supportsSiegeV3) || (team.night===4 && !info.supportsSiegeV4))) {
    roomError.value = '当前服务器无法复用上一局阵容，请手动建房。'
    return
  }
  const name = replayAttacker(request)
  wantedAttacker = name !== playerName ? name : undefined
  autoStart = team.kind === 'siege' && team.humans.length === 1
  roomBusy.value = true
  lobbyConn?.send(replayRoom(request, profile.role))
})

function receiveRoom(room: WaitingRoom | null) {
  myRoom.value = room
  changingBots.value = roomBusy.value = false
  if (!room) { resetRequest(); return }
  dismissInvite()
  profile.mode = roomKind(room)
  syncArenaSize(room)
  if (room.boss) bossLevel.value = room.startLevel
  roomError.value = ''
  if (autoStart) {
    autoStart = false
    if (room.siege && isHost.value && room.members.length === room.maxPlayers &&
        room.members.every(m => m.bot || m.id === room.selfId)) {
      roomBusy.value = true
      lobbyConn?.send({ type: 'startRoom' })
    }
  }
  // 三人局守方可能先于上一局进攻者入房，等目标真人到齐再纠正一次。
  if (room.siege && wantedAttacker && isHost.value) {
    const target = room.members.find(m => !m.bot && m.name === wantedAttacker)
    if (target) {
      wantedAttacker = undefined
      if (target.name !== room.attacker) {
        changingBots.value = true
        lobbyConn?.send({ type:'setAttacker', id:target.id })
      }
    }
  }
}

function onStart() {
  if (startDisabled.value) return
  if (profile.mode === 'team') {
    saveProfile(profile)
    router.push({ name: 'game' })
  } else if (!myRoom.value) {
    createRoom()
  } else if (isHost.value) {
    roomBusy.value = true
    lobbyConn?.send({ type: 'startRoom' })
  }
}

function onLogout() {
  resetRequest()
  rememberRoom(null)
  logout()
  router.replace({ name: 'login', query: invite.value })
}

onMounted(() => {
  journalRefresh = window.setInterval(refreshGoals, 60000)
  document.addEventListener('visibilitychange', refreshGoals)
  if (replay.value) replayTimer = window.setTimeout(() => {
    cancelReplay()
    roomError.value = '暂未找到原房主的新房间，可以手动加入或邀请好友。'
  }, 45000)
  lobbyConn = connectLobby(user.token, {
    onLobby: (info) => (lobby.value = info),
    onStatus: (s) => {
      status.value = s
      if (s === 'offline') {
        if (busy.value) roomError.value = '连接中断，已取消自动进房。重连后请手动选择。'
        lobby.value = null
        account.value = null
        window.clearTimeout(goalTimer)
        goalPending.value = ''
        goalResult.value = null
        journalOpen.value = false
        shopPending.value = null
        shopMessage.value = null
      }
    },
    onAccount,
    // 令牌失效（服务端的账号存档被清掉了）：回登录页重新登录
    onAuthFailed: onLogout,
    onShopResult,
    onGoalResult,
    onRoom: receiveRoom,
    onRoomStarted: enterGame,
    onRoomError: (reason) => {
      resetRequest()
      changingBots.value = false
      roomError.value = reason
    },
  })
})
onBeforeUnmount(() => {
  window.clearTimeout(goalTimer)
  window.clearInterval(journalRefresh)
  document.removeEventListener('visibilitychange', refreshGoals)
  window.clearTimeout(replayTimer)
  lobbyConn?.close()
})
</script>

<template>
  <main class="lobby-page">
    <ForestBackdrop :mode="profile.mode" :reduced="lightEffects()" />
    <div class="shade" aria-hidden="true"></div>

    <div class="lobby">
      <header class="lobby-header">
        <div class="brand">
          <span class="logo"><AppIcon name="flame" :size="20" /></span>
          <div>
            <h1>荒野求生</h1>
            <p>{{ siegeMode ? '借来的黎明' : '冒险营地' }}</p>
          </div>
        </div>
        <div class="header-right">
          <div v-if="account" class="shop-bar panel">
            <WalletChips :gold="account.gold" :diamonds="account.diamonds" />
            <button v-if="account.journey" class="bar-btn journal-link" :class="{ claimable }" @click="openJournal"
              :aria-label="claimable ? '任务与成就，' + claimable + ' 份奖励待领取' : '任务与成就'">
              <AppIcon name="trophy" :size="16" />任务<span v-if="claimable">{{ claimable }}</span>
            </button>
            <button class="bar-btn" @click="openShop('skill')"><AppIcon name="store" :size="16" />商店</button>
            <button class="bar-btn" @click="openBag"><AppIcon name="bag" :size="16" />背包</button>
          </div>
          <div class="user panel">
            <AvatarImage :role="profile.role" :size="28" class="user-avatar" />
            <span class="user-name">{{ playerName }}</span>
            <BattleSettings />
            <button class="icon-btn" title="退出登录" aria-label="退出登录" @click="onLogout">
              <AppIcon name="logout" :size="16" />
            </button>
          </div>
        </div>
      </header>

      <section v-if="!myRoom && invite" class="rally panel" aria-label="好友邀请">
        <div v-if="invitedRoom">
          <strong>好友邀请 · {{ invitedRoom.name }}</strong>
          <small>{{ invitedRoom.host || '队友' }} · {{ roomStatusText(invitedRoom) }} · {{ invitedRoom.members.length }}/{{ invitedRoom.maxPlayers }} 人</small>
        </div>
        <span v-else role="status">{{ !lobby ? '正在确认房间…' : '房间已关闭、对局已开始或邀请已失效' }}</span>
        <button v-if="invitedRoom" class="btn btn-primary" :disabled="busy || !account || !canJoin(invitedRoom)"
          @click="joinRoom(invitedRoom)">{{ canJoin(invitedRoom) ? '确认加入' : joinText(invitedRoom) }}</button>
        <button class="btn btn-ghost" @click="dismissInvite">忽略</button>
      </section>
      <div v-else-if="replay" class="rally panel" role="status">
        <strong>{{ waitingForHost ? '等待 ' + replay.team.host + ' 重开房间…' : '正在准备再战…' }}</strong>
        <button class="btn btn-ghost" @click="cancelReplay">取消</button>
      </div>
      <button v-else-if="!myRoom" class="daily-link" :disabled="busy" @click="router.push({ name: 'trial' })">
        <AppIcon name="flame" :size="18" /><b>绯羽试炼</b><span>每日挑战 · 三选一强化 · 单机</span><strong>挑战 ›</strong>
      </button>

      <div class="lobby-grid" :class="{ 'siege-draft': siegeMode && !myRoom, 'duo-draft': duoMode && !myRoom }">
        <section class="card panel" :aria-labelledby="myRoom ? 'room-name' : 'mode-title'">
          <h2 v-if="!myRoom" id="mode-title">游戏模式</h2>
          <div v-if="!myRoom" class="modes" role="radiogroup" aria-labelledby="mode-title">
            <button
              v-for="m in MODES"
              :key="m.id"
              class="mode"
              :class="[m.id, { selected: activeMode === m.id }]"
              role="radio"
              :disabled="busy"
              :aria-checked="activeMode === m.id"
              @click="selectMode(m.id)"
            >
              <span class="mode-icon">
                <AppIcon :name="m.icon" :size="24" />
              </span>
              <span class="mode-body">
                <span class="mode-title">
                  {{ m.name }}
                  <AppIcon v-if="activeMode === m.id" name="check" :size="16" class="mode-check" />
                </span>
                <span class="mode-desc">{{ m.desc }}</span>
              </span>
            </button>
          </div>

          <template v-if="profile.mode === 'team'">
            <div class="room-stats">
              <div class="score">
                <span class="score-team red">红队</span>
                <span class="score-num">{{ teamRoom?.scores.red ?? '-' }}</span>
                <span class="score-sep">:</span>
                <span class="score-num">{{ teamRoom?.scores.blue ?? '-' }}</span>
                <span class="score-team blue">蓝队</span>
              </div>
              <div class="server-status" :class="status">
                <i class="dot"></i>
                <template v-if="status === 'online'">
                  <template v-if="teamRoom?.fresh">已有战场满员 · 加入时自动开新场</template>
                  <template v-else>
                    {{ (teamRoom?.instances ?? 1) > 1 ? '可加入战场' : '服务器在线' }} · {{ (teamRoom?.red ?? 0) + (teamRoom?.blue ?? 0) }}<template v-if="teamRoom?.limit"> / {{ teamRoom.limit }}</template> 人
                  </template>
                </template>
                <template v-else-if="status === 'connecting'">正在连接服务器…</template>
                <template v-else>无法连接服务器，正在重试…</template>
              </div>
            </div>

            <h2 id="team-title">选择队伍</h2>
            <div class="teams" role="radiogroup" aria-labelledby="team-title">
              <button
                v-for="opt in TEAM_OPTIONS"
                :key="opt.value"
                class="team-option"
                :class="[opt.value, { selected: profile.team === opt.value }]"
                role="radio"
                :aria-checked="profile.team === opt.value"
                @click="profile.team = opt.value"
              >
                <AppIcon v-if="opt.value === 'auto'" name="shuffle" :size="18" />
                <i v-else class="team-dot"></i>
                <span class="team-label">{{ opt.label }}</span>
                <span class="team-count">{{ opt.value === 'auto' ? '推荐' : teamCount(opt.value) }}</span>
              </button>
            </div>
          </template>

          <template v-else-if="!myRoom">
            <div class="server-status standalone" :class="status">
              <i class="dot"></i>
              <template v-if="status === 'online'">服务器在线 · 当前 {{ rooms.length }} 个房间</template>
              <template v-else-if="status === 'connecting'">正在连接服务器…</template>
              <template v-else>无法连接服务器，正在重试…</template>
            </div>

            <BossBriefing v-if="bossMode" :stage="bossLevel" :locked="false" :gear="account?.gear" @choose="bossLevel = $event" />
            <template v-else-if="duoMode">
              <p v-if="needsDuoUpdate" class="room-alert room-error" role="alert">
                当前服务器还不支持 2v2 组队战。请更新并重启服务端后再建房。
              </p>
              <div class="duo-banner">
                <span><AppIcon name="shield" :size="18" />红队 · 2 人</span>
                <AppIcon name="swords" :size="23" />
                <span>蓝队 · 2 人<AppIcon name="shield" :size="18" /></span>
              </div>
              <p class="hint">入房后可以换队、选英雄。四人到齐后由房主手动开始，开战后锁定阵容。</p>
              <p class="hint">全队先得 {{ arena.target }} 分获胜。{{ arena.roundSeconds }} 秒后比分高的一队获胜，同分则平局。</p>
            </template>
            <template v-else-if="arenaMode">
              <h2>星湖竞技场</h2>
              <div class="sizes">
                <button v-for="n in [2,3] as const" :key="n" class="btn btn-ghost" :class="{chosen:arenaSize===n}"
                  :aria-pressed="arenaSize===n" @click="arenaSize=n">{{ n===2 ? '双人决斗' : '三人混战' }}</button>
              </div>
              <p class="hint">{{ previewModeText }}<template v-if="arena.heartHeal"> · 中央爱心每 {{ arena.heartIntervalMs / 1000 }} 秒刷新，回复 {{ arena.heartHeal }} 点生命。</template></p>
              <p class="hint">每人独立计分，先得 {{ arena.target }} 分获胜。{{ arena.roundSeconds }} 秒后比分高者胜。全员生命 +{{ arena.bonusHp }}，禁用消耗品。</p>
            </template>
            <template v-else-if="siegeMode">
              <p v-if="needsSiegeUpdate" class="room-alert room-error" role="alert">
                当前服务端还不支持水晶攻防。请主机更新并重启服务端后再建房。
              </p>
              <div class="siege-options">
                <div>
                  <h2>对战人数</h2>
                  <div class="sizes">
                    <button v-for="n in [2, 3] as const" :key="n" class="btn btn-ghost"
                      :class="{ chosen: siegeSize === n }" :aria-pressed="siegeSize === n"
                      @click="siegeSize = n">{{ n - 1 }} 守 1 攻</button>
                  </div>
                </div>
                <div>
                  <h2>我的阵营</h2>
                  <div class="sizes sides">
                    <button class="btn btn-ghost" :aria-pressed="!createAsAttacker" @click="createAsAttacker = false">
                      <AppIcon name="shield" :size="16" />守灯人
                    </button>
                    <button class="btn btn-ghost" :aria-pressed="createAsAttacker" @click="createAsAttacker = true">
                      <AppIcon name="skull" :size="16" />逐火人
                    </button>
                  </div>
                </div>
              </div>
              <p class="side-tip" aria-live="polite">{{ createAsAttacker
                ? '逐火人 · 进攻方。你没有英雄，召唤怪物击碎晨晶。'
                : '守灯人 · 防守方。移动采集、建塔，守住晨晶直到天亮。' }}</p>
              <template v-if="supportsBots">
                <h2>其他席位</h2>
                <div v-for="(seat, i) in otherSeats" :key="seat" class="seat-choice"
                  :class="{ offense: !createAsAttacker && i === 0 }" role="group" :aria-label="seat">
                  <span>
                    <AppIcon :name="!createAsAttacker && i === 0 ? 'skull' : 'shield'" :size="16" />
                    {{ seat }}
                  </span>
                  <button v-for="bot in [false, true]" :key="Number(bot)" class="btn"
                    :aria-pressed="botSlots[i] === bot" @click="botSlots[i] = bot">
                    {{ bot ? '人机' : '真人' }}
                  </button>
                </div>
              </template>
              <p v-else-if="status === 'online' && !needsSiegeUpdate" class="hint tight">
                当前服务端只支持真人对战，更新服务端后可添加人机。
              </p>
            </template>
            <label v-if="profile.mode === 'campaign' && lobby?.supportsExpedition" class="expedition" :class="{ enabled: expedition }">
              <AppIcon name="flame" :size="22" />
              <span><b>星火远征 · 肉鸽模式</b><small>入场三选一，最多带三枚强化。失败回到本关起点，下一关可换流派。</small></span>
              <input type="checkbox" v-model="expedition" :disabled="busy" />
            </label>
            <h2 id="create-title">房间名称</h2>
            <input
              v-model="roomName"
              class="room-input"
              aria-labelledby="create-title"
              :maxlength="ROOM_NAME_MAX_CHARS"
              :placeholder="`${playerName}的房间`"
              @keydown.enter="createRoom"
            />
            <p v-if="supportsBots" class="hint tight">
              {{ draftBots.botDefenders + Number(draftBots.botAttacker) === siegeSize - 1
                ? '建房后即可单人开局。需要邀请好友时，可在房间内移除人机。'
                : '好友可在水晶攻防列表加入。开局前可在空位添加人机。' }}
            </p>
            <p v-else-if="siegeMode" class="hint tight">好友可在水晶攻防列表加入。房主可在开局前更换地图和进攻者。</p>
            <p v-else-if="bossMode" class="hint tight">建房后可单人开始，或等好友加入。开战后锁定阵容。</p>
            <p v-else-if="duoMode" class="hint tight">建房后可复制邀请链接，好友也可以从下方列表加入。</p>
            <p v-else class="hint tight">{{ arenaMode ? '朋友可在好友竞技列表加入，满员后由房主开始。' : '建房后可选关，单人也能直接开局。' }}</p>

            <h2 v-if="(!siegeMode && !bossMode) || rooms.length" id="room-title">房间列表</h2>
            <p v-if="roomError" class="room-alert room-error" role="alert">
              <AppIcon name="alert" :size="14" />
              {{ roomError }}
            </p>
            <ul v-if="(!siegeMode && !bossMode) || rooms.length" class="parties" aria-labelledby="room-title">
              <li v-for="r in rooms" :key="r.id" class="party-option" :class="{ off: !canJoin(r) }">
                <img v-if="r.siege" class="party-map" :src="siegeMaps[r.level - 1]?.art" alt="" loading="lazy" decoding="async" />
                <span v-else class="party-icon" :class="r.status"><AppIcon :name="r.status === 'waiting' ? 'users' : 'flag'" :size="18" /></span>
                <span class="party-body">
                  <span class="party-name">{{ r.name }}</span>
                  <span class="party-meta">{{ roomStatusText(r) }} · {{ r.members.length }}/{{ r.maxPlayers }} 人<span v-if="r.reserved?.length"> · {{ r.reserved.length }} 席等候重连</span></span>
                  <span v-if="r.siege" class="party-members">
                    <b v-if="r.botCount" class="bot-tag">{{ r.botCount }} 人机</b>
                    {{ r.host }} 开房 · {{ r.attacker ? '进攻者 ' + r.attacker : '进攻席空缺' }}
                  </span>
                  <span v-else class="party-members">{{ r.members.join('、') || '（大家正在进入游戏）' }}</span>
                </span>
                <button class="btn join-btn" :class="{ live: r.status === 'playing' }" :disabled="busy || !account || !canJoin(r)" @click="joinRoom(r)">
                  {{ joinText(r) }}
                </button>
              </li>
              <li v-if="status === 'online' && !rooms.length" class="hint empty">现在还没有房间，创建一个吧</li>
            </ul>
          </template>

          <template v-else>
            <div class="room-head">
              <div class="room-title">
                <span class="room-label">{{ duoMode ? '2v2 组队战 · 等候室' : myRoom.siege ? `水晶攻防 · ${myRoom.maxPlayers - 1} 守 1 攻` : myRoom.expedition ? '星火远征' : '房间' }}</span>
                <strong id="room-name" class="room-name">{{ myRoom.name }}</strong>
              </div>
              <button class="btn btn-ghost leave-btn" :disabled="roomBusy" @click="leaveRoom">
                <AppIcon name="arrow-left" :size="14" />
                离开
              </button>
            </div>
            <p v-if="roomError" class="room-alert room-error" role="alert">
              <AppIcon name="alert" :size="14" />
              {{ roomError }}
            </p>

            <RoomInvite v-if="emptySlots" :key="myRoom.id" :room="myRoom" />
            <h2 v-if="!duoMode" id="member-title">
              成员 {{ myRoom.members.length }}/{{ myRoom.maxPlayers }}
              <small v-if="!myRoom.arena && !myRoom.siege && emptySlots" class="room-capacity">
                {{ myRoom.members.length === 1 ? '可单人开始 · ' : '' }}还可加入 {{ emptySlots }} 人
              </small>
            </h2>
            <DuoRoom v-if="duoMode" :room="myRoom" :busy="busy || status !== 'online'"
              v-model:swapping="swapping" @change="updateTeams" @kick="kick" />
            <ul v-else class="members" :class="{ 'siege-members': myRoom.siege }" aria-labelledby="member-title">
              <li v-for="m in myRoom.members" :key="m.id" class="member-row" :class="{ me: m.id === myRoom.selfId }">
                <SiegeIcon v-if="myRoom.siege" :kind="m.name === myRoom.attacker ? 'drake' : m.role" class="siege-avatar" />
                <AvatarImage v-else :role="m.role" :size="34" />
                <div class="member-name">
                  <span>{{ m.name }}<template v-if="m.id === myRoom.selfId">（我）</template></span>
                  <span v-if="myRoom.siege" class="side-label" :class="{ offense: m.name === myRoom.attacker }">
                    {{ m.name === myRoom.attacker ? '进攻者' : '守护者 · ' + roleInfo(m.role).name }}
                  </span>
                </div>
                <span v-if="m.id === myRoom.hostId" class="host-tag"><AppIcon name="crown" :size="12" />房主</span>
                <template v-if="myRoom.siege && m.bot">
                  <span class="bot-tag">人机</span>
                  <button v-if="canEditBots && (m.name === myRoom.attacker || m.id === defenderBots[defenderBots.length - 1]?.id)"
                    class="btn btn-ghost swap" :disabled="changingBots" :aria-label="`移除${m.name}`"
                    @click="changeBot(m.name === myRoom.attacker, false)">移除</button>
                </template>
                <button v-else-if="myRoom.siege && isHost && !botAttacks && m.name !== myRoom.attacker" class="btn btn-ghost swap"
                  :disabled="changingBots"
                  :aria-label="`指定 ${m.name} 为进攻者`" @click="assignAttacker(m.id)">改为进攻</button>
                <span v-if="!myRoom.siege" class="member-role" :style="{ color: roleInfo(m.role).css }">
                  <AppIcon :name="roleInfo(m.role).icon" :size="13" />{{ roleInfo(m.role).name }}
                </span>
                <button
                  v-if="isHost && m.id !== myRoom.selfId && !m.bot"
                  class="icon-btn kick"
                  title="请出房间"
                  :aria-label="`请 ${m.name} 离开房间`"
                  @click="kick(m.id)"
                >
                  <AppIcon name="x" :size="14" />
                </button>
              </li>
              <li v-for="i in (myRoom.siege || myRoom.arena ? emptySlots : 0)" :key="`empty-${i}`" class="member-row empty">
                <span>等待<template v-if="myRoom.siege">{{ !myRoom.attacker && i === 1 ? '进攻者' : '守护者' }}</template>加入…</span>
                <button v-if="canEditBots" class="btn btn-ghost swap add-bot" :disabled="changingBots"
                  :aria-label="`添加人机${!myRoom.attacker && i === 1 ? '进攻者' : '守护者'}`"
                  @click="changeBot(!myRoom.attacker && i === 1, true)">
                  <AppIcon name="plus" :size="14" />添加人机
                </button>
              </li>
            </ul>

            <p v-if="myRoom.siege" class="hint tight">
              <template v-if="!isHost">房主可在开局前调整席位和地图。</template>
              <template v-else-if="botAttacks">要换成真人进攻，请先移除进攻人机。</template>
              <template v-else-if="defenderBots.length">人机只占用空位。移除人机后，好友就能加入。</template>
              <template v-else>选择一名守护者改为进攻，原进攻者会自动换到守方。</template>
            </p>
            <BossBriefing v-else-if="myRoom.boss" :stage="myRoom.startLevel" :locked="!isHost" :gear="account?.gear" @choose="chooseLevel" />
            <p v-else-if="duoMode" class="hint">
              每击败一名对手，全队得 1 分。先得 {{ arena.target }} 分或 {{ arena.roundSeconds }} 秒结束时领先的队伍获胜。开局前可换英雄、在背包更换技能。
            </p>
            <template v-else-if="myRoom.arena">
              <h2>{{ previewModeText }}</h2>
              <p class="hint">先得 {{ arena.target }} 分或限时结束时领先即可获胜。复活保护 {{ arena.protectionMs / 1000 }} 秒。可在背包更换技能，空技能栏默认携带冲刺和星芒。</p>
            </template>
            <template v-else>
            <h2 id="level-title">起始关卡</h2>
            <div class="chapters" aria-label="浏览关卡">
              <button v-for="offset in chapters" :key="offset" :aria-pressed="chapter === offset"
                @click="chapter = offset">
                {{ offset + 1 }}–{{ Math.min(offset + 10, myRoom.levels.length) }}
              </button>
            </div>
            <div :key="chapter" class="levels" role="radiogroup" aria-labelledby="level-title">
              <button
                v-for="lv in pageLevels"
                :key="lv.name"
                class="level-option"
                :class="{ selected: myRoom.startLevel === lv.number, locked: !isHost }"
                role="radio"
                :aria-checked="myRoom.startLevel === lv.number"
                :disabled="!isHost"
                @click="chooseLevel(lv.number)"
              >
                <span class="level-num">{{ lv.number }}</span>
                <span class="level-name">{{ lv.name }}</span>
                <span v-if="lv.feature" class="level-tag feature">{{ FEATURE_NAMES[lv.feature] }}</span>
                <span v-if="lv.boss" class="level-tag boss">首领</span>
              </button>
            </div>
            <p v-if="chosenLevel" class="level-desc">
              <strong>第 {{ myRoom.startLevel }} 关 · {{ chosenLevel.name }}</strong>
              <span v-if="myRoom.startLevel >= 7"> · 初始装备 {{ Math.min(GAME_CONFIG.campaign.maxRank, Math.floor((myRoom.startLevel-1)/6)) }} 级</span>
              · {{ chosenLevel.waves }} 波<br />{{ chosenLevel.desc }}
            </p>
            <p class="hint tight">
              {{ isHost ? '过关后可在营地整备。最后一关直接结算。' : '由房主选择关卡和开始游戏。你可以自由更换英雄。' }}
            </p>
            </template>
          </template>
        </section>

        <section class="card panel" :aria-labelledby="siegeMode ? 'siege-title' : 'role-title'">
          <div v-if="siegeMode && !myRoom" class="tide-options">
            <button class="practice" @click="lesson=true">初渡教学</button>
            <span v-if="chosenNight===4" class="tide-switch">每日夜巡 · 固定开启潮印</span>
            <label v-else-if="supportsBots" class="tide-switch">
              <input v-model="tidesEnabled" type="checkbox" />
              <span><b>{{ tidesEnabled ? '潮印速战' : '标准人机' }}</b> · {{battlefield===5 && lobby?.supportsSiegeV3 ? '双守均开启可共选' : '限单人'}}
                <small v-if="tidesEnabled">三选一 · 残血爆发 · 单守补给</small>
                <small v-else>不选潮印，夜巡仍有首领与合击</small>
              </span>
            </label>
          </div>
          <div v-if="siegeMode && lobby?.supportsSiegeV3 && battlefield===5 && !attacking" class="night-selector">
            <div><b>夜巡难度</b> · 人机进攻时生效{{myRoom?' · 建房时锁定':''}}</div>
            <div class="night-levels" role="group" aria-label="夜巡难度">
              <button v-for="(name,index) in nights.slice(0,lobby.supportsSiegeV4?5:4)" :key="name" type="button"
                :disabled="!!myRoom" :aria-pressed="(myRoom?(myRoom.siegeNight??0):nightMode)===index"
                @click="setNight(index as NightMode)">{{name}}</button>
            </div>
            <small>{{['初始每 18 秒一波 · 基础生命','初始每 16 秒一波 · 生命 +25%','每 14 秒一波 · 生命 +50%','每 18 秒一波 · 生命逐波增加 · 守到晨晶破碎','同日同阵容 · 相同首领、事件与选牌种子'][myRoom?(myRoom.siegeNight??0):nightMode]}}</small>
            <p v-if="challenge && !myRoom">好友目标 · {{challenge.day}} · {{challenge.team}} {{challenge.score}} 分（链接自报，仅同日同阵容比较）<span v-if="!lobby.supportsSiegeV4"> · 此服暂不支持每日挑战</span></p>
            <p v-if="!myRoom && chosenNight===4 && !draftBots.botAttacker">建房请选择人机进攻，或直接人机速战。</p>
            <p v-else-if="!myRoom && chosenNight===4 && siegeSize===3 && !draftBots.botDefenders">双守请选择创建房间，等好友加入。速战会分配人机队友。</p>
          </div>
          <SiegeBriefing
            v-if="siegeMode" :expanded-maps="!!lobby?.supportsSiegeV2" :map="battlefield" :attacking="attacking"
            :locked="!!myRoom && !isHost" @choose="chooseMap"
          />
          <template v-if="!attacking">
          <div class="role-head">
            <h2 id="role-title">选择英雄</h2>
            <button class="view-art" @click="galleryOpen = true">
              <AppIcon name="eye" :size="15" />剑士立绘
            </button>
          </div>
          <div class="roles" role="radiogroup" aria-labelledby="role-title">
            <button
              v-for="r in ROLES"
              :key="r.id"
              class="role-option"
              :class="{ selected: profile.role === r.id, locked: !ownsRole(account, r.id), sword: isSwordHero(r.id) }"
              :style="{ '--role': r.css }"
              role="radio"
              :aria-checked="profile.role === r.id"
              :title="ownsRole(account, r.id) ? '' : `特殊角色，在商店购买：${priceText(ROLE_STATS[r.id].price ?? {})}`"
              @click="pickRole(r.id)"
            >
              <SwordPortrait v-if="isSwordHero(r.id)" :role="r.id" />
              <span v-else class="role-icon">
                <SiegeIcon v-if="siegeMode" :kind="r.id" style="width:50px"/>
                <AvatarImage v-else :role="r.id" :size="50" />
                <span v-if="!ownsRole(account, r.id)" class="lock"><AppIcon name="lock" :size="11" /></span>
              </span>
              <span class="role-name">{{ r.name }}</span>
              <span v-if="!ownsRole(account, r.id)" class="role-price">{{ priceText(ROLE_STATS[r.id].price ?? {}) }}</span>
              <span v-else class="role-stats">
                <span><AppIcon name="heart" :size="11" /> {{ heroHp(r.id) }}</span>
                <span>{{ attackRangeText(r.id) }}</span>
                <span v-if="ROLE_STATS[r.id].speed !== 1">移速 ×{{ ROLE_STATS[r.id].speed }}</span>
              </span>
            </button>
          </div>
          <p v-if="siegeMode" class="role-desc">
            {{ selectedRole.name }} · 普攻伤害 {{ heroStats.damage * 4 }} · 间隔 {{ heroStats.cooldown / 1000 }} 秒 · 移速 ×{{ heroStats.speed }}
            <br />自动攻击身边的怪物，倒下后自动复活。本模式不使用背包技能和道具。
          </p>
          <p v-else class="role-desc">{{ selectedRole.desc }}
            <template v-if="adventure">
              <span v-if="profile.role === 'mage'">远征中每第三发伤害 +1，爆炸半径增大 40%。</span>
              <span v-if="ROLE_STATS[profile.role].campaignHaste">远征攻击间隔缩短 {{ ROLE_STATS[profile.role].campaignHaste }}%。</span>
            </template>
          </p>

          <p v-if="profile.mode==='campaign'" class="hint">过关赚星砂，强化主手和防具。同槽装备共享等级，回营可免费切换。单人挑战每局可免费原地复活一次。</p>
          <button v-if="adventure && account" class="kit" @click="openBag" :aria-label="selectedRole.name + '的角色装备'">
            <span v-for="{ slot, item } in equipment" :key="slot" :title="item ? gearInfo(item.id).name : GEAR_SLOTS[slot]">
              <GearIcon v-if="item" :id="item.id" :size="29" />
              <template v-else>{{ GEAR_SLOTS[slot] }}</template>
            </span>
            <b>配装 <AppIcon name="bag" :size="15" /></b>
          </button>
          <button v-if="isSwordHero(profile.role)" class="sword-preview" :style="{ '--tone': selectedRole.css }"
                  @click="galleryOpen = true" :aria-label="'查看' + selectedRole.name + '全身立绘'">
            <SwordPortrait :role="profile.role" />
            <strong>{{ selectedRole.name }}</strong>
            <span v-if="!siegeMode" class="subtitle">{{ previewModeText }}</span>
            <span class="full"><AppIcon name="eye" :size="14" />查看全身</span>
          </button>
          <div v-else-if="!siegeMode" class="preview" :style="{ '--glow': previewRing }">
            <AvatarImage :role="profile.role" :size="112" :animated="!lightEffects()" />
            <div class="preview-info">
              <strong>{{ selectedRole.name }}</strong>
              <span>{{ previewModeText }}</span>
            </div>
          </div>
          </template>
        </section>
        <footer class="lobby-actions" :class="{ quick: !myRoom && supportsBots }">
          <button v-if="!myRoom && supportsBots" class="btn btn-primary" :disabled="startDisabled"
            title="沿用所选地图与阵营，其余席位全部设为人机" @click="quickSiege"><AppIcon name="play" :size="14"/>人机速战 · {{ createAsAttacker ? '进攻' : '防守' }}</button>
          <button class="btn start" :class="!myRoom && supportsBots ? 'btn-ghost' : 'btn-primary'" :disabled="startDisabled" @click="onStart">
            <AppIcon :name="profile.mode !== 'team' && !myRoom ? 'plus' : 'play'" :size="16" />
            {{ roomBusy ? '连接房间中…' : startText }}
          </button>
        </footer>
      </div>

      <SiegeLesson v-if="lesson && !myRoom" @close="lesson=false"/>
      <JourneyDialog v-if="journalOpen && account?.journey" :journey="account.journey"
        :gold="account.gold" :diamonds="account.diamonds" :pending="goalPending" :result="goalResult"
        @claim="claimGoals" @close="journalOpen = false" />
      <SwordGallery v-if="galleryOpen" :selected="profile.role" :can-equip="adventure && !!account" @close="galleryOpen = false"
                    @choose="chooseSword" />
      <ShopDialog
        v-if="shopOpen && account"
        v-model:tab="shopTab"
        :account="account"
        :message="shopMessage"
        :busy="shopBusy"
        @buy="buy"
        @close="shopOpen = false"
      />
      <BagDialog
        v-if="bagOpen && account"
        :account="account"
        :message="shopMessage"
        :busy="shopBusy"
        :role="profile.role"
        :initial-slot="initialSlot"
        @change-role="pickRole"
        @equip-gear="equipGear"
        @salvage-gear="salvageGear"
        @set-loadout="setLoadout"
        @equip-relic="equipRelic"
        @open-shop="openShop"
        @close="bagOpen = false"
      />
    </div>
  </main>
</template>

<style scoped>
.night-selector { padding:10px 12px; background:linear-gradient(105deg,#0b2139,#291c41); border:1px solid #837dd866;
  color:#cbd5fb; font-size:12px; border-radius:12px; margin-bottom:12px }
.night-selector b { color:#fae0a3 }
.night-levels { display:grid;grid-auto-flow:column;grid-auto-columns:1fr;gap:5px; margin:8px 0 }
.night-levels button { border-radius:8px; background:#172441; border:1px solid #6983ad80; color:#bed6fa; padding:7px 2px; font-size:13px }
.night-levels button[aria-pressed=true] { background:#523e74; border-color:#f9d48e; color:#fff5c5 }
.night-selector small { font-size:11px }
.tide-options { display:flex; margin-bottom:12px; align-items:stretch; gap:8px; flex-wrap:wrap }
.practice { padding:8px; border-radius:9px; font-size:13px; color:#ffe2a1; background:#403448; border:1px solid #987451; cursor:pointer }
.practice:hover { border-color:currentColor }
.tide-switch { flex:1 1 175px; display:flex; align-items:center; gap:10px; padding:9px 12px; background:#112a3a; border:1px solid #58a69c60; border-radius:9px; cursor:pointer; font-size:13px }
.tide-switch b { color:#ffda90 }
.tide-switch small { display:block; color:#afdcdb; line-height:1.6 }
.tide-switch input { flex:none; width:18px; height:18px; accent-color:#61dbc4 }
.expedition {
  display:flex; align-items:center; gap:12px; margin-top:14px; padding:12px;
  background:#10233b; border:1px solid var(--border); color:var(--text-muted); border-radius:10px; cursor:pointer;
}
.expedition.enabled { color:#ffd589; border-color:#ce9a55; background:linear-gradient(110deg,#483129,#182741) }
.expedition span { flex:1; font-size:14px }
.expedition small { display:block; font-size:12px; line-height:1.55; margin-top:4px; color:#b9cee3 }
.expedition input { width:20px; height:20px; accent-color:var(--accent) }
.rally,.daily-link { display:flex; flex-wrap:wrap; align-items:center; gap:8px 12px; padding:12px 16px; text-align:left }
.rally div,.rally > span,.rally > strong { flex:1 1 180px; min-width:0; overflow-wrap:anywhere }
.rally strong { color:var(--accent) }
.rally small { display:block; margin-top:4px; color:var(--text-muted) }
.rally .btn,.lobby-actions.quick .btn { padding:10px 14px; min-width:0; font-size:14px; letter-spacing:0 }
.daily-link {
  cursor:pointer; color:#ffdc93; font:14px var(--font); border:1px solid #7eaeab66; border-radius:12px;
  background:linear-gradient(110deg,#173d45fa,#11243dfa 70%);
}
.daily-link:hover,.daily-link:focus-visible { border-color:#ffe0a2 }
.daily-link span { color:#b8d4df; font-size:12px }
.daily-link strong { color:#90f9d3; margin-left:auto }
.lobby-actions.quick { gap:10px; flex-wrap:wrap }
.lobby-actions.quick .btn { flex:1 1 120px }
.lobby-actions.quick .btn-ghost { background:#112540; color:#97f8dc; border-color:#468884 }
@media(max-width:420px) { .daily-link span { order:3; width:100% } }
.lobby-page {
  position: relative;
  height: 100%;
  overflow-y: auto;
  overflow-x: hidden;
}

.shade {
  position: fixed;
  inset: 0;
  background: linear-gradient(180deg, rgba(7, 14, 40, 0.26), rgba(7, 14, 40, 0.56));
  pointer-events: none;
}

.lobby {
  position: relative;
  max-width: 1100px;
  margin: 0 auto;
  padding: 20px 16px 24px;
  display: flex;
  flex-direction: column;
  gap: 18px;
  min-height: 100%;
}

/* 顶栏 */
.lobby-header:has(.battle-settings.expanded) {
  position: relative;
  z-index: 4;
}

.lobby-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

.brand {
  display: flex;
  align-items: center;
  gap: 12px;
}

.logo {
  display: grid;
  place-items: center;
  width: 40px;
  height: 40px;
  border-radius: 12px;
  color: var(--accent);
  background: rgba(234, 169, 68, 0.12);
  border: 1px solid rgba(234, 169, 68, 0.35);
}

.brand h1 {
  margin: 0;
  font-size: 19px;
  letter-spacing: 3px;
}

.brand p {
  margin: 2px 0 0;
  font-size: 12px;
  color: var(--text-faint);
  letter-spacing: 2px;
}

.header-right {
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 0;
}

.shop-bar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
  padding: 6px;
}

.journal-link.claimable { color:var(--accent); background:#68481f55 }
.journal-link span { display:grid; place-items:center; width:17px; height:17px; border-radius:50%; font:700 11px var(--mono); color:#341c04; background:var(--accent) }
.bar-btn {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 6px 10px;
  border-radius: 8px;
  border: 1px solid var(--border-strong);
  background: rgba(236, 232, 220, 0.04);
  color: var(--text);
  font: inherit;
  font-size: 13px;
  font-weight: 600;
  cursor: pointer;
}

.bar-btn:hover {
  border-color: var(--accent);
  color: var(--accent);
}

.user {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 6px 6px 6px 8px;
  min-width: 0;
}

.user-avatar {
  flex-shrink: 0;
}

.user-name {
  font-size: 14px;
  font-weight: 600;
  max-width: 140px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.icon-btn {
  display: grid;
  place-items: center;
  width: 32px;
  height: 32px;
  border: none;
  border-radius: 8px;
  background: transparent;
  color: var(--text-muted);
  cursor: pointer;
}

.icon-btn:hover {
  background: rgba(236, 232, 220, 0.08);
  color: var(--text);
}

/* 主体两栏 */
.lobby-grid {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 18px;
  align-items: start;
}

.card {
  padding: 20px;
  min-width: 0;
  background: linear-gradient(145deg, #1b3051f5, #101b36f5);
  box-shadow: inset 0 0 0 3px #0d1831, inset 0 0 0 4px #45587b, var(--shadow);
}

.sizes { display:grid; grid-template-columns:1fr 1fr; gap:10px }
.siege-options { display:grid; margin-top:20px; gap:18px }
.side-tip { font-size:13px; line-height:1.65; margin:12px 0; color:#ffd994; text-wrap:pretty }
.sizes .chosen { color:var(--accent); border-color:currentColor; background:#ffcb6614 }
.sides .btn[aria-pressed=true] {
  color: #78eed9;
  border-color: currentColor;
  background: color-mix(in srgb, currentColor 10%, transparent);
}
.sides .btn:last-child[aria-pressed=true] { color: #ffa087 }
.seat-choice {
  --side: #78eed9;
  display: grid;
  grid-template-columns: minmax(0, 1fr) repeat(2, minmax(60px, 22%));
  align-items: center;
  gap: 4px;
  padding: 4px 4px 4px 10px;
  border: 1px solid var(--border);
  border-radius: var(--radius-sm);
  background: #0b193380;
}
.seat-choice + .seat-choice { margin-top: 6px }
.seat-choice.offense { --side: #ffa087 }
.seat-choice span {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 13px;
  font-weight: 600;
  color: var(--side);
}
.seat-choice .btn { padding: 8px 0; color: var(--text-muted); background: transparent; font-size: 13px }
.seat-choice .btn:hover { background: #ffffff0d }
.seat-choice .btn[aria-pressed=true] {
  color: var(--side);
  border-color: currentColor;
  background: color-mix(in srgb, var(--side) 12%, transparent);
}
.bot-tag {
  padding: 2px 6px;
  margin-right: 3px;
  border-radius: 4px;
  font-size: 11px;
  font-weight: 600;
  color: #a5dfff;
  background: #5fbaff20;
  white-space: nowrap;
}
.add-bot { margin-left: auto; color: #a5dfff; gap: 4px }
.swap:disabled { cursor: wait; opacity: .6 }
.siege-avatar { width: 36px; flex: none }
.siege-members .member-name > span {
  display: block;
  overflow: hidden;
  text-overflow: ellipsis;
}
.side-label { color: #78eed9; font-size: 12px; margin-top: 2px }
.side-label.offense { color: #ffa087 }
.swap { flex: none; padding: 8px; font-size: 12px }
.party-map { flex: none; width: 60px; height: 48px; object-fit: cover; border-radius: 5px }
.card h2::before { content:'◆'; font-size:11px; margin-right:8px; color:var(--accent) }
.card h2 {
  margin: 0 0 12px;
  font-size: 13px;
  font-weight: 600;
  letter-spacing: 2px;
  color: var(--text-muted);
}

.card h2:not(:first-child) {
  margin-top: 22px;
}

/* 模式卡片 */
.modes {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 10px;
}

.mode {
  width: 100%;
  display: flex;
  gap: 9px;
  align-items: center;
  padding: 12px 10px;
  text-align: left;
  border-radius: var(--radius-sm);
  border: 1.5px solid var(--border-strong);
  background: rgba(236, 232, 220, 0.03);
  color: var(--text);
  cursor: pointer;
  transition: border-color 0.15s, background 0.15s;
}

.mode:hover:not(.selected) {
  background: rgba(236, 232, 220, 0.07);
}

.mode:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 2px;
}

.mode:nth-child(1) .mode-icon { color:#75ebce }
.mode:nth-child(2) .mode-icon { color:#ffc77a }
.mode:nth-child(3) .mode-icon { color:#9bc6ff }
.mode.selected {
  border-color: var(--accent);
  background: linear-gradient(135deg, rgba(234, 169, 68, 0.14), rgba(234, 169, 68, 0.03));
}

.mode-icon {
  display: grid;
  place-items: center;
  flex-shrink: 0;
  width: 44px;
  height: 44px;
  border-radius: 12px;
  color: var(--text-muted);
  background: rgba(236, 232, 220, 0.06);
  transition: color 0.15s, background 0.15s;
}

.mode.selected .mode-icon {
  color: var(--accent);
  background: rgba(234, 169, 68, 0.12);
}

.mode-body {
  display: flex;
  flex-direction: column;
  gap: 5px;
}

.mode-title {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 16px;
  font-weight: 700;
}

.mode-check {
  color: var(--accent);
}

.mode-desc {
  font-size: 12px;
  line-height: 1.6;
  color: var(--text-muted);
}

.room-stats {
  margin-top: 14px;
  padding: 14px 16px;
  border-radius: var(--radius-sm);
  background: rgba(0, 0, 0, 0.25);
  border: 1px solid var(--border);
}

.score {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 12px;
}

.score-team {
  font-size: 13px;
  font-weight: 600;
}

.score-team.red {
  color: #ff9b8c;
}

.score-team.blue {
  color: #8fbcff;
}

.score-num {
  min-width: 32px;
  text-align: center;
  font-family: var(--mono);
  font-size: 26px;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
}

.score-sep {
  color: var(--text-faint);
  font-size: 20px;
}

.server-status {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  margin-top: 10px;
  font-size: 12px;
  color: var(--text-muted);
}

.server-status.standalone {
  margin-top: 14px;
  padding: 10px 14px;
  border-radius: var(--radius-sm);
  background: rgba(0, 0, 0, 0.25);
  border: 1px solid var(--border);
}

.server-status .dot {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: var(--text-faint);
}

.server-status.online .dot {
  background: var(--success);
  box-shadow: 0 0 0 3px rgba(130, 212, 108, 0.18);
}

.server-status.connecting .dot {
  background: var(--accent);
  animation: pulse 1s ease-in-out infinite;
}

.server-status.offline {
  color: var(--danger);
}

.server-status.offline .dot {
  background: var(--danger);
}

@keyframes pulse {
  50% {
    opacity: 0.3;
  }
}

/* 队伍选择 */
.teams {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 10px;
}

.team-option {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 6px;
  padding: 14px 8px 12px;
  border-radius: var(--radius-sm);
  border: 1.5px solid var(--border-strong);
  background: rgba(236, 232, 220, 0.03);
  color: var(--text-muted);
  cursor: pointer;
  transition: border-color 0.15s, background 0.15s, color 0.15s;
}

.team-option:hover {
  background: rgba(236, 232, 220, 0.07);
}

.team-option:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 2px;
}

.team-dot {
  width: 18px;
  height: 18px;
  border-radius: 50%;
  border: 2px solid rgba(255, 255, 255, 0.35);
}

.team-option.red .team-dot {
  background: #e5604f;
}

.team-option.blue .team-dot {
  background: #4f8fe5;
}

.team-label {
  font-size: 14px;
  font-weight: 700;
  color: var(--text);
}

.team-count {
  font-size: 12px;
  min-height: 1.2em;
}

.team-option.selected {
  color: var(--text);
}

.team-option.red.selected {
  border-color: #e5604f;
  background: rgba(229, 96, 79, 0.14);
}

.team-option.blue.selected {
  border-color: #4f8fe5;
  background: rgba(79, 143, 229, 0.14);
}

.team-option.auto.selected {
  border-color: var(--accent);
  background: rgba(234, 169, 68, 0.12);
  color: var(--accent);
}

/* 闯关房间列表 */
.room-input {
  width: 100%;
  padding: 11px 14px;
  border-radius: var(--radius-sm);
  border: 1.5px solid var(--border-strong);
  background: rgba(0, 0, 0, 0.25);
  color: var(--text);
  font: inherit;
  font-size: 14px;
}

.room-input:focus {
  outline: none;
  border-color: var(--accent);
}

.hint.tight {
  margin-top: 8px;
}

.room-error {
  margin: 0 0 10px;
}

.parties {
  display: flex;
  flex-direction: column;
  gap: 8px;
  max-height: 320px;
  margin: 0;
  padding: 0;
  list-style: none;
  overflow-y: auto;
}

.party-option {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 10px 10px 10px 14px;
  border-radius: var(--radius-sm);
  border: 1.5px solid var(--border);
  background: rgba(236, 232, 220, 0.03);
}

.party-option.off {
  opacity: 0.55;
}

.party-icon {
  display: grid;
  place-items: center;
  flex-shrink: 0;
  width: 36px;
  height: 36px;
  border-radius: 10px;
  color: #6fcf8f;
  background: rgba(111, 207, 143, 0.12);
}

.party-icon.playing,
.party-icon.complete {
  color: var(--accent);
  background: rgba(234, 169, 68, 0.12);
}

.party-body {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.party-name {
  font-size: 14px;
  font-weight: 700;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.party-meta,
.party-members {
  font-size: 12px;
  color: var(--text-muted);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.party-members {
  color: var(--text-faint);
}

.join-btn {
  flex-shrink: 0;
  min-width: 76px;
  padding: 8px 12px;
  font-size: 13px;
  border-color: #6fcf8f;
  color: #8fe0a8;
  background: rgba(111, 207, 143, 0.1);
}

.join-btn.live {
  border-color: var(--accent);
  color: var(--accent);
  background: rgba(234, 169, 68, 0.1);
}

.join-btn:disabled {
  border-color: var(--border-strong);
  color: var(--text-muted);
  background: transparent;
  cursor: not-allowed;
}

.hint.empty {
  margin: 4px 0 0;
  text-align: center;
}

/* 等待中的房间 */
.room-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 12px 14px;
  margin-bottom: 4px;
  border-radius: var(--radius-sm);
  background: linear-gradient(135deg, rgba(234, 169, 68, 0.14), rgba(234, 169, 68, 0.03));
  border: 1.5px solid var(--accent);
}

.room-title {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}

.room-label {
  font-size: 11px;
  letter-spacing: 2px;
  color: var(--accent);
}

.room-name {
  font-size: 17px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.leave-btn {
  flex-shrink: 0;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 7px 12px;
  font-size: 13px;
}

.members {
  display: flex;
  flex-direction: column;
  gap: 6px;
  margin: 0;
  padding: 0;
  list-style: none;
}

.member-row {
  display: flex;
  align-items: center;
  gap: 10px;
  min-height: 48px;
  padding: 6px 8px 6px 10px;
  border-radius: var(--radius-sm);
  border: 1.5px solid var(--border);
  background: rgba(236, 232, 220, 0.03);
}

.member-row.me {
  border-color: rgba(111, 207, 143, 0.6);
}

.member-row.empty {
  justify-content: center;
  border-style: dashed;
  color: var(--text-faint);
  font-size: 12px;
}

.member-name {
  flex: 1;
  min-width: 0;
  font-size: 14px;
  font-weight: 600;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.host-tag {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  flex-shrink: 0;
  padding: 2px 7px;
  border-radius: 999px;
  font-size: 11px;
  color: #1a1408;
  background: #f2c14e;
}

.member-role {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  flex-shrink: 0;
  font-size: 12px;
  font-weight: 600;
}

.icon-btn.kick {
  width: 28px;
  height: 28px;
  flex-shrink: 0;
}

.icon-btn.kick:hover {
  color: var(--danger);
}

#member-title { display: flex; align-items: center; flex-wrap: wrap }
.room-capacity {
  margin-left: auto;
  font-size: 12px;
  color: var(--text-muted);
  letter-spacing: normal;
  font-weight: 400;
}
.chapters {
  display: flex;
  gap: 4px;
  margin-bottom: 9px;
  background: #0a122b88;
  padding: 3px;
  border-radius: 9px;
}
.chapters button {
  flex: 1;
  border-radius: 6px;
  background: transparent;
  color: var(--text-muted);
  border: 1px solid transparent;
  padding: 6px 0;
  font: 600 12px var(--mono);
  cursor: pointer;
}
.chapters button:hover { color: white }
.chapters button[aria-pressed="true"] {
  background: #f2c14e1e;
  color: #ffe09d;
  border-color: #b39559;
}
.levels {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 185px), 1fr));
  gap: 6px;
  max-height: 248px;
  overflow-y: auto;
}

.level-option {
  display: flex;
  align-items: center;
  gap: 5px;
  min-width: 0;
  padding: 8px 6px;
  text-align: left;
  border-radius: var(--radius-sm);
  border: 1.5px solid var(--border);
  background: rgba(236, 232, 220, 0.03);
  color: var(--text);
  cursor: pointer;
  transition: border-color 0.15s, background 0.15s;
}

.level-option:hover:not(:disabled):not(.selected) {
  background: rgba(236, 232, 220, 0.07);
}

.level-option:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 2px;
}

.level-option.selected {
  border-color: var(--accent);
  background: rgba(234, 169, 68, 0.12);
}

.level-option.locked {
  cursor: default;
}

.level-option.locked:not(.selected) {
  opacity: 0.55;
}

.level-num {
  display: grid;
  place-items: center;
  flex-shrink: 0;
  width: 22px;
  height: 22px;
  border-radius: 6px;
  font-family: var(--mono);
  font-size: 12px;
  font-weight: 700;
  color: var(--text-muted);
  background: rgba(236, 232, 220, 0.08);
}

.level-option.selected .level-num {
  color: #1a1408;
  background: var(--accent);
}

.level-name {
  flex: 1;
  min-width: 0;
  font-size: 13px;
  font-weight: 600;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.level-tag {
  flex-shrink: 0;
  padding: 1px 6px;
  border-radius: 999px;
  font-size: 10.5px;
  border: 1px solid;
}

.level-tag.feature {
  color: #8fd4ff;
  border-color: rgba(143, 212, 255, 0.5);
}

.level-tag.boss {
  color: #ff9b8c;
  border-color: rgba(255, 155, 140, 0.5);
}

.level-desc {
  margin: 10px 2px 0;
  font-size: 12.5px;
  line-height: 1.6;
  color: var(--text-muted);
}

.level-desc strong {
  color: var(--text);
}

/* 职业选择 */
.role-head {
  display:flex;
  align-items:center;
  justify-content:space-between;
  gap:8px;
  margin-bottom:10px;
}
.role-head:not(:first-child) { margin-top:22px }
.role-head h2 { margin:0 }
.view-art,.full {
  display:inline-flex;
  align-items:center;
  gap:6px;
  font-size:12px;
  color:var(--accent);
}
.view-art { cursor:pointer; background:none; border:0; padding:4px 0 4px 6px }
.view-art:hover { color:var(--accent-hover) }
.role-option.sword {
  isolation:isolate;
  position:relative;
  overflow:hidden;
  justify-content:flex-end;
  min-height:106px;
  padding:6px 0;
  gap:2px;
  color:#f5f4ff;
  text-shadow:0 1px 5px #020817;
}
.role-option.sword.selected { box-shadow:0 0 0 1px var(--role) }
.role-option.sword .portrait-crop {
  position:absolute;
  z-index:-2;
  inset:0;
  width:100%;
  height:100%;
  --crop-radius:0;
  --crop-y:30%;
  --crop-zoom:clamp(275px,265%,370px);
}
.role-option.sword::before {
  content:'';
  position:absolute;
  z-index:-1;
  inset:0;
  background:linear-gradient(transparent 30%,#0b142977 53%,#0b1429ed 85%);
}
.role-option.sword.selected .role-name { color:var(--role) }
.role-option.sword:hover { border-color:var(--role) }
.sword-preview {
  display:flex;
  position:relative;
  isolation:isolate;
  flex-direction:column;
  width:100%;
  min-height:162px;
  justify-content:center;
  text-align:left;
  padding:20px 55% 20px 20px;
  gap:8px;
  background:color-mix(in srgb,var(--tone) 22%,#0e1a34);
  border:1px solid color-mix(in srgb,var(--tone) 56%,#0e1a34);
  border-radius:var(--radius-sm);
  overflow:hidden;
  cursor:pointer;
}
.sword-preview .portrait-crop {
  position:absolute;
  inset:0;
  width:100%;
  height:100%;
  --crop-x:71%;
  --crop-zoom:max(122%,460px);
  --crop-y:34%;
  --crop-radius:0;
  z-index:-2;
}
.sword-preview::before {
  content:'';
  position:absolute;
  inset:0;
  z-index:-1;
  background:linear-gradient(95deg,#0a152f 15%, #0a152fe8 25%, #0a152f00 63%);
}
.sword-preview:hover { border-color:var(--tone) }
.sword-preview strong { font-size:24px; color:var(--tone); letter-spacing:.14em }
.sword-preview .subtitle { font-size:13px; overflow-wrap:anywhere }
.full { margin-top:8px }
@media(max-width:380px) {
  .sword-preview { padding-left:12px }
}

.roles {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 6px;
}

.role-option {
  --role: var(--accent);
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 4px;
  padding: 6px 1px;
  min-width: 0;
  text-align: center;
  border-radius: var(--radius-sm);
  border: 1.5px solid var(--border-strong);
  background: rgba(236, 232, 220, 0.03);
  color: var(--text-muted);
  cursor: pointer;
  transition: border-color 0.15s, background 0.15s, color 0.15s;
}

.role-option:hover:not(.selected) {
  background: rgba(236, 232, 220, 0.07);
}

.role-option:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 2px;
}

.role-option.locked .role-icon {
  opacity: 0.84;
}


.lock {
  position: absolute;
  right: -3px;
  bottom: -3px;
  display: grid;
  place-items: center;
  width: 18px;
  height: 18px;
  border-radius: 50%;
  color: var(--text);
  background: #2a302a;
  border: 1px solid var(--border-strong);
}

.role-price {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  font-family: var(--mono);
  font-size: 12px;
  font-weight: 700;
  color: #8fd4ff;
}

.role-option.selected {
  border-color: var(--role);
  background: color-mix(in srgb, var(--role) 14%, transparent);
  color: var(--text);
}

.role-icon {
  position: relative;
  display: grid;
  place-items: center;
  width: 50px;
  height: 50px;
  background: radial-gradient(closest-side, color-mix(in srgb, var(--role) 32%, transparent), transparent);
}

.role-name {
  font-size: 14px;
  font-weight: 700;
  color: var(--text);
}

.role-stats {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: 4px 8px;
  font-size: 11px;
}

.role-stats span {
  display: inline-flex;
  align-items: center;
  gap: 3px;
}

.role-desc {
  margin: 10px 2px 0;
  min-height: 2.8em;
  font-size: 12.5px;
  line-height: 1.6;
  color: var(--text-muted);
}

/* 角色形象 */
.preview {
  display: flex;
  align-items: center;
  gap: 18px;
  padding: 12px;
  border-radius: var(--radius-sm);
  margin-bottom: 12px;
}

.preview-info {
  display: flex;
  flex-direction: column;
  gap: 6px;
  min-width: 0;
}

.preview-info strong {
  font-size: 18px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.preview-info span {
  font-size: 13px;
  color: var(--text-muted);
}

.hint,
.room-alert {
  margin: 14px 0 0;
  font-size: 12px;
  color: var(--text-faint);
}

.room-alert {
  display: flex;
  align-items: center;
  gap: 6px;
  color: var(--danger);
}

/* 底部操作 */
.lobby-actions {
  position:sticky;
  bottom:14px;
  z-index:3;
  display: flex;
  justify-content: center;
  margin-top: auto;
  padding-top: 4px;
}

.start {
  min-width: 240px;
  padding: 14px 28px;
  font-size: 16px;
  letter-spacing: 3px;
}

@media (max-width: 760px) {
  .lobby-grid {
    grid-template-columns: 1fr;
  }

  .lobby-header {
    flex-wrap: wrap;
  }

  .header-right {
    width: 100%;
    justify-content: space-between;
  }

  /* 手机上开始按钮固定在底部，随时可点 */
  .lobby-actions {
    position: sticky;
    bottom: 0;
    margin: 0 -16px -24px;
    padding: 12px 16px max(16px, env(safe-area-inset-bottom));
    background: linear-gradient(180deg, transparent, rgba(5, 9, 7, 0.92) 35%);
  }

  .start {
    width: 100%;
  }
}

@media (max-width: 420px) {
  .user-name {
    display: none;
  }

  .card {
    padding: 16px;
  }


  .levels {
    grid-template-columns: 1fr;
  }
}
.role-stats span:nth-child(3) { display:none }
.header-right { flex-wrap:wrap }
.preview-info span { color:#fff }
.lobby-grid { grid-template-columns:minmax(0,1fr) minmax(0,1.1fr) }
@media(min-width:761px) {
  .lobby-grid { grid-template-rows:auto 1fr }
  .lobby-grid > section:nth-child(2) { grid-area:1/2/3/3 }
  .lobby-actions { grid-area:2/1; margin:0; padding:0; position:static }
  .start { width:100% }
  .siege-draft .lobby-actions, .boss-draft .lobby-actions, .duo-draft .lobby-actions { position:sticky }
  .siege-draft .card:first-child > h2:not(:first-child) { margin-top:16px }
}
@media(min-width:1021px) {
  .siege-options { grid-template-columns: 1fr 1fr }
  .siege-options .sizes { gap:6px }
  .siege-options .btn { padding-inline:6px; gap:5px }
}
@media(min-width:1021px) and (max-height:755px) {
  :is(.siege-draft, .boss-draft, .duo-draft) .card:first-child { padding-block:14px }
  :is(.siege-draft, .boss-draft, .duo-draft) .mode { padding-block:7px }
  :is(.siege-draft, .boss-draft, .duo-draft) .server-status.standalone { margin-top:8px; padding-block:6px }
  .siege-options { margin-top:12px }
}
.mode {
  isolation:isolate;
  position:relative;
  overflow:hidden;
  background:#101c38;
}
.mode::before {
  content:"";
  position:absolute;
  inset:0;
  z-index:-1;
  background:linear-gradient(90deg,#122242 12%,#122242ee 42%,#12224211), url('/camp.png') 50% 41%/cover;
}
.mode:nth-child(2)::before { background-position:center, center 74%; filter:hue-rotate(-24deg) }
.mode:nth-child(3)::before { background-position:center, center 56%; filter:hue-rotate(34deg) }
.mode.siege::before {
  /* 大厅模式卡不再提前请求整张战场原图。 */
  background: linear-gradient(95deg,#102c46 8%,#0e2548ed 50%,#0e254833),
    repeating-radial-gradient(ellipse at 93% 95%,transparent 0 13px,#83efff30 14px 15px,transparent 16px 25px),
    radial-gradient(ellipse at 94% 98%,#4ac8d1,#1c5573 35%,#102c46 75%);
}
@media(max-width:560px) { .user-name { display:none } .user { gap:5px } }
.mode.siege .mode-icon { color: #8bf5ff; background: #7bf3ff20 }
.mode.duo::before {
  background:linear-gradient(115deg,#56263de6,#432140cc 51%,#213862db 51.5%,#1a4782cf),url('/camp.png') 50% 58%/cover;
}
.mode.duo .mode-icon { color:#ffe5b2; background:linear-gradient(115deg,#f15e6055 49%,#599fff55 51%) }
.mode.duo .mode-desc { color:#d4dcef }
.duo-banner {
  display:grid;
  grid-template-columns:1fr 28px 1fr;
  justify-items:center;
  align-items:center;
  border:1px solid var(--border-strong);
  border-radius:var(--radius-sm);
  margin-top:16px;
  padding:12px 0;
  background:linear-gradient(105deg,#772941,#341f38 49.7%,#162943 50%,#205598);
  color:#ffe3a0;
}
.duo-banner span { display:flex; align-items:center; gap:6px; font-size:14px; font-weight:700; color:#ffb9ae }
.duo-banner span:last-child { color:#b2d9ff }
.mode.selected { box-shadow:0 0 0 1px var(--accent) }
.mode.selected .mode-title { color:var(--accent) }
.mode:hover::before { opacity:.82 }
@media(max-width:760px){
  .lobby-grid { grid-template-columns:minmax(0,1fr) }
  .lobby-actions { margin-bottom:0; background:linear-gradient(transparent,#0d1b31ef 48%) }
  .user-name { max-width:72px }
  .lobby-header { position:relative }
  .header-right .user { position:absolute; top:0; right:0 }
  .shop-bar { width:100%; justify-content:space-between; flex-wrap:wrap }
  .preview-info { overflow-wrap:anywhere }
}
@media(max-width:390px) { .role-name { font-size:12px } }
@media(max-width:510px), (min-width:761px) and (max-width:1020px) {
  .mode { flex-direction: column; align-items: start; gap: 6px }
  .mode-icon { width: 34px; height: 34px }
  .mode-body { gap: 3px }
  .mode-desc { line-height: 1.35 }
  .mode-title { font-size: 14px }
  .party-map { display: none }
  .party-option, .siege-members .member-row { gap: 6px; padding-inline: 6px }
  .sizes .btn { padding-inline: 7px }
}
.role-stats { gap:3px }
.role-price { font-size:10px; white-space:normal; overflow-wrap:anywhere }
.preview { position:relative; isolation:isolate; padding:10px 18px; overflow:hidden; background:linear-gradient(90deg,#0e203552,#081630e8 77%),url(/camp.png) center 68%/cover }
.preview::before { content:""; position:absolute; left:34px; bottom:20px; width:76px; height:15px; border:2px solid var(--glow); border-radius:50%; box-shadow:0 0 16px var(--glow),inset 0 0 10px var(--glow); z-index:-1 }
.preview-info strong { font-size:22px; color:var(--glow) }
@media(max-width:480px), (min-width:761px) and (max-width:940px) { .roles { grid-template-columns:repeat(3,minmax(0,1fr)) } }
.mode.boss::before { background:linear-gradient(90deg,#321f34 10%,#321f34d9 55%,#381b3055),url('/siege/caldera.webp') center 48%/cover }
.mode.boss .mode-icon { color:#ffac80; background:#ff835622 }
.mode.boss .mode-title { color:#ffd5a1 }
.kit { display:flex; width:100%; align-items:center; color:var(--text-faint); padding:9px; gap:5px; background:#0a1530; border:1px solid var(--border); border-radius:8px; cursor:pointer }
.kit:hover { border-color:var(--accent) }
.kit span { border:1px dashed var(--border-strong); border-radius:5px; background:#162948; height:35px; display:grid; place-items:center; flex:1; max-width:52px; font-size:11px }
.kit span:has(svg) { border-style:solid }
.kit b { font-size:13px; color:var(--accent); margin-left:auto; display:inline-flex; gap:4px; align-items:center }
</style>
