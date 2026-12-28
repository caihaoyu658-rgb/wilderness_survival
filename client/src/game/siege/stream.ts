import type { Contribution, SiegeState, SiegeUnit, Battlefield } from '../../../../shared/siege'

type Compact = [string,number,number,number]
type Frame = Omit<SiegeState,'units'> & { units:(SiegeUnit|Compact)[] }

// 每个差量只引用标记过的全量帧。即使中间帧被发送队列合并，也不会丢掉单位或沿用过期属性。
export function createDecoder() {
  let base:number|undefined
  let baseline=new Map<string,SiegeUnit>()
  return (frame:Frame):SiegeState|undefined => {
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
    return {...frame,units}
  }
}

export const calls={ meet:'我这里集合',help:'请求支援',push:'进攻圣坛',back:'回防晨晶' } as const

export function bestGuard(players:Contribution[],attacker:string) {
  const guards=players.filter(p=>p.name!==attacker)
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

interface Result { time:number; map:Battlefield; win:boolean; attack:boolean; hp:number; wave?:number }
export function historyFor(name:string,item?:Result) {
  const key='siege:recent:'+name
  try {
    const list:Result[]=JSON.parse(localStorage.getItem(key)||'[]')
    const items=Array.isArray(list)?list.filter(r=>r && Number.isFinite(r.time) && r.map>=1 && r.map<=5).slice(0,12):[]
    if (item) {
      items.unshift(item)
      items.splice(12)
      localStorage.setItem(key,JSON.stringify(items))
    }
    return items
  } catch { return [] }
}
