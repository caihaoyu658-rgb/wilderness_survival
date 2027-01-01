/**
 * 游戏主场景：一局游戏的全部画面和本地逻辑都在这里。
 *
 * 权威划分（谁说了算）：
 * - 自己的移动和碰撞由本地计算（手感好），每 50ms 把位置上报给服务端；
 * - 攻击是否命中、扣多少血、谁倒下、怪物怎么走，全部以服务端为准，本地只负责"演出来"。
 *   唯一的例外是近战挥砍动画和刺客突进：按下就在本地立刻播放，不等服务端，命中与否仍看服务端回来的 melee.hits。
 *
 * 数据流：
 *   键盘 / 鼠标 / 触屏摇杆 → updateMovement、updateAim → tryAttack 发送 attack
 *   服务端消息 → onServerMessage → 更新各单位的状态和外观 → 通过 hooks 通知 Vue 界面（血量、比分、关卡进度）
 *
 * 生命周期：Phaser 依次调用 init → preload → create → 每帧 update。闯关换关时服务端发 levelStart，
 * 这里调用 scene.restart 用新地图重建整个场景；注意 restart 复用同一个实例，所以 init 里要把所有状态清空。
 */
import Phaser from 'phaser'
import { bearing, freeLabelY, rescueTarget } from '../compass'
import { createTrail } from '../trail'
import { lightEffects, playCue, sampleFrame } from '../feedback'
import { createAtmosphere } from '../atmosphere'
import { Tile, BLOCKING_TILES, blocksBullet, generateMap, type TileMap } from '../../../../shared/map'
import { regionOf, createRegionAtlas, decorateRegion, paintWilds } from '../regions'
import {
  ITEM_COOLDOWN,
  ITEM_STATS,
  METEOR_ID,
  MONSTER_AGGRO_RANGE,
  PLAYER_RADIUS,
  PLAYER_SPEED,
  RAGE_COOLDOWN_SCALE,
  RESCUE_RADIUS,
  ROLE_STATS,
  SKILL_STATS,
  SLOW_FACTOR,
  ZONE_ID,
} from '../../../../shared/rules'
import type {
  ArenaState,
  BulletState,
  CampaignState,
  GameMode,
  ItemId,
  LevelStartMessage,
  LoadoutState,
  MineState,
  MonsterState,
  MonsterType,
  ObjectiveState,
  PickupState,
  PlayerState,
  Role,
  ServerMessage,
  SkillId,
  Team,
  TeamScores,
  WelcomeMessage,
  WorldConfig,
} from '../../../../shared/protocol'
import { GAME_CONFIG } from '../../../../shared/config'
import { drawBeacons, drawMonsterHalo, encounterSeal, fillRing, shatterMonster, warnAttack } from '../encounterEffects'
import { effectiveDamage } from '../battleLog'
import { heroKey } from '../heroes'
import { SWORD_HEROES, SWORD_SIZE, SWORD_FEET, barOffset, isSwordHero, poseUrl } from '../animeHeroes'
import { decorateDragonArena } from '../dragonArena'
import { objectives, paintTrial } from '../trials'
import { paintBossStrike } from '../bossStrikes'
import { zodiacAt } from '../zodiac'
import { renderWisp, renderZodiac } from '../zodiacArt'
import { drawAegis, drawSignature, drawStrike } from '../heroEffects'
import type { VirtualInput } from '../input'
import { MONSTER_COLORS, WING_FRAMES, hasWings, monsterTextureKey } from '../monsters'
import { isCaster, roleInfo } from '../roles'
import {
  ALLY_BULLET_COLOR,
  ALLY_COLOR,
  ALLY_LABEL_COLOR,
  BULLET_COLORS,
  ENEMY_BULLET_COLOR,
  ENEMY_SWING_COLOR,
  TEAM_COLORS,
  TEAM_LABEL_COLORS,
  TEAM_NAMES,
} from '../teams'
import {
  FOG_LIGHT_RADIUS,
  PLAYER_SIZE,
  TILE_VARIANTS,
  createTextures,
  tileFrame,
  tilesetKey,
} from '../textures'
import type { GameClient } from '@/net/GameClient'

export interface HudStats {
  tileX: number
  tileY: number
  online: number
  kills: number
}

export interface SelfStatus {
  hp: number
  maxHp: number
}

/** 闯关小队成员（包含自己），用于界面上的队伍列表和通关结算 */
export interface PartyMember {
  id: string
  name: string
  role: Role
  hp: number
  maxHp: number
  alive: boolean
  kills: number
  self: boolean
  /** 倒下的队友预计复活的时刻（本地 Date.now() 时钟），存活时没有 */
  respawnAt?: number
  /** 倒下的队友被救援的进度 0 ~ 1 */
  rescue?: number
  direction?: number
  tiles?: number
}

export interface BossStatus {
  name: string
  hp: number
  maxHp: number
  /** 生命值过半后狂暴 */
  enraged: boolean
}

/** 技能栏格子，职业专属动作不占用出战栏。 */
export interface ActionSlot {
  kind: 'skill' | 'item' | 'backshot'
  id: SkillId | ItemId | 'backshot'
  /** 冷却毫秒数 */
  cooldown: number
  /** 下次可以用的时刻（本地 Date.now() 时钟） */
  readyAt: number
  /** 道具剩余数量 */
  count?: number
}

/** 获得的奖励（reward 消息） */
export type RewardInfo = Extract<ServerMessage, { type: 'reward' }>

/** 场景向外（Vue 界面）通知的回调 */
export interface SceneHooks {
  onStats?: (stats: HudStats) => void
  onElimination?: () => void
  onTeamKill?: (killerId: string) => void
  onDamage?: (amount: number, source?: string) => void
  onRescuedAlly?: () => void
  onArena?: (state: ArenaState) => void
  onScores?: (scores: TeamScores) => void
  onBossArrival?: (name: string) => void
  onNotice?: (text: string) => void
  onDeath?: (killerName: string, respawnMs: number) => void
  /** 自己倒下期间复活时间变了（小队人数变化） */
  onRespawnTimer?: (respawnMs: number) => void
  /** 自己倒下期间被队友救援的进度 0 ~ 1 */
  onRescue?: (progress: number) => void
  onRespawn?: () => void
  onSelf?: (status: SelfStatus) => void
  onParty?: (members: PartyMember[]) => void
  onCampaign?: (state: CampaignState) => void
  onBoss?: (boss: BossStatus | null) => void
  /** 技能栏的冷却、道具数量有变化 */
  onActions?: (slots: ActionSlot[]) => void
  onReward?: (reward: RewardInfo) => void
}

export interface MainSceneData {
  client: GameClient
  welcome: WelcomeMessage
  /** 触屏虚拟摇杆的输入状态 */
  input: VirtualInput
  /** 触屏模式：用攻击摇杆瞄准；否则用鼠标瞄准 */
  touch: boolean
  hooks?: SceneHooks
  /** 换关时把技能栏的冷却和道具数量带到新场景（第一次创建时从 welcome.loadout 生成） */
  actions?: ActionSlot[]
}

/** 上报自身位置的最小间隔（毫秒） */
const SEND_INTERVAL = 50
/** 远程玩家和怪物的插值平滑系数，越大越跟手 */
const REMOTE_SMOOTHING = 15
/** 英雄显示尺寸（像素），略大于碰撞体，便于看清 */
const HERO_DISPLAY_SIZE = 54
/** 朝向指示离角色中心的距离 */
const AIM_DISTANCE = HERO_DISPLAY_SIZE / 2 + 7
/** 镜头可以越过地图边缘的距离：角色在地图边上时也不会被顶部信息栏或底部触屏按键遮住 */
const CAMERA_MARGIN = 160
/** 头顶血条尺寸（像素） */
const HP_BAR_WIDTH = 34
const HP_BAR_HEIGHT = 4
/** 怪物贴图的显示边长 = 受击半径 × 该系数 */
const MONSTER_DISPLAY_SCALE = 2.5
/** 刺客出手突进的持续时间（毫秒），突进距离在配置文件里 */
const DASH_MS = 90
/** 冲刺技能持续多久（毫秒），距离见配置 */
const SKILL_DASH_MS = 160
const AURA_COLORS = { taunt: 0xff8646, shield: 0xf2d36b, aegis: 0x82ffdf, rage: 0xff6b5b, slow: 0x8fd4ff, haste: 0x9be37a }
type AuraKind = keyof typeof AURA_COLORS
/** 毒圈的颜色 */
const ZONE_COLOR = 0x7ac943
/** 精英怪：显示放大的倍数和脚下光圈的颜色 */
const ELITE_SCALE = 1.2
const ELITE_COLOR = 0xf2c14e
const HEAL_COLOR = 0x7fd45a
/** 被击退时的位移持续时间（毫秒） */
const KNOCK_MS = 140
/** 近战命中时的顿帧时长（毫秒）：画面停一下，打击感更强 */
const HITSTOP_MS = 45
const HITSTOP_HEAVY_MS = 75
/** 挥砍扫过去的时长和淡出时长（毫秒） */
const SWING_SWEEP_MS = 110
const SWING_FADE_MS = 170
/** 轻点攻击摇杆时，近战职业自动瞄准的额外搜索距离（像素） */
const AUTO_AIM_MELEE_SLACK = 60
/**
 * 触屏设备屏幕小，镜头拉远到能看见怪物的索敌范围：屏幕较短的一边的一半不小于 MONSTER_AGGRO_RANGE，
 * 也就是能追你的怪物都在画面里。但最多缩小到 MIN_TOUCH_ZOOM，再小就看不清角色了
 */
const MIN_TOUCH_ZOOM = 0.55
/** 镜头拉远后文字跟着变小，按这个比例放大回来一些（最多 1.5 倍） */
const TEXT_ZOOM_COMPENSATION = 0.85
/** 画面外怪物的指示箭头：离屏幕边缘的距离和大小（屏幕像素） */
const EDGE_MARK_INSET = 22
const EDGE_MARK_SIZE = 9
/** 法师法球的颜色：闯关模式里所有人的法球都用法师的职业色，团队对战用队伍色 */
const ORB_COLOR = roleInfo('mage').color
/** 怪物爆炸和预警圈的颜色 */
const ENEMY_BLAST_COLOR = 0xff7a3a
/** 狂暴首领的染色 */
const ENRAGE_TINT = 0xff9a8a
/** 幽灵是半透明的 */
const GHOST_ALPHA = 0.78
/** 守护水晶的颜色：画面外的指示箭头、受击闪光 */
const CRYSTAL_COLOR = 0x7fd8ff
/** 迷雾的颜色和浓度 */
const FOG_FILL = 'rgba(5, 8, 11, 0.94)'
/** 迷雾画在一张缩小的画布上再放大显示：边缘本来就是模糊的，省下每帧上传的像素 */
const FOG_SCALE = 0.25
const FOG_TEXTURE = 'fog'
/** 陨石从空中落下（预警结束前）用多久 */
const METEOR_FALL_MS = 450
const LABEL_FONT = "system-ui, 'PingFang SC', 'Microsoft YaHei', sans-serif"

type WASDKeys = Record<'W' | 'A' | 'S' | 'D', Phaser.Input.Keyboard.Key>

interface HpBar {
  bg: Phaser.GameObjects.Rectangle
  fill: Phaser.GameObjects.Rectangle
  width: number
}

/** 角色的外观：精灵、光圈、阴影、名字、血条，跟随角色位置移动 */
interface PlayerView {
  image: Phaser.GameObjects.Image
  ring: Phaser.GameObjects.Ellipse
  marker?: Phaser.GameObjects.Graphics
  shadow: Phaser.GameObjects.Ellipse
  label: Phaser.GameObjects.Text
  role: Role
  stride: number
  attackAt: number
  hpBar: HpBar
}

interface RemotePlayer extends PlayerView {
  name: string
  team?: Team
  role: Role
  hp: number
  maxHp: number
  alive: boolean
  kills: number
  targetX: number
  targetY: number
}

interface MonsterView {
  color: number
  wisp: boolean
  id: string
  name: string
  type: MonsterType
  boss: boolean
  hp: number
  maxHp: number
  /** 显示边长（像素） */
  size: number
  image: Phaser.GameObjects.Image
  shadow: Phaser.GameObjects.Ellipse
  /** 首领的血条显示在界面顶部，头顶不再显示 */
  hpBar: HpBar | null
  /** 精英怪脚下的金色光圈 */
  glow: Phaser.GameObjects.Ellipse | null
  targetX: number
  targetY: number
  /** 已经发现玩家（之前在游荡），画面外的指示箭头更醒目 */
  alerted: boolean
  enraged: boolean
  stride: number
  attackAt: number
  phaseOffset: number
}

/** 守护关卡地图中心的水晶 */
interface CrystalView {
  image: Phaser.GameObjects.Image
  glow: Phaser.GameObjects.Ellipse
  hpBar: HpBar
  hp: number
  maxHp: number
}

/** 倒下的队友（或自己）留在原地的标记：一圈救援范围 + 救援进度 */
interface DownMarker {
  x: number
  y: number
  progress: number
  graphics: Phaser.GameObjects.Graphics
  icon: Phaser.GameObjects.Text
}

interface Bullet {
  sprite: Phaser.GameObjects.Image
  enemy?: boolean
  vx: number
  vy: number
}

export class MainScene extends Phaser.Scene {
  private atmosphere!: ReturnType<typeof createAtmosphere>
  private client!: GameClient
  private hooks: SceneHooks = {}
  private virtualInput!: VirtualInput
  private arenaLive = false
  private duo = false
  private mode: GameMode = 'team'
  /** 闯关模式的关卡编号，随移动、攻击、技能和道具一起发送 */
  private epoch: number | undefined
  private world!: WorldConfig
  private map!: TileMap
  private trail?: ReturnType<typeof createTrail>
  private self!: PlayerState
  private initialPlayers: PlayerState[] = []
  private initialMonsters: MonsterState[] = []
  private initialBullets: BulletState[] = []
  private campaign: CampaignState | undefined

  /** 自己的碰撞体（不可见），外观由 selfView 绘制 */
  private player!: Phaser.Types.Physics.Arcade.SpriteWithDynamicBody
  private selfView!: PlayerView
  private aim!: Phaser.GameObjects.Image
  private keys!: WASDKeys
  private attackKeys: Phaser.Input.Keyboard.Key[] = []
  private remotes = new Map<string, RemotePlayer>()
  private monsters = new Map<string, MonsterView>()
  private monsterHalos!: Phaser.GameObjects.Graphics
  private bullets = new Map<number, Bullet>()
  private pickups = new Map<number, Phaser.GameObjects.Image>()
  private downMarkers = new Map<string, DownMarker>()
  /** 倒下的队友预计复活的时刻（本地时钟），用于队伍列表的倒计时 */
  private respawnAt = new Map<string, number>()
  private initialPickups: PickupState[] = []
  /** 画面外怪物的指示箭头，每帧重画 */
  private beacons: Phaser.GameObjects.Graphics | null = null
  private trialLayer?: Phaser.GameObjects.Graphics
  private receivedTrialAt = 0
  private edgeMarks!: Phaser.GameObjects.Graphics
  /** 迷雾关卡的黑幕：每帧铺满画面，再在每个活着的队友身边擦出一圈光 */
  private fog: Phaser.GameObjects.Image | null = null
  private readonly fogLights: number[] = []
  private crystal: CrystalView | null = null
  /** 镜头缩放（触屏上拉远），以及为了抵消缩放给文字加的放大倍数 */
  private zoom = 1
  private textScale = 1

  private alive = true
  private touch = false
  /** 最后一次移动的方向：没有瞄准输入时也用作攻击方向 */
  private facing = new Phaser.Math.Vector2(1, 0)
  private hasMoved = false
  /** 等待服务端确认回身箭落点，期间不上报起跳处的旧坐标。 */
  private backshotPendingUntil = 0
  /** 攻击方向：电脑上指向鼠标，触屏上来自攻击摇杆 */
  private aimDir = new Phaser.Math.Vector2(1, 0)
  /** 电脑上鼠标移到过画面里：之后用鼠标瞄准 */
  private mouseAim = false
  private pendingShot?: { until: number; dir?: Phaser.Math.Vector2 }
  private trails!: Phaser.GameObjects.Graphics
  /** 瞄准预览（近战扇形 / 射击方向），每帧重画 */
  private aimPreview!: Phaser.GameObjects.Graphics
  /** 突进和击退：在截止时间之前，用这个速度代替（或叠加到）正常移动 */
  private dashUntil = 0
  private dashVel = new Phaser.Math.Vector2()
  /** 技能在前，其后是道具和职业专属动作。 */
  private actions: ActionSlot[] = []
  private itemKey!: Phaser.Input.Keyboard.Key
  private handledSkillTaps: number[] = [0, 0]
  private handledItemTaps = 0
  /** 跟着某个玩家或怪物走的光环（护盾、狂热、减速、疾风）：键是"id:种类"，结束时刻是场景时钟 */
  private auras = new Map<string, { id: string; arc: Phaser.GameObjects.Arc; until: number; caster?: string }>()
  private mines = new Map<number, Phaser.GameObjects.Image>()
  private initialMines: MineState[] = []
  private barrels = new Map<number, Phaser.GameObjects.Image>()
  /** 毒圈：本地按服务端给的起止半径和时间插值 */
  private zone: { x: number; y: number; from: number; to: number; start: number; end: number } | null = null
  private zoneGraphics: Phaser.GameObjects.Graphics | null = null
  private knockUntil = 0
  private knockVel = new Phaser.Math.Vector2()
  /** 顿帧结束的时间：期间物理世界暂停 */
  private hitStopUntil = 0
  private lastAttackAt = -Infinity
  private lastSentAt = 0
  private lastSentX = 0
  private lastSentY = 0
  private lastStatsKey = ''
  private nextHudAt = 0
  private lastParty: PartyMember[] = []
  private readonly labels: Phaser.GameObjects.Text[] = []
  private lastBossKey = ''

