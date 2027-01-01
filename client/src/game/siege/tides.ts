import type { CoreDamage, SiegeConfig, SiegeState, TideKey } from '../../../../shared/siege'

// 本标签页内的单人偏好。真正能否选牌完全由服务端按锁定阵容决定。
export let soloTides = true
export function setSoloTides(on: boolean) { soloTides = on }

export const ranks:Partial<Record<TideKey,number>> = {
  roots:1, interest:1, fury:1, spark:2, wildfire:2, frostbite:2, wraith:3, chrono:3, volley:4, tempest:4,
}
export const tiers=['普通','稀有','史诗','传说','神话']
export const tideCards: Record<TideKey, { name: string; icon: string; detail: string }> = {
  roots: { name:'不息根脉',icon:'tree',detail:'每秒修复存活建筑 2% 的最大生命，至少 1 点' },
  interest: { name:'聚宝潮',icon:'source',detail:'每次收入结算额外获得当前生命源的 5%，上限 6' },
  fury: { name:'背水战歌',icon:'drum',detail:'晨晶血量越低，我方攻速越快，最多 +60 个百分点' },
  spark: { name:'引雷',icon:'bolt',detail:'英雄和星矢塔的攻击会跳向附近另一目标，造成一半伤害' },
  wildfire: { name:'燎原',icon:'flare',detail:'焰爆塔命中可点燃附近两只怪，持续约 2 秒，每 0.6 秒扣 6 血' },
  frostbite: { name:'碎冰',icon:'frost',detail:'被寒霜塔减速的敌人死亡时冰爆，造成 22 点范围伤害' },
  wraith: { name:'英灵归阵',icon:'hero',detail:'每击杀 3 只怪召来一名灵卫，驻守 7 秒，最多 3 名' },
  chrono: { name:'时砂',icon:'ice',detail:'每击杀 6 只怪，阵营法术剩余冷却减少 4 秒' },
  volley: { name:'星落如雨',icon:'bolt',detail:'星矢塔至多同时攻击三个目标，每箭约 75% 威力' },
  tempest: { name:'风暴之眼',icon:'altar',detail:'每击杀 4 只怪，最后一只在周围引爆 30 点范围伤害' },
  haste:  { name: '齐鸣', icon: 'drum', detail: '我方单位攻击或生产速度 +20 个百分点' },
  stride: { name: '顺流', icon: 'wolf', detail: '我方可移动单位移速 +20%' },
  shell:  { name: '礁甲', icon: 'wall', detail: '我方单位承伤 −20%，不含晨晶' },
  spell:  { name: '回响', icon: 'ice', detail: '此后施放阵营法术，冷却缩短 25%' },
  supply: { name: '满舱', icon: 'source', detail: '立即补给 40 生命源，储量上限也加 40' },
}

const partnerLines:Record<NonNullable<SiegeState['partner']>,string>={
  cover:'我来守晨晶，放心去吧。',
  west:'西边我来守。', east:'东边我来守。',
  altar:'我去圣坛，晨晶交给你。', ferry:'我去护灯，留意晨晶。'
}

// 只在开局还没迈出第一步时提醒一次。常驻提示让位于正在发生的事。
export function battleNote(s:SiegeState, attack:boolean, elapsed:number, acted:boolean) {
  if (s.phase!=='playing' || s.tides?.offers || s.tides?.surgeMs) return
  if (!attack && s.partner) return partnerLines[s.partner]
  if (!s.tides || acted || elapsed<4000 || elapsed>=8000 || s.ferry) return
  return attack?'先选一只怪，再点禁区外召唤。':'先选一座塔，放在晨晶旁。'
}

export function tidePrompt(s: SiegeState, attack: boolean) {
  if (!s.tides?.surgeMs) return ''
  return (attack ? '破晓冲锋 · 攻速 +30%' : '最后防线 · 晨晶减伤 40%') + ' · ' + Math.ceil(s.tides.surgeMs / 1000) + '秒'
}

export function stamp(ms: number) {
  const seconds = Math.floor(ms / 1000)
  return Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0')
}

// 伤害来源来自主机，不能按特效猜测：技能威力、减伤和最后一击的实扣可能不同。
export function sourceLabel(source:CoreDamage, config:SiegeConfig, skills:Record<string,string>) {
  if (source.kind==='ferry') return '渡灯'
  const name=config[source.kind]?.name ?? '怪物'
  return source.skill?name+' · '+(skills[source.kind]??'技能'):name
}

