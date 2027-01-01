// Node 22+。用两份临时账号验证旧存档升级、三个英雄换装与战斗结算。
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { heroServer } from './hero-fixture.mjs'

const config = JSON.parse(readFileSync('shared/game-config.json', 'utf8'))
const catalog = JSON.parse(readFileSync('shared/gear.json', 'utf8'))
const dir = mkdtempSync(join(tmpdir(), 'ws-loadouts-'))
const data = join(dir, 'accounts.json')
const legacy = {
  username: 'legacy', salt: 'test', hash: 'test', tokens: ['legacy'], gold: 0, diamonds: 10,
  skills: ['dash', 'star', 'heal'], items: { potion: 2, bomb: 1 },
  loadout: { skills: ['star'], item: 'potion' }, relics: ['shell'], equippedRelic: 'shell',
}
const builds = [
  { role: 'ember', tier: 0, skills: ['dash', 'star'], item: 'bomb', relic: 'shell', hp: 6, damage: 1, haste: 4, skillHaste: 0 },
  { role: 'tide', tier: 1, skills: ['heal'], item: 'potion', relic: '', hp: 5, damage: 2, haste: 10, skillHaste: 4 },
  { role: 'kestrel', tier: 2, skills: ['star', 'dash'], relic: '', hp: 0, damage: 1, haste: 0, skillHaste: 22 },
]
let server
async function auth(token = 'legacy') {
  const player = await server.connect(token)
  player.send('auth', { token })
  assert.ok((await player.take('authResult')).ok)
  return { ...player, account: (await player.take('account')).account }
}

async function checkBattle(mode, { role, skills, item, relic, hp, damage, haste, skillHaste }) {
  const { send, take } = await auth()
  let party
  if (mode === 'boss') {
    send('createRoom', { role, bossLevel: 2 })
    party = (await take('room')).room.id
    send('startRoom')
    await take('roomStarted')
  }
  send('join', { mode, role, party, token: 'legacy' })
  const { selfId, campaign, players, loadout } = await take('welcome')
  const me = players.find(p => p.id === selfId)
  const base = config.roles[config.roles[role].base ?? role]
  assert.equal(me.role, role)
  assert.equal(me.hp, me.maxHp)
  assert.deepEqual(loadout.skills.map(s => s.id), skills)
  assert.equal(loadout.item?.id, item)
  if (mode === 'team') {
    assert.equal(me.maxHp, base.maxHp)
    return
  }
  const run = campaign.runs[0]
  assert.equal(run.relic, relic)
  assert.equal(me.maxHp, base.maxHp + (base.campaignHp ?? 0) + hp)
  assert.equal(me.attackMs, Math.floor(base.cooldown * (100 - (base.campaignHaste ?? 0) - haste) / 100))
  assert.equal(run.damage, base.damage + damage)
  assert.equal(run.skillHaste, skillHaste)
  send('skill', { slot: 0, dirX: 1, dirY: 0 })
  const cast = await take('skillUsed')
  assert.equal(cast.skill, skills[0])
  assert.equal(cast.cooldown, Math.floor(config.skills[cast.skill].cooldown * (100 - skillHaste) / 100))
}

try {
  writeFileSync(data, JSON.stringify({ version: 1, accounts: [legacy, { ...legacy, username: 'other', tokens: ['other'] }] }))
  server = await heroServer(data)
  const old = await auth()
  assert.deepEqual(old.account.loadout, legacy.loadout)
  assert.deepEqual(old.account.gear.map(g => g.id).sort(), catalog.filter(g => !g.tier).map(g => g.id).sort())
  const inherited = await old.shop('equipGear', { role: 'ember', slot: 'helmet', uid: old.account.gear.find(g => g.id === 'scoutHelm').uid })
  assert.deepEqual(inherited.builds.ember.skills, legacy.loadout.skills)
  assert.equal(inherited.builds.ember.relic, legacy.equippedRelic)
  await old.shop('equipGear', { role: 'ember', slot: 'helmet', uid: 0 })
  await server.stop()

  // 添入首领战利品，两个带词条的实例分别增加生命、技能急速和普攻伤害。
  const saved = JSON.parse(readFileSync(data, 'utf8'))
  assert.equal(saved.version, 2)
  const bag = saved.accounts.find(a => a.username === 'legacy').gear
  const rolls = { tideHelm: [{ stat: 'hp', value: 1 }, { stat: 'skillHaste', value: 4 }], duskStaff: [{ stat: 'damage', value: 1 }] }
  for (const { id, tier } of catalog) if (tier) bag.push({ id, uid: 100 + bag.length, affixes: rolls[id] ?? [] })
  writeFileSync(data, JSON.stringify(saved))
  server = await heroServer(data)
  const { account, shop } = await auth()
  assert.equal(account.gear.length, catalog.length)
  const uid = id => account.gear.find(g => g.id === id).uid
  const equip = (role, slot, uid, ok = true) => shop('equipGear', { role, slot, uid }, ok)
  for (const role of ['invalid', 'smith']) await equip(role, 'helmet', uid('scoutHelm'), false)
  await equip('ember', 'pants', uid('scoutHelm'), false)
  await equip('ember', 'helmet', 999999, false)
  await shop('setLoadout', { role: 'tide', skills: ['beam'] }, false)
  await shop('salvageGear', { uid: uid('scoutHelm') }, false)
  await (await auth('other')).shop('equipGear', { role: 'ember', slot: 'helmet', uid: uid('tideHelm') }, false)

  const expected = {}
  for (const { role, tier, skills, item, relic } of builds) {
    const slots = {}
    for (const spec of catalog.filter(g => g.tier === tier)) {
      slots[spec.slot] = uid(spec.id)
      await equip(role, spec.slot, slots[spec.slot])
    }
    assert.equal(Object.keys(slots).length, 5)
    await shop('setLoadout', { role, skills, item })
    const state = await shop('equipRelic', { role, id: relic })
    expected[role] = { skills, ...(item && { item }), relic, slots }
    assert.deepEqual(state.builds, expected)
  }
  await equip('ember', 'helmet', uid('tideHelm'), false)
  await shop('salvageGear', { uid: uid('tideHelm') }, false)
  await equip('tide', 'helmet', uid('dawnHelm'))
  await equip('tide', 'helmet', uid('tideHelm'))
  const after = await shop('salvageGear', { uid: uid('dawnHelm') })
  assert.equal(after.diamonds, account.diamonds + 2)
  assert.equal(after.gear.length, catalog.length - 1)
  await shop('salvageGear', { uid: uid('dawnHelm') }, false)
  await server.stop()

  server = await heroServer(data)
  const reloaded = (await auth()).account
  assert.deepEqual(reloaded, after)
  assert.deepEqual(reloaded.builds, expected)
  await Promise.all(builds.map(build => checkBattle('campaign', build)))
  await checkBattle('boss', builds[1])
  await checkBattle('team', builds[0])
  await checkBattle('campaign', { role: 'shooter', ...legacy.loadout, relic: 'shell', hp: 3, damage: 0, haste: 0, skillHaste: 0 })
  console.log('旧存档升级、三位英雄五槽换装、非法操作、分解、重启保存和闯关/BOSS/团队属性通过')
} finally {
  await server?.stop()
  rmSync(dir, { recursive: true, force: true })
}
