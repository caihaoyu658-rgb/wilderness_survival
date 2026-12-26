/** 场景加载及换关期间保存有序增量。超限时通知上层重连，不能只丢掉中间几帧。 */
export class SceneInbox<T> {
  private handler: ((message: T) => void) | null = null
  private queue: { message: T; size: number }[] = []
  private queuedSize = 0
  private draining = false
  private closed = false

  push(message: T, size: number): boolean {
    if (this.closed) return false
    if (this.handler && !this.draining) {
      this.handler(message)
      return true
    }
    if (this.queue.length >= 2048 || this.queuedSize + size > 2 * 1024 * 1024) {
      this.close()
      return false
    }
    this.queue.push({ message, size })
    this.queuedSize += size
    return true
  }

  setHandler(handler: ((message: T) => void) | null) {
    if (this.closed) return
    this.handler = handler
    if (!handler || this.draining || !this.queue.length) return
    // 处理中途可能由 levelStart 卸载旧场景。余下消息归下次注册的处理器。
    this.draining = true
    let offset = 0
    try {
      while (offset < this.queue.length && this.handler) {
        const { message, size } = this.queue[offset++]!
        this.queuedSize -= size
        this.handler(message)
      }
    } finally {
      this.queue.splice(0, offset)
      this.draining = false
    }
  }

  close() {
    this.closed = true
    this.handler = null
    this.queuedSize = 0
    this.queue.length = 0
  }
}
