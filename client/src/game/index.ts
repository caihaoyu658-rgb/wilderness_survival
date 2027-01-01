import Phaser from 'phaser'
import { watch } from 'vue'
import { lowFrameRate } from '@/net/lagMonitor'
import { feedback } from './feedback'
import { createFrameGate, renderSize } from './quality'
import { MainScene, type MainSceneData } from './scenes/MainScene'

// Phaser 内置限帧会丢弃帧间余量；两个战场共用同一节拍，切换时不重建场景。
class BattleGame extends Phaser.Game {
  private due = createFrameGate()
  private elapsed = 0

  override step(time: number, delta: number) {
    this.elapsed += delta
    if (!this.due(time, feedback.frameCap)) return
    const stepMs = this.elapsed
    this.elapsed = 0
    super.step(time, stepMs)
  }
}

/** 创建 Phaser 游戏实例并挂载到指定 DOM 容器 */
export function createGame(parent: HTMLElement, data: MainSceneData): Phaser.Game {
  const size = () => renderSize(parent.clientWidth, parent.clientHeight, feedback.quality, lowFrameRate.value)
  const game = new BattleGame({
    type: Phaser.AUTO,
    powerPreference: 'high-performance',
    // 音效由两种战场共用的按需 Web Audio 播放器负责，避免创建第二个上下文。
    audio: { noAudio: true },
    parent,
    backgroundColor: '#0d1b31',
    // 保留纹理插值，省去整屏 WebGL 多重采样。
    antialias: true,
    antialiasGL: false,
    roundPixels: true,
    scale: {
      mode: Phaser.Scale.NONE,
      ...size(),
    },
    physics: {
      default: 'arcade',
      arcade: { debug: false },
    },
  })

  // CSS 尺寸固定为容器大小；resize 也会刷新 Phaser 的指针坐标换算。
  const resize = () => {
    if (!game.isBooted || !parent.clientWidth || !parent.clientHeight) return
    const { width, height } = size()
    if (game.scale.width !== width || game.scale.height !== height) game.scale.resize(width, height)
    else game.scale.refresh()
  }
  const observer = new ResizeObserver(resize)
  observer.observe(parent)
  const stop = watch([() => feedback.quality, lowFrameRate], resize)
  game.events.once(Phaser.Core.Events.DESTROY, () => {
    observer.disconnect()
    stop()
  })

  // 手动启动场景以便传入网络连接和服务端下发的初始数据
  game.scene.add('MainScene', MainScene, true, data)
  return game
}
