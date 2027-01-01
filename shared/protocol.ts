/**
 * 客户端与服务端之间的消息协议（JSON over WebSocket）。
 * 本文件只包含类型，客户端用 `import type` 引入；C++ 服务端按同样的字段收发，修改时两边需同步。
 */

/** team 是随时加入的自由团战，arena 是由房主开局的 1v1、三人混战和 2v2。 */
export type GameMode = 'team' | 'campaign' | 'boss' | 'arena' | 'siege'

export type Team = 'red' | 'blue' | 'gold'
/** 加入时选择的队伍，auto 表示由服务端分到人少的一队 */
export type TeamChoice = 'red' | 'blue' | 'auto'

/**
 * 职业：坦克、射手、刺客、法师人人都有；狙击手、狂战士、圣骑士、枪骑士、炮手是特殊角色，要在商店买。
 * 数值见 rules.ts 的 ROLE_STATS
 */
export type Role = 'tank' | 'shooter' | 'assassin' | 'mage' | 'sniper' | 'berserker' | 'paladin' | 'lancer' | 'gunner' | 'druid' | 'fox' | 'smith' | 'sol'
  | 'ember' | 'tide' | 'kestrel'

/** 技能解锁后放进出战栏（最多两个），战斗中按 Q / E 释放 */
export type SkillId = 'dash' | 'heal' | 'shockwave' | 'shield' | 'frost' | 'rage' | 'star' | 'nova' | 'vortex' | 'chain' | 'beam' | 'aegis' | 'taunt'
/** 道具：生命药水、炸弹、复活十字、疾风药剂、地雷。消耗品，出战栏只能带一种，战斗中按 F 使用 */
export type ItemId = 'potion' | 'bomb' | 'revive' | 'haste' | 'mine'
/** 商店里的三类商品 */
export type ShopKind = 'role' | 'skill' | 'item' | 'relic'

export interface JourneyGoal {
  id: string
  title: string
  detail: string
  daily: boolean
  target: number
  progress: number
  gold: number
  diamonds: number
  claimed: boolean
}
export interface JourneyState { day: string; goals: JourneyGoal[] }
export interface GoalResult { ok: boolean; count: number; gold: number; diamonds: number; reason?: string }
export type GearSlot = 'helmet' | 'chest' | 'weapon' | 'pants' | 'boots'
export type GearStat = 'hp' | 'damage' | 'haste' | 'skillHaste' | 'crit' | 'critDamage' | 'guard' | 'drain'
export interface GearItem {
  uid: number
  id: string
  affixes: { stat: GearStat; value: number }[]
}
export interface RoleBuild {
  slots: Partial<Record<GearSlot, number>>
  skills: SkillId[]
  item?: ItemId
  relic: string
}

/** 账号的货币、背包和出战栏（登录后服务端推送，购买、换装后更新） */
export interface AccountState {
  journey?: JourneyState
  gear: GearItem[]
  /** 没有单独保存过的英雄沿用旧账号的默认出战栏。 */
  builds: Partial<Record<Role, RoleBuild>>
  relics: string[]
  equippedRelic: string
  username: string
  gold: number
  diamonds: number
  /** 买下的特殊角色（普通职业不在这里，人人都有） */
  roles: Role[]
  skills: SkillId[]
  /** 每种道具的数量 */
  items: Record<ItemId, number>
  loadout: { skills: SkillId[]; item?: ItemId }
}

/** 进入游戏时自己的出战栏和货币（welcome 里），冷却时间以毫秒计 */
export interface LoadoutState {
  skills: { id: SkillId; cooldown: number; remainingMs?: number }[]
  /** 射手自带的回身箭，独立于两个出战栏技能。 */
  backshot?: { cooldown: number; remainingMs?: number }
  item?: { id: ItemId; count: number; remainingMs?: number }
  gold?: number
  diamonds?: number
}