  constructor() {
    super('MainScene')
  }

  init({ client, welcome, input, touch, hooks, actions }: MainSceneData) {
    this.client = client
    this.virtualInput = input
    this.touch = touch
    this.hooks = hooks ?? {}
    this.mode = welcome.mode
    this.arenaLive = welcome.arena?.phase === 'playing'
    this.duo = !!welcome.arena?.teamScores
    this.epoch = welcome.epoch
    this.world = welcome.world
    this.self = { ...welcome.players.find((p) => p.id === welcome.selfId)! }
    this.initialPlayers = welcome.players.filter((p) => p.id !== welcome.selfId)
    this.initialMonsters = welcome.monsters ?? []
    this.initialBullets = welcome.bullets ?? []
    this.initialPickups = welcome.pickups ?? []
    this.campaign = welcome.campaign

    // 切换关卡时 scene.restart 会复用同一个场景实例，上一关留下的状态都要在这里清掉
    this.remotes = new Map()
    this.monsters = new Map()
    this.bullets = new Map()
    this.pickups = new Map()
    this.downMarkers = new Map()
    this.respawnAt = new Map()
    this.alive = this.self.alive
    this.facing = new Phaser.Math.Vector2(1, 0)
    this.hasMoved = false
    this.backshotPendingUntil = 0
    input.backshot = false
    this.aimDir = new Phaser.Math.Vector2(1, 0)
    input.shot = undefined
    this.pendingShot = undefined
    this.mouseAim = false
    this.handledSkillTaps = [...input.skillTaps]
    this.handledItemTaps = input.itemTaps
    this.actions = actions ?? actionsFrom(welcome.loadout, this.self.role)
    this.auras = new Map()
    this.mines = new Map()
    this.initialMines = welcome.mines ?? []
    this.barrels = new Map()
    this.zone = null
    this.zoneGraphics = null
    this.beacons = null
    this.trialLayer = undefined
    this.dashUntil = this.knockUntil = this.hitStopUntil = 0
    this.lastAttackAt = -Infinity
    this.lastSentAt = 0
    this.lastStatsKey = ''
    this.nextHudAt = 0
    this.lastParty = []
    this.fog = null
    this.fogLights.length = 0
    this.crystal = null
    // 不可能出现的值，保证新场景第一次一定会通知首领状态（可能需要清掉上一关的首领血条）
    this.lastBossKey = '-'
  }

  preload() {
    // 中途加入的队员和对手也可能使用剑士。换关时沿用已经解码的图集。
    for (const role of SWORD_HEROES) {
      const key = heroKey(role)
      if (!this.textures.exists(key)) this.load.image(key, poseUrl(role))
    }
  }

  create() {
    createTextures(this, this.world.tileSize)
    const layer = this.createMap()
    this.atmosphere = createAtmosphere(this, this.world, this.map)
    this.createPlayer()
    this.physics.add.collider(this.player, layer)

    const worldW = this.world.width * this.world.tileSize
    const worldH = this.world.height * this.world.tileSize
    this.physics.world.setBounds(0, 0, worldW, worldH)
    this.cameras.main.setBounds(-CAMERA_MARGIN, -CAMERA_MARGIN, worldW + CAMERA_MARGIN * 2, worldH + CAMERA_MARGIN * 2)
    this.cameras.main.startFollow(this.player, true, 0.15, 0.15)
    this.cameras.main.fadeIn(400)
    // 手机横竖屏切换、窗口缩放时重新计算镜头缩放
    this.scale.on(Phaser.Scale.Events.RESIZE, this.updateZoom, this)
    this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => this.scale.off(Phaser.Scale.Events.RESIZE, this.updateZoom, this))

