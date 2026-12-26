import assert from 'node:assert/strict'
import test from 'node:test'
import { available, readyCount, rewardText } from '../src/game/journey.ts'

const goal = { progress: 6, target: 6, claimed: false }
test('不向旧服务端展示可领取数量', () => assert.equal(readyCount(), 0))
test('领取状态以服务端进度和标记共同决定', () => {
  assert.equal(available({ ...goal, progress: 5 }), false)
  assert.equal(available({ ...goal, claimed: true }), false)
  assert.equal(available({ ...goal, target: 0 }), false)
  assert.equal(readyCount({ goals: [goal, { ...goal, progress: 10 }, { ...goal, claimed: true }] }), 2)
})
test('批量领取提示不展示零值', () => {
  assert.equal(rewardText({ gold: 45, diamonds: 0 }), '45 金币')
  assert.equal(rewardText({ gold: 0, diamonds: 2 }), '2 钻石')
  assert.equal(rewardText({ gold: 75, diamonds: 3 }), '75 金币 · 3 钻石')
})
