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

export interface SiegeInit {
  type: 'siegeInit'
  self: string
  attacker: string
  bots?: string[]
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

export interface SiegeUnit extends Point {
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
  kind: 'attack' | 'skill' | 'heal' | 'harvest' | 'income' | 'spawn' | 'death'
    | 'capture' | 'order' | 'upgrade' | 'sell' | 'lava' | 'gate' | 'meteor' | 'restore' | 'life'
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

/** 位置使用地图像素。每个快照包含完整可见状态和本次新增的表现事件。 */
export interface SiegeState {
  type: 'siege'
  phase: 'loading' | 'countdown' | 'playing' | 'finished'
  ms: number
  winner: '' | 'attack' | 'defend'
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

export type SiegeMessage = SiegeInit | SiegeState | {type: 'siegeError'; reason: string}
