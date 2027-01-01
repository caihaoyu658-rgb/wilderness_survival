import type { Role } from './protocol'
import type raw from './game-config.json'

export interface Point { x: number; y: number }
export interface SiegeObstacle extends Point { w: number; h: number }

export interface SiegeCard {
  name: string
  maxHp: number
  cost: number
  power?: number
  intervalMs?: number
  range?: number
  radius?: number
  speed?: number
  sight?: number
  buildingsOnly?: number
  slowPct?: number
  slowMs?: number
  skillCost?: number
  skillRadius?: number
  skillCooldownMs?: number
  skillPower?: number
  skillDurationMs?: number
}

export type SiegeConfig = typeof raw.siege
export type CardKind = Exclude<keyof SiegeConfig, 'core' | 'economy' | 'tactics' | 'spells'>
export type SiegeSpell = 'drum' | 'meteor' | 'veil' | 'ice' | 'ward' | 'heal'

export type CallKind = 'meet' | 'push' | 'back' | 'help'
export type NightMode = 0 | 1 | 2 | 3 | 4
export type Ritual = 'nova' | 'bolt' | 'life' | 'time'
export type Lord = 'glacier' | 'ember' | 'rift' | 'storm' | 'eclipse' | 'drake'
export type Omen = 'moon' | 'rain' | 'snow' | 'breach' | 'bounty'
export interface Beacons {
  blocked:number; pairs:number; counters:number; armed?:boolean; windowMs?:number
  wave?:number; ms?:number; size?:number; radius?:number
  pads?:(Point & {progress:number; by?:string})[]
}
export interface Pact {
  beacons?:Beacons
  energy:number; seq:number; kills:number; bosses:number; uses:number; best:number
  day?:string; chain?:number; event?:Omen; eventMs?:number
  danger?:Point & {type:Lord; ms:number}
  rush?:boolean; hopeMs?:number; saved?:boolean; freezeMs?:number
  pending?:Ritual; by?:string; acceptMs?:number; cast?:Ritual; spirits?:Point[]
}
export type Battlefield = 1 | 2 | 3 | 4 | 5
export interface Contribution {
  eligible?: boolean
  name:string; built:number; hits:number; harvest:number; spells:number; skills:number
}
export interface SiegeInit {
  siegeV2?: boolean
  grove?: SiegeTree[]
  night?: NightMode
  variant?: Battlefield
  survival?: boolean
  type: 'siegeInit'
  self: string
  attacker: string
  bots?: string[]
  /** 老主机及极短对局不启用渡灯。 */
  ferry?: boolean
  map: 1 | 2
  bounds?: SiegeObstacle
  gates?: Point[]
  exits?: Point[]
  buildRadius: number
  banRadius: number
  obstacles: SiegeObstacle[]
  /** 相邻矩形拼成浅水或熔岩，桥面为空隙。 */
  zones: SiegeObstacle[]
  points: Point[]
  approach?: (Point & { next: number; cost: number })[]
  config: SiegeConfig
}

export type GuardForm='haste'|'sanctuary'|'blizzard'|'thunder'
export interface GuardState {
  links:number; form?:GuardForm; by?:string; near?:boolean; windowMs?:number; flashMs?:number
}
export type TowerAction='upgrade'|'armor'|'sell'|'pathA'|'pathB'
export interface SiegeUnit extends Point {
  artMs?:number; dashMs?:number; path?:1|2
  frozen?:boolean; warded?:boolean; quick?:boolean; evading?:boolean
  lord?:Lord; stage?:number; mutation?:'swift'|'shell'|'gold'
  id: string
  kind: CardKind | 'hero'
  name?: string
  role?: Role
  hp: number
  maxHp: number
  respawnMs?: number
  skillMs?: number
  shieldMs?: number
  slowMs?: number
  owner?: string
  level?: 1 | 2
  upgradeCost?: number
  refund?: number
  forged?: boolean
  armored?: boolean
  elite?: boolean
  boss?: boolean
  rescueMs?: number
  stats?: {
    power: number
    intervalMs: number
    speed: number
    range: number
    sight: number
    suppressed: boolean
  }
}

export interface SiegeTree extends Point {
  yield?: number
  readyMs: number
  progress: number
}