export type MonsterType = 'slime' | 'wolf' | 'archer' | 'golem' | 'bat' | 'bomber' | 'wolfking' | 'lich' | 'ghost' | 'charger' | 'bloom' | 'splitter' | 'prism' | 'moth' | 'bell' | 'astrarch' | 'dragon'


export interface ArenaState {
  phase: 'loading' | 'countdown' | 'playing' | 'finished'
  seconds: number
  target: number
  winner: string
  /** 仅 2v2 下发团队总分。平局和中断时不指定胜队。 */
  teamScores?: TeamScores
  winnerTeam?: 'red' | 'blue'
  reason: string
  scores: { name: string; kills: number; team: Team; participated?: boolean }[]
}

export interface TeamScores {
  red: number
  blue: number
}

/** 大厅中显示的团队对战房间概况 */
export interface TeamRoomInfo {
  /** 可加入的下一场，不是所有分场的汇总。 */
  limit?: number
  instances?: number
  fresh?: boolean
  red: number
  blue: number
  scores: TeamScores
}

/** 闯关房间的状态：等待房主开始、游戏中（可以中途加入）、已经通关（不能再加入） */
export type RoomStatus = 'waiting' | 'playing' | 'complete'

/** 大厅中显示的闯关房间 */
export interface RoomInfo {
  siegeNight?: import('./siege').NightMode
  teamCounts?: TeamScores
  /** 临时断线的保留席位；不计为在线，原玩家可直接回房。 */
  reserved?: string[]
  expedition?: boolean
  boss?: boolean
  siege?: boolean
  attacker?: string
  botCount?: number
  arena: boolean
  id: string
  name: string
  /** 等待中是房主，开始之后是最早进入游戏的人 */
  host: string
  members: string[]
  status: RoomStatus
  /** 等待中是房主选的起始关卡，开始之后是当前关卡，从 1 开始 */
  level: number
  levelCount: number
  maxPlayers: number
}

/** 等待中的房间成员（还在大厅里，没有进入游戏） */
export interface RoomMember {
  team?: 'red' | 'blue'
  id: string
  name: string
  role: Role
  bot?: boolean
}

/**
 * 关卡特色玩法：fog 迷雾（只看得见队友身边）、meteors 陨石雨（玩家和怪物都会被砸到）、
 * defend 守护水晶（水晶被打碎就失败）、shrink 毒圈（安全区每波缩小，圈外掉血）、survive 坚守（坚持到倒计时结束）、
 * treasure 寻宝（捡金币直接存进账号）、elite 精英（怪物全是精英）、barrels 炸药桶（打中就连环爆炸）
 */
export type LevelFeature = 'fog' | 'meteors' | 'defend' | 'shrink' | 'survive' | 'treasure' | 'elite' | 'barrels' | 'beacons'
  | TrialKind | 'finale'

export type TrialKind = 'pearls' | 'tide' | 'escort' | 'whirlpool' | 'tiles' | 'mirror' | 'shade' | 'bounty'
  | 'buds' | 'chain' | 'turrets' | 'beam' | 'dragon' | 'zodiac'

/** 龙巢的预警和判定采用相同的服务器坐标。angle 是扇形半角（弧度）。 */
export interface DragonCast {
  id: string
  action: 'hunt' | 'breath' | 'blaze' | 'tail' | 'sweep' | 'aim' | 'dive' | 'flight' | 'stunned' | 'nova' | 'eruption' | 'cinder'
  from: { x: number; y: number }
  to: { x: number; y: number }
  radius: number
  inner: number
  angle: number
}

/** 首领点名和场地机关各自计时。交叉扑击的 radius 为半宽，angle 为弧度。 */
export interface BossStrike {
  kind: 'pack' | 'eclipse' | 'echo' | 'chains' | 'zCircle' | 'zRing' | 'zLane'
  /** 生肖技能名。圆和环逐点判定，冲锋按两点一组的圆头线段判定，radius 为半宽。 */
  name?: string
  period: number
  left: number
  radius: number
  inner: number
  angle: number
  points: { x: number; y: number; carrier: string }[]
}

