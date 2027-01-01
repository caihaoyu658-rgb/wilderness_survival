// Node.js 22+。只发游戏延迟探测消息，不登录或创建账号。
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { setTimeout as sleep } from 'node:timers/promises'

const endpoint = process.argv[2] ?? 'ws://127.0.0.1:3000/ws'
const count = Number(process.argv[3] ?? 10)
assert(Number.isInteger(count) && count > 0 && count <= 100, '采样次数应在 1 到 100 之间')
const ws = new WebSocket(endpoint)
const samples = []

async function measure(seq) {
  const signal = AbortSignal.timeout(2500)
  const start = performance.now()
  ws.send(JSON.stringify({ type: 'latencyProbe', seq }))
  while (true) {
    const [event] = await once(ws, 'message', { signal })
    const rtt = performance.now() - start
    const reply = JSON.parse(event.data)
    if (reply.type !== 'latencyReply' || reply.seq !== seq) continue
    const { serverMs, queueMs, processingMs, tickMaxMs } = reply
    for (const t of [serverMs, queueMs, processingMs, tickMaxMs]) {
      assert(Number.isFinite(t) && t >= 0, '服务端返回的耗时无效')
    }
    assert(Math.abs(queueMs + processingMs - serverMs) < 0.002, '服务端耗时分项不一致')
    return { rtt, serverMs, queueMs, processingMs, tickMaxMs, other: Math.max(0, rtt - serverMs) }
  }
}

try {
  await once(ws, 'open', { signal: AbortSignal.timeout(8000) })
  for (let seq = 1; seq <= count; seq++) {
    if (seq > 1) await sleep(1000)
    assert.equal(ws.readyState, WebSocket.OPEN, '连接已关闭')
    try {
      const m = await measure(seq)
      samples.push(m)
      console.log(`#${seq} 往返 ${m.rtt.toFixed(1)} ms，服务端 ${m.serverMs} ms，网络与客户端估算 ${m.other.toFixed(1)} ms`)
    } catch (error) {
      if (error.name !== 'AbortError') throw error
      console.warn(`#${seq} 探测超时`)
    }
  }
  assert(samples.length, '没有收到有效回包，请确认地址及服务端版本')
  console.log(`成功 ${samples.length} 次，超时 ${count - samples.length} 次。耗时单位为毫秒。`)
  const rows = {}
  for (const [key, label] of Object.entries({
    rtt: '往返', serverMs: '服务端', queueMs: '排队', processingMs: '处理',
    other: '网络与客户端估算', tickMaxMs: '近 3 秒最慢逻辑帧',
  })) {
    const values = samples.map(m => m[key]).sort((a, b) => a - b)
    const n = values.length
    const median = (values[(n - 1) >> 1] + values[n >> 1]) / 2
    rows[label] = { 中位数: median.toFixed(3), 最高: values.at(-1).toFixed(3) }
  }
  console.table(rows)
} finally {
  ws.close()
}