export interface SiegeEffect extends Point {
  armor?: boolean
  kind: 'attack' | 'skill' | 'heal' | 'harvest' | 'income' | 'spawn' | 'death'
    | 'dash' | 'art' | 'duet' | 'resonate' | 'beacon' | 'beaconLink' | 'riposte'
    | 'arc' | 'ritual' | 'hope' | 'melt' | 'rescue' | 'capture' | 'order' | 'upgrade' | 'sell' | 'lava' | 'gate' | 'meteor' | 'restore' | 'life'
  id: string
  tx: number
  ty: number
  radius: number
  amount: number
}

export interface SiegeOrder extends Point {
  spell?: SiegeSpell
  ms: number
  cooldownMs: number
}

export interface SiegeObjective {
  index: number
  ms: number
  owner: '' | 'attack' | 'defend'
  /** -1 表示进攻者占领，1 表示守方占领。 */
  progress: number
  contested: boolean
  boostMs: number
}

export type TideKey = 'roots' | 'interest' | 'spark' | 'fury' | 'wildfire' | 'frostbite'
  | 'wraith' | 'chrono' | 'volley' | 'tempest' | 'haste' | 'stride' | 'shell' | 'spell' | 'supply'
export interface TideState {
  round: number
  surgeMs: number
  aid: number
  picked: TideKey[]
  wait?: number
  offers?: TideKey[]
}

export type SiegeSide = '' | 'attack' | 'defend'

export interface SiegeFerry extends Point {
  round: 1 | 2
  phase: 'warning' | 'crossing' | 'result'
  ms: number
  endX: number
  radius: number
  /** 独占时长差，正为攻、负为守。胜方由服务端按门槛判定。 */
  charge: number
  limit: number
  threshold: number
  contested: boolean
  leader: SiegeSide
  amount: number
}

/** 晨晶实际受损。普攻与主动技能分开，渡灯不属于怪物。 */
export interface CoreDamage {
  kind: CardKind | 'ferry'
  skill: boolean
  amount: number
}

/** 位置使用地图像素。每个快照包含完整可见状态和本次新增的表现事件。 */
export interface SiegeState {
  guard?: GuardState
  pact?: Pact
  frame?: number
  base?: number
  /** V6：距可靠基准帧的战斗毫秒数，仅用于还原紧凑单位的冷却。 */
  cooldownAge?: number
  call?: Point & { by:string; kind:CallKind; ms:number }
  ghost?: Point & { by:string; kind:CardKind; ms:number }
  cache?: number
  cacheMs?: number
  wave?: number
  elapsedMs?:number
  combos?:number
  rescues?:number
  nextWaveMs?: number
  substitute?: string
  contributions?: Contribution[]
  /** 仅发给同侧真人；字段消失即撤销，不重播旧分工。 */
  partner?: 'cover' | 'west' | 'east' | 'altar' | 'ferry'
  tides?: TideState
  /** 打击后短暂显示，击碎时保留最后一击。旧服不下发，不用前后帧净血差猜来源。 */
  coreHit?: CoreDamage & { seq?: number; side: '' | 'north' | 'east' | 'south' | 'west'; prevented: number }
  turns?: {
    elapsed: number; first: number; peakAt: number; peak: number; loss: number; critical: number
    sources?: CoreDamage[]; prevented?: number; restored?: number
  }
  type: 'siege'
  phase: 'loading' | 'countdown' | 'playing' | 'finished'
  ms: number
  winner: SiegeSide
  ferry?: SiegeFerry
  /** 仅正常完赛，提前退出判负不解锁故事。 */
  concluded?: boolean
  participated?: boolean
  crossings?: SiegeSide[]
  reason: string
  attackSource: number
  defendSource: number
  attackCap: number
  defendCap: number
  income: number
  incomeMs: number
  regenMs: number
  objective: SiegeObjective
  orders: {attack: SiegeOrder; defend: SiegeOrder}
  /** 正数为喷发前倒计时，负数的绝对值为喷发剩余时间。 */
  lavaMs: number
  hp: number
  units: SiegeUnit[]
  trees: SiegeTree[]
  effects: SiegeEffect[]
}

export type SiegeMessage = SiegeInit | SiegeState | {type:'siegePong'; stamp:number} | {type: 'siegeError'; reason: string}