export interface TrialState {
  kind: TrialKind
  dragon?: DragonCast
  strike?: BossStrike
  /** 蓄力期间首领承受的伤害减半，向上取整。 */
  braced?: boolean
  cycle: number
  progress: number
  /** 本轮周期与剩余时间（毫秒）。非周期机关的 period 为 0。 */
  period: number
  left: number
  marked?: string
  points: { x: number; y: number; radius: number; carrier?: string; left?: number }[]
}

/** 房主选择起始关卡时显示的关卡简介 */
export interface LevelBrief {
  name: string
  desc: string
  feature?: LevelFeature
  /** 这一关有首领 */
  boss: boolean
  waves: number
}

/** 自己所在的、等待开始的房间。成员第一个是房主 */
export interface WaitingRoom {
  siegeNight?: import('./siege').NightMode
  expedition?: boolean
  boss?: boolean
  siege?: boolean
  attacker?: string
  arena: boolean
  id: string
  name: string
  selfId: string
  hostId: string
  /** 房主选的起始关卡，从 1 开始 */
  startLevel: number
  maxPlayers: number
  members: RoomMember[]
  levels: LevelBrief[]
}

/** 世界参数，由服务端下发，保证所有客户端生成同一张地图 */
export interface WorldConfig {
  width: number
  height: number
  tileSize: number
  seed: string
  /** 主题决定地块纹理和环境装饰，通行性由 seed 决定。未指定时使用森林。 */
  theme?: 'volcano' | 'frost' | 'toxic' | 'blood' | 'desert' | import('./map').Region
}

export interface PlayerState {
  /** 快照中的剩余效果时间（毫秒），不重播施法事件。 */
  hasteMs?: number
  slowMs?: number
  rageMs?: number
  shieldMs?: number
  attackMs?: number
  /** 首领战中恢复重连玩家的倒地倒计时和效果，时长均为剩余毫秒。 */
  killerId?: string
  id: string
  name: string
  x: number
  y: number
  /** 团队对战中的队伍；闯关模式没有这个字段 */
  team?: Team
  role: Role
  hp: number
  maxHp: number
  /** false 表示已被击败、等待复活 */
  alive: boolean
  /** 闯关中途重连，恢复自己的复活倒计时 */
  respawnMs?: number
  rescueProgress?: number
  /** 击败数：团队对战中是击败的玩家，闯关模式中是击败的怪物 */
  kills: number
}

/** 服务端锁定的轨迹。环震按玩家中心判定，inner 为零时打击整个圆，ms 为零表示落地。 */
export type MonsterWarning =
  | { type: 'monsterCharge'; id: string; x: number; y: number; toX: number; toY: number; radius: number; ms: number }
  | { type: 'monsterPattern'; id: string; x: number; y: number; angle: number; step: number; rays: number; range: number; ms: number }
  | { type: 'monsterPulse'; id: string; x: number; y: number; inner: number; outer: number; ms: number }

export interface MonsterState {
  faust?: boolean
  enraged?: boolean
  warning?: MonsterWarning
  id: string
  type: MonsterType
  name: string
  x: number
  y: number
  hp: number
  maxHp: number
  /** 受击半径（像素），决定显示大小 */
  radius: number
  /** 首领：在界面顶部显示血条 */
  boss: boolean
  /** 已经发现玩家、正在追击；false 表示还在原地游荡（闯关模式才有） */
  aggro?: boolean
  tauntedBy?: string
  tauntMs?: number
  /** 精英怪（精英关卡），名字前面带"精英" */
  elite?: boolean
}

/** 埋在地上的地雷，ownerId 是埋雷的玩家 */
export interface MineState {
  id: number
  ownerId: string
  x: number
  y: number
}

export interface Position {
  id: string
  x: number
  y: number
}

