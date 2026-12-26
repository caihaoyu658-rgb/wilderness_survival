import type { SiegeFerry, SiegeInit, SiegeSide, SiegeState } from '../../../../shared/siege'

export const covenant = '两岸约好，每七夜送还晨晶。第七夜，雾里还有三条船没回来。守灯人割断了渡索。'
export const faction = (attack: boolean) => attack ? '逐火人' : '守灯人'

export const letters = [
  { id: 'bell', map: 1, attack: false, title: '第三声船笛',
    oath: '再等一声船笛。我答应过，要把三条船都领回家。',
    text: '前两条船已经靠岸。最后那条还在雾里打转。我把送晶的缆绳割了，拿它敲响雾钟。对岸的人一定听见了。' },
  { id: 'wick', map: 1, attack: true, title: '空灯芯',
    oath: '弟弟把灯芯剪了七回。今晚，我不能再空手回去。',
    text: '我们等的不是船笛，是矿井里的换班铃。没了晨晶，升降笼停在半空。母亲把弟弟的灯挂在窗前，好叫我认得岸。' },
  { id: 'cage', map: 2, attack: false, title: '第七号矿笼',
    oath: '把光留在炉口。笼里还有人，绞盘不能停。',
    text: '矿笼升到一半，我看清了救援队带来的绳结。是岛上的双燕结。原来最后那条船没有迷路，它载着绞索，绕去了下游。' },
  { id: 'knot', map: 2, attack: true, title: '拆开的绳结',
    oath: '只差一束火，旧炉就能重燃。把晶壳敲开！',
    text: '炉边捡到一截焦黑的渡索。拆开双燕结，里面藏着半张图。背面只有一句话：别再运整颗晶了，试着把灯接成一排。' },
] as const

export const postscript = '第八夜，孩子们把空灯沿渡索一盏盏挂好。第一束光越过河心时，两岸的影子第一次朝着同一个方向。'

export function ending(map: 1 | 2, winner: SiegeSide) {
  if (!winner) return ''
  if (map === 1) return winner === 'attack'
    ? '晶壳裂开，火星随潮水抵达对岸。雾里传来一声迟到的船笛。'
    : '第三条船终于靠岸。守灯人望向海峡那头，那里还没有天亮。'
  return winner === 'attack'
    ? '逐火人把碎晶丢进冷炉。沉寂七夜的烟囱，吐出了第一个白圈。'
    : '晨晶撑住了最后一趟绞盘。矿笼门打开，两岸的人一起走了出来。'
}

export function letterFor(map: SiegeInit['map'], attack: boolean) {
  return letters.find(l => l.map === map && l.attack === attack)!
}

// 每封信独立保存，双标签同时结束也不覆盖。只做本机回忆，不影响账号或结算。
const key = (id: string) => 'ws_dawn_letter_v1_' + id
export function archive() {
  try { return letters.filter(l => localStorage.getItem(key(l.id)) === '1') }
  catch { return [] }
}

export function unlockLetter(map: SiegeInit['map'], attack: boolean, state: Pick<SiegeState, 'concluded'|'winner'|'participated'>) {
  if (!state.concluded || !state.winner || state.participated === false) return
  const letter = letterFor(map, attack)
  try {
    if (localStorage.getItem(key(letter.id)) === '1') return
    localStorage.setItem(key(letter.id), '1')
    return letter
  } catch { return }
}

const tenths = (ms: number) => (Math.ceil(ms / 100) / 10).toFixed(1) + 's'
type Ward = 'covered' | 'ready'
type Dispatch = { title: string; text: string; highlightWard?: boolean; focusCore?: boolean }

// 独占一毫秒最多推进一毫秒，两方同在并不会追平。只提示仍可能完成的目标。
function crossingHint(f: SiegeFerry, attack: boolean, ward?: Ward) {
  const mine = attack ? f.charge : -f.charge
  const need = f.threshold - mine
  if (mine - f.ms >= f.threshold) return '已稳得灯，可转场'
  if (mine + f.ms <= -f.threshold) {
    if (attack) return '灯已难追，转攻晨晶'
    return ward === 'covered' ? '守护已罩住晨晶' : ward === 'ready' ? '对晨晶施放守护' : '回防晨晶'
  }
  if (need > f.ms) {
    if (mine <= -f.threshold) {
      if (!attack && ward === 'ready') return '争平或守护晨晶'
      if (!attack && ward === 'covered') return '已护晶，可争平'
      return f.contested ? '清敌争平' : '独占争平'
    }
    return mine - f.ms > -f.threshold ? '本航将平，可转场' : '守住平局'
  }
  if (need <= 0) return '守住灯圈'
  if (f.contested) return '争夺中，先清敌'
  return '独占还需 ' + tenths(need)
}

export function ferryMessage(f: SiegeFerry, attack: boolean, ward?: Ward): Dispatch {
  const side = f.x < 800 ? '西' : '东'
  const title = side + '岸渡灯'
  if (f.phase === 'result') {
    const text = f.leader === 'attack' ? '逐火人得灯 · ' + (f.amount ? '晨晶 −' + f.amount : '晨晶未受损')
      : f.leader === 'defend' ? '守灯人得灯 · ' + (f.amount ? '生命源 +' + f.amount : '生命源已满') : '灯火散去 · 双方未得灯'
    return { title, text }
  }
  const move = attack ? '召怪跟灯' : '英雄跟灯'
  const seconds = f.phase === 'crossing' && f.ms <= 3000 ? tenths(f.ms) : Math.ceil(f.ms / 1000) + 's'
  if (f.phase === 'warning') return { title: title + ' · ' + seconds + ' 后启航', text: move + (attack ? '，夺灯伤晶' : '，夺灯得生命源') }
  const lead = f.leader === 'attack' ? '攻方领先' : f.leader === 'defend' ? '守方领先' : '尚未分胜负'
  // 漏掉最后一个独占机会之前，给守方留出选法术和点晶的时间。仍能争平时不切走航线定位。
  const margin = f.ms - (f.charge - f.threshold)
  const cover = !attack && f.leader === 'attack' && margin <= 1500 ? ward : undefined
  return {
    title: title + ' · ' + seconds, text: lead + ' · ' + crossingHint(f, attack, cover),
    highlightWard: cover === 'ready', focusCore: !attack && f.leader === 'attack' && margin <= 0,
  }
}
