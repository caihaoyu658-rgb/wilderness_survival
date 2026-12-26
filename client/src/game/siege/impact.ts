import type { Point, SiegeState } from '../../../../shared/siege'

// 只由快照决定，不另起倒计时。发牌暂停、离场或取消结算时不继续加速。
export function closingPressure(s?:SiegeState) {
  if (s?.phase!=='playing' || s.tides?.offers?.length || s.ms>30000) return 0
  return .2+.8*(1-Math.max(0,s.ms)/30000)
}

export type Pulse = {
  kind:'first'|'heavy'|'tap'|'ward'
  side:NonNullable<SiegeState['coreHit']>['side']
}

// 渡索上还有几盏灯。只读主机的剩余时间，暂停期间不启动本地时钟。
export function closingLights(s?:SiegeState) {
  return s && s.ms>0 && s.ms<=10000 && closingPressure(s) ? Math.ceil(s.ms/1000) : 0
}

// 每局一个，声音、画布共用一次判定。首破是首次真实受损，不因回血、重绘或切画质重置。
export class BattleRhythm {
  private breached=false
  private seq=0
  private rung=4

  read(prev:SiegeState|undefined, s:SiegeState) {
    let pulse:Pulse|undefined
    const hit=s.coreHit, last=prev?.coreHit
    const live=s.phase==='playing' && !s.tides?.offers?.length
    const loss=prev?.phase==='playing' ? Math.max(0,prev.hp-s.hp) : 0
    // 老主机没有序号时按实扣变化和抵挡出现沿回退，绝不把驻留的提示每帧重放。
    const fresh=hit?.seq!==undefined ? hit.seq>this.seq : loss>0 ||
      (!!hit?.prevented && !hit.amount && (!last || last.amount>0 || last.prevented!==hit.prevented))
    if (hit?.seq!==undefined) this.seq=Math.max(this.seq,hit.seq)
    if (fresh && s.phase==='playing') {
      const damage=Math.max(loss,hit?.amount??0)
      const guarded=!!hit?.prevented && hit.prevented>=damage
      if (live && prev && (damage || guarded)) {
        const kind=damage && !this.breached?'first':guarded?'ward':
          damage>=12 || hit?.skill || hit?.kind==='ferry'?'heavy':'tap'
        pulse={kind,side:hit?.side??''}
      }
      if (damage) this.breached=true
    }
    const lights=closingLights(s)
    // 丢帧只播当前一声。终场、时间回调或暂停恢复不补播已经错过的钟。
    const bell=!!prev && prev.phase==='playing' && !prev.tides?.offers?.length &&
      lights>0 && lights<this.rung && prev.ms>lights*1000
    if (lights>0) this.rung=Math.min(lights,this.rung)
    return {pulse,bell}
  }
}

// 光弧朝向来袭一侧，晶体只向反方向让开几像素。不移动镜头，也不移动判定点。
export const impactAngle={east:0,south:Math.PI/2,west:Math.PI,north:-Math.PI/2,'':-Math.PI/2}
export const impactMs={tap:230,heavy:380,ward:470,first:620}
export function recoil(kind:Pulse['kind'],ms:number) {
  if (kind==='ward' || ms<=0 || ms>=180) return 0
  const peak=kind==='tap'?2:kind==='first'?6:5
  return peak*(ms<30?ms/30:((180-ms)/150)**2)
}

// 以当前生命占比重画，恢复生命后裂纹也会随之消退。
export function fractureLevel(hp:number,maxHp:number) {
  if (maxHp<=0) return 0
  const ratio=hp/maxHp
  return ratio<=.3?3:ratio<=.5?2:ratio<=.75?1:0
}

// 数值只控制表现。攻击位移沿着实际出手方向；负数是后坐，正数是扑击。
const strikes:Record<string,{travel:number;push:number;arc:number}>={
  bolt: {travel:114,push:-3.5,arc:4},
  frost:{travel:175,push:-2.5,arc:14},
  flare:{travel:246,push:-7,arc:47},
  imp:  {travel:115,push:8,arc:0},
  wolf: {travel:104,push:12,arc:0},
  ram:  {travel:139,push:14,arc:0},
  brute:{travel:164,push:10,arc:0},
}
const standard={travel:210,push:6,arc:29}
export const strikeStyle=(kind:string)=>strikes[kind]??standard

export function attackPush(kind:string,ms:number) {
  const {travel,push}=strikeStyle(kind)
  if (ms<0 || ms>=260) return 0
  const peak=push<0?40:travel
  if (ms<=peak) return push*Math.sin(ms/peak*Math.PI/2)
  const t=(ms-peak)/(260-peak)
  return push*(1-t)*(1-t)
}

export type Ruin=Point & {at:number;kind:string}
export const ruinLifetime=1800

// 无碰撞、不写入状态。原地重建时，旧残骸不能再出现在新塔脚下。
export function keepRuins(marks:Ruin[],now:number,occupied:Point[]) {
  return marks.filter(m=>now-m.at<ruinLifetime &&
    !occupied.some(p=>Math.hypot(p.x-m.x,p.y-m.y)<42)).slice(-12)
}