/** 子弹发射时的状态，客户端据此按速度自行推算飞行轨迹 */
export interface BulletState {
  id: number
  /** 发射者：玩家或怪物的 id */
  ownerId: string
  x: number
  y: number
  /** 速度（像素/秒） */
  vx: number
  vy: number
  /** 法球的爆炸半径（像素）：有这个字段说明是法球，结束时会爆炸 */
  blast?: number
}

/** 闯关模式中掉在地上的东西：爱心（受伤的玩家走过去回血）或金币（寻宝关卡，谁碰到都能捡） */
export interface PickupState {
  id: number
  x: number
  y: number
  kind?: 'coin'
}

/** 守护关卡地图中心的水晶 */
export interface ObjectiveState {
  x: number
  y: number
  radius: number
  hp: number
  maxHp: number
}

/**
 * 闯关进度的阶段：
 * intro 关卡开场倒计时 → fighting 战斗中 → break 两波之间的间隔 → … → cleared 本关完成 → 营地等待房主继续 → 下一关的 intro；
 * 全队同时倒下进入 failed，倒计时后重新开始本关；最后一关完成后进入 complete。
 */
export type CampaignPhase = 'intro' | 'fighting' | 'break' | 'cleared' | 'failed' | 'complete'

export type GearKey = 'blade' | 'focus' | 'armor' | 'wind'
export type CampKey = GearKey | 'pulse' | 'bloom' | 'tonic' | 'feather'
export type CampAction = 'buy' | 'equip' | 'ready' | 'next'
export interface CampStats {
  maxHp: number
  damage: number
  attackMs: number
  skillHaste: number
  /** 仅营地提供，含当前装备加成，未习得时供购买预览。 */
  pulseDamage?: number
  bloomHeal?: number
}
export type PerkKey = 'storm' | 'frost' | 'wind' | 'ember' | 'grace' | 'harvest'
export type PerkPick = PerkKey | 'keep'
export interface RunState extends CampStats {
  earnedClear?: boolean
  rewardPending?: boolean
  perks?: PerkKey[]
  offers?: PerkKey[]
  picked?: PerkPick | ''
  gearLoot?: GearItem
  relic: string
  loot: string[]
  name: string
  revision: number
  shards: number
  ready: boolean
  blade: number
  focus: number
  armor: number
  wind: number
  useFocus: boolean
  useWind: boolean
  pulse: boolean
  bloom: boolean
  tonic: boolean
  feather: boolean
  /** 仅整备时下发。费用为零代表免费换装，满级的当前装备没有下一步。 */
  maxRank?: number
  previews?: Partial<Record<GearKey, CampStats & { cost: number }>>
}

export interface CampaignState {
  expedition?: boolean
  draftOpen?: boolean
  bossPhase?: number
  trial?: TrialState
  beacons?: { x: number; y: number; radius: number; progress: number }[]
  timeSavedMs?: number
  epoch: number
  host: string
  runs: RunState[]
  gold: number
  diamonds: number
  shards: number
  partyId: string
  /** 当前关卡，从 1 开始 */
  level: number
  levelCount: number
  /** 从第几关开始的（房主选择），通关后重新开始也回到这一关 */
  startLevel: number
  levelName: string
  levelDesc: string
  /** 这一关的特色玩法 */
  feature?: LevelFeature
  /** 守护关卡的水晶；生命值归零即失败 */
  objective?: ObjectiveState
  /** 毒圈关卡的安全区：从 radius 在 shrinkMs 毫秒内线性缩小到 target，圈外每秒掉血 */
  zone?: { x: number; y: number; radius: number; target: number; shrinkMs: number }
  /** 炸药桶关卡里还没爆的桶 */
  barrels?: { id: number; x: number; y: number }[]
  /** 当前波次，从 1 开始；0 表示第一波还没开始 */
  wave: number
  waveCount: number
  /** 场上剩余的怪物数量 */
  enemiesLeft: number
  phase: CampaignPhase
  /** 当前阶段还剩多少毫秒（intro / break / cleared / failed 阶段有效） */
  phaseMs: number
  /** 本次闯关已用时间（毫秒）；complete 阶段为通关总用时 */
  elapsedMs: number
}

