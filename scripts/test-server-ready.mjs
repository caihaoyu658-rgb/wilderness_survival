// 等实际监听成功，不依赖机器负载或固定 sleep。启动失败时拒绝连接可能被占用的端口。
export async function serverReady(server, port) {
  return new Promise((resolve, reject) => {
    let output = ''
    const timer = setTimeout(() => finish(new Error('测试服启动超时: ' + output)), 12000)
    function finish(error) {
      clearTimeout(timer)
      server.off('error', finish)
      server.off('exit', exited)
      server.stdout.off('data', read)
      server.stdout.resume()
      if (error) reject(error)
      else resolve()
    }
    function exited(code) { finish(new Error('测试服启动失败: ' + code + ' ' + output)) }
    function read(chunk) {
      output = (output + chunk).slice(-4096)
      if (output.includes('ws://localhost:' + port + '/ws')) finish()
    }
    server.once('error', finish)
    server.once('exit', exited)
    server.stdout.on('data', read)
  })
}