    const keyboard = this.input.keyboard!
    this.keys = keyboard.addKeys('W,A,S,D') as WASDKeys
    const { ONE, NUMPAD_ONE } = Phaser.Input.Keyboard.KeyCodes
    this.attackKeys = [keyboard.addKey(ONE), keyboard.addKey(NUMPAD_ONE)]
    this.itemKey = keyboard.addKey(Phaser.Input.Keyboard.KeyCodes.F)
    this.aimPreview = this.add.graphics().setDepth(8.8)
    this.trails = this.add.graphics().setDepth(11.5)
    this.monsterHalos = this.add.graphics().setDepth(6.45)
    this.edgeMarks = this.add.graphics().setDepth(30)
    if (!this.touch) {
      // 电脑：鼠标瞄准，左键攻击；画面里显示准星光标，右键不弹菜单
      this.input.setDefaultCursor('url(/reticle.svg) 16 16, crosshair')
      this.input.mouse?.disableContextMenu()
      const press = (p: Phaser.Input.Pointer) => {
        if (p.button !== 0 || !this.alive || (this.mode === 'arena' && !this.arenaLive)) return
        this.mouseAim = true
        const point = this.cameras.main.getWorldPoint(p.x, p.y)
        const dir = new Phaser.Math.Vector2(point.x - this.player.x, point.y - this.player.y)
        this.pendingShot = { until: this.time.now + 180, dir: dir.lengthSq() > 16 ? dir.normalize() : this.aimDir.clone() }
      }
      this.input.on(Phaser.Input.Events.POINTER_DOWN, press)
      this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => this.input.off(Phaser.Input.Events.POINTER_DOWN, press))
      this.input.on(Phaser.Input.Events.POINTER_MOVE, () => (this.mouseAim = true))
    }

    this.restorePlayerState(this.self)
    this.initialPlayers.forEach((p) => this.addRemote(p))
    this.initialMonsters.forEach((m) => this.addMonster(m))
    this.initialBullets.forEach((b) => this.addBullet(b, true))
    this.initialBullets = []
    this.initialPickups.forEach((p) => this.addPickup(p))
    if (this.campaign?.objective) this.createCrystal(this.campaign.objective)
    this.initialMines.forEach((m) => this.addMine(m))
    if (this.campaign) this.syncFeatures(this.campaign)
    if (this.campaign?.feature === 'fog') {
      if (!this.textures.exists(FOG_TEXTURE)) this.textures.createCanvas(FOG_TEXTURE, 8, 8)
      this.fog = this.add.image(0, 0, FOG_TEXTURE).setOrigin(0).setDepth(19)
      this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => this.textures.remove(FOG_TEXTURE))
    }
    // 角色都创建好之后再算缩放：顺带把它们的名字放大到合适的大小
    this.updateZoom()
    this.client.setHandler((msg) => this.onServerMessage(msg))
    if (this.mode === 'arena') this.client.send({ type: 'ready' })
    // 切换关卡（restart）或游戏销毁时停止接收消息，之后到达的消息先缓存在 GameClient 里
    this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => this.client.setHandler(null))
    this.events.once(Phaser.Scenes.Events.DESTROY, () => {
      this.client.setHandler(null)
    })

    this.emitSelf()
    this.emitActions()
    if (this.campaign) this.hooks.onCampaign?.(this.campaign)
    // 新的一关全员复活，清掉界面上可能还在的死亡提示
    if (this.alive) this.hooks.onRespawn?.()
  }

  update(time: number, delta: number) {
    sampleFrame(time)
    this.atmosphere(time, this.player, this.alive)
    // 顿帧结束，恢复物理世界
    if (this.hitStopUntil && time >= this.hitStopUntil) {
      this.hitStopUntil = 0
      this.physics.world.resume()
    }

    this.updateShields(time)
    const backshot = this.virtualInput.backshot
    this.virtualInput.backshot = false
    if (time >= this.backshotPendingUntil) this.backshotPendingUntil = 0
    const phase = this.campaign?.phase
    if (this.campaign?.draftOpen || (this.mode === 'arena' && !this.arenaLive) || phase === 'cleared' || phase === 'failed' || phase === 'complete') {
      this.edgeMarks.clear()
      this.handledItemTaps = this.virtualInput.itemTaps
      this.player.setVelocity(0)
      this.handledSkillTaps = [...this.virtualInput.skillTaps]
      this.discardAttacks()
      Phaser.Input.Keyboard.JustDown(this.itemKey)
      this.updateAim()
      return
    }
    if (this.alive) {
      this.updateMovement(time)
      this.updateAim()
      this.readAttack(time)
      this.virtualInput.skillTaps.forEach((count, slot) => {
        const tapped = count !== this.handledSkillTaps[slot]
        this.handledSkillTaps[slot] = count
        if (tapped) this.useSkill(slot, time)
      })
      if (backshot) this.useBackshot(time)
      if (!this.backshotPendingUntil) this.syncPosition(time)
    } else {
      // 倒下期间的轻点不累积到复活之后
      this.discardAttacks()
      this.handledSkillTaps = [...this.virtualInput.skillTaps]
    }
    // 道具：按 F 或点道具按钮。复活十字要在倒下时用，所以活着倒下都检查
    const itemTapped = this.virtualInput.itemTaps !== this.handledItemTaps
    this.handledItemTaps = this.virtualInput.itemTaps
    if (Phaser.Input.Keyboard.JustDown(this.itemKey) || itemTapped) this.useItem()
    this.drawAimPreview()
    this.updateRemotes(delta)
    this.updateMonsters(delta)
    this.updateBullets(delta)
    this.drawFog()
    this.drawZone()
    if (this.trialLayer && this.campaign?.trial && phase === 'fighting') {
      const {width,height,tileSize} = this.world
      const age = Math.max(0, time-this.receivedTrialAt)
      paintTrial(this.trialLayer.clear(),this.campaign.trial,age,time,
        width*tileSize,height*tileSize,this.player,id=>this.positionOf(id),p=>{
          const nearPoint = (unit: {x:number;y:number}) => Math.hypot(unit.x-p.x,unit.y-p.y)<=p.radius
          if (this.alive && nearPoint(this.player)) return true
          for (const ally of this.remotes.values()) if (ally.alive && nearPoint(ally.image)) return true
          return false
        })
      const strike = this.campaign.trial.strike
      if (strike) paintBossStrike(this.trialLayer, strike, age, this.self.id, this.player, Math.hypot(width,height)*tileSize)
    }
    if (this.beacons && this.campaign?.beacons) drawBeacons(this.beacons, this.campaign.beacons, time)
    this.drawEdgeMarks()
    if (this.campaign && this.alive) this.drawGuide(time)
    // 只限频名单、坐标和血条摘要，不影响输入、救援判定、弹道或网络同步。
    if (time >= this.nextHudAt) {
      this.emitStats()
      this.nextHudAt = time + 80
    }
  }

  /**
   * 触屏上拉远镜头，让画面能装下怪物的索敌范围；电脑屏幕足够大，保持原样。
   * 拉远后名字、伤害数字会变得很小，所以给文字一个放大倍数抵消一部分
   */
  private updateZoom() {
    const { width, height } = this.scale.canvasBounds
    if (!width || !height) return
    const fit = Math.min(width, height) / 2 / MONSTER_AGGRO_RANGE
    this.zoom = this.touch ? Phaser.Math.Clamp(fit, MIN_TOUCH_ZOOM, 1) : 1
    if (this.mode === 'arena') {
      const w = this.world.width * this.world.tileSize, h = this.world.height * this.world.tileSize
      this.zoom = Math.max(this.touch ? .63 : .85, Math.min(width / w, height / h))
      const padX = Math.max(0, (width / this.zoom - w) / 2)
      const padY = Math.max(0, (height / this.zoom - h) / 2)
      this.cameras.main.setBounds(-padX, -padY, w + padX * 2, h + padY * 2)
    }
    this.textScale = Phaser.Math.Clamp(TEXT_ZOOM_COMPENSATION / this.zoom, 1, 1.5)
    this.cameras.main.setZoom(this.zoom * this.scale.gameSize.width / width)
    for (const view of [this.selfView, ...this.remotes.values()]) view.label.setScale(this.textScale)
  }

  /**
   * 画面外的怪物：在屏幕边缘画一个指向它的小三角。已经发现玩家的怪是红色，还在游荡的是淡白色，首领是金色大三角。
   * 镜头可能缩放，所以箭头按世界坐标画，尺寸除以缩放倍数，在屏幕上看起来一样大
   */
  private drawEdgeMarks() {
    const g = this.edgeMarks
    g.clear()
    if (this.mode === 'team') return
    const view = this.cameras.main.worldView
    const inset = EDGE_MARK_INSET / this.zoom
    const left = view.x + inset, right = view.right - inset
    const top = view.y + inset, bottom = view.bottom - inset
    const cx = view.centerX, cy = view.centerY
    // 迷雾里看不到普通怪物在哪，只指出首领
    const fog = !!this.fog
    const marks: { x: number; y: number; size: number; color: number; alpha: number; beacon?: boolean }[] = []
    if (this.mode === 'arena') {
      for (const r of this.remotes.values()) {
        if (r.alive) marks.push({ x: r.image.x, y: r.image.y, size: 1.4, color: this.ringColor(r), alpha: 1 })
      }
    }
    for (const m of this.monsters.values()) {
      if ((fog && !m.boss) || view.contains(m.image.x, m.image.y)) continue
      marks.push({
        x: m.image.x,
        y: m.image.y,
        size: m.boss ? 1.6 : 1,
        color: m.boss ? 0xf2c14e : m.alerted ? 0xff6b5b : 0xece8dc,
        alpha: m.alerted || m.boss ? 0.9 : 0.45,
      })
    }
    if (this.crystal) marks.push({ x: this.crystal.image.x, y: this.crystal.image.y, size: 1.4, color: CRYSTAL_COLOR, alpha: 0.9 })
    const bounds = this.scale.canvasBounds
    const compassRadius = Math.min(108, bounds.height * .225, bounds.width * .25) / this.zoom
    const trial = this.campaign?.phase === 'fighting' && this.campaign.trial
    const targets = trial ? objectives(trial,this.self.id,this.player,id=>this.positionOf(id)) :
      this.campaign?.beacons?.filter(lamp=>lamp.progress<100) ?? []
    for (const lamp of targets) {
      const dx = lamp.x - this.player.x, dy = lamp.y - this.player.y
      const distance = Math.hypot(dx, dy)
      // 点灯用角色周围的罗盘指引，目标在屏幕边缘时也不会被 HUD 或摇杆遮住。
      if (distance > compassRadius + lamp.radius) {
        marks.push({ x: lamp.x, y: lamp.y, size: 1.35, color: 0x57ffed, alpha: 1, beacon: true })
      }
    }
    for (const m of marks) {
      const { x, y } = m
      if (!m.beacon && x >= view.x && x <= view.right && y >= view.y && y <= view.bottom) continue
      const ox = m.beacon ? this.player.x : cx, oy = m.beacon ? this.player.y : cy
      const dx = x - ox, dy = y - oy
      const t = m.beacon ? compassRadius / Math.hypot(dx, dy) : Math.min(
        dx !== 0 ? (dx > 0 ? right - cx : left - cx) / dx : Infinity,
        dy !== 0 ? (dy > 0 ? bottom - cy : top - cy) / dy : Infinity,
      )
      const px = ox + dx * t, py = oy + dy * t
      const angle = Math.atan2(dy, dx)
      const size = (m.size * EDGE_MARK_SIZE) / this.zoom
      const cos = Math.cos(angle), sin = Math.sin(angle)
      if (m.beacon) {
        g.fillStyle(0x062436, .85).fillCircle(px, py, size + 3)
        g.lineStyle(1, 0x57ffed).strokeCircle(px, py, size + 3)
      }
      g.fillStyle(m.color, m.alpha)
      g.fillTriangle(
        px + cos * size, py + sin * size,
        px - cos * size * 0.7 - sin * size * 0.75, py - sin * size * 0.7 + cos * size * 0.75,
        px - cos * size * 0.7 + sin * size * 0.75, py - sin * size * 0.7 - cos * size * 0.75,
      )
    }
  }

  /** 只在定位或救援时计算星路。脚下的箭头指下一段可通行路线，名单仍显示实际方位。 */
  private drawGuide(time: number) {
    const pinned = this.virtualInput.guideId
    if (!this.remotes.size || (!pinned && !this.downMarkers.size)) return
    const trail = this.trail ??= createTrail(this.map, this.world.tileSize, PLAYER_RADIUS, BLOCKING_TILES)
    trail.from(this.player)
    const id = rescueTarget(this.player, this.downMarkers, this.self.id, pinned, trail.steps)
    if (!id) return
    const down = this.downMarkers.get(id)
    const target = down || this.remotes.get(id)?.image
    if (!target) return
    const g = this.edgeMarks
    const dx = target.x - this.player.x, dy = target.y - this.player.y
    const d = Math.hypot(dx, dy), unit = 1 / this.zoom
    const ink = 0x071c28, color = down ? 0xffc679 : 0x71ffe0
    const still = lightEffects()
    const pulse = still ? 0 : Math.sin(time / 240)
    if (!down && this.cameras.main.worldView.contains(target.x, target.y)) {
      // 四颗星钉框住选中的队友，不盖住名字和血条。
      const radius = 25 + pulse * 2
      for (let i = 0; i < 4; i++) {
        const a = i * Math.PI / 2
        g.lineStyle(2 * unit, color, .93).beginPath()
        g.arc(target.x, target.y, radius, a - .36, a + .36).strokePath()
      }
    }
    if (d < (down ? RESCUE_RADIUS : 48 * unit)) return
    const route = trail.to(target)
    if (!route.length) return
    const first = route[0]!
    // 贴墙起步时先回格心，不能从当前偏移位置直接斜切过桥角。
    const size = this.world.tileSize
    const viaCenter = !trail.clear(this.player, first)
    const tx = viaCenter ? (Math.floor(this.player.x / size) + .5) * size : first.x
    const ty = viaCenter ? (Math.floor(this.player.y / size) + .5) * size : first.y
    let px = this.player.x, py = this.player.y
    let length = 0, next = 12
    const limit = Math.min(224, this.scale.canvasBounds.height * .42)
    const wave = still ? 0 : (time / 90) % 12
    // 用短星点而非实心色带，技能预警和田野纹理仍能看清。
    for (let i = viaCenter ? -1 : 0; i < route.length && length < limit; i++) {
      const qx = i < 0 ? tx : route[i]!.x, qy = i < 0 ? ty : route[i]!.y
      const len = Math.hypot(qx-px, qy-py) / unit
      for (; next + wave < length + len && next + wave < limit; next += 12) {
        const along = next + wave
        if (along < 26) continue
        const t = (along - length) / len
        const sx = px + (qx-px)*t, sy = py + (qy-py)*t
        if (Math.hypot(sx-target.x, sy-target.y) < 24) continue
        const alpha = 1 - .65 * along / limit
        g.fillStyle(ink, .7 * alpha).fillCircle(sx, sy, 3.3 * unit)
        g.fillStyle(color, alpha).fillCircle(sx, sy, 2 * unit)
      }
      length += len
      px = qx
      py = qy
    }
    const segment = Math.hypot(tx-this.player.x, ty-this.player.y)
    if (segment < 22 * unit) return
    const ux = (tx-this.player.x)/segment, uy = (ty-this.player.y)/segment
    const offset = Math.min(76, this.scale.canvasBounds.height * .16, segment / unit, d / unit - 23)
    if (offset < 26) return
    const x = this.player.x + ux * offset * unit, y = this.player.y + uy * offset * unit
    const r = (down ? 10 : 7) * unit
    g.fillStyle(color, .14).fillCircle(x, y, r + (5 + 2*pulse)*unit)
    g.fillStyle(ink, .94).fillCircle(x, y, r)
    g.lineStyle(1.4 * unit, color, 1).strokeCircle(x, y, r)
    g.fillStyle(color, 1)
    if (down) {
      g.fillRect(x-5*unit,y-1.5*unit,10*unit,3*unit)
      g.fillRect(x-1.5*unit,y-5*unit,3*unit,10*unit)
    } else g.fillCircle(x, y, 2.6 * unit)
    const ax = x + ux*(r + 3*unit), ay = y + uy*(r + 3*unit)
    g.fillTriangle(ax+ux*7*unit, ay+uy*7*unit, ax-uy*4*unit, ay+ux*4*unit, ax+uy*4*unit, ay-ux*4*unit)
  }

  /**
   * 迷雾：一张盖住整个画面的黑幕（按世界坐标摆放，镜头缩放时也对得上），
   * 每帧重新铺满，再在自己和每个活着的队友身边挖掉一个边缘渐隐的圆。自己倒下时在倒下的地方留一圈光
   */
  private drawFog() {
    if (!this.fog) return
    const texture = this.textures.get(FOG_TEXTURE) as Phaser.Textures.CanvasTexture
    const view = this.cameras.main.worldView
    const w = Math.ceil(view.width * FOG_SCALE) + 1
    const h = Math.ceil(view.height * FOG_SCALE) + 1
    let dirty = texture.width !== w || texture.height !== h
    if (dirty) texture.setSize(w, h)
    this.fog.setPosition(view.x, view.y).setDisplaySize(w / FOG_SCALE, h / FOG_SCALE)

    // 光源随镜头同步移动时，屏幕上的遮罩无需重新生成或上传到显卡。
    const lights = this.fogLights
    const r = FOG_LIGHT_RADIUS * FOG_SCALE
    let count = 0
    const addLight = (p: { x: number; y: number }) => {
      const x = (p.x - view.x) * FOG_SCALE, y = (p.y - view.y) * FOG_SCALE
      if (x < -r || x > w + r || y < -r || y > h + r) return
      if (lights[count] !== x || lights[count + 1] !== y) dirty = true
      lights[count++] = x
      lights[count++] = y
    }
    addLight(this.player)
    for (const ally of this.remotes.values()) if (ally.alive) addLight(ally.image)
    if (this.crystal) addLight(this.crystal.image)
    if (!dirty && lights.length === count) return
    lights.length = count

    const ctx = texture.context
    ctx.globalCompositeOperation = 'source-over'
    ctx.clearRect(0, 0, w, h)
    ctx.fillStyle = FOG_FILL
    ctx.fillRect(0, 0, w, h)

    // destination-out：画上去的地方把黑幕擦掉，中间一半完全透亮，外圈渐渐变暗
    ctx.globalCompositeOperation = 'destination-out'
    for (let i = 0; i < count; i += 2) {
      const x = lights[i], y = lights[i + 1]
      const gradient = ctx.createRadialGradient(x, y, 0, x, y, r)
      gradient.addColorStop(0, 'rgba(0, 0, 0, 1)')
      gradient.addColorStop(0.55, 'rgba(0, 0, 0, 1)')
      gradient.addColorStop(1, 'rgba(0, 0, 0, 0)')
      ctx.fillStyle = gradient
      ctx.beginPath()
      ctx.arc(x, y, r, 0, Math.PI * 2)
      ctx.fill()
    }
    ctx.globalCompositeOperation = 'source-over'
    texture.refresh()
  }

  // ---------------------------------------------------------------- 技能和道具

  private useBackshot(time: number) {
    const slot = this.actions.find(a => a.kind === 'backshot')
    if (!slot || this.backshotPendingUntil || Date.now() < slot.readyAt) return
    const dir = this.hasMoved ? this.facing : this.aimDir
    this.syncPosition(time, true)
    this.client.send({ type: 'backshot', epoch: this.epoch, dirX: dir.x, dirY: dir.y })
    this.backshotPendingUntil = time + 800
  }

  private syncBackshot(remainingMs: number) {
    this.backshotPendingUntil = 0
    const slot = this.actions.find(a => a.kind === 'backshot')
    if (!slot) return
    slot.readyAt = Date.now() + remainingMs
    this.emitActions()
  }

  private onBackshot(msg: Extract<ServerMessage, { type: 'backshotUsed' }>) {
    if (msg.epoch !== (this.epoch ?? 0)) return
    const { id, x, y, fromX, fromY, dirX, dirY } = msg
    if (id === this.self.id) {
      this.syncBackshot(msg.cooldown)
      if (!this.alive) return
      this.correctPosition(x, y)
      this.strike(this.selfView, -dirX, -dirY)
      playCue('skill')
    } else {
      const remote = this.remotes.get(id)
      if (!remote?.alive) return
      remote.targetX = x
      remote.targetY = y
    }
    const trail = this.add.graphics().setDepth(8.9)
    trail.lineStyle(9, 0xffad37, .4).lineBetween(fromX, fromY, x, y)
    trail.lineStyle(2, 0xffefbb, .9).lineBetween(fromX, fromY, x, y)
    this.tweens.add({ targets: trail, alpha: 0, duration: 250, onComplete: () => trail.destroy() })
  }

  /** 等待落点期间仍可攻击和使用道具，由服务端使用其已确认的位置。 */
  private actionOrigin() {
    if (this.backshotPendingUntil) return {}
    return { x: Math.round(this.player.x * 10) / 10, y: Math.round(this.player.y * 10) / 10 }
  }

  private useSkill(slot: number, time: number) {
    // 技能排在出战栏前面，下标就是技能格的序号
    const s = this.actions[slot]
    if (!s || s.kind !== 'skill' || Date.now() < s.readyAt) return
    // 冲刺朝移动方向（没在移动就朝瞄准方向），其他技能用瞄准方向
    const moving = this.player.body.velocity.lengthSq() > 1
    const dir = s.id === 'dash' && moving ? this.facing.clone() : this.aimDir.clone()
    this.client.send({ type: 'skill', slot, epoch: this.epoch, dirX: dir.x, dirY: dir.y, ...this.actionOrigin() })
    // 先按本地估计开始冷却，服务端的 skillUsed 回来再校准
    s.readyAt = Date.now() + s.cooldown
    if (s.id === 'dash') {
      // 移动由本地计算：冲刺期间按冲刺速度冲出去，撞到障碍物由物理碰撞挡住
      this.dashUntil = time + SKILL_DASH_MS
      this.dashVel.copy(dir.normalize()).scale((SKILL_STATS.dash.distance ?? 0) / (SKILL_DASH_MS / 1000))
    }
    this.emitActions()
  }

  private useItem() {
    const it = this.actions.find((a) => a.kind === 'item')
    if (!it || (it.count ?? 0) <= 0 || Date.now() < it.readyAt) return
    if (it.id === 'revive' ? this.alive : !this.alive) {
      if (it.id === 'revive') this.hooks.onNotice?.('复活十字要在倒下之后用')
      return
    }
    if (it.id === 'potion' && this.self.hp >= this.self.maxHp) {
      this.hooks.onNotice?.('生命值是满的，先留着药水')
      return
    }
    // 炸弹扔向瞄准点：电脑上是鼠标的位置，触屏上沿瞄准方向扔到最远
    let dx = this.aimDir.x, dy = this.aimDir.y
    if (it.id === 'bomb') {
      const range = ITEM_STATS.bomb.range ?? 0
      if (!this.touch && this.mouseAim) {
        const p = this.input.activePointer.positionToCamera(this.cameras.main) as Phaser.Math.Vector2
        dx = p.x - this.player.x
        dy = p.y - this.player.y
      } else {
        dx *= range
        dy *= range
      }
    }
    this.client.send({ type: 'useItem', epoch: this.epoch, dirX: dx, dirY: dy, ...this.actionOrigin() })
    it.readyAt = Date.now() + ITEM_COOLDOWN
    this.emitActions()
  }

  private emitActions() {
    this.hooks.onActions?.(this.actions.map((a) => ({ ...a })))
  }

  private onSkillUsed(msg: Extract<ServerMessage, { type: 'skillUsed' }>) {
    const { id, skill, slot, x, y, dirX, dirY, cooldown, ms } = msg
    if (id === this.self.id) {
      playCue('skill')
      const s = this.actions[slot]
      if (s && s.id === skill) {
        s.cooldown = cooldown
        s.readyAt = Date.now() + cooldown
        this.emitActions()
      }
    }
    switch (skill) {
      case 'dash': {
        // 冲刺：身后留下一道残影
        const len = SKILL_STATS.dash.distance ?? 0
        const g = this.add.graphics().setDepth(8.9)
        g.lineStyle(10, 0x7fd4ff, 0.35).lineBetween(x, y, x + dirX * len, y + dirY * len)
        this.tweens.add({ targets: g, alpha: 0, duration: 350, onComplete: () => g.destroy() })
        break
      }
      case 'heal': {
        const r = SKILL_STATS.heal.radius ?? 100
        const ring = this.add.circle(x, y, r, HEAL_COLOR, 0.18).setStrokeStyle(3, HEAL_COLOR, 0.9).setDepth(6.9).setScale(0.2)
        this.tweens.add({ targets: ring, scale: 1, alpha: 0, duration: 600, ease: 'Cubic.easeOut', onComplete: () => ring.destroy() })
        break
      }
      case 'shield':
        this.addAura(id, 'shield', ms)
        break
      case 'aegis':
        drawAegis(this, x, y, SKILL_STATS.aegis.radius ?? 185)
        for (const ally of msg.allies ?? []) this.addAura(ally, 'aegis', ms)
        break
      case 'taunt': {
        const radius = SKILL_STATS.taunt.radius ?? 320
        const targets = msg.targets ?? []
        const wave = this.add.circle(x, y, radius, 0xff7136, .12).setStrokeStyle(4, 0xffbb62).setDepth(6.9).setScale(.1)
        this.tweens.add({ targets: wave, scale: 1, duration: 360, ease: 'Quad.easeOut' })
        this.tweens.add({ targets: wave, alpha: 0, delay: 320, duration: 400, onComplete: () => wave.destroy() })
        for (const enemy of targets) {
          const m = this.monsters.get(enemy)
          if (!m) continue
          m.alerted = true
          this.addAura(enemy, 'taunt', ms ?? 0, id)
          this.floatText(m.image.x, m.image.y - m.size / 2 - 8, '!', '#ffb65b', 23)
        }
        if (id === this.self.id) {
          this.hooks.onNotice?.(targets.length ? `群体嘲讽 · 已吸引 ${targets.length} 个敌人` : '群体嘲讽 · 范围内没有敌人')
        }
        break
      }
      case 'rage':
        this.addAura(id, 'rage', ms)
        break
      case 'frost': {
        // 冰霜新星：一圈冰蓝色向外扩散（伤害是随后的 explosion，减速是 slowed）
        const r = SKILL_STATS.frost.radius ?? 100
        const ring = this.add.circle(x, y, r, AURA_COLORS.slow, 0.22).setStrokeStyle(4, 0xe0f6ff, 0.95).setDepth(6.9).setScale(0.15)
        this.tweens.add({ targets: ring, scale: 1, alpha: 0, duration: 450, ease: 'Cubic.easeOut', onComplete: () => ring.destroy() })
        break
      }
      case 'nova':
      case 'star':
        this.burst(x, y, skill === 'star' ? 0xffd66d : 0x88daff, .8)
        break
      case 'vortex': {
        const r = SKILL_STATS.vortex.radius ?? 145
        const ring = this.add.circle(x, y, r, 0xb573ff, .26).setStrokeStyle(4, 0xe0b0ff).setDepth(7)
        this.tweens.add({targets: ring, scale: .1, alpha: 0, duration: 350, onComplete: () => ring.destroy()})
        break
      }
      case 'shockwave':
        // 冲击波本身是一次 explosion，由 onExplosion 画
        break
    }
  }

  /** welcome 和 playerJoined 都可能携带倒地或剩余增益，不能等下一次战斗事件。 */
  private restorePlayerState(p: PlayerState) {
    if (!p.alive && this.campaign) {
      this.addDownMarker(p.id, p.x, p.y, p.rescueProgress)
      if (p.id !== this.self.id && p.respawnMs != null) this.respawnAt.set(p.id, Date.now() + p.respawnMs)
    }
    this.addAura(p.id, 'rage', p.rageMs)
    this.addAura(p.id, 'haste', p.hasteMs)
    this.addAura(p.id, 'slow', p.slowMs)
    this.addAura(p.id, 'shield', p.shieldMs)
  }

  /** 本地移速、攻速和光环共用同一个截止时间，续期不再新建无限循环的补间。 */
  private hasAura(kind: AuraKind, time: number) {
    return this.auras.size > 0 && time < (this.auras.get(`${this.self.id}:${kind}`)?.until ?? 0)
  }

  private addAura(id: string, kind: AuraKind, ms?: number, caster?: string) {
    if (!ms || ms <= 0) return
    const key = `${id}:${kind}`
    // 网络事件可能在首帧前或标签页挂起时到达，不能从上一帧的 time.now 起算。
    const until = performance.now() + ms
    const active = this.auras.get(key)
    if (active) {
      active.caster = caster
      active.until = kind === 'shield' || kind === 'aegis' ? Math.max(active.until, until) : until
      return
    }
    const color = AURA_COLORS[kind]
    const monster = this.monsters.get(id)
    const radius = monster ? monster.size / 2 + 4 : HERO_DISPLAY_SIZE / 2 + 9
    const arc = this.add.circle(0, 0, radius, color, 0.14).setStrokeStyle(3, color, 0.9).setDepth(9.6)
    this.tweens.add({ targets: arc, alpha: 0.55, duration: 300, yoyo: true, repeat: -1 })
    this.auras.set(key, { id, arc, until, caster })
    const p = this.positionOf(id)
    if (p) arc.setPosition(p.x, p.y)
  }

  private removeAura(key: string) {
    const aura = this.auras.get(key)
    if (!aura) return
    this.tweens.killTweensOf(aura.arc)
    aura.arc.destroy()
    this.auras.delete(key)
  }

  /** 光环跟着人走，时间到了（或者人没了）就消失 */
  private updateShields(time: number) {
    for (const [key, a] of this.auras) {
      const p = this.positionOf(a.id)
      const casterLost = a.caster && !(a.caster === this.self.id ? this.alive : this.remotes.get(a.caster)?.alive)
      if (!p || time >= a.until || casterLost) {
        this.removeAura(key)
      } else {
        const alive = a.id === this.self.id ? this.alive : this.remotes.get(a.id)?.alive ?? true
        a.arc.setVisible(alive).setPosition(p.x, p.y)
      }
    }
  }

  // ---------------------------------------------------------------- 地雷、炸药桶、毒圈

  private addMine(m: MineState) {
    if (this.mines.has(m.id)) return
    // 自己人埋的雷看得清楚；团队对战里敌人埋的只有淡淡的影子
    const ownerTeam = this.teamOf(m.ownerId)
    const ally = !!this.campaign || ownerTeam === this.self.team
    const image = this.add.image(m.x, m.y, 'mine').setDepth(6.7).setAlpha(ally ? 1 : 0.3)
    image.setScale(0.3)
    this.tweens.add({ targets: image, scale: 1, duration: 200, ease: 'Back.easeOut' })
    this.mines.set(m.id, image)
  }

  private removeMine(id: number) {
    this.mines.get(id)?.destroy()
    this.mines.delete(id)
  }

  /** 闯关进度里的炸药桶、毒圈：和本地的显示对一下 */
  private syncFeatures(c: CampaignState) {
    if (c.trial && c.phase === 'fighting') {
      this.receivedTrialAt = this.time.now
      this.trialLayer ??= this.add.graphics().setDepth(5.5)
    } else this.trialLayer?.clear()
    if (c.beacons && !this.beacons) this.beacons = this.add.graphics().setDepth(5)
    if (c.barrels) {
      const alive = new Set(c.barrels.map((b) => b.id))
      for (const [id, image] of this.barrels) {
        if (!alive.has(id)) {
          image.destroy()
          this.barrels.delete(id)
        }
      }
      for (const b of c.barrels) {
        if (!this.barrels.has(b.id)) this.barrels.set(b.id, this.add.image(b.x, b.y, 'barrel').setDepth(7.6))
      }
    }
    if (c.zone) {
      const now = this.time.now
      // 目标半径变了说明新的一波开始缩圈，提醒一下
      if (this.zone && this.zone.to !== c.zone.target) this.hooks.onNotice?.('毒雾正在收缩，往圈里走！')
      this.zone = { x: c.zone.x, y: c.zone.y, from: c.zone.radius, to: c.zone.target, start: now, end: now + c.zone.shrinkMs }
    }
  }

  /** 毒圈：圈外盖一层绿色的毒雾，边上画一条亮线 */
  private drawZone() {
    const z = this.zone
    if (!z) return
    if (!this.zoneGraphics) this.zoneGraphics = this.add.graphics().setDepth(18)
    const t = z.end > z.start ? Phaser.Math.Clamp((this.time.now - z.start) / (z.end - z.start), 0, 1) : 1
    const r = z.from + (z.to - z.from) * t
    const g = this.zoneGraphics
    g.clear()
    fillRing(g.fillStyle(ZONE_COLOR, 0.28), z.x, z.y, r, r + 4000)
    g.lineStyle(3, 0xc8ff8a, 0.9).strokeCircle(z.x, z.y, r)
  }

  private onItemUsed(msg: Extract<ServerMessage, { type: 'itemUsed' }>) {
    const { id, item, x, y, tx, ty, left } = msg
    if (id === this.self.id) {
      const it = this.actions.find((a) => a.kind === 'item' && a.id === item)
      if (it) {
        it.count = left
        this.emitActions()
      }
    }
    if (item === 'bomb') {
      // 炸弹飞向落点（爆炸由随后的 explosion 画）
      const bomb = this.add.circle(x, y, 6, 0x2a2a2a).setStrokeStyle(2, 0xff8a3a).setDepth(13)
      this.tweens.add({ targets: bomb, x: tx, y: ty, duration: 160, ease: 'Quad.easeOut', onComplete: () => bomb.destroy() })
    } else if (item === 'haste') {
      this.addAura(id, 'haste', ITEM_STATS.haste.duration)
    } else if (item === 'revive') {
      this.hooks.onNotice?.(id === this.self.id ? '你用复活十字站了起来' : `${this.nameOf(id)} 用复活十字站了起来`)
    }
  }

  private onHealed(id: string, hp: number, amount: number) {
    if (amount <= 0) return
    if (id === this.self.id) {
      this.self.hp = hp
      this.setHpBar(this.selfView.hpBar, hp, this.self.maxHp)
      this.emitSelf()
    } else {
      const r = this.remotes.get(id)
      if (!r) return
      r.hp = hp
      this.setHpBar(r.hpBar, hp, r.maxHp)
    }
    const p = this.positionOf(id)
    const role = id === this.self.id ? this.self.role : this.remotes.get(id)?.role
    if (p && role) this.floatText(p.x + 12, p.y - barOffset(role), `+${amount}`, '#9be37a', 15)
  }

  private onReward(msg: RewardInfo) {
    this.hooks.onReward?.(msg)
    const parts: string[] = []
    if (msg.gold > 0) parts.push(`+${msg.gold} 金`)
    if (msg.diamonds > 0) parts.push(`+${msg.diamonds} 钻`)
    if (parts.length) this.floatText(this.player.x, this.player.y - barOffset(this.self.role) - 14, parts.join(' '), '#f2c14e', 14)
  }

  private updateMovement(time: number) {
    let dx = Number(this.keys.D.isDown) - Number(this.keys.A.isDown)
    let dy = Number(this.keys.S.isDown) - Number(this.keys.W.isDown)
    let speedScale = 1
    // 键盘没有输入时使用触屏摇杆，推得越远走得越快
    if (dx === 0 && dy === 0) {
      dx = this.virtualInput.moveX
      dy = this.virtualInput.moveY
      speedScale = Math.min(1, Math.hypot(dx, dy))
    }

    const dir = new Phaser.Math.Vector2(dx, dy)
    if (dir.lengthSq() > 0) {
      this.facing.copy(dir).normalize()
      this.hasMoved = true
    }
    // 归一化，避免斜向移动更快；不同职业的移动速度倍率不同（刺客 1.5 倍）
    // 被冰霜新星减速、喝了疾风药剂时速度跟着变（移动由本地计算）
    const effects = (this.hasAura('slow', time) ? SLOW_FACTOR : 1) * (this.hasAura('haste', time) ? (ITEM_STATS.haste.speed ?? 1) : 1)
    const speed = PLAYER_SPEED * ROLE_STATS[this.self.role].speed * effects
    dir.normalize().scale(speed * speedScale)
    if (time < this.dashUntil) {
      // 突进期间按突进速度冲出去（撞到障碍物由物理碰撞挡住）
      dir.copy(this.dashVel)
    } else if (time < this.knockUntil) {
      // 被击退时大部分速度来自击退，自己的移动只保留一点
      dir.scale(0.3).add(this.knockVel)
    }
    this.player.body.setVelocity(dir.x, dir.y)
    this.placeView(this.selfView, this.player.x, this.player.y)
  }

  private discardAttacks() {
    this.pendingShot = undefined
    this.virtualInput.shot = undefined
    this.attackKeys.forEach(k => Phaser.Input.Keyboard.JustDown(k))
  }

  private readAttack(time: number) {
    const input = this.virtualInput
    const shot = input.shot
    input.shot = undefined
    if (shot === 'cancel') this.pendingShot = undefined
    // 只缓存最后一次明确按下的动作，按住连射不会在松开后补发。
    for (const key of this.attackKeys) {
      if (Phaser.Input.Keyboard.JustDown(key)) this.pendingShot = { until: time + 180, dir: this.aimDir.clone() }
    }
    if (shot === 'flick') {
      this.pendingShot = { until: time + 180, dir: new Phaser.Math.Vector2(input.aimX, input.aimY).normalize() }
    } else if (shot === 'tap') {
      this.pendingShot = { until: time + 180 }
    }
    if (this.pendingShot && time > this.pendingShot.until) this.pendingShot = undefined
    if (this.pendingShot) {
      if (this.pendingShot.dir) this.tryAttack(time, this.pendingShot.dir)
      else this.autoAttack(time)
    } else if (input.aiming || this.attackKeys.some(k => k.isDown) || (!this.touch && this.input.activePointer.leftButtonDown())) {
      this.tryAttack(time, this.aimDir)
    } else if (performance.now() >= input.autoAt) {
      input.autoAt = 0
      this.autoAttack(time)
    }
  }

  /** 鼠标、摇杆和移动方向共享同一个世界坐标方向。 */
  private updateAim() {
    const { x, y } = this.player
    if (this.touch) {
      const { aimX, aimY, aiming } = this.virtualInput
      if (aiming && aimX * aimX + aimY * aimY > 1e-4) this.aimDir.set(aimX, aimY).normalize()
      else this.aimDir.copy(this.facing)
    } else if (this.mouseAim) {
      // 镜头在跟随角色移动，所以每帧都要把鼠标的屏幕坐标重新换算成世界坐标
      const pointer = this.input.activePointer
      const world = this.cameras.main.getWorldPoint(pointer.x, pointer.y)
      const dx = world.x - x, dy = world.y - y
      if (dx * dx + dy * dy > 16) this.aimDir.set(dx, dy).normalize()
    } else {
      this.aimDir.copy(this.facing)
    }
    if ((this.mouseAim || this.virtualInput.aiming) && Math.abs(this.aimDir.x) > .01) {
      this.selfView.image.setFlipX(this.aimDir.x < 0)
    }
    this.aim.setPosition(x + this.aimDir.x * AIM_DISTANCE, y + this.aimDir.y * AIM_DISTANCE)
    this.aim.setRotation(this.aimDir.angle())
  }

  /**
   * 瞄准预览：近战职业在瞄准方向画出淡淡的攻击扇形（电脑上一直显示，触屏上推动攻击摇杆时显示），
   * 射手瞄准时画出一串弹道点，法师画出法球会在哪里爆炸、炸多大
   */
  private drawAimPreview() {
    const g = this.aimPreview
    g.clear()
    if (!this.alive) return
    const stats = ROLE_STATS[this.self.role]
    const show = this.touch ? this.virtualInput.aiming : this.mouseAim
    if (!show) return
    const { x, y } = this.player
    const color = roleInfo(this.self.role).color
    if (stats.attack === 'melee') {
      const ox = x + this.aimDir.x * stats.lunge
      const oy = y + this.aimDir.y * stats.lunge
      const angle = this.aimDir.angle()
      const half = Phaser.Math.DegToRad(stats.arc) / 2
      const radius = PLAYER_RADIUS + stats.range
      g.fillStyle(color, 0.08)
      g.slice(ox, oy, radius, angle - half, angle + half, false)
      g.fillPath()
      g.lineStyle(1.5, color, 0.35)
      g.beginPath()
      g.arc(ox, oy, radius, angle - half, angle + half, false)
      g.strokePath()
    } else if (isCaster(this.self.role)) {
      // 法球沿瞄准方向飞到第一棵树 / 岩石或者最远射程处爆炸（打中敌人会更早炸，这里不预测）
      let end = stats.bulletRange
      for (let d = AIM_DISTANCE; d < stats.bulletRange; d += 8) {
        if (blocksBullet(this.map, x + this.aimDir.x * d, y + this.aimDir.y * d, this.world.tileSize)) {
          end = Math.max(AIM_DISTANCE, d - 8)
          break
        }
      }
      const ex = x + this.aimDir.x * end, ey = y + this.aimDir.y * end
      if (this.touch) {
        g.fillStyle(color, 0.5)
        for (let d = AIM_DISTANCE + 10; d < end; d += 16) g.fillCircle(x + this.aimDir.x * d, y + this.aimDir.y * d, 2)
      }
      g.fillStyle(color, 0.08)
      g.fillCircle(ex, ey, stats.blastRadius ?? 0)
      g.lineStyle(1.5, color, 0.4)
      g.strokeCircle(ex, ey, stats.blastRadius ?? 0)
    } else {
      g.fillStyle(0xfff4b2, 0.7)
      const length = Math.min(stats.bulletRange, 320)
      for (let d = AIM_DISTANCE + 10; d < length; d += 16) {
        const px = x + this.aimDir.x * d, py = y + this.aimDir.y * d
        if (blocksBullet(this.map, px, py, this.world.tileSize)) break
        g.fillCircle(px, py, 1.6)
      }
    }
  }

  /**
   * 冷却结束后向服务端请求攻击，附带自己的实时位置（服务端用它判定）。
   * 射手的子弹由服务端广播后再显示；近战立刻在本地播放挥砍和突进，手感更好，命中与否以服务端为准
   */
  private tryAttack(time: number, dir: Phaser.Math.Vector2) {
    const stats = ROLE_STATS[this.self.role]
    const cooldown = (this.self.attackMs ?? stats.cooldown) * (this.hasAura('rage', time) ? RAGE_COOLDOWN_SCALE : 1)
    if (time - this.lastAttackAt < cooldown) return
    this.pendingShot = undefined
    this.lastAttackAt = time
    this.strike(this.selfView, dir.x, dir.y)
    const { x, y } = this.player
    this.client.send({
      type: 'attack',
      epoch: this.epoch,
      dirX: Math.round(dir.x * 1000) / 1000,
      dirY: Math.round(dir.y * 1000) / 1000,
      ...this.actionOrigin(),
    })
    if (stats.attack === 'melee') {
      if (stats.lunge > 0) {
        this.dashUntil = time + DASH_MS
        this.dashVel.copy(dir).scale(stats.lunge / (DASH_MS / 1000))
      }
      const ox = x + dir.x * stats.lunge
      const oy = y + dir.y * stats.lunge
      this.drawSwing(ox, oy, dir.x, dir.y, PLAYER_RADIUS + stats.range, stats.arc, roleInfo(this.self.role).color)
    }
  }

  /** 轻点攻击摇杆：自动朝射程内最近的敌人攻击；附近没有敌人就朝移动方向 */
  private autoAttack(time: number) {
    const stats = ROLE_STATS[this.self.role]
    const { x, y } = this.player
    const maxDist =
      stats.attack === 'melee'
        ? PLAYER_RADIUS + stats.range + stats.lunge + AUTO_AIM_MELEE_SLACK
        : stats.bulletRange * 0.8
    let best: { x: number; y: number } | null = null
    let bestDist = maxDist
    for (const target of this.hostilePositions()) {
      const d = Math.hypot(target.x - x, target.y - y)
      if (d < .001 || d >= bestDist) continue
      // 射手只瞄看得见的目标，避免一枪打在树上
      if (stats.attack === 'ranged' && !this.clearShot(x, y, target.x, target.y)) continue
      best = target
      bestDist = d
    }
    const dir = best ? new Phaser.Math.Vector2(best.x - x, best.y - y).normalize() : this.facing.clone()
    this.aimDir.copy(dir)
    this.aim.setPosition(x + dir.x * AIM_DISTANCE, y + dir.y * AIM_DISTANCE).setRotation(dir.angle())
    this.tryAttack(time, dir)
  }

  /** 敌对单位的位置：闯关模式是怪物，团队对战是活着的敌队玩家 */
  private hostilePositions(): { x: number; y: number }[] {
    const list: { x: number; y: number }[] = []
    for (const m of this.monsters.values()) list.push({ x: m.image.x, y: m.image.y })
    for (const r of this.remotes.values()) {
      if (r.alive && r.team && r.team !== this.self.team) list.push({ x: r.image.x, y: r.image.y })
    }
    return list
  }

  /** 两点之间有没有树或岩石挡着（每 8 像素采样一次，和服务端的视线判断一致） */
  private clearShot(x1: number, y1: number, x2: number, y2: number): boolean {
    const steps = Math.ceil(Math.hypot(x2 - x1, y2 - y1) / 8)
    for (let i = 1; i < steps; i++) {
      const t = i / steps
      if (blocksBullet(this.map, x1 + (x2 - x1) * t, y1 + (y2 - y1) * t, this.world.tileSize)) return false
    }
    return true
  }

  /** 位置有变化且距上次上报超过间隔时，向服务端发送 */
  private syncPosition(time: number, force = false) {
    const x = Math.round(this.player.x * 10) / 10
    const y = Math.round(this.player.y * 10) / 10
    if (x === this.lastSentX && y === this.lastSentY) return
    if (!force && time - this.lastSentAt < SEND_INTERVAL) return

    this.client.send({ type: 'move', x, y, epoch: this.epoch })
    this.lastSentAt = time
    this.lastSentX = x
    this.lastSentY = y
  }

  private correctPosition(x: number, y: number) {
    this.dashUntil = this.knockUntil = 0
    this.player.body.reset(x, y)
    this.placeView(this.selfView, x, y)
    this.lastSentX = x
    this.lastSentY = y
  }

  private updateRemotes(delta: number) {
    // 平滑插值：服务端每 50ms 才发一次位置，直接跳过去会一顿一顿的，所以每帧只往目标位置走一部分。
    // 走多少用 1 - e^(-k·dt) 而不是固定比例：这样不管 30 帧还是 144 帧，"1 秒后还剩多少距离没走"都一样（e^(-k)），
    // 动作快慢不随帧率变化。k = REMOTE_SMOOTHING，越大越跟手、越小越平滑
    const t = 1 - Math.exp((-REMOTE_SMOOTHING * delta) / 1000)
    this.labels.length = 0
    if (this.campaign && this.alive) this.labels.push(this.selfView.label)
    for (const r of this.remotes.values()) {
      if (!r.alive) continue
      const x = Phaser.Math.Linear(r.image.x, r.targetX, t)
      const y = Phaser.Math.Linear(r.image.y, r.targetY, t)
      this.placeView(r, x, y)
      if (!this.campaign) continue
      const labelY = freeLabelY(r.label, this.labels, HP_BAR_WIDTH)
      if (r.label.y !== labelY) {
        r.label.y = labelY
        this.placeHpBar(r.hpBar, x, labelY + 4)
      }
      this.labels.push(r.label)
    }
  }

  private updateMonsters(delta: number) {
    const t = 1 - Math.exp((-REMOTE_SMOOTHING * delta) / 1000)
    const now = this.time.now
    this.monsterHalos.clear()
    for (const m of this.monsters.values()) {
      const dx = m.targetX - m.image.x
      const dy = m.targetY - m.image.y
      const cast = m.type === 'dragon' ? this.campaign?.trial?.dragon : undefined
      const action = cast?.action
      const down = action === 'stunned'
      if (cast && (action === 'breath' || action === 'blaze' || action === 'aim' || action === 'dive' || action === 'flight'))
        m.image.setFlipX(cast.to.x < cast.from.x)
      else if (Math.abs(dx) > 0.5) m.image.setFlipX(dx < 0)
      const x = m.image.x + dx * t, y = m.image.y + dy * t
      this.placeMonster(m, x, y)
      // 只偏移绘制原点，保持瞄准与插值坐标不受飞行、出招动作影响。
      const phase = now + m.phaseOffset
      const winged = !m.wisp && hasWings(m.type)
      const flying = m.wisp || winged || m.type === 'ghost' || m.type === 'lich'
      const step = Math.hypot(dx, dy) * t
      m.stride += step * .18
      const bob = down ? -8 : action === 'dive' ? 13 : flying ? Math.sin(phase * .006) * 2.3 + 2 : Math.abs(Math.sin(m.stride)) * Math.min(1.7, step)
      const recoil = Math.sin(Math.min(1, (now - m.attackAt) / 210) * Math.PI)
      if (winged) {
        const fold = down ? 1 : action === 'blaze' || action === 'eruption' ? 0
          : (1 - Math.cos(phase * (action === 'nova' || action === 'dive' ? .016 : m.boss ? .007 : .023))) / 2
        const frame = 'wing' + Math.round(fold * (WING_FRAMES - 1))
        if (m.image.frame.name !== frame) m.image.setFrame(frame)
      }
      if (m.type !== 'prism') {
        const sway = down ? -.20 : flying ? Math.sin(phase * .005) * .04 : Math.sin(m.stride) * Math.min(.075, step * .04)
        m.image.setRotation(sway + (m.image.flipX ? -1 : 1) * recoil * .15)
        m.image.setOrigin(.5, .5 + bob / m.size + recoil * .055)
        m.shadow.setScale(1 - bob * .035)
      }
      if (m.type !== 'dragon' && (m.boss || m.glow))
        drawMonsterHalo(this.monsterHalos, x, y, m.size, phase, m.color, m.boss, m.enraged)
    }
  }

  /** 按速度推进子弹；撞到障碍物时先在本地移除，命中判定以服务端为准 */
  private updateBullets(delta: number) {
    const dt = delta / 1000
    this.trails.clear()
    for (const [id, b] of this.bullets) {
      b.sprite.x += b.vx * dt
      b.sprite.y += b.vy * dt
      const {x, y} = b.sprite
      const color = b.sprite.texture.key === 'arrow' ? 0xffcd55 : b.sprite.tintTopLeft
      if (b.enemy) {
        this.trails.fillStyle(0x320d2d, .45).fillCircle(x, y, 8)
        this.trails.lineStyle(1.6, 0xfff5db, .94).strokeCircle(x, y, 6.5)
        this.trails.lineStyle(10, color, .2).lineBetween(x, y, x - b.vx * .062, y - b.vy * .062)
      }
      this.trails.lineStyle(5, color, .34).lineBetween(x, y, x - b.vx*.077, y - b.vy*.077)
      this.trails.lineStyle(2, 0xfffeec, .9).lineBetween(x, y, x - b.vx*.045, y - b.vy*.045)
      if (blocksBullet(this.map, b.sprite.x, b.sprite.y, this.world.tileSize)) this.removeBullet(id)
    }
  }

  /** 坐标、在线人数、击败数、队伍和首领状态变化时通知界面 */
  private emitStats() {
    const { tileSize } = this.world
    const stats: HudStats = {
      tileX: Math.floor(this.player.x / tileSize),
      tileY: Math.floor(this.player.y / tileSize),
      online: this.remotes.size + 1,
      kills: this.self.kills,
    }
    const key = `${stats.tileX},${stats.tileY},${stats.online},${stats.kills}`
    if (key !== this.lastStatsKey) {
      this.lastStatsKey = key
      this.hooks.onStats?.(stats)
    }
    this.emitParty()
    this.emitBoss()
  }

  private emitSelf() {
    this.hooks.onSelf?.({ hp: this.self.hp, maxHp: this.self.maxHp })
  }

  private emitParty() {
    if (!this.campaign && !this.duo) return
    const s = this.self
    const members: PartyMember[] = [
      { id: s.id, name: s.name, role: s.role, hp: s.hp, maxHp: s.maxHp, alive: this.alive, kills: s.kills, self: true },
    ]
    for (const [id, r] of this.remotes) {
      if (this.duo && r.team !== s.team) continue
      const pos = this.downMarkers.get(id) ?? r.image
      const dx = pos.x - this.player.x, dy = pos.y - this.player.y
      members.push({
        direction: bearing(dx, dy),
        tiles: Math.round(Math.hypot(dx, dy) / this.world.tileSize),
        id,
        name: r.name,
        role: r.role,
        hp: r.hp,
        maxHp: r.maxHp,
        alive: r.alive,
        kills: r.kills,
        self: false,
        respawnAt: r.alive ? undefined : this.respawnAt.get(id),
        rescue: r.alive ? undefined : this.downMarkers.get(id)?.progress,
      })
    }
    if (members.length === this.lastParty.length && members.every((m, i) => {
      const p = this.lastParty[i]!
      return m.id === p.id && m.name === p.name && m.role === p.role && m.hp === p.hp &&
        m.maxHp === p.maxHp && m.alive === p.alive && m.kills === p.kills && m.rescue === p.rescue &&
        m.respawnAt === p.respawnAt && m.direction === p.direction && m.tiles === p.tiles
    })) return
    this.lastParty = members
    this.hooks.onParty?.(members)
  }

  private emitBoss() {
    let name = '', hp = 0, maxHp = 0, enraged = false
    for (const m of this.monsters.values()) {
      if (!m.boss || m.hp <= 0) continue
      name += (name ? ' · ' : '') + m.name
      hp += m.hp
      maxHp += m.maxHp
      enraged ||= !!m.enraged
    }
    const key = hp ? `${name}:${hp}:${maxHp}:${enraged}` : ''
    if (key === this.lastBossKey) return
    this.lastBossKey = key
    this.hooks.onBoss?.(hp ? { name, hp, maxHp, enraged } : null)
  }

  private onServerMessage(msg: ServerMessage) {
    switch (msg.type) {
      case 'arena':
        this.arenaLive = msg.arena.phase === 'playing'
        this.hooks.onArena?.(msg.arena)
        break
      case 'playerJoined': {
        const { name, team } = msg.player
        this.addRemote(msg.player)
        if (this.mode !== 'arena') this.hooks.onNotice?.(team ? `${name} 加入了${TEAM_NAMES[team]}` : `${name} 加入了小队`)
        break
      }
      case 'playerLeft': {
        const name = this.remotes.get(msg.id)?.name
        this.removeRemote(msg.id)
        this.removeDownMarker(msg.id)
        this.respawnAt.delete(msg.id)
        this.emitParty()
        if (name) this.hooks.onNotice?.(`${name} 离开了`)
        break
      }
      case 'positionCorrection':
        if (!this.alive || msg.epoch !== (this.epoch ?? 0)) break
        this.correctPosition(msg.x, msg.y)
        break
      case 'backshotUsed':
        this.onBackshot(msg)
        break
      case 'backshotCooldown':
        this.syncBackshot(msg.remainingMs)
        break
      case 'positions':
        for (const p of msg.players) {
          const r = this.remotes.get(p.id)
          if (r) {
            r.targetX = p.x
            r.targetY = p.y
          }
        }
        for (const p of msg.monsters ?? []) {
          const m = this.monsters.get(p.id)
          if (m) {
            m.targetX = p.x
            m.targetY = p.y
          }
        }
        break
      case 'bulletFired':
        this.addBullet(msg.bullet)
        break
      case 'bulletRemoved':
        this.removeBullet(msg.id)
        break
      case 'melee':
        this.onMelee(msg)
        break
      case 'damaged': {
        const hitSelf = msg.id === this.self.id
        if (hitSelf || msg.by === this.self.id) {
          const victim = hitSelf ? this.self : this.remotes.get(msg.id) ?? this.monsters.get(msg.id)
          if (victim) {
            const amount = effectiveDamage(msg.amount, victim.hp, msg.hp)
            this.hooks.onDamage?.(amount, hitSelf ? this.nameOf(msg.by) : undefined)
          }
        }
        this.onDamaged(msg)
        break
      }
      case 'explosion':
        this.onExplosion(msg)
        break
      case 'telegraph':
        this.drawTelegraph(msg.id, msg.x, msg.y, msg.radius, msg.ms)
        break
      case 'playerKilled':
        if (msg.scores) this.hooks.onScores?.(msg.scores)
        this.onPlayerKilled(msg.id, msg.killerId, msg.respawnMs)
        break
      case 'playerRespawned':
        if (msg.by === this.self.id && msg.id !== this.self.id) this.hooks.onRescuedAlly?.()
        this.onPlayerRespawned(msg.id, msg.x, msg.y, msg.hp, msg.by)
        break
      case 'respawnTimer':
        if (msg.id === this.self.id) this.hooks.onRespawnTimer?.(msg.respawnMs)
        else this.respawnAt.set(msg.id, Date.now() + msg.respawnMs)
        break
      case 'rescue': {
        const marker = this.downMarkers.get(msg.id)
        if (marker) {
          marker.progress = msg.progress
          this.drawDownMarker(marker)
        }
        if (msg.id === this.self.id) this.hooks.onRescue?.(msg.progress)
        break
      }
      case 'liveStats':
        for (const p of msg.players) {
          if (p.id === this.self.id) {
            Object.assign(this.self, p)
            this.setHpBar(this.selfView.hpBar, p.hp, p.maxHp)
            this.emitSelf()
          } else {
            const r = this.remotes.get(p.id)
            if (!r) continue
            r.hp = p.hp
            r.maxHp = p.maxHp
            this.setHpBar(r.hpBar, p.hp, p.maxHp)
          }
        }
        this.emitParty()
        break
      case 'relicDrop':
        if (msg.text.startsWith('传说 · ')) {
          playCue('legend')
          if (!lightEffects()) encounterSeal(this, this.player.x, this.player.y, 'legend')
        }
        this.hooks.onNotice?.('首领掉落 · ' + msg.text)
        this.floatText(this.player.x, this.player.y - 66, msg.text, '#ffdc88', 15)
        break
      case 'monsterCharge':
      case 'monsterPulse':
      case 'monsterPattern': {
        const m = this.monsters.get(msg.id)
        if (m) {
          warnAttack(this, m.image, msg, this.map, this.world.tileSize)
          if (!msg.ms) m.attackAt = this.time.now
        }
        break
      }
      case 'monsterMend': {
        const from = this.monsters.get(msg.id)
        const to = this.monsters.get(msg.target)
        if (!to) break
        to.hp = msg.hp
        if (to.hpBar) this.setHpBar(to.hpBar, to.hp, to.maxHp)
        this.healEffect(to.image.x, to.image.y)
        this.floatText(to.image.x, to.image.y - to.size / 2, '+' + msg.amount, '#88ffb5')
        if (from) {
          const link = this.add.graphics().setDepth(8.1)
          link.lineStyle(6, 0x56f699, .5).lineBetween(from.image.x, from.image.y, to.image.x, to.image.y)
          link.lineStyle(2, 0xf4ffb9).lineBetween(from.image.x, from.image.y, to.image.x, to.image.y)
          this.tweens.add({targets:link, alpha:0, duration:450, onComplete:()=>link.destroy()})
        }
        break
      }
      case 'monsterSpawned':
        this.addMonster(msg.monster, true)
        if (msg.monster.boss) {
          if (!lightEffects()) encounterSeal(this, msg.monster.x, msg.monster.y, 'arrival')
          this.hooks.onBossArrival?.(this.monsters.get(msg.monster.id)?.name ?? msg.monster.name)
        }
        break
      case 'monsterKilled':
        this.onMonsterKilled(msg.id, msg.killerId)
        break
      case 'monsterAlert':
        this.onMonsterAlert(msg.id)
        break
      case 'monsterEnraged':
        this.onMonsterEnraged(msg.id)
        break
      case 'pickupSpawned':
        this.addPickup(msg.pickup, true)
        break
      case 'skillUsed':
        this.onSkillUsed(msg)
        break
      case 'strikePath': {
        drawStrike(this, msg)
        const caster = this.remotes.get(msg.id)
        const [a, b] = msg.path
        if (a && b && caster?.alive && msg.skill === 'beam') this.strike(caster, b.x - a.x, b.y - a.y)
        break
      }
      case 'slowed':
        this.addAura(msg.id, 'slow', msg.ms)
        break
      case 'mineSpawned':
        this.addMine(msg.mine)
        break
      case 'mineRemoved':
        this.removeMine(msg.id)
        break
      case 'itemUsed':
        this.onItemUsed(msg)
        break
      case 'itemStock': {
        // 道具可能被另一局消耗，拒绝使用时也要撤销本地预估的冷却。
        const it = this.actions.find(a => a.kind === 'item' && a.id === msg.item)
        if (it) {
          it.count = msg.count
          it.readyAt = msg.remainingMs > 0 ? Date.now() + msg.remainingMs : 0
          this.emitActions()
        }
        if (msg.reason) this.hooks.onNotice?.(msg.reason)
        break
      }
      case 'healed':
        this.onHealed(msg.id, msg.hp, msg.amount)
        break
      case 'reward':
        this.onReward(msg)
        break
      case 'pickupTaken':
        this.onPickupTaken(msg.id, msg.by, msg.hp)
        break
      case 'campaign': {
        const previous = this.campaign
        // 选牌可能改变攻速；服务端和本地普攻预览必须使用同一间隔。
        const run = msg.campaign.runs?.find(p => p.name === this.self.name)
        if (run && run.attackMs > 0) this.self.attackMs = run.attackMs
        const t = msg.campaign.trial
        const action = t?.dragon?.action
        if (t?.dragon && action !== previous?.trial?.dragon?.action) {
          const dragon = this.monsters.get(t.dragon.id)
          if (dragon && (action === 'blaze' || action === 'sweep')) dragon.attackAt = this.time.now
          if (action === 'stunned' || action === 'eruption') this.cameras.main.shake(200,.006)
          if (action === 'stunned') this.hooks.onNotice?.('冰晶碎裂！全队回复 2 点生命，趁机进攻')
        }
        if (t?.kind === 'pearls' && t.progress > (previous?.trial?.progress ?? 0)) {
          const altar = t.points[0]
          this.burst(altar.x,altar.y,0x93ffde,1.7)
          this.floatText(altar.x,altar.y-60,'珍珠归位 · 全队治疗','#92ffdf')
        }
        if (t?.kind === 'chain' && t.cycle > (previous?.trial?.cycle ?? 0)) {
          this.floatText(this.player.x,this.player.y-60,'团队雷击 · 全场落雷','#fff191',18)
          if (!lightEffects()) {
            const g = this.add.graphics().setDepth(11)
            for (const {image} of this.monsters.values()) {
              for (const [width,color] of [[8,0x65b3fa],[2,0xe6ffff]]) {
                g.lineStyle(width,color,width===8 ? .47 : 1).beginPath()
                  .moveTo(image.x+8,image.y-112).lineTo(image.x-10,image.y-42)
                  .lineTo(image.x+6,image.y-54).lineTo(image.x,image.y).strokePath()
              }
            }
            this.tweens.add({targets:g,alpha:0,duration:340,onComplete:()=>g.destroy()})
          }
        }
        msg.campaign.beacons?.forEach((lamp, i) => {
          if (lamp.progress === 100 && previous?.beacons?.[i]?.progress !== 100) {
            this.burst(lamp.x, lamp.y, 0xffd274, 2)
            const halo = this.add.circle(lamp.x, lamp.y, lamp.radius).setDepth(6).setStrokeStyle(4, 0xffec99)
            this.tweens.add({targets:halo, scale:4, alpha:0, duration:700, onComplete:()=>halo.destroy()})
            this.hooks.onNotice?.('灯塔点亮 · 全场震击，队友回复 1 点生命')
          }
        })
        const saved = (msg.campaign.timeSavedMs ?? 0) - (previous?.timeSavedMs ?? 0)
        if (saved > 0) this.floatText(this.player.x, this.player.y - 60, '倒计时 −' + saved / 1000 + ' 秒', '#7effe6', 15)
        this.campaign = msg.campaign
        // 停止战斗绘制前交付最后一击和队伍结算，不能被 HUD 限频吞掉。
        if (previous?.phase !== msg.campaign.phase || msg.campaign.draftOpen !== previous?.draftOpen) this.emitStats()
        if (msg.campaign.objective) this.updateCrystal(msg.campaign.objective)
        this.syncFeatures(msg.campaign)
        this.hooks.onCampaign?.(msg.campaign)
        break
      }
      case 'levelStart':
        this.changeLevel(msg)
        break
    }
  }

  /** 进入下一关（或重新开始本关）：用新的地图和玩家状态重建整个场景 */
  private changeLevel(msg: LevelStartMessage) {
    // 先停止处理消息：重建期间到达的消息缓存在 GameClient 里，新场景创建好后再处理
    this.client.setHandler(null)
    const welcome: WelcomeMessage = {
      type: 'welcome',
      selfId: this.self.id,
      mode: this.mode,
      world: msg.world,
      players: msg.players,
      monsters: msg.monsters,
      campaign: msg.campaign,
      epoch: msg.epoch,
    }
    const data: MainSceneData = {
      client: this.client,
      welcome,
      input: this.virtualInput,
      touch: this.touch,
      hooks: this.hooks,
      actions: this.actions,
    }
    this.scene.restart(data)
  }

  private onMelee(msg: Extract<ServerMessage, { type: 'melee' }>) {
    const { id, dirX, dirY, range, arc, hits } = msg
    // 自己的挥砍在按键时已经播放过；别人的挥砍画在服务端判定的出手位置（刺客突进后的位置）
    if (id !== this.self.id) {
      const monster = this.monsters.get(id)
      const r = this.remotes.get(id)
      if (monster) {
        monster.attackAt = this.time.now
        this.drawSwing(monster.image.x, monster.image.y, dirX, dirY, range, arc, ENEMY_SWING_COLOR)
      } else if (r?.alive) {
        this.strike(r, dirX, dirY)
        this.drawSwing(msg.x, msg.y, dirX, dirY, range, arc, roleInfo(r.role).color)
      }
    }
    // 自己打中了：顿帧 + 轻微震屏，坦克更重
    if (id === this.self.id && hits?.length) {
      const heavy = this.self.role === 'tank'
      playCue('hit')
      this.shake(heavy ? 110 : 70, heavy ? 0.006 : 0.004)
      this.hitStop(heavy ? HITSTOP_HEAVY_MS : HITSTOP_MS)
    }
  }

  private shake(ms: number, intensity: number) {
    if (!lightEffects()) this.cameras.main.shake(ms, intensity)
  }

  private positionOf(id: string): { x: number; y: number } | null {
    if (id === this.self.id) return { x: this.player.x, y: this.player.y }
    const unit = this.remotes.get(id) ?? this.monsters.get(id)
    return unit ? { x: unit.image.x, y: unit.image.y } : null
  }

  /** 顿帧：物理世界暂停一小会儿（update 里到时间后恢复），多次命中时取最晚的结束时间 */
  private hitStop(ms: number) {
    if (!this.hitStopUntil) this.physics.world.pause()
    this.hitStopUntil = Math.max(this.hitStopUntil, this.time.now + ms)
  }

  /** 命中火花：几道短光线向外迸开 */
  private spark(x: number, y: number) {
    const g = this.add.graphics().setDepth(14).setPosition(x, y)
    const base = Math.random() * Math.PI
    g.lineStyle(2.5, 0xfff3c4, 1)
    for (let i = 0; i < 6; i++) {
      const a = base + (i / 6) * Math.PI * 2
      g.lineBetween(Math.cos(a) * 6, Math.sin(a) * 6, Math.cos(a) * 15, Math.sin(a) * 15)
    }
    this.tweens.add({ targets: g, alpha: 0, scale: 1.5, duration: 200, ease: 'Quad.easeOut', onComplete: () => g.destroy() })
  }

  /** 近战挥砍特效：从扇形一侧扫到另一侧（刀光在前沿），然后淡出 */
  private drawSwing(x: number, y: number, dirX: number, dirY: number, range: number, arcDeg: number, color: number) {
    const angle = Math.atan2(dirY, dirX)
    const half = Phaser.Math.DegToRad(arcDeg) / 2
    const radius = range + 6
    const g = this.add.graphics().setDepth(11)
    const sweep = { t: 0 }
    const draw = () => {
      const a0 = angle - half
      const a1 = a0 + 2 * half * sweep.t
      g.clear()
      g.fillStyle(color, 0.22)
      g.slice(x, y, radius, a0, a1, false)
      g.fillPath()
      for (let i = 1; i <= 3; i++) {
        g.lineStyle(4 + i * 2, color, .22)
        g.beginPath().arc(x, y, radius - i * 4, a0 + (a1 - a0) * i / 5, a1, false).strokePath()
      }
      g.lineStyle(3, 0xfffad7, 0.95)
      g.beginPath()
      g.arc(x, y, radius, a0, a1, false)
      g.strokePath()
      g.lineStyle(3, 0xffffff, 0.9)
      g.lineBetween(x + Math.cos(a1) * radius * 0.35, y + Math.sin(a1) * radius * 0.35, x + Math.cos(a1) * radius, y + Math.sin(a1) * radius)
    }
    this.tweens.add({
      targets: sweep,
      t: 1,
      duration: SWING_SWEEP_MS,
      ease: 'Cubic.easeOut',
      onUpdate: draw,
      onComplete: () => {
        this.tweens.add({ targets: g, alpha: 0, duration: SWING_FADE_MS, onComplete: () => g.destroy() })
      },
    })
  }

  private onDamaged(msg: Extract<ServerMessage, { type: 'damaged' }>) {
    const { id, hp, amount, kx = 0, ky = 0, crit, guarded } = msg
    const label = guarded ? '格挡' : crit ? '暴击' : ''
    const knocked = kx !== 0 || ky !== 0
    if (id === this.self.id) {
      this.self.hp = hp
      this.setHpBar(this.selfView.hpBar, hp, this.self.maxHp)
      this.hitEffect(this.selfView.image, this.player.x, this.player.y - barOffset(this.self.role), amount, '#ff8a7a', label)
      if (amount > 0) playCue('hurt')
      this.shake(120, 0.005)
      // 被击退：自己的位置由自己计算，所以在这里推开自己，之后照常上报
      if (knocked) {
        this.knockUntil = this.time.now + KNOCK_MS
        this.knockVel.set(kx, ky).scale(1000 / KNOCK_MS)
      }
      this.emitSelf()
      return
    }
    const r = this.remotes.get(id)
    if (r) {
      r.hp = hp
      this.setHpBar(r.hpBar, hp, r.maxHp)
      this.hitEffect(r.image, r.image.x, r.image.y - barOffset(r.role), amount, '#ff8a7a', label)
      if (knocked) {
        r.targetX += kx
        r.targetY += ky
      }
      return
    }
    const m = this.monsters.get(id)
    if (m) {
      m.hp = hp
      if (m.hpBar) this.setHpBar(m.hpBar, hp, m.maxHp)
      this.hitEffect(m.image, m.image.x, m.image.y - m.size / 2, amount, '#ffe08a', label, m.enraged ? ENRAGE_TINT : undefined)
      // 怪物已经在服务端被推开：立刻跳过去一大半，剩下的交给插值，看起来是被"打飞"的
      if (knocked) {
        this.placeMonster(m, m.image.x + kx * 0.7, m.image.y + ky * 0.7)
        m.targetX += kx
        m.targetY += ky
      }
    }
  }

  /** 受击反馈：贴图闪白，头顶飘出伤害数字。tint 是闪白之后要恢复的染色（狂暴的首领） */
  private hitEffect(image: Phaser.GameObjects.Image, x: number, y: number, amount: number, color: string, label: string, tint?: number) {
    this.spark(image.x, image.y)
    image.setTintFill(0xffffff)
    this.time.delayedCall(90, () => {
      if (!image.active) return
      image.clearTint()
      if (tint !== undefined) image.setTint(tint)
    })
    if (label) this.floatText(x, y, label + (amount ? ' −' + amount : ''), label === '暴击' ? '#ffb836' : '#81f5ff', 19)
    else this.floatText(x, y, `-${amount}`, color)
  }

  /** 头顶飘出一行字（伤害数字、回血数字、感叹号），向上飘并淡出 */
  private floatText(x: number, y: number, content: string, color: string, size = 15) {
    const text = this.add
      .text(x, y - 4, content, {
        fontFamily: LABEL_FONT,
        fontSize: `${size}px`,
        fontStyle: 'bold',
        color,
        stroke: '#0b100c',
        strokeThickness: 4,
        resolution: Math.max(2, window.devicePixelRatio),
      })
      .setOrigin(0.5, 1)
      .setDepth(20)
      .setScale(this.textScale)
    this.tweens.add({
      targets: text,
      y: y - 30,
      alpha: 0,
      duration: 700,
      ease: 'Cubic.easeOut',
      onComplete: () => text.destroy(),
    })
  }

  private onPlayerKilled(id: string, killerId: string, respawnMs: number) {
    const victimName = this.nameOf(id)
    const killerName = this.nameOf(killerId)
    if (killerId === this.self.id) {
      this.self.kills++
      if (id !== this.self.id) this.hooks.onElimination?.()
      this.hooks.onNotice?.(`你击败了 ${victimName}`)
    } else {
      const killer = this.remotes.get(killerId)
      if (killer) killer.kills++
      if (id !== this.self.id) this.hooks.onNotice?.(`${killerName} 击败了 ${victimName}`)
    }

    if (this.campaign) {
      const p = this.positionOf(id)
      if (p) this.addDownMarker(id, p.x, p.y)
    }
    if ((this.campaign || this.duo) && id !== this.self.id) this.respawnAt.set(id, Date.now() + respawnMs)

    if (id === this.self.id) {
      this.self.hp = 0
      this.burst(this.player.x, this.player.y, this.ringColor(this.self))
      this.setSelfAlive(false)
      this.shake(220, 0.012)
      this.emitSelf()
      this.hooks.onDeath?.(killerName, respawnMs)
      return
    }

    const r = this.remotes.get(id)
    if (!r) return
    this.burst(r.image.x, r.image.y, this.ringColor(r))
    r.hp = 0
    r.alive = false
    this.setViewVisible(r, false)
    this.emitParty()
  }

  private onPlayerRespawned(id: string, x: number, y: number, hp: number, by?: string) {
    this.removeDownMarker(id)
    this.respawnAt.delete(id)
    this.removeAura(`${id}:haste`)
    this.removeAura(`${id}:slow`)
    if (this.campaign) this.addAura(id, 'shield', GAME_CONFIG.campaign.protectionMs)
    if (this.mode === 'arena') {
      this.removeAura(`${id}:rage`)
      this.addAura(id, 'shield', GAME_CONFIG.arena.protectionMs)
    }
    if (by) {
      // 被队友原地救起
      const victim = this.nameOf(id), helper = this.nameOf(by)
      if (id === this.self.id) this.hooks.onNotice?.(`${helper} 把你救了起来`)
      else if (by === this.self.id) this.hooks.onNotice?.(`你救起了 ${victim}`)
      else this.hooks.onNotice?.(`${helper} 救起了 ${victim}`)
      this.healEffect(x, y)
    }
    if (id === this.self.id) {
      this.dashUntil = this.knockUntil = 0
      this.player.body.reset(x, y)
      // 复活点可能在地图另一头，镜头直接跳过去而不是平移
      this.cameras.main.centerOn(x, y)
      this.lastSentX = x
      this.lastSentY = y
      this.self.hp = hp
      this.setHpBar(this.selfView.hpBar, hp, this.self.maxHp)
      this.setSelfAlive(true)
      this.placeView(this.selfView, x, y)
      this.emitSelf()
      this.hooks.onRespawn?.()
      return
    }

    const r = this.remotes.get(id)
    if (!r) return
    r.targetX = x
    r.targetY = y
    r.alive = true
    r.hp = hp
    this.setHpBar(r.hpBar, hp, r.maxHp)
    this.placeView(r, x, y)
    this.setViewVisible(r, true)
    this.emitParty()
  }

  private onMonsterKilled(id: string, killerId: string) {
    const m = this.monsters.get(id)
    if (!m) return
    if (this.campaign?.phase === 'fighting' && this.remotes.size &&
        (killerId === this.self.id || this.remotes.has(killerId))) this.hooks.onTeamKill?.(killerId)
    if (killerId === this.self.id) {
      this.self.kills++
      this.hooks.onElimination?.()
    } else {
      const killer = this.remotes.get(killerId)
      if (killer) killer.kills++
    }
    if (!lightEffects()) shatterMonster(this, m.image.x, m.image.y, m.color, m.boss)
    if (m.type === 'splitter' && killerId) this.floatText(m.image.x, m.image.y - 22, '分裂', '#edd2ff', 14)
    if (m.boss) {
      if (!lightEffects()) encounterSeal(this, m.image.x, m.image.y, 'defeat')
      this.shake(320, 0.012)
      this.hooks.onNotice?.(`首领 ${m.name} 被击败了！`)
    }
    this.removeMonster(id)
  }

  private setSelfAlive(alive: boolean) {
    this.alive = alive
    this.player.body.setVelocity(0, 0)
    this.player.body.enable = alive
    this.aim.setVisible(alive)
    this.setViewVisible(this.selfView, alive)
  }

  private nameOf(id: string): string {
    if (id === this.self.id) return this.self.name
    if (id === METEOR_ID) return '陨石'
    if (id === ZONE_ID) return '毒雾'
    if (id === 'field') return '场地机关'
    const name = this.remotes.get(id)?.name ?? this.monsters.get(id)?.name
    if (name) return name
    // 攻击者已经离开（玩家退出或怪物先被击败），闯关模式中多半是怪物
    return this.campaign ? '怪物' : '神秘人'
  }

  private teamOf(id: string): Team | undefined {
    return id === this.self.id ? this.self.team : this.remotes.get(id)?.team
  }

  /** 光圈颜色：团队对战用队伍色，闯关模式所有玩家都是友军绿 */
  private ringColor(p: { team?: Team }): number {
    return p.team ? TEAM_COLORS[p.team] : ALLY_COLOR
  }

  private labelColor(p: { team?: Team }): string {
    return p.team ? TEAM_LABEL_COLORS[p.team] : ALLY_LABEL_COLOR
  }

  private bulletColor(ownerId: string): number {
    const monster = this.monsters.get(ownerId)
    if (monster?.type === 'prism') return 0xffad35
    if (monster?.type === 'moth') return MONSTER_COLORS.moth
    if (monster?.type === 'dragon') return 0xff7024
    if (monster?.type === 'astrarch') return 0xff5478
    if (monster?.type === 'lich') return 0xe581ff
    if (monster || ownerId.startsWith('m')) return ENEMY_BULLET_COLOR
    const team = this.teamOf(ownerId)
    return team ? BULLET_COLORS[team] : ALLY_BULLET_COLOR
  }

  /** 击败特效：一圈色块向外炸开并淡出 */
  private burst(x: number, y: number, color: number, scale = 1) {
    const count = Math.round((lightEffects() ? 3 : 12) * scale)
    for (let i = 0; i < count; i++) {
      const angle = (i / count) * Math.PI * 2
      const dist = Phaser.Math.Between(24, 40) * scale
      const dot = this.add.circle(x, y, Phaser.Math.Between(2, 4) * Math.sqrt(scale), color).setDepth(13)
      this.tweens.add({
        targets: dot,
        x: x + Math.cos(angle) * dist,
        y: y + Math.sin(angle) * dist,
        alpha: 0,
        scale: 0.3,
        duration: 500,
        ease: 'Cubic.easeOut',
        onComplete: () => dot.destroy(),
      })
    }
  }

  private addBullet(b: BulletState, fromSnapshot = false) {
    if (this.bullets.has(b.id)) return
    const monster = this.monsters.get(b.ownerId)
    const enemy = !!monster || b.ownerId.startsWith('m')
    const remote = this.remotes.get(b.ownerId)
    // 在途弹体从当前位置继续飞行，不能重播开火音效、后坐和起手动作。
    if (!fromSnapshot) {
      if (b.ownerId === this.self.id) playCue('shot')
      if (monster) monster.attackAt = this.time.now
      if (remote?.alive) this.strike(remote, b.vx, b.vy)
    }
    const role = b.ownerId === this.self.id ? this.self.role : remote?.role
    if (b.blast) {
      // 团队对战用队伍色；闯关模式用发射者的职业色（法师蓝、炮手铜色）
      const team = this.teamOf(b.ownerId)
      const sprite = this.add
        .image(b.x, b.y, 'orb')
        .setDepth(12)
        .setTint(team ? BULLET_COLORS[team] : role ? roleInfo(role).color : ORB_COLOR)
      const empowered = role === 'mage' && ROLE_STATS.mage.attack === 'ranged' && b.blast > (ROLE_STATS.mage.blastRadius ?? 0)
      if (empowered) sprite.setTint(0xffd074).setScale(1.45)
      // 法球一边飞一边脉动
      this.tweens.add({ targets: sprite, scale: empowered ? 1.8 : 1.25, duration: 160, yoyo: true, repeat: -1, ease: 'Sine.easeInOut' })
      this.bullets.set(b.id, { sprite, vx: b.vx, vy: b.vy, enemy })
      return
    }
    const arrow = role === 'shooter' || role === 'sniper' || role === 'fox'
    const sprite = this.add.image(b.x, b.y, arrow ? 'arrow' : 'bullet').setDepth(12)
    if (arrow) sprite.setRotation(Math.atan2(b.vy, b.vx)).setScale(role === 'sniper' ? 1.25 : 1)
    else sprite.setTint(this.bulletColor(b.ownerId)).setScale(enemy ? 1.2 : 1)
    if (this.campaign && role === 'fox') sprite.setTint(0xff96bb)
    if (this.campaign && role === 'sol') sprite.setTint(0xffc357).setScale(1.45)
    this.bullets.set(b.id, { sprite, vx: b.vx, vy: b.vy, enemy })
  }

  /** 爆炸：一圈冲击波向外扩散，中心一团闪光；被炸到的目标冒火花。自己炸到了敌人有轻微的震屏和顿帧 */
  private onExplosion(msg: Extract<ServerMessage, { type: 'explosion' }>) {
    const { id, x, y, radius, hits } = msg
    // 怪物的 id 以 m 开头（玩家 id 是十六进制，不会以 m 开头）：自爆的怪物可能已经不在列表里了。陨石也算敌方的爆炸
    const fromMonster = this.monsters.has(id) || id.startsWith('m') || id === METEOR_ID
    const team = this.teamOf(id)
    const color = fromMonster ? ENEMY_BLAST_COLOR : team ? BULLET_COLORS[team] : ORB_COLOR

    const flash = this.add.circle(x, y, radius, color, 0.35).setDepth(11).setScale(0.3)
    this.tweens.add({ targets: flash, scale: 1, alpha: 0, duration: 260, ease: 'Cubic.easeOut', onComplete: () => flash.destroy() })
    const ring = this.add.circle(x, y, radius).setStrokeStyle(4, color, 0.95).setDepth(11).setScale(0.4)
    this.tweens.add({ targets: ring, scale: 1.05, alpha: 0, duration: 320, ease: 'Cubic.easeOut', onComplete: () => ring.destroy() })
    this.burst(x, y, color, radius / 40)

    for (const hitId of hits ?? []) {
      const p = this.positionOf(hitId)
      if (p) this.spark(p.x, p.y)
    }
    if (id === this.self.id && hits?.length) {
      this.shake(90, 0.005)
      this.hitStop(HITSTOP_MS)
    } else if (fromMonster && Phaser.Math.Distance.Between(x, y, this.player.x, this.player.y) < radius * 3) {
      // 怪物在附近自爆：震一下
      this.shake(160, 0.008)
    }
  }

  /**
   * 爆炸预警：地上一个红圈，从中心向外慢慢填满，填满时爆炸。圈跟着发出预警的怪物移动（它可能被击退），
   * 怪物被提前打死就直接消失；怪物本身同时快速闪烁
   */
  private drawTelegraph(id: string, x: number, y: number, radius: number, ms: number) {
    const g = this.add.graphics().setDepth(6.5)
    const state = { t: 0 }
    let cx = x, cy = y
    // 怪物的预警圈跟着它走；陨石的落点固定
    const follow = id !== METEOR_ID
    if (!follow) this.dropMeteor(x, y, ms)
    this.tweens.add({
      targets: state,
      t: 1,
      duration: ms,
      onUpdate: () => {
        if (follow) {
          const m = this.monsters.get(id)
          if (!m) {
            g.destroy()
            return
          }
          cx = m.image.x
          cy = m.image.y
        }
        g.clear()
        g.fillStyle(ENEMY_BLAST_COLOR, 0.12)
        g.fillCircle(cx, cy, radius)
        g.fillStyle(ENEMY_BLAST_COLOR, 0.3)
        g.fillCircle(cx, cy, radius * state.t)
        g.lineStyle(2, ENEMY_BLAST_COLOR, 0.85)
        g.strokeCircle(cx, cy, radius)
      },
      onComplete: () => g.destroy(),
    })
    const m = this.monsters.get(id)
    if (m) this.tweens.add({ targets: m.image, alpha: 0.4, duration: 90, yoyo: true, repeat: Math.floor(ms / 180) })
  }

  /** 陨石：预警快结束时从右上方的空中斜着砸下来，地上的影子越来越大 */
  private dropMeteor(x: number, y: number, ms: number) {
    const delay = Math.max(0, ms - METEOR_FALL_MS)
    const shadow = this.add.ellipse(x, y, 30, 12, 0x000000, 0.35).setDepth(6.6).setScale(0.3)
    this.tweens.add({ targets: shadow, scale: 1, duration: ms, ease: 'Quad.easeIn', onComplete: () => shadow.destroy() })
    this.time.delayedCall(delay, () => {
      const rock = this.add.circle(x + 160, y - 320, 11, 0xffb347).setStrokeStyle(4, 0xff5a1f, 0.9).setDepth(14)
      const tail = this.add.circle(x + 160, y - 320, 18, 0xff7a3a, 0.35).setDepth(13.9)
      this.tweens.add({
        targets: [rock, tail],
        x,
        y,
        duration: Math.min(ms, METEOR_FALL_MS),
        ease: 'Quad.easeIn',
        onComplete: () => {
          rock.destroy()
          tail.destroy()
        },
      })
    })
  }

  // ---------------------------------------------------------------- 守护水晶

  private createCrystal(o: ObjectiveState) {
    const glow = this.add.ellipse(o.x, o.y + 18, o.radius * 3, o.radius * 1.1, CRYSTAL_COLOR, 0.25).setDepth(6.8)
    const image = this.add.image(o.x, o.y, 'crystal').setOrigin(0.5, 0.75).setDepth(7.9)
    const hpBar = this.createHpBar(56, 8.5)
    this.placeHpBar(hpBar, o.x, o.y - 56)
    this.setHpBar(hpBar, o.hp, o.maxHp)
    // 缓缓浮动、光晕呼吸
    this.tweens.add({ targets: image, y: o.y - 5, duration: 1400, yoyo: true, repeat: -1, ease: 'Sine.easeInOut' })
    this.tweens.add({ targets: glow, alpha: 0.12, duration: 1400, yoyo: true, repeat: -1, ease: 'Sine.easeInOut' })
    this.crystal = { image, glow, hpBar, hp: o.hp, maxHp: o.maxHp }
    if (o.hp <= 0) image.setAlpha(0.25)
  }

  /** 水晶的生命值有变化：掉血时闪一下、飘出伤害数字；碎掉时炸开 */
  private updateCrystal(o: ObjectiveState) {
    const c = this.crystal
    if (!c) return
    const lost = c.hp - o.hp
    c.hp = o.hp
    c.maxHp = o.maxHp
    this.setHpBar(c.hpBar, o.hp, o.maxHp)
    const { x } = c.image
    const y = c.image.y - 20
    if (lost > 0) {
      c.image.setTintFill(0xffffff)
      this.time.delayedCall(70, () => c.image.clearTint())
      this.floatText(x, y - 20, `-${lost}`, '#8fe4ff', 15)
      if (o.hp <= 0) {
        this.burst(x, y, CRYSTAL_COLOR, 3)
        this.shake(400, 0.015)
        c.image.setAlpha(0.25)
      }
    } else if (lost < 0) {
      // 每波之间回复
      this.floatText(x, y - 20, `+${-lost}`, '#9be37a', 15)
      c.image.setAlpha(1)
    }
  }

  /** 怪物发现了玩家：头顶冒一个感叹号 */
  private onMonsterAlert(id: string) {
    const m = this.monsters.get(id)
    if (!m) return
    m.alerted = true
    this.floatText(m.image.x, m.image.y - m.size / 2, '!', '#ff6b5b', 20)
  }

  private onMonsterEnraged(id: string) {
    const m = this.monsters.get(id)
    if (!m) return
    m.enraged = true
    m.image.setTint(ENRAGE_TINT)
    this.tweens.add({ targets: m.image, scale: m.image.scaleX * 1.15, duration: 180, yoyo: true, ease: 'Quad.easeOut' })
    this.shake(260, 0.008)
    this.hooks.onNotice?.(`${m.name} 狂暴了！移动和出手都变快了`)
  }

  // ---------------------------------------------------------------- 爱心

  private addPickup(p: PickupState, animate = false) {
    if (this.pickups.has(p.id)) return
    const image = this.add.image(p.x, p.y, p.kind === 'coin' ? 'coin' : 'heart').setDepth(7.5)
    this.pickups.set(p.id, image)
    // 上下浮动，提醒玩家去捡
    this.tweens.add({ targets: image, y: p.y - 4, duration: 600, yoyo: true, repeat: -1, ease: 'Sine.easeInOut' })
    if (animate) {
      image.setScale(0.2)
      this.tweens.add({ targets: image, scale: 1, duration: 300, ease: 'Back.easeOut' })
    }
  }

  private onPickupTaken(id: number, by?: string, hp?: number) {
    const image = this.pickups.get(id)
    this.pickups.delete(id)
    if (image) {
      this.tweens.killTweensOf(image)
      this.tweens.add({ targets: image, scale: by ? 1.6 : 0, alpha: 0, duration: 220, onComplete: () => image.destroy() })
    }
    if (!by || hp === undefined) return
    if (by === this.self.id) {
      playCue('pickup')
      this.self.hp = hp
      this.setHpBar(this.selfView.hpBar, hp, this.self.maxHp)
      this.healEffect(this.player.x, this.player.y)
      this.emitSelf()
      return
    }
    const r = this.remotes.get(by)
    if (r) {
      r.hp = hp
      this.setHpBar(r.hpBar, hp, r.maxHp)
      this.healEffect(r.image.x, r.image.y)
    }
  }

  /** 回血 / 被救起：一圈绿光 + 飘出的加号 */
  private healEffect(x: number, y: number) {
    const ring = this.add.circle(x, y, PLAYER_RADIUS + 6).setStrokeStyle(3, 0x7fd45a, 0.9).setDepth(11)
    this.tweens.add({ targets: ring, scale: 1.8, alpha: 0, duration: 420, ease: 'Cubic.easeOut', onComplete: () => ring.destroy() })
    this.floatText(x, y - HERO_DISPLAY_SIZE / 2, '+', '#9be37a', 18)
  }

  // ---------------------------------------------------------------- 倒下的标记和救援

  private addDownMarker(id: string, x: number, y: number, progress = 0) {
    this.removeDownMarker(id)
    const graphics = this.add.graphics().setDepth(7)
    const icon = this.add
      .text(x, y, '✚', { fontFamily: LABEL_FONT, fontSize: '16px', color: '#ffd98a', stroke: '#0b100c', strokeThickness: 4 })
      .setOrigin(0.5)
      .setDepth(7.1)
    this.tweens.add({ targets: icon, alpha: 0.35, duration: 700, yoyo: true, repeat: -1 })
    const marker: DownMarker = { x, y, progress, graphics, icon }
    this.downMarkers.set(id, marker)
    this.drawDownMarker(marker)
  }

  /** 虚线圈是救援范围（站进去就开始救），外面的一圈绿色弧线是救援进度 */
  private drawDownMarker(m: DownMarker) {
    const g = m.graphics
    g.clear()
    g.fillStyle(0xffd98a, 0.06)
    g.fillCircle(m.x, m.y, RESCUE_RADIUS)
    g.lineStyle(1.5, 0xffd98a, 0.5)
    const dashes = 20
    for (let i = 0; i < dashes; i++) {
      const a0 = (i / dashes) * Math.PI * 2
      g.beginPath()
      g.arc(m.x, m.y, RESCUE_RADIUS, a0, a0 + Math.PI / dashes)
      g.strokePath()
    }
    if (m.progress > 0) {
      g.lineStyle(4, 0x7fd45a, 0.95)
      g.beginPath()
      g.arc(m.x, m.y, RESCUE_RADIUS, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * m.progress)
      g.strokePath()
    }
  }

  private removeDownMarker(id: string) {
    const m = this.downMarkers.get(id)
    if (!m) return
    m.graphics.destroy()
    this.tweens.killTweensOf(m.icon)
    m.icon.destroy()
    this.downMarkers.delete(id)
  }

  private removeBullet(id: number) {
    const sprite = this.bullets.get(id)?.sprite
    if (sprite) {
      this.tweens.killTweensOf(sprite)
      sprite.destroy()
    }
    this.bullets.delete(id)
  }

  private addRemote(p: PlayerState) {
    if (p.id === this.self.id || this.remotes.has(p.id)) return
    const view = this.createView(p, false)
    const remote: RemotePlayer = {
      ...view,
      name: p.name,
      team: p.team,
      role: p.role,
      hp: p.hp,
      maxHp: p.maxHp,
      alive: p.alive,
      kills: p.kills,
      targetX: p.x,
      targetY: p.y,
    }
    this.remotes.set(p.id, remote)
    if (!p.alive) this.setViewVisible(remote, false)
    this.restorePlayerState(p)
  }

  private removeRemote(id: string) {
    this.removeDownMarker(id)
    this.respawnAt.delete(id)
    for (const [key, aura] of this.auras) if (aura.id === id) this.removeAura(key)
    const r = this.remotes.get(id)
    if (!r) return
    for (const obj of [r.image, r.ring, r.shadow, r.label, r.hpBar.bg, r.hpBar.fill]) obj.destroy()
    this.remotes.delete(id)
  }

  private addMonster(m: MonsterState, animate = false) {
    if (this.monsters.has(m.id)) return
    const z = this.mode === 'boss' && this.campaign ? zodiacAt(this.campaign.level) : undefined
    const wisp = !!z && m.type === 'bat'
    const zodiac = m.boss ? z : undefined
    const key = zodiac ? 'sign-' + zodiac.stage : wisp ? 'zodiac-wisp' : m.faust ? 'faust' : monsterTextureKey(m.type)
    if ((zodiac || wisp) && !this.textures.exists(key)) {
      const canvas = zodiac ? renderZodiac(zodiac.stage) : renderWisp()
      this.textures.create(key, canvas)!.add('__BASE', 0, 0, 0, canvas.width, canvas.height)
      this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => this.textures.remove(key))
    }
    // 精英怪画得大一点，脚下一圈金光（受击范围不变）
    const size = zodiac ? 88 : wisp ? 34 : m.radius * MONSTER_DISPLAY_SCALE * (m.type === 'dragon' ? 1.65 : m.faust ? 1.35 : m.elite ? ELITE_SCALE : 1)
    const glow = m.elite ? this.add.ellipse(m.x, m.y, size * 0.95, size * 0.36, ELITE_COLOR, 0.35).setDepth(6.95) : null
    const shadow = this.add.ellipse(m.x, m.y, size * 0.75, size * 0.26, 0x000000, 0.3).setDepth(7)
    const image = this.add.image(m.x, m.y, key, !wisp && hasWings(m.type) ? 'wing0' : undefined)
      .setDisplaySize(size, size).setDepth(8)
    if (m.enraged) image.setTint(ENRAGE_TINT)
    if (m.warning) warnAttack(this, image, m.warning, this.map, this.world.tileSize)
    const hpBar = m.boss ? null : this.createHpBar(Math.max(24, m.radius * 2.2), 8.5)
    const view: MonsterView = {
      id: m.id,
      name: zodiac?.name ?? (wisp ? '幽灵' : m.name),
      color: zodiac?.tint ?? (wisp ? 0x86ffee : MONSTER_COLORS[m.type]),
      wisp,
      type: m.type,
      boss: m.boss,
      hp: m.hp,
      maxHp: m.maxHp,
      size,
      image,
      shadow,
      hpBar,
      glow,
      targetX: m.x,
      targetY: m.y,
      // 召唤出来的怪一出现就在追击；其他的等 monsterAlert
      alerted: m.aggro ?? false,
      enraged: m.enraged ?? false,
      stride: 0,
      attackAt: -Infinity,
      phaseOffset: Math.random() * 1000,
    }
    if (hpBar) this.setHpBar(hpBar, m.hp, m.maxHp)
    this.placeMonster(view, m.x, m.y)
    this.monsters.set(m.id, view)
    if (m.tauntedBy && m.tauntMs) this.addAura(m.id, 'taunt', m.tauntMs, m.tauntedBy)

    const alpha = wisp ? .93 : m.type === 'ghost' ? GHOST_ALPHA : 1
    image.setAlpha(alpha)
    // 幽灵是飘着的：没有影子，上下浮动
    if (m.type === 'ghost' || wisp) shadow.setVisible(false)
    if (animate) {
      // 出现时从小到大"冒"出来
      const scale = image.scaleX
      image.setScale(scale * 0.2).setAlpha(0)
      this.tweens.add({ targets: image, scale, alpha, duration: 350, ease: 'Back.easeOut' })
    }
  }

  private removeMonster(id: string) {
    const m = this.monsters.get(id)
    if (!m) return
    m.image.destroy()
    m.shadow.destroy()
    m.hpBar?.bg.destroy()
    m.hpBar?.fill.destroy()
    m.glow?.destroy()
    this.monsters.delete(id)
  }

  private placeMonster(m: MonsterView, x: number, y: number) {
    m.image.setPosition(x, y)
    m.shadow.setPosition(x, y + m.size * 0.4)
    m.glow?.setPosition(x, y + m.size * 0.4)
    if (m.hpBar) this.placeHpBar(m.hpBar, x, y - m.size / 2 - 3)
  }

  /** 只在进图时重放一次装饰绘制指令，之后整层作为一张图片参与渲染。 */
  private bakeMapLayer(
    g: Phaser.GameObjects.Graphics, key: string, width: number, height: number, scale = 1,
    decorate?: (ctx: CanvasRenderingContext2D) => void,
  ) {
    const canvas = document.createElement('canvas')
    scale = Math.min(scale, 2048 / Math.max(width, height))
    canvas.width = Math.ceil(width * scale)
    canvas.height = Math.ceil(height * scale)
    g.setScale(scale).generateTexture(canvas, canvas.width, canvas.height)
    g.destroy()
    if (decorate && scale === 1) decorate(canvas.getContext('2d')!)
    // 与特殊区域的地面层相同，直接使用静态画布，省掉 CanvasTexture 的像素副本。
    this.textures.create(key, canvas)!.add('__BASE', 0, 0, 0, canvas.width, canvas.height)
    this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => this.textures.remove(key))
    return this.add.image(0, 0, key).setOrigin(0).setScale(1 / scale)
  }

  private createMap(): Phaser.Tilemaps.TilemapLayer {
    const { width, height, tileSize, seed } = this.world
    this.map = generateMap(width, height, seed)
    this.trail = undefined
    // 每种地块画了几种略有不同的变体，混着用才不显得重复。用坐标做哈希（两个大质数相乘再异或）来选，
    // 而不是随机：这样同一个格子在所有客户端、每次进游戏都是同一个变体
    const variantAt = (x: number, y: number) => {
      const hash = Math.imul((x * 73856093) ^ (y * 19349663), 0x45d9f3b)
      return (hash ^ (hash >>> 16)) >>> 0
    }
    const data = this.map.map((row, y) => row.map((tile, x) => tileFrame(tile, variantAt(x, y) % TILE_VARIANTS)))

    const map = this.make.tilemap({ data, tileWidth: tileSize, tileHeight: tileSize })
    const region = regionOf(this.world.theme)
    const atlas = tilesetKey(this.world.theme)
    if (region) createRegionAtlas(this, region, atlas, tileSize, TILE_VARIANTS)
    const tileset = map.addTilesetImage('tiles', atlas, tileSize, tileSize, 0, 0)!
    const layer = map.createLayer(0, tileset, 0, 0)!
    // 仅描绘阻挡区与通路的交界，连续的树林和水面不画内部网格。
    const edges = this.add.graphics().setDepth(.45)
    this.map.forEach((row, y) => row.forEach((tile, x) => {
      if (!BLOCKING_TILES.includes(tile)) return
      const color = tile === Tile.Water ? 0x98f5ff : 0xffd182
      const u = x * tileSize, v = y * tileSize
      for (const [dx, dy] of [[1,0],[-1,0],[0,1],[0,-1]]) {
        const next = this.map[y+dy]?.[x+dx]
        if (next === undefined || BLOCKING_TILES.includes(next)) continue
        const a = u + Math.max(dx, 0)*tileSize, b = v + Math.max(dy, 0)*tileSize
        const endX = a + (dy ? tileSize : 0), endY = b + (dx ? tileSize : 0)
        edges.lineStyle(4, 0x152336, .8).lineBetween(a,b,endX,endY)
        edges.lineStyle(2, color, .94).lineBetween(a,b,endX,endY)
      }
    }))
    // 在常规尺寸地图上缓存静态轮廓，避免每帧重绘大量短线。
    const edgeWidth = width * tileSize, edgeHeight = height * tileSize
    if (edgeWidth * edgeHeight <= 2_100_000 && Math.max(edgeWidth, edgeHeight) <= 2048) {
      const key = 'blocking-edges'
      edges.generateTexture(key, edgeWidth, edgeHeight)
      this.add.image(0, 0, key).setOrigin(0).setDepth(.45)
      edges.destroy()
      this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => this.textures.remove(key))
    }
    layer.setCollision(
      BLOCKING_TILES.flatMap((t) => Array.from({ length: TILE_VARIANTS }, (_, v) => tileFrame(t, v))),
    )
    // 地块交界处画浅滩和草边，纯装饰，碰撞仍由原来的 tilemap 处理。
    // 用相邻格共享的缓变色带模拟林间光斑，避免为每格新增游戏对象。
    layer.forEachTile(t => {
      const { x, y } = t
      const light = Math.sin(x*.52+y*.28) + Math.cos(y*.77-x*.32) + Math.sin(x*.19-y*.25)
      if (light < -1.6) t.tint = 0xcedeef
      else if (light < -.65) t.tint = 0xdfeef8
      else if (light < .5) t.tint = 0xeef7ff
      else if (light > 1.6) t.tint = 0xfffbd2
    })
    if (this.world.seed === 'dragon-caldera') {
      decorateDragonArena(this, this.map, tileSize)
      return layer
    }
    if (region) {
      decorateRegion(this, this.map, region, tileSize, variantAt)
      return layer
    }
    const trim = new Phaser.GameObjects.Graphics(this)
    const gleams = new Phaser.GameObjects.Graphics(this)
    const edge = tileSize - 2
    this.map.forEach((row, y) => row.forEach((tile, x) => {
      if (tile === Tile.Tree || tile === Tile.Rock) {
        trim.fillStyle(0x082640,.15).fillEllipse(x*tileSize+22,y*tileSize+28,32,12)
      }
      if (tile === Tile.Grass && !this.world.theme && variantAt(x,y)%17===0) {
        const u = x*tileSize+7, v = y*tileSize+9
        trim.fillStyle(0x367753).fillRect(u,v,8,3).fillRect(u+5,v-4,2,5).fillRect(u+10,v+5,9,3)
        trim.fillStyle(0xb0d779).fillRect(u+2,v-3,2,5).fillRect(u+12,v+2,3,4)
        trim.fillStyle(0xff936b).fillRect(u+15,v,5,4)
      }
      if (tile === Tile.Bridge) {
        for (const side of [-1,1]) {
          if (this.map[y+side]?.[x] === Tile.Bridge) continue
          const u = x*tileSize, v = y*tileSize + (side === 1 ? tileSize-3 : 0)
          trim.fillStyle(0x572f39).fillRect(u, v, tileSize, 5)
          trim.fillStyle(0xffbb6d).fillRect(u, v, tileSize, 2)
          for (const end of [-1,1]) {
            if (row[x+end] === Tile.Bridge) continue
            const post = end === 1 ? u+tileSize-6 : u
            trim.fillStyle(0x4f2a39).fillRect(post-2, v-9, 10, 16)
            trim.fillStyle(0xf29542).fillRect(post, v-7, 6, 8)
            trim.fillStyle(0xffef90).fillRect(post+1, v-6, 4, 5)
            gleams.fillStyle(0xffd963,.22).fillCircle(post+1, v-4, 12)
          }
        }
      }
      if (tile === Tile.Water && variantAt(x,y)%3 === 0) {
        const u = x*tileSize+6, v = y*tileSize+7+variantAt(x,y)%16
        gleams.fillStyle(0xc2ffff,.8).fillRect(u, v, 9, 2).fillRect(u+7, v-2, 5, 2)
        gleams.fillStyle(0xe1ffff,.6).fillRect(u+13,v+5,6,2)
      }
      if (tile !== Tile.Water && tile !== Tile.Dirt && tile !== Tile.Sand) return
      const wet = tile === Tile.Water
      const hash = variantAt(x,y)
      for (const [dx, dy] of [[1,0],[-1,0],[0,1],[0,-1]]) {
        const neighbor = this.map[y+dy]?.[x+dx]
        if (neighbor === undefined || (wet ? neighbor === tile : neighbor !== Tile.Grass)) continue
        const u = x*tileSize + (dx > 0 ? edge : 0), v = y*tileSize + (dy > 0 ? edge : 0)
        for (let i = 0; i < tileSize; i += 4) {
          const depth = 2 + ((hash >>> (i/2)) & 3) * 2
          const px = u + (dx ? 0 : i), py = v + (dy ? 0 : i)
          trim.fillStyle(wet ? 0xa3f2ea : 0x443433, wet ? .24 : .14)
            .fillRect(px - Math.max(dx,0)*(depth-2), py - Math.max(dy,0)*(depth-2), dx ? depth : 4, dy ? depth : 4)
          if (wet) trim.fillStyle(0xfff4da,.7).fillRect(px-dx*(depth-2),py-dy*(depth-2),dx ? 2 : 4,dy ? 2 : 4)
        }
      }
    }))
    if (this.mode === 'arena') {
      const cx = width*tileSize/2, cy = height*tileSize/2
      trim.lineStyle(3,0xffecad,.65).strokeCircle(cx,cy,84).strokeCircle(cx,cy,78)
      for (let i = 0; i < 8; i++) {
        const a = i * Math.PI/4
        const dx = Math.cos(a), dy = Math.sin(a)
        const r = i % 2 ? 34 : 62
        trim.fillStyle(0xffedb3,.7).fillTriangle(cx+dx*r,cy+dy*r,cx-dy*11,cy+dx*11,cx+dy*11,cy-dx*11)
      }
      trim.fillStyle(0xffcd65).fillCircle(cx,cy,9)
      if (this.duo) {
        // 与 ArenaRoom::respawnPoint 的四个出生位一致，随地图一起烘焙。
        for (const side of ['red', 'blue'] as const) {
          const dir = side === 'red' ? 1 : -1
          const x = (side === 'red' ? 4.5 : 26.5) * tileSize
          const color = TEAM_COLORS[side]
          for (const y of [9.5 * tileSize, 13.5 * tileSize]) {
            trim.fillStyle(0x12213c, .44).fillCircle(x, y, 27)
            trim.fillStyle(color, .38).fillCircle(x, y, 23)
            trim.lineStyle(3, color, .95).strokeCircle(x, y, 24)
            trim.lineStyle(1, 0xffebc6, .6).strokeCircle(x, y, 19)
            for (const offset of [32, 41]) {
              const ax = x + dir * offset
              trim.fillStyle(color, .9).fillTriangle(ax, y - 7, ax + dir * 6, y, ax, y + 7)
            }
          }
        }
      }
    }
    const w = width*tileSize, h = height*tileSize
    this.bakeMapLayer(trim, 'map-trim', w, h, 1, ctx => {
      if (!this.world.theme && w*h <= 2_100_000) paintWilds(ctx, this.map, tileSize, variantAt)
    }).setDepth(.2)
    const shimmer = this.bakeMapLayer(gleams, 'map-gleams', w, h, .5).setDepth(.3)
    this.tweens.add({targets:shimmer, alpha:.2, x:4, duration:1400, yoyo:true, repeat:-1, ease:'Sine.easeInOut'})
    const border = new Phaser.GameObjects.Graphics(this).translateCanvas(480, 480)
    border.fillStyle(0x346782).fillRect(-480,-480,w+960,h+960)
    for (let i=0; i<1600; i++) {
      const x = variantAt(i,1) % (w+960)-480, y = variantAt(i,2) % (h+960)-480
      if (x>=0 && y>=0 && x<w && y<h) continue
      border.fillStyle(0xa1eee4,.23).fillRect(x,y,6+i%14,2)
    }
    border.lineStyle(12,0x93ddd0,.5).strokeRect(0,0,w,h)
    border.lineStyle(4,0xffe2a3).strokeRect(0,0,w,h)
    this.bakeMapLayer(border, 'map-border', w + 960, h + 960, .5).setPosition(-480, -480).setDepth(-1)
    return layer
  }

  private createPlayer() {
    const { x, y } = this.self
    this.player = this.physics.add.sprite(x, y, 'player').setVisible(false)
    this.player.setCollideWorldBounds(true)
    this.player.body.setCircle(PLAYER_RADIUS)

    this.selfView = this.createView(this.self, true)
    this.aim = this.add.image(x + AIM_DISTANCE, y, 'aim').setDepth(10).setAlpha(0.85)
    this.lastSentX = x
    this.lastSentY = y
    if (!this.self.alive) this.setSelfAlive(false)
  }

  private createView(p: PlayerState, isSelf: boolean): PlayerView {
    const depth = isSelf ? 10 : 9
    const color = this.ringColor(p)
    const shadow = this.add
      .ellipse(p.x, p.y, PLAYER_SIZE * 0.95, PLAYER_SIZE * 0.36, 0x000000, 0.3)
      .setDepth(depth - 0.6)
    const ring = this.add
      .ellipse(p.x, p.y, 36, 13, color, 0.28)
      .setStrokeStyle(2.5, color, 0.95)
      .setDepth(depth - 0.5)
    const hd = isSwordHero(p.role)
    const size = hd ? SWORD_SIZE : HERO_DISPLAY_SIZE
    const image = this.add
      .image(p.x, p.y, heroKey(p.role), 'pose0')
      .setDisplaySize(size, size)
      .setOrigin(.5, hd ? SWORD_FEET - 17 / size : .5)
      .setDepth(depth)
    const label = this.add
      .text(p.x, p.y, p.name, {
        fontFamily: LABEL_FONT,
        fontSize: '12px',
        fontStyle: 'bold',
        color: isSelf ? '#ffd98a' : this.labelColor(p),
        stroke: '#0b100c',
        strokeThickness: 4,
        resolution: Math.max(2, window.devicePixelRatio),
      })
      .setOrigin(0.5, 1)
      .setDepth(depth + 0.5)
      .setScale(this.textScale)
    const hpBar = this.createHpBar(HP_BAR_WIDTH, depth + 0.4)
    this.setHpBar(hpBar, p.hp, p.maxHp)
    const marker = isSelf ? this.add.graphics().setDepth(depth - .4)
      .lineStyle(6, 0x142035, .9).strokeEllipse(0, 0, 54, 23)
      .lineStyle(3, 0xffed79).strokeEllipse(0, 0, 54, 23)
      .fillStyle(0xfff7cc).fillTriangle(-5, 18, 5, 18, 0, 11) : undefined
    const view = { image, ring, marker, shadow, label, hpBar, role: p.role, stride: 0, attackAt: -Infinity }
    this.placeView(view, p.x, p.y)
    return view
  }

  private placeView(view: PlayerView, x: number, y: number) {
    const { image, ring, shadow, label, hpBar } = view
    const dx = x - image.x, distance = Math.hypot(dx, y - image.y)
    const moving = distance > 0.1 && distance < 36
    const elapsed = this.time.now - view.attackAt
    const striking = elapsed < 200
    if (moving) {
      const step = Math.floor(view.stride / 29)
      view.stride += distance
      if (!striking && Math.abs(dx) > .1) image.setFlipX(dx < 0)
      if (step !== Math.floor(view.stride / 29) && !lightEffects() && this.cameras.main.worldView.contains(x,y)) {
        const dust = this.add.ellipse(x + (step % 2 ? 6 : -6), y + 18, 8, 4, 0xffedb5, .52).setDepth(7)
        this.tweens.add({ targets: dust, y: y + 10, scale: 1.6, alpha: 0, duration: 240, onComplete: () => dust.destroy() })
      }
    }
    const pose = striking ? 8 + Math.floor(Math.max(elapsed, 0) / 50)
      : moving ? 2 + Math.floor(view.stride * 3 / 29) % 6 : Math.floor(this.time.now / 490) % 2
    image.setPosition(x, y)
    const frame = 'pose' + pose
    if (image.frame.name !== frame) image.setFrame(frame)
    view.marker?.setPosition(x, y + 17)
    ring.setPosition(x, y + 17)
    shadow.setPosition(x + 1, y + 18)
    const barY = y - barOffset(view.role)
    this.placeHpBar(hpBar, x, barY)
    label.setPosition(x, barY - 4)
  }

  private strike(view: PlayerView, dx: number, dy: number) {
    if (this.time.now - view.attackAt < 90) return
    view.attackAt = this.time.now
    if (Math.abs(dx) > .01) view.image.setFlipX(dx < 0)
    view.image.setFrame('pose8')
    const {x, y} = view.image
    const color = roleInfo(view.role).color
    const detailed = !lightEffects()
    if (detailed && view === this.selfView) drawSignature(this, view.role, view.image, Math.atan2(dy, dx), color)
    if (ROLE_STATS[view.role].attack === 'melee') {
      if (detailed && (view.role === 'assassin' || view.role === 'lancer')) {
        const ghost = this.add.image(x, y, heroKey(view.role), 'pose9').setFlipX(view.image.flipX)
          .setScale(view.image.scaleX).setDepth(8).setTintFill(color).setAlpha(.6)
        this.tweens.add({targets:ghost, alpha:0, duration:200, onComplete:()=>ghost.destroy()})
      }
      return
    }
    if (!detailed) return
    const angle = Math.atan2(dy, dx)
    const fx = this.add.graphics().setDepth(12).setRotation(angle)
      .setPosition(x + 22 * Math.cos(angle), y + 22 * Math.sin(angle))
    fx.fillStyle(color, .45).fillCircle(0, 0, 12)
    fx.fillStyle(0xfff7d1).fillTriangle(-6, -4, 28, 0, -6, 4)
    fx.fillTriangle(-3, 0, 0, -13, 4, 0).fillTriangle(-3, 0, 0, 13, 4, 0)
    this.tweens.add({targets:fx, scaleX:1.45, scaleY:.1, alpha:0, duration:155, onComplete:()=>fx.destroy()})
  }

  private setViewVisible(view: PlayerView, visible: boolean) {
    view.marker?.setVisible(visible)
    for (const obj of [view.image, view.ring, view.shadow, view.label, view.hpBar.bg, view.hpBar.fill]) {
      obj.setVisible(visible)
    }
  }

  /** 血条：深色底 + 按比例缩放的填充条（以左端为原点缩放） */
  private createHpBar(width: number, depth: number): HpBar {
    const bg = this.add.rectangle(0, 0, width + 2, HP_BAR_HEIGHT + 2, 0x0b100c, 0.7).setDepth(depth)
    const fill = this.add.rectangle(0, 0, width, HP_BAR_HEIGHT, 0x7fd45a).setOrigin(0, 0.5).setDepth(depth + 0.01)
    return { bg, fill, width }
  }

  private setHpBar(bar: HpBar, hp: number, maxHp: number) {
    const ratio = Phaser.Math.Clamp(maxHp > 0 ? hp / maxHp : 0, 0, 1)
    bar.fill.setScale(ratio, 1)
    bar.fill.setFillStyle(ratio > 0.6 ? 0x7fd45a : ratio > 0.3 ? 0xf2c14e : 0xf0604f)
  }

  private placeHpBar(bar: HpBar, x: number, y: number) {
    bar.bg.setPosition(x, y)
    bar.fill.setPosition(x - bar.width / 2, y)
  }
}

/** 由 welcome 里的出战栏生成技能栏：道具按 F */
function actionsFrom(loadout: LoadoutState | undefined, role: Role): ActionSlot[] {
  const slots: ActionSlot[] = (loadout?.skills ?? []).map((s) => ({
    kind: 'skill',
    id: s.id,
    cooldown: s.cooldown,
    readyAt: s.remainingMs ? Date.now() + s.remainingMs : 0,
  }))
  if (loadout?.item) {
    const { id, count, remainingMs } = loadout.item
    slots.push({ kind: 'item', id, cooldown: ITEM_COOLDOWN, readyAt: remainingMs ? Date.now() + remainingMs : 0, count })
  }
  if (role === 'shooter' && loadout?.backshot) {
    const { cooldown, remainingMs } = loadout.backshot
    slots.push({ kind: 'backshot', id: 'backshot', cooldown, readyAt: remainingMs ? Date.now() + remainingMs : 0 })
  }
  return slots
}
