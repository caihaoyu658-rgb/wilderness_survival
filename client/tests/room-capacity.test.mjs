import test from 'node:test'
import assert from 'node:assert/strict'
import { joinable } from '../src/services/party.ts'

const room = { status: 'playing', members: ['甲'], maxPlayers: 3, arena: false }

test('未开局的各模式有空位即可加入，兼容没有 reserved 的旧房间', () => {
  for (const mode of [{}, { siege: true }, { arena: true }]) {
    const waiting = { ...room, ...mode, status: 'waiting' }
    assert.ok(joinable(waiting))
    assert.ok(joinable({ ...waiting, reserved: [] }, '乙'))
    assert.ok(!joinable({ ...waiting, members: ['甲', '乙', '丙'] }, '丁'))
  }
})

test('闯关剩余席位全被预留时，仅对应玩家能重回自己的席位', () => {
  const held = { ...room, reserved: ['乙', '丙'] }
  assert.ok(joinable(held, '乙'))
  assert.ok(joinable(held, '丙'))
  assert.ok(!joinable(held, '丁'))
  assert.ok(!joinable(held))
  assert.deepEqual(held.reserved, ['乙', '丙'])
})

test('闯关有人断线仍可用空余席位，满员则不能再加入', () => {
  const held = { ...room, reserved: ['乙'] }
  assert.ok(joinable(held, '丙'))
  assert.ok(!joinable({ ...held, members: ['甲', '丙'] }, '丁'))
  assert.ok(!joinable({ ...room, members: ['甲', '乙', '丙'] }, '丁'))
})

test('有预留席位也不能加入已结束的闯关或已经开局的对战', () => {
  for (const state of [{ status: 'complete' }, { siege: true }, { arena: true }]) {
    const closed = { ...room, ...state, reserved: ['乙'] }
    assert.ok(!joinable(closed, '乙'))
    assert.ok(!joinable(closed, '丙'))
  }
})
