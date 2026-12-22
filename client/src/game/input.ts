/**
 * 触屏虚拟摇杆的输入状态：由 Vue 的触屏控件写入，Phaser 场景每帧读取。
 * 与键盘鼠标并存，键盘有输入时优先使用键盘。
 */
export interface VirtualInput {
  /** 左侧移动摇杆的方向，各分量范围 [-1, 1]，长度不超过 1；长度即移动速度比例 */
  moveX: number
  moveY: number
  /** 右侧攻击摇杆的方向（aiming 为 true 时有效） */
  aimX: number
  aimY: number
  /** 攻击摇杆被推出了死区：朝 aim 方向连续攻击 */
  aiming: boolean
  /** 中心按住超过短暂瞄准窗口时，自动连续攻击 */
  autoAt: number
  /** 记录刚推出摇杆的动作，避免一帧内松手丢失方向 */
  flicks: number
  /** 轻点攻击摇杆的次数：每点一下加 1，场景发现它变了就自动瞄准最近的敌人攻击一次 */
  taps: number
  /** 点技能按钮（出战栏的两个技能）、道具按钮的次数，用法同 taps；电脑上点 HUD 的技能栏也走这里 */
  skillTaps: number[]
  itemTaps: number
}

export function createVirtualInput(): VirtualInput {
  return { moveX: 0, moveY: 0, aimX: 0, aimY: 0, aiming: false, autoAt: Infinity, flicks: 0, taps: 0, skillTaps: [0, 0], itemTaps: 0 }
}

/** 是否显示触屏控件：手机、平板等主要输入为触摸的设备；URL 带 ?touch=1 时强制显示，便于在电脑上调试 */
export function prefersTouchControls(): boolean {
  if (new URLSearchParams(location.search).get('touch') === '1') return true
  return window.matchMedia('(pointer: coarse)').matches
}
