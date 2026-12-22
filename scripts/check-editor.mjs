// 只有本项目编辑器已就绪才允许启动脚本打开浏览器。
import { createConnection } from 'node:net'
import { setTimeout as delay } from 'node:timers/promises'

const port = Number(process.env.EDITOR_PORT || 5180)
const gamePort = Number(process.env.PORT || 3000)
if (!Number.isInteger(port) || port < 1 || port > 65535) {
  console.error('编辑器未启用，请检查 EDITOR_PORT 设置。默认端口为 5180。')
  process.exit(1)
}

function listening(port) {
  return new Promise(resolve => {
    const socket = createConnection({ host: '127.0.0.1', port })
    function done(result) {
      socket.destroy()
      resolve(result)
    }
    socket.setTimeout(800, () => done(false))
    socket.once('error', () => done(false))
    socket.once('connect', () => done(true))
  })
}

const waiting = process.argv.includes('--wait')
const deadline = Date.now() + (waiting ? 90000 : 2000)
do {
  if (await listening(port)) {
    try {
      const page = await fetch('http://127.0.0.1:' + port + '/', {
        redirect: 'error', signal: AbortSignal.timeout(2000),
      })
      if (page.ok && (await page.text()).includes('<title>荒野求生 · 主机编辑器</title>')) process.exit(0)
    } catch { /* 服务可能刚刚开始监听，稍后重试 */ }
  } else if (!waiting && !(await listening(gamePort))) {
    process.exit(2)
  }
  await delay(400)
} while (Date.now() < deadline)

console.error('主机编辑器尚未就绪。请检查服务端窗口中的编辑器地址和端口。')
console.error('如果仍在运行旧版，请在对局结束后关闭旧服务端，双击 start-server.bat 更新。')
process.exit(1)
