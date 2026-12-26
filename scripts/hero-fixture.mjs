// 只在临时存档上运行英雄、配装与首领战测试，独立端口，关闭编辑器。
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { setTimeout as delay } from 'node:timers/promises'

export async function heroServer(data, config = 'shared/game-config.json') {
  const exe = process.env.FIXTURE_TEST_EXE ?? ('server/build/wilderness-fixtures' + (process.platform === 'win32' ? '.exe' : ''))
  const port = String(35000 + Math.floor(Math.random() * 10000))
  const server = spawn(exe, ['--config', config, '--data', data], {
    env: { ...process.env, PORT: port, EDITOR_PORT: '0', WS_LOOPBACK_ONLY: '1' }, windowsHide: true, stdio: ['ignore', 'pipe', 'inherit'],
  })
  const sockets = []
  async function stop() {
    for (const ws of sockets.splice(0)) ws.close()
    if (server.exitCode === null && server.kill()) await once(server, 'exit')
  }
  let log = ''
  const started = () => log.includes('ws://localhost:' + port + '/ws')
  server.stdout.on('data', chunk => { if (!started()) log += chunk })
  for (let i = 0; i < 150 && server.exitCode === null && !started(); ++i) await delay(20)
  if (!started()) {
    await stop()
    throw Error('测试服务端未启动 ' + log)
  }

  async function connect(name) {
    const ws = new WebSocket('ws://127.0.0.1:' + port + '/ws')
    sockets.push(ws)
    const messages = []
    ws.onmessage = e => messages.push(JSON.parse(e.data))
    await once(ws, 'open', { signal: AbortSignal.timeout(3000) })
    const send = (type, fields) => ws.send(JSON.stringify({ type, ...fields }))
    async function take(type, check = () => true, timeout = 6000) {
      for (let i = 0; i < timeout / 20; i++) {
        const index = messages.findIndex(m => m.type === type && check(m))
        if (index >= 0) return messages.splice(index, 1)[0]
        await delay(20)
      }
      throw Error(name + ' 等待 ' + type + ' 超时，消息有 ' + [...new Set(messages.map(m => m.type))].join(','))
    }
    async function shop(type, request, ok = true) {
      send(type, request)
      const result = await take('shopResult')
      assert.equal(result.ok, ok, result.reason ?? type + ' ' + JSON.stringify(request))
      if (ok) return (await take('account')).account
    }
    async function close() {
      if (ws.readyState === WebSocket.CLOSED) return
      ws.close()
      await once(ws, 'close', { signal: AbortSignal.timeout(3000) })
    }
    return { send, take, shop, close, messages }
  }
  return { connect, stop }
}
