import test from 'node:test'
import assert from 'node:assert/strict'
import { SceneInbox } from '../src/net/SceneInbox.ts'

test('换关中断队列回放，剩余增量只交给下一场景一次', () => {
  const inbox = new SceneInbox()
  const seen = []
  for (const packet of ['levelStart', 'playerJoined', 'rescue']) inbox.push(packet, 50)
  inbox.setHandler(m => {
    seen.push('old:' + m)
    inbox.setHandler(null)
  })
  inbox.push('positions', 20)
  inbox.setHandler(m => seen.push('new:' + m))
  inbox.push('itemStock', 22)
  assert.deepEqual(seen, ['old:levelStart', 'new:playerJoined', 'new:rescue', 'new:positions', 'new:itemStock'])
})

test('场景未就绪时同时限制消息数与字符总量，超限不能继续回放残缺状态', () => {
  for (const [size, count] of [[1, 2048], [1024 * 1024, 2]]) {
    const inbox = new SceneInbox()
    for (let i = 0; i < count; i++) assert.equal(inbox.push(i, size), true)
    assert.equal(inbox.push('overflow', 1), false)
    inbox.setHandler(() => assert.fail('已失效消息不能送入新场景'))
    assert.equal(inbox.push('after', 1), false)
  }
})

test('一次回放后释放额度；销毁场景时剩余消息不再送达', () => {
  const inbox = new SceneInbox()
  const seen = []
  inbox.push('a', 2 ** 21)
  inbox.setHandler(m => seen.push(m))
  inbox.setHandler(null)
  assert.equal(inbox.push('b', 100), true)
  inbox.push('c', 10)
  inbox.setHandler(m => { seen.push(m); inbox.close() })
  assert.deepEqual(seen, ['a', 'b'])
})
