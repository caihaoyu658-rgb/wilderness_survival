import type { Contribution, SiegeState, SiegeUnit, SiegeTree, SiegeInit, Battlefield, NightMode } from '../../../../shared/siege'

type Compact = [string,number,number,number]
type Frame = Omit<SiegeState,'units'|'trees'> & {
  units:(SiegeUnit|Compact)[]
  trees?:SiegeTree[]
  nodes?:[index:number, readyMs:number, progress:number, amount:number][]
}
export const nights=['普通','困难','噩梦','无尽','每日'] as const

// 每个差量只引用标记过的全量帧。即使中间帧被发送队列合并，也不会丢掉单位或沿用过期属性。
export function createDecoder(grove?:SiegeTree[]) {
  let base:number|undefined
  let baseline=new Map<string,SiegeUnit>()
  return (frame:Frame):SiegeState|undefined => {
    // 采集差量始终相对初始化表，不依赖上一帧；回生、秘藏消失时自然恢复静态值。
    if (frame.nodes!==undefined) {
      if (!grove || !Array.isArray(frame.nodes)) return
      const trees=grove.slice()
      for (const entry of frame.nodes) {
        if (!Array.isArray(entry) || entry.length!==4) return
        const [i,readyMs,progress,amount]=entry
        const original=grove[i]
        if (!Number.isInteger(i) || !original || ![readyMs,progress,amount].every(Number.isFinite)) return
        trees[i]={...original,readyMs,progress,yield:amount}
      }
      frame={...frame,trees}
    }
    if (frame.base===undefined) return frame as SiegeState
    if (frame.base===frame.frame) {
      if(frame.units.some(Array.isArray)) return
      base=frame.base
      baseline=new Map((frame.units as SiegeUnit[]).map(u=>[u.id,u]))
      return frame as SiegeState
    }
    if (base!==frame.base) return
    const units:SiegeUnit[]=[]
    for (const u of frame.units) {
      if (!Array.isArray(u)) { units.push(u); continue }
      const [id,x,y,hp]=u
      const known=baseline.get(id)
      if(!known) return
      units.push({...known,x,y,hp})
    }
    return {...frame,units} as SiegeState
  }
}

export const calls={ meet:'我这里集合',help:'请求支援',push:'进攻圣坛',back:'回防晨晶' } as const

export function bestGuard(players:Contribution[],attacker:string) {
  const guards=players.filter(p=>p.name!==attacker && p.eligible!==false)
  if (guards.length<2) return ''
  const score=(p:Contribution)=>p.hits+p.harvest*2+p.spells*25
  const [first,second]=guards.sort((a,b)=>score(b)-score(a))
  return first && second && score(first)>score(second)? first.name : ''
}

export function qualityMeter() {
  let start=-1, count=0, poor=0, stable=0, limited=false
  return (now:number,cap:number)=>{
    if (start<0 || now-start>2500) { start=now; count=0; return }
    count++
    if (now-start<1000) return
    const fps=Math.round(count*1000/(now-start))
    start=now
    count=0
    const goal=Math.min(60,cap||60)
    poor=fps<goal*.72?poor+1:0
    stable=fps>=goal*.91?stable+1:0
    if (poor>=2) limited=true
    if (stable>=5) limited=false
    return {fps,limited}
  }
}

export interface Result {
  time:number; map:Battlefield; win:boolean; attack:boolean; hp:number
  wave?:number; night?:NightMode; mate?:string; hits?:number; harvest?:number
  day?:string; team?:string; kills?:number; bosses?:number; uses?:number; saved?:boolean; chain?:number
  mvp?:boolean; combos?:number; rescues?:number
}

export function describeResult(s:SiegeState, match:SiegeInit, time:number):Result|undefined {
  if (!s.winner || !s.concluded || s.participated===false || s.phase!=='finished') return
  const players=s.contributions??[]
  const me=players.find(p=>p.name===match.self)
  if (me?.eligible===false) return
  const attack=match.self===match.attacker
  const mate=attack ? undefined : players.find(p=>p.name!==match.self && p.name!==match.attacker && p.eligible!==false)
  return {time,map:match.variant??match.map,win:(s.winner==='attack')===attack,attack,hp:s.hp,
    ...(s.pact ? {day:s.pact.day,team:match.bots?.length===1 ? (players.length>1?'双守':'单守'):'人机搭档',
      kills:s.pact.kills,bosses:s.pact.bosses,uses:s.pact.uses,chain:s.pact.best,saved:s.pact.saved}:{}),
    wave:s.wave,night:match.night,mate:mate?.name,hits:me?.hits,harvest:me?.harvest,
    mvp:bestGuard(players,match.attacker)===match.self,
    combos:attack?undefined:s.combos,rescues:attack?undefined:s.rescues}
}

// 只汇总当前账号在本机最近的有效对局，不上传、不发放游戏货币。
export function recordBook(list:Result[]) {
  const teammates=new Map<string,{name:string; games:number; wins:number; waves:number}>()
  const marks=new Set<string>()
  const best=[0,0,0,0]
  let wins=0, timed=0
  for(const r of list) {
    if (r.night!==3) { timed++; if (r.win) wins++ }
    if (r.mate && typeof r.mate==='string') {
      const t=teammates.get(r.mate)??{name:r.mate,games:0,wins:0,waves:0}
      t.games++
      if(r.win) t.wins++
      if(r.night===3) t.waves=Math.max(t.waves,r.wave??0)
      teammates.set(r.mate,t)
    }
    if (r.night!==undefined && nights[r.night] && r.wave) best[r.night]=Math.max(best[r.night]??0,r.wave)
    if (r.mvp) marks.add('守灯中坚')
    if (r.rescues) marks.add('生死相援')
    if ((r.combos??0)>=3) marks.add('冰火共鸣')
    if ((r.wave??0)>=5) marks.add('长夜巡守')
    if (r.win && r.attack) marks.add('破晓先锋')
  }
  const partners=[...teammates.values()].sort((a,b)=>b.wins-a.wins||b.waves-a.waves||b.games-a.games)
  return {partners,best,marks:[...marks],wins,timed}
}
export function historyFor(name:string,item?:Result) {
  const key='siege:recent:'+name
  try {
    let list:Result[]=[]
    try { list=JSON.parse(localStorage.getItem(key)||'[]') } catch { /* 损坏的旧记录不妨碍本局重新写入。 */ }
    const items=Array.isArray(list)?list.filter(r=>r && Number.isFinite(r.time) && r.map>=1 && r.map<=5).slice(0,12):[]
    if (item) {
      items.unshift(item)
      items.splice(12)
      localStorage.setItem(key,JSON.stringify(items))
    }
    return items
  } catch { return [] }
}
