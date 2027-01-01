// Node 22.14+: node --experimental-strip-types --test client/tests/battle-feedback.test.mjs
// 不需要浏览器、服务端或第三方依赖。
import test from 'node:test'
import assert from 'node:assert/strict'
import { createFrameGate, frameCaps, renderSize } from '../src/game/quality.ts'
import {
  accolade, effectiveDamage, newBattleLog, newSiegeLog, passRelay, recordHit, recordKill, recordSiege,
} from '../src/game/battleLog.ts'

test('接力只认不同队友，连杀不续时，过期和跨波后重新起算，不改个人击杀', () => {
  const log = newBattleLog()
  passRelay(log, 'a', 0)
  passRelay(log, 'a', 2100)
  passRelay(log, '', 2800)
  assert.equal(log.relay, 1)
  assert.equal(log.bestRelay, 0)
  assert.equal(log.relayUntil, 5000)
  passRelay(log, 'b', 4999)
  passRelay(log, 'c', 5001)
  passRelay(log, 'a', 7100)
  assert.equal(log.bestRelay, 4)
  assert.equal(log.kills, 0)
  passRelay(log, 'b', 12100)
  assert.equal(log.relay, 1)
  log.relayUntil = 0
  passRelay(log, 'a', 12101)
  assert.equal(log.relay, 1)
  assert.equal(log.bestRelay, 4)
})

test('三档渲染尺寸和水晶攻防的逻辑宽高比', () => {
  for (const [key, width, height] of [
    ['smooth', 1440, 810], ['hd', 1920, 1080], ['ultra', 2400, 1350],
  ]) {
    assert.deepEqual(renderSize(1920, 1080, key), { width, height })
    const siege = renderSize(1600, 1000, key)
    assert.equal(siege.width / siege.height, 1.6)
    assert.equal(siege.width / 1600, width / 1920)
  }
})

test('持续低帧时临时降低渲染分辨率，攻防宽高比与原有画质档位保持不变', () => {
  for (const key of ['smooth', 'hd', 'ultra']) {
    const original = renderSize(1920, 1080, key)
    assert.deepEqual(renderSize(1920, 1080, key, true), { width: 1248, height: 702 })
    assert.deepEqual(renderSize(1600, 1000, key, true), { width: 1040, height: 650 })
    assert.deepEqual(renderSize(1920, 1080, key), original)
  }
})

test('极大窗口限制开销，隐藏窗口不产生 NaN 尺寸', () => {
  for (const [w, h] of [[3840, 2160], [11520, 2160], [1440, 8192], [0, 0]]) {
    const {width, height} = renderSize(w, h, 'ultra')
    assert.ok(width >= 1 && height >= 1 && Math.max(width, height) <= 4096 && width * height <= 4500000)
  }
})

test('模拟刷新回调：在不同刷新率上保留时间余量', () => {
  for (const hz of [60, 90, 120, 144, 165, 240]) {
    for (const cap of frameCaps) {
      const due = createFrameGate()
      let count = 0
      for (let i = 0; i < 10 * hz; i++) {
        if (due(Math.round(i * 10000 / hz) / 10, cap)) count++
      }
      const want = 10 * Math.min(cap || hz, hz)
      assert.ok(Math.abs(count - want) <= 1, hz + ' Hz, cap ' + cap + ': ' + count + ' vs ' + want)
    }
  }
})

test('切换帧率立刻响应，恢复前台后不追补一串帧', () => {
  const due = createFrameGate()
  assert.ok(due(0, 30))
  assert.ok(!due(8, 30))
  assert.ok(due(16, 120))
  assert.ok(due(17, 0))
  assert.ok(due(18, 60))
  assert.ok(due(30000, 60))
  assert.ok(!due(30001, 60))
})

test('有效伤害不计过量、回血或重复通知，区分输出与承伤', () => {
  const log = newBattleLog()
  recordHit(log, effectiveDamage(20, 3, 0))
  recordHit(log, effectiveDamage(20, 0, 0))
  recordHit(log, effectiveDamage(4, 3, 6))
  recordHit(log, effectiveDamage(5, 8, 3), '陨石')
  assert.equal(log.dealt, 3)
  assert.equal(log.taken, 5)
})

test('受击回顾只保留最近五秒内最后三次', () => {
  const log = newBattleLog()
  for (const time of [0, 100, 200, 300]) recordHit(log, 1, '毒雾', time)
  assert.deepEqual(log.recent.map(h => h.at), [100, 200, 300])
  recordHit(log, 2, '陨石', 5300)
  assert.deepEqual(log.recent.map(h => h.at), [300, 5300])
  assert.equal(log.taken, 6)
})

test('个人连杀按四秒续计，倒地后仍可统计击败但不续连杀', () => {
  const log = newBattleLog()
  for (const at of [0, 3999, 7998]) recordKill(log, true, at)
  assert.equal(log.best, 3)
  recordKill(log, true, 11998)
  recordKill(log, false, 12000)
  assert.equal(log.streak, 1)
  assert.equal(log.kills, 5)
  assert.equal(log.best, 3)
  log.rescues = 2
  assert.equal(accolade(log), '救援先锋')
  assert.equal(accolade(newBattleLog()), '')
})

test('水晶攻防战报按阵营分开，不把全队采集当作个人采集', () => {
  const events = [
    { kind:'capture', id:'attack' }, { kind:'order', id:'defend' },
    { kind:'skill', id:'monster' }, { kind:'gate', id:'monster' }, { kind:'harvest', id:'player', amount:12 },
    { kind:'income', id:'attack', amount:24 },
  ]
  const attack = newSiegeLog(), defend = newSiegeLog()
  recordSiege(attack, 'attack', events)
  recordSiege(defend, 'defend', events)
  assert.deepEqual(attack, { captures:1, spells:0, skills:1, harvest:0, gates:1 })
  assert.deepEqual(defend, { captures:0, spells:1, skills:0, harvest:12, gates:0 })
})
