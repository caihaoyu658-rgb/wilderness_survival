import test from 'node:test'
import assert from 'node:assert/strict'
import { createVirtualInput, releaseStick, updateAimStick } from '../src/game/input.ts'

test('选卡、营地或失焦取消双指输入：停止走位和连射，不留下待发动作', () => {
  for (const action of ['flick', 'hold', 'auto', 'tap']) {
    const input = createVirtualInput()
    input.moveX = .6
    input.moveY = -.8
    updateAimStick(input, 1, 0, action === 'flick', 100)
    if (action === 'auto') input.autoAt = 0
    if (action === 'tap') releaseStick(input, 'aim', 'tap')
    releaseStick(input, 'move', 'cancel')
    releaseStick(input, 'aim', 'cancel')
    assert.deepEqual(input, { ...createVirtualInput(), shot: 'cancel' })
  }
})

test('单指丢失捕获不干扰另一指；同帧重新按下可覆盖取消', () => {
  const input = createVirtualInput()
  input.moveX = 1
  updateAimStick(input, -1, 0, true)
  releaseStick(input, 'aim', 'cancel')
  assert.equal(input.moveX, 1)
  updateAimStick(input, .6, .8, true)
  releaseStick(input, 'move', 'cancel')
  assert.equal(input.aiming, true)
  releaseStick(input, 'aim', 'release')
  assert.equal(input.shot, 'flick')
  assert.deepEqual([input.aimX, input.aimY], [.6, .8])
})

test('中心轻点只请求一次；已经开始连射后松手不补发', () => {
  const input = createVirtualInput()
  updateAimStick(input, 0, 0, false, 100)
  updateAimStick(input, 0, .1, false, 120)
  assert.equal(input.autoAt, 230)
  releaseStick(input, 'aim', 'tap')
  assert.equal(input.shot, 'tap')
  input.shot = undefined
  updateAimStick(input, 0, 0, false, 500)
  input.autoAt = 0
  releaseStick(input, 'aim', 'tap')
  assert.equal(input.shot, undefined)
  assert.equal(input.autoAt, Infinity)
})