export function hitNote(hit:SiegeState['coreHit'],config:SiegeConfig,skills:Record<string,string>) {
  if (!hit) return
  const side={north:'北',east:'东',south:'南',west:'西','':''}[hit.side]
  const name=sourceLabel(hit,config,skills)
  const short=hit.skill?skills[hit.kind]??name:name
  const value=hit.amount?'−'+hit.amount:'抵挡'
  const detail=hit.prevented?' · 减免 '+hit.prevented:''
  return {side,short,value,blocked:!hit.amount,
    text:(side?side+'侧 · ':'')+name+' '+value+detail}
}

// 只复述服务端实测事件。建议是可尝试的战术，不推断某次操作必然导致输赢。
export function debrief(s: SiegeState, attack: boolean, recap?:{gates:number;spells:number;harvest:number}, map?:number) {
  const t = s.turns
  if (!s.concluded || !t) return
  const entries: string[] = []
  if (t.first < 0) entries.push('全程未破防')
  else {
    entries.push(stamp(t.first) + ' 首次破防')
    const peak=stamp(t.peakAt)+' 最重一击 −'+t.peak
    const critical=stamp(t.critical)+' 晨晶告急'
    if (t.critical<0) entries.push(peak)
    else if (t.critical<t.peakAt) entries.push(critical,peak)
    else entries.push(peak,critical)
  }
  const sources=t.sources?.filter(item=>item.amount>0).sort((a,b)=>b.amount-a.amount)
  const main=sources?.[0]
  const last=s.hp===0 && s.coreHit?.amount ? s.coreHit : undefined
  // 新服只按渡灯实际造成的伤害提示守方，完全挡下不算漏防。
  const lostFerry = !attack && sources ? sources.some(item=>item.kind==='ferry')
    : s.crossings?.includes(attack ? 'defend' : 'attack')
  let tip = attack
    ? t.first < 0 ? '试着从防线薄的一侧召唤破城甲虫，避开守卫。'
      : lostFerry ? '渡灯启航前留一张低费牌，在光圈附近召唤。'
      : '让撼地兽先接火，再让后排跟上，集中敲响战鼓。'
    : lostFerry ? '渡灯靠岸前仍处劣势时，在晨晶上施放守护。'
      : t.first >= 0 && t.first < 30000 ? '前半分钟先保主路，塔靠近晨晶布置，再去采集。'
      : '寒霜塔拖慢前排，用焰爆塔清理聚集的兽群。'
  if (recap && s.participated!==false) {
    if (attack && s.winner==='defend' && t.first<0 && !recap.spells && map) {
      tip='敌塔扎堆时，先用陨星压塔，再派破城甲虫。陨星不伤晨晶。'
    } else if (attack && s.winner==='defend' && !recap.gates && map) {
      tip=map===2?'东炉或西炉八折出重兵，等它们接近敌塔，再从中路放风狼。'
        :'选牌后点北桥或南桥，从八折水门绕到防线另一侧。'
    } else if (attack && s.winner==='defend' && !recap.spells && !lostFerry) {
      tip='等前排和后排聚齐，把战鼓放在它们即将经过的位置。'
    } else if (attack && s.winner==='defend' && map===2 && t.first<0 && !lostFerry) {
      tip='试试中路交替派风狼和破城甲虫。风狼追守卫，甲虫直扑建筑。'
    } else if (!attack && s.winner==='attack' && !recap.harvest && !lostFerry) {
      tip='先在晨晶附近放一座塔，趁第一波还没到，靠近采集点补充生命源。'
    }
  }
  if (s.participated!==false && !attack && s.winner==='attack' && main) {
    // 终结战斗的渡灯或范围技能有明确的应对窗口，否则优先解释累计损失最大的来源。
    const threat=last && (last.skill || last.kind==='ferry') ? last : main
    if (threat.kind==='ferry') tip='渡灯快靠岸时，若橙方领先，把守护放在晨晶上，不是灯船上。'
    else if (threat.skill) tip=(threat.kind==='witch'?'雾巫':'烬翼龙')+'靠近晨晶时，把守护放在晨晶上，减轻范围技能伤害。'
    else if (threat.kind==='ram' || threat.kind==='brute') tip='攻城怪会绕过守卫。把墙放在迎敌一侧，后面接寒霜塔。'
    else if (threat.kind==='moth' || threat.kind==='drake') tip='飞行怪能越过水面和熔岩。把星矢塔放在晨晶旁，别只守桥口。'
    else if (threat.kind==='wolf') tip='风狼冲得快。先在晨晶边补一座寒霜塔，再离开采集。'
  }
  if (s.participated!==false && attack && s.winner==='defend' && t.loss>0 && (t.restored??0)>=s.hp) {
    tip='晨晶脱战后会回血。趁前排还在进攻，从防线薄弱的一侧补兵。'
  }
  return { entries, tip, duration: stamp(t.elapsed), loss: t.loss, sources, main, last }
}
