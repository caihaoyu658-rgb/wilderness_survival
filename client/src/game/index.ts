import Phaser from 'phaser'
import { MainScene, type MainSceneData } from './scenes/MainScene'

/** 创建 Phaser 游戏实例并挂载到指定 DOM 容器 */
export function createGame(parent: HTMLElement, data: MainSceneData): Phaser.Game {
  const game = new Phaser.Game({
    type: Phaser.AUTO,
    // 音效由两种战场共用的按需 Web Audio 播放器负责，避免创建第二个上下文。
    audio: { noAudio: true },
    parent,
    backgroundColor: '#0d1b31',
    // 保留抗锯齿让圆形和文字更平滑，roundPixels 避免地块之间出现缝隙
    antialias: true,
    roundPixels: true,
    scale: {
      mode: Phaser.Scale.RESIZE,
      width: parent.clientWidth,
      height: parent.clientHeight,
    },
    physics: {
      default: 'arcade',
      arcade: { debug: false },
    },
  })

  // 手动启动场景以便传入网络连接和服务端下发的初始数据
  game.scene.add('MainScene', MainScene, true, data)
  return game
}