/** 异常时发送一份前台采样摘要。账号和房间由服务端查当前连接，未采到的指标填 0。 */
export interface LagReport {
  type: 'lagReport'
  reason: 'fps' | 'stall' | 'latency' | 'timeout'
  fps: number
  worstFrameMs: number
  frameCap: number
  quality: 'smooth' | 'hd' | 'ultra'
  reduced: boolean
  adaptive: boolean
  rttMs: number
  serverMs: number
  tickMaxMs: number
  timeouts: number
}

/** 客户端 → 服务端 */
export type ClientMessage =
  | LagReport
  /** 在当前大厅或对局的连接上测往返耗时，序号仅用于匹配应答。 */
  | { type: 'latencyProbe'; seq: number }
  | { type: 'equipRelic'; role: Role; id: string }
  | { type: 'equipGear'; role: Role; slot: GearSlot; uid: number }
  | { type: 'salvageGear'; uid: number }
  | { type: 'refreshGoals' }
  | { type: 'claimGoals'; day: string; id: string }
  // ---------- 账号（还没进入游戏时）：注册、登录的回复是 authResult，成功后再推送 account
  | { type: 'register'; username: string; password: string }
  | { type: 'login'; username: string; password: string }
  /** 用登录时拿到的令牌认证这个连接（大厅页每次连接都要发） */
  | { type: 'auth'; token: string; supportsZodiac?: boolean; supportsDuo?: boolean }
  /** 在商店购买，count 只对道具有效（一次买几个）。回复 shopResult，成功后推送 account */
  | { type: 'buy'; kind: ShopKind; id: string; count?: number }
  /** 设置出战栏：最多两个技能、一种道具（都要已经拥有） */
  | { type: 'setLoadout'; role: Role; skills: SkillId[]; item?: ItemId }
  /**
   * 进入游戏（名字取自账号）。team 只用于团队对战；party 用于竞技场或闯关模式：要进入的房间 id（房间要已经开始），
   * 不填表示新建一个房间并直接开始
   */
  | { type: 'join'; token: string; mode: GameMode; role: Role; team?: TeamChoice; party?: string; resume?: boolean; resumeKey?: string; actionEpoch?: boolean; siegeV2?: boolean; siegeV3?: boolean; siegeV4?: boolean; siegeV5?: boolean; siegeV6?: boolean; siegeV7?: boolean }
  | { type: 'leaveMatch' }
  // ---------- 以下只能在大厅里发送（还没进入游戏，要先 auth）：闯关房间
  /** 创建房间并成为房主；roomName 为空时叫「某某的房间」 */
  | {
      type: 'createRoom'
      expedition?: boolean
      role: Role
      roomName?: string
      bossLevel?: number
      arenaSize?: 2 | 3 | 4
      siegeSize?: 2 | 3
      siegeMap?: 1 | 2 | 3 | 4 | 5
      siegeNight?: import('./siege').NightMode
      attacker?: boolean
      botAttacker?: boolean
      botDefenders?: number
    }
  /** 房主设置整个攻防房间的人机阵容，只能占用空位。 */
  | { type: 'setSiegeBots'; botAttacker: boolean; botDefenders: number }
  | { type: 'setAttacker'; id: string }
  | { type: 'siegeProbe'; stamp: number }
  | { type: 'siegeQuit' }
  | { type: 'siegeCall'; kind: import('./siege').CallKind }
  | { type: 'siegeGhost'; kind: string; x: number; y: number }
  /** 2v2 等候室，换到空位，或由房主交换两边各一名成员。 */
  | { type: 'setArenaTeam'; team: 'red' | 'blue'; id?: string }
  | { type: 'swapArenaTeams'; redId: string; blueId: string }
  | { type: 'siegeMove'; dx: number; dy: number }
  | { type: 'siegePlace'; kind: string; x: number; y: number }
  | { type: 'siegeOrder'; spell?: import('./siege').SiegeSpell; x: number; y: number }
  | { type: 'siegeArt' | 'siegeDash' }
  | { type: 'siegeBuilding'; action: import('./siege').TowerAction; id: string }
  | { type: 'siegeSkill'; id: string }
  /** 加入一个等待中的房间；房间已经开始时服务端回复 roomStarted，直接去游戏里中途加入 */
  | { type: 'joinRoom'; room: string; role: Role }
  | { type: 'leaveRoom' }
  /** 在房间里换英雄 */
  | { type: 'updateMember'; role: Role }
  /** 房主选择起始关卡（从 1 开始） */
  | { type: 'setRoomLevel'; level: number }
  /** 房主请一名成员离开 */
  | { type: 'kickMember'; id: string }
  /** 房主开始游戏：所有成员收到 roomStarted */
  | { type: 'startRoom' }
  /** epoch 来自 welcome / levelStart，服务端用它丢弃上一关残留的移动消息 */
  | { type: 'move'; x: number; y: number; epoch?: number }
  /**
   * 朝 (dirX, dirY) 方向攻击：射手发射子弹，法师发射法球，坦克和刺客近战，服务端会做归一化。
   * (x, y) 是出手时自己的实时位置，服务端用它判定（与服务端记录的位置相差太远时不采信）
   */
  | { type: 'attack'; epoch?: number; dirX: number; dirY: number; x?: number; y?: number }
  /** 移动方向由客户端提供，服务端从已验证的位置计算落点并反向射击。 */
  | { type: 'backshot'; epoch?: number; dirX: number; dirY: number }
  /** 释放出战栏第 slot 个技能，(dirX, dirY) 是方向（冲刺用），(x, y) 同 attack */
  | { type: 'skill'; epoch?: number; slot: number; dirX: number; dirY: number; x?: number; y?: number }
  /** 使用出战栏的道具，(dirX, dirY) 是从自己指向瞄准点的向量（炸弹扔到那里，有最远距离） */
  | { type: 'useItem'; epoch?: number; dirX: number; dirY: number; x?: number; y?: number }
  /** 闯关模式通关后，从第 1 关重新开始 */
  | { type: 'ready'; tides?: boolean }
  | { type: 'siegePact'; spell: import('./siege').Ritual; seq:number }
  | { type: 'siegePick'; round: number; key: import('./siege').TideKey }
  | { type: 'restart' }
  | { type: 'camp'; action: CampAction; key?: CampKey; epoch: number; revision: number }
  | { type: 'pickPerk'; epoch: number; wave: number; key: PerkPick }

