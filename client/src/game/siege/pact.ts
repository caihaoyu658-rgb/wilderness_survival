import type { Lord, Omen, Pact, Ritual } from '../../../../shared/siege'
import type { Result } from './stream'

// 客户端只展示服务端的战斗倒计时。没有可用闪避时保留原本的躲招提示。
export function counterPhase(p:Pact,ready:boolean) {
  const b=p.beacons
  if (!ready || !b?.armed || !b.windowMs || !p.danger || p.danger.ms<=0) return
  return p.danger.ms<=b.windowMs?'now':'wait'
}

export function beaconHint(p:Pact,duo:boolean) {
  const b=p.beacons
  if (!b?.pads || !b.ms) return ''
  const [west,east]=b.pads
  const seconds=Math.ceil(b.ms/1000)+'s'
  if (west.by && east.by) return west.by===east.by?'双烽已燃 · 破势就绪':'双守同燃 · 闪避已刷新'
  const side=west.by?'东':east.by?'西':''
  if (side) return '再占'+side+'烽解锁破势 · '+seconds
  return (duo?'分守东西烽':'依次占双烽')+' · 站圈截潮 '+seconds
}

export const rituals:Record<Ritual,{title:string;detail:string;icon:string}>={
  nova:{title:'寒星碎裂',detail:'冻敌 1.8 秒后全场 50 伤',icon:'ice'},
  bolt:{title:'天罚',detail:'劈 6 敌 · 首领优先 155 伤',icon:'bolt'},
  life:{title:'万木回春',detail:'修晶 20% · 治疗并解封塔',icon:'bloom'},
  time:{title:'停摆',detail:'全场怪物静止 5 秒',icon:'altar'},
}
export const lords:Record<Lord,{name:string;tip:string;color:string}>={
  glacier:{name:'霜冠',tip:'冰封塔群 · 开守护',color:'#8cefff'},
  ember:{name:'烬王',tip:'烈焰将至 · 护塔',color:'#ffaa64'},
  rift:{name:'裂谷行者',tip:'裂隙增援 · 守住外围',color:'#f0a6ff'},
  storm:{name:'雷侯',tip:'落雷 · 离开红圈',color:'#d3bbff'},
  eclipse:{name:'蚀月',tip:'站进金圈 · 守住能量',color:'#ffdf73'},
  drake:{name:'夜翼',tip:'飞蛾来袭 · 回防晨晶',color:'#ff91ba'},
}
export const omens:Record<Omen,string>={
  moon:'血月 · 怪物加速，击杀 +5',rain:'源雨 · 每秒 +4',snow:'风雪 · 敌速 −40%',
  breach:'裂隙 · 两路增援',bounty:'赏金狼 · 击杀 +55 源、40 能量',
}

const teams=['单守','双守','人机搭档'] as const
type Team=typeof teams[number]
export type Run={day:string;team:Team;score:number}
type Entry=Run & {mate:string}
export function readChallenge(q:Record<string,unknown>):Run|undefined {
  const {watchDay:day,watchTeam:team,watchScore:score}=q
  if (typeof day!=='string' || !/^20\d{2}-\d\d-\d\d$/.test(day) ||
      !Number.isFinite(Date.parse(day)) || new Date(day).toISOString().slice(0,10)!==day ||
      !teams.some(t=>t===team) || typeof score!=='string' || !/^(0|[1-9]\d{0,6})$/.test(score)) return
  return {day,team:team as Team,score:Number(score)}
}
export function challengeQuery(run:Run) {
  return {watchDay:run.day,watchTeam:run.team,watchScore:String(run.score)}
}
export function watchQuery(q:Record<string,unknown>) {
  const run=readChallenge(q)
  return run ? challengeQuery(run) : undefined
}
// 不含身份、房间或登录令牌。链接分数仅用于朋友间对比，不能写入本机成绩。
export function dailyResult(r:Result) {
  if (r.night!==4 || !r.day || !r.team || r.kills===undefined) return
  // 拦住一路的积分不低于故意放进四只援军再逐只击杀。
  const score=(r.win?10000:0)+(r.bosses??0)*1000+r.kills*10+(r.blocked??0)*40+r.hp
  return readChallenge({watchDay:r.day,watchTeam:r.team,watchScore:String(score)})
}
let target:Run|undefined
export function rememberTarget(run:Run) { target=run }
export function comparison(run:Run) {
  if (!target || target.team!==run.team || target.day!==run.day) return ''
  const d=run.score-target.score
  return d===0?'与好友打平':(d>0?'超过好友 ':'还差 ')+Math.abs(d)+' 分'
}

export const crests=[
  {title:'初灯',color:'#ffed79',need:'初始'},
  {title:'逐星',color:'#7ffaff',need:'单局 3 连杀'},
  {title:'猎王',color:'#ecacff',need:'累计击败 3 名首领'},
  {title:'逆晓',color:'#ff9e71',need:'濒危反胜'},
]
export interface Career {last:number; bosses:number; chain:number; comeback:boolean; board:Entry[]}
export function crest(c:Career) {
  return crests[c.comeback?3:c.bosses>=3?2:c.chain>=3?1:0]!
}
export function ledger(name:string,item?:Result):Career {
  const key='siege:pact:'+name
  const c:Career={last:0,bosses:0,chain:0,comeback:false,board:[]}
  try {
    const prev=JSON.parse(localStorage.getItem(key)??'null')
    if (prev && Array.isArray(prev.board) && [prev.last,prev.bosses,prev.chain].every(Number.isSafeInteger)) {
      c.last=prev.last; c.bosses=prev.bosses; c.chain=prev.chain; c.comeback=prev.comeback===true
      c.board=prev.board.slice(0,40).filter((r:Entry)=>r && typeof r.mate==='string' &&
        Number.isSafeInteger(r.score) && readChallenge(challengeQuery(r)))
    }
  } catch { /* 允许禁用存储或损坏的本地存档 */ }
  if (!item || item.kills===undefined || item.time<=c.last) return c
  c.last=item.time
  c.bosses+=item.bosses??0
  c.chain=Math.max(c.chain,item.chain??0)
  if (item.saved && item.win) c.comeback=true
  const run=dailyResult(item)
  if (run) {
    const mate=item.mate??''
    const old=c.board.find(r=>r.day===run.day && r.team===run.team && r.mate===mate)
    if (old) old.score=Math.max(old.score,run.score)
    else c.board.push({...run,mate})
    c.board.sort((a,b)=>b.day.localeCompare(a.day)||b.score-a.score)
    c.board.splice(40)
  }
  try { localStorage.setItem(key,JSON.stringify(c)) } catch { /* 不影响结算 */ }
  return c
}
