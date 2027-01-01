import type { ClientMessage, Role, RoomInfo, WaitingRoom } from '../../../shared/protocol'

type RoomKind = 'campaign' | 'siege' | 'arena' | 'boss'
export function roomKind(room: Pick<RoomInfo, 'arena' | 'siege' | 'boss'>): RoomKind {
  return room.siege ? 'siege' : room.arena ? 'arena' : room.boss ? 'boss' : 'campaign'
}

// 邀请只定位公开房间；不带登录凭据、账号名、任意跳转地址或原页面的其它参数。
export function inviteQuery(query: Record<string, unknown>) {
  const { invite, kind } = query
  if (typeof invite !== 'string' || !/^[1-9]\d{0,15}$/.test(invite)) return undefined
  if (kind !== 'campaign' && kind !== 'siege' && kind !== 'arena' && kind !== 'boss') return undefined
  return { invite, kind: kind as RoomKind }
}

export function inviteLink(origin: string, room: WaitingRoom) {
  const url = new URL('/lobby', origin)
  url.searchParams.set('invite', room.id)
  url.searchParams.set('kind', roomKind(room))
  return url.href
}

export function localOnly(hostname: string) {
  return ['localhost','[::1]','0.0.0.0'].includes(hostname) || hostname.startsWith('127.')
}

export function joinable(room: RoomInfo, self?:string) {
  const held=room.reserved?.filter(name=>name!==self).length ?? 0
  return room.members.length + held < room.maxPlayers &&
    (room.status === 'waiting' || (room.status === 'playing' && roomKind(room) === 'campaign'))
}

// 仅记当前标签页最后一次真实开局的阵容。链接不能触发自动建房或自动开局。
export function lineup(room: WaitingRoom) {
  const players = room.members.filter(m => !m.bot)
  const host = players.find(m => m.id === room.hostId)
  const self = players.find(m => m.id === room.selfId)
  const size = room.maxPlayers
  if (!host || !self || !(room.arena || room.siege)) return
  if (size !== 2 && size !== 3 && size !== 4) return
  if (size === 4 && (!room.arena || players.length !== 4)) return
  const match = room.arena ? { kind: 'arena', size } as const
    : size !== 4 ? { kind: 'siege', size } as const : undefined
  if (!match) return
  return {
    ...match, party: room.id, host: host.name, self: self.name,
    ...(room.siegeNight ? { night:room.siegeNight } : {}),
    map: (room.siege && room.startLevel >= 1 && room.startLevel <= 5 ?
      room.startLevel : room.startLevel===2 ? 2 : 1) as 1|2|3|4|5,
    humans: players.map(m => m.name), bots: room.members.length - players.length,
    attacker: room.attacker, botAttack: room.members.some(m => m.bot && m.name === room.attacker),
  }
}
export type Lineup = NonNullable<ReturnType<typeof lineup>>
export type Replay = { team: Lineup; swap: boolean }
let last: Lineup | undefined
let pending: Replay | undefined

// 仅供两人好友间的本地比分；不是排位，不写入账号，也不能领取奖励。
let series = { mine:0, theirs:0, counted:'' }
function duel(t?: Lineup) {
  return t?.kind === 'siege' && t.size === 2 && t.bots === 0 && t.humans.length === 2
}
export function scoreDuel(party: string | undefined, winner?: 'attack' | 'defend' | '') {
  const t = previousTeam(party)
  if (!t || !duel(t) || !winner || !t.attacker || !t.humans.includes(t.attacker)) return
  if (series.counted !== t.party) {
    if ((t.attacker === t.self) === (winner === 'attack')) ++series.mine
    else ++series.theirs
    series.counted = t.party
  }
  return { ...series, complete: Math.max(series.mine,series.theirs) >= 2 }
}

export function rememberRoom(room: WaitingRoom | null) {
  const next = room ? lineup(room) : undefined
  // 只串联同一对手、同地图、同房主的换边再战房，防止普通新局继承比分。
  const continued = room && last && next && duel(last) && duel(next) && series.counted === last.party &&
    room.name === replayName(last) && last.party !== next.party && next.host === last.host && next.self === last.self &&
    next.map === last.map && last.humans.every(n => next.humans.includes(n)) && last.attacker !== next.attacker
  if (!continued || Math.max(series.mine,series.theirs) >= 2) series = { mine:0, theirs:0, counted:'' }
  last = next
  pending = undefined
}
export function previousTeam(party?: string) {
  return last?.party === party ? last : undefined
}
export function queueReplay(team: Lineup, swap: boolean) {
  pending = { team, swap }
}
export function takeReplay(username: string) {
  const request = pending
  pending = undefined
  return request?.team.self === username ? request : undefined
}

// 真人局为新公开房间，原房主创建，其他人点“跟队再战”后只找该房主新开的这间。
function replayName(team: Lineup) { return '再战·' + team.party.slice(-13) }

export function locateReplay(team: Lineup, rooms: RoomInfo[]) {
  return rooms.find(r => r.host === team.host && r.name === replayName(team) &&
    r.status === 'waiting' && Number(r.id) > Number(team.party) &&
    roomKind(r) === team.kind && r.maxPlayers === team.size &&
    (team.kind !== 'siege' || r.level === team.map))
}

export function replayAttacker({ team, swap }: Replay) {
  if (!swap) return team.botAttack ? undefined : team.attacker
  // 双守局房主换到对面；原房主进攻时，优先让原队列第一位真人守方来攻。
  return team.attacker === team.host ? team.humans.find(name => name !== team.host) : team.host
}

export function replayRoom(request: Replay, role: Role): Extract<ClientMessage, {type:'createRoom'}> {
  const { team } = request
  const base = { type: 'createRoom' as const, role, roomName: replayName(team) }
  if (team.kind === 'arena') return { ...base, arenaSize: team.size }
  const name = replayAttacker(request)
  return {
    ...base, siegeSize: team.size, siegeMap: team.map, attacker: name === team.host,
    ...(team.night ? { siegeNight:team.night } : {}),
    ...(team.bots ? { botAttacker: !name, botDefenders: team.bots - Number(!name) } : {}),
  }
}