/** 服务端 → 客户端 */
export type ServerMessage =
  /** 计时均为服务端本地的耗时（毫秒），不需要对齐客户端与服务器时钟。 */
  | {
      type: 'latencyReply'
      seq: number
      serverMs: number
      queueMs: number
      processingMs: number
      /** 最近 3 秒最慢一帧的游戏逻辑耗时，独立于本次往返测量。 */
      tickMaxMs: number
    }
  | import('./siege').SiegeMessage
  | { type: 'balance'; roles: { id: Role; maxHp: number; speed: number; damage: number; cooldown: number; bulletSpeed?: number }[] }
  | { type: 'liveStats'; players: { id: string; hp: number; maxHp: number; attackMs: number }[] }
  | { type: 'relicDrop'; text: string }
  /** 连接建立后、加入房间前，服务端推送并实时更新各房间概况 */
  | { type: 'lobby'; team: TeamRoomInfo; rooms: RoomInfo[]; supportsSiege?: boolean; supportsSiegeBots?: boolean; supportsSiegeV2?: boolean; supportsSiegeV3?: boolean; supportsSiegeV4?: boolean; supportsExpedition?: boolean; supportsDuo?: boolean }
  | { type: 'joinFailed'; reason: string }
  /** 注册 / 登录 / 令牌认证的结果；成功时带上令牌（浏览器保存，之后的连接用它认证） */
  | { type: 'authResult'; ok: boolean; token?: string; username?: string; reason?: string }
  | { type: 'account'; account: AccountState }
  | ({ type: 'goalResult' } & GoalResult)
  /** 购买或设置出战栏的结果，失败时 reason 可以直接展示 */
  | { type: 'shopResult'; ok: boolean; reason?: string }
  /** 自己所在的等待中房间有变化（有人进出、换职业、房主选关） */
  | { type: 'room'; room: WaitingRoom }
  /** 房间操作失败（房间已满、已经解散等） */
  | { type: 'roomError'; reason: string }
  /** 被房主请出了房间 */
  | { type: 'roomClosed'; reason: string }
  /** 房间开始了：用 join 带上这个房间 id 进入游戏 */
  | { type: 'roomStarted'; id: string }
  | WelcomeMessage
  | LevelStartMessage
  /** 闯关进度有变化（阶段、波次、剩余怪物数） */
  | { type: 'arena'; arena: ArenaState }
  | { type: 'campaign'; campaign: CampaignState }
  | { type: 'playerJoined'; player: PlayerState }
  | { type: 'playerLeft'; id: string }
  /** 本轮移动过的玩家和怪物 */
  | { type: 'positions'; players: Position[]; monsters: Position[] }
  | { type: 'positionCorrection'; epoch: number; x: number; y: number }
  | { type: 'backshotUsed'; id: string; epoch: number; fromX: number; fromY: number; x: number; y: number; dirX: number; dirY: number; cooldown: number }
  | { type: 'backshotCooldown'; remainingMs: number }
  | { type: 'bulletFired'; bullet: BulletState }
  /** 子弹命中、撞到障碍物或超出射程 */
  | { type: 'bulletRemoved'; id: number }
  /**
   * 玩家或怪物挥出一次近战攻击（用于播放动画）：(x, y) 为出手位置，range 为扇形半径，arc 为扇形角度（度），
   * hits 为被打中的玩家 / 怪物 id（之后会各收到一条 damaged）
   */
  | { type: 'melee'; id: string; x: number; y: number; dirX: number; dirY: number; range: number; arc: number; hits: string[] }
  /**
   * 玩家或怪物受到伤害，hp 为剩余生命值，by 为攻击者 id。
   * (kx, ky) 为击退位移：怪物由服务端推开；玩家由被打中的那个客户端自己推开
   */
  | { type: 'damaged'; crit?: boolean; guarded?: boolean; id: string; hp: number; amount: number; by: string; kx?: number; ky?: number }
  /**
   * 以 (x, y) 为中心、半径 radius 的爆炸（法师的法球、爆炸蘑菇自爆、陨石），id 为攻击者（陨石是 METEOR_ID），
   * hits 为被炸到的玩家 / 怪物 id（之后会各收到一条 damaged）
   */
  | { type: 'explosion'; id: string; x: number; y: number; radius: number; hits: string[] }
  /**
   * 预警：ms 毫秒后会发生半径 radius 的爆炸。id 是一只怪物时，爆炸发生在它所在的位置，(x, y) 为发出预警时的位置；
   * id 是 METEOR_ID 时是陨石，落在 (x, y)
   */
  | { type: 'telegraph'; id: string; x: number; y: number; radius: number; ms: number }
  /** scores 只在团队对战中出现 */
  | { type: 'playerKilled'; id: string; killerId: string; respawnMs: number; scores?: TeamScores }
  /** 闯关模式：小队人数变了，倒下的玩家还要等多久复活也跟着变 */
  | { type: 'respawnTimer'; id: string; respawnMs: number }
  /** 闯关模式：倒下的玩家被队友救援的进度（0 ~ 1，每变化 0.1 发一次；队友走开后会回落） */
  | { type: 'rescue'; id: string; progress: number }
  /** by 是把他原地救起来的队友；自动复活时没有这个字段 */
  | { type: 'playerRespawned'; id: string; x: number; y: number; hp: number; by?: string }
  | MonsterWarning
  | { type: 'monsterMend'; id: string; target: string; hp: number; amount: number }
  | { type: 'monsterSpawned'; monster: MonsterState }
  | { type: 'monsterKilled'; id: string; killerId: string }
  /** 怪物发现了玩家，开始追击（之前在原地游荡） */
  | { type: 'monsterAlert'; id: string }
  /** 首领生命值过半，进入狂暴：移动更快、出手更频繁 */
  | { type: 'monsterEnraged'; id: string }
  | { type: 'pickupSpawned'; pickup: PickupState }
  /** 有人释放了技能：(x, y) 是出手位置，(dirX, dirY) 是方向，cooldown 是冷却，ms 是持续时间，targets 是群体嘲讽命中的怪物编号 */
  | { type: 'skillUsed'; id: string; skill: SkillId; slot: number; x: number; y: number; dirX: number; dirY: number; cooldown: number; ms?: number; allies?: string[]; targets?: string[] }
  /** 连锁雷击和日蚀射线共用的命中轨迹，职业被动触发时也会广播 */
  | { type: 'strikePath'; id: string; skill: 'chain' | 'beam'; path: { x: number; y: number }[]; radius: number }
  /** 被冰霜新星减速 ms 毫秒（玩家或怪物）；被减速的玩家自己的客户端放慢移动 */
  | { type: 'slowed'; id: string; ms: number }
  | { type: 'mineSpawned'; mine: MineState }
  /** 地雷被踩响（随后有一条 explosion）、过期或被同一个人埋的新雷顶掉 */
  | { type: 'mineRemoved'; id: number }
  /** 有人用了道具：(tx, ty) 是炸弹的落点，left 是他还剩几个 */
  | { type: 'itemStock'; item: ItemId; count: number; remainingMs: number; reason?: string }
  | { type: 'itemUsed'; id: string; item: ItemId; x: number; y: number; tx: number; ty: number; left: number }
  /** 回复了生命值（治疗技能、药水），hp 为回复后的生命值 */
  | { type: 'healed'; id: string; hp: number; amount: number }
  /** 只发给自己：获得了金币、钻石（击败敌人、完成关卡），total 是现在的总数 */
  | { type: 'reward'; gold: number; diamonds: number; totalGold: number; totalDiamonds: number; reason?: string }
  /** 爱心被捡起（by 为捡起的玩家，hp 为他回血后的生命值）或过期消失（没有 by） */
  | { type: 'pickupTaken'; id: number; by?: string; hp?: number }

export interface WelcomeMessage {
  /** 仅发给当前玩家的闯关续接凭据，不写入本地存储或 URL。 */
  resumeKey?: string
  bullets?: BulletState[]
  type: 'welcome'
  selfId: string
  mode: GameMode
  world: WorldConfig
  /** 当前房间所有玩家，包含自己 */
  players: PlayerState[]
  monsters: MonsterState[]
  /** 团队对战才有 */
  arena?: ArenaState
  scores?: TeamScores
  /** 闯关模式才有 */
  campaign?: CampaignState
  epoch?: number
  /** 闯关模式：地上还没被捡起的爱心 */
  pickups?: PickupState[]
  /** 自己的出战栏和货币 */
  loadout?: LoadoutState
  /** 地上的地雷 */
  mines?: MineState[]
}

/** 闯关模式开始（或重新开始）一关：换地图、全员满血回到出生点 */
export interface LevelStartMessage {
  type: 'levelStart'
  epoch: number
  world: WorldConfig
  players: PlayerState[]
  monsters: MonsterState[]
  campaign: CampaignState
}
