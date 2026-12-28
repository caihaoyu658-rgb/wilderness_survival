/**
 * 触屏虚拟摇杆的输入状态：由 Vue 的触屏控件写入，Phaser 场景每帧读取。
 * 与键盘鼠标并存，键盘有输入时优先使用键盘。
 */
export interface VirtualInput {
  /** 本地组队罗盘，不改变移动和瞄准，也不发送到服务器。 */
  guideId: string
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
  /** 帧间只保留最后一次攻击意图。取消还会清掉场景里冷却中的预输入。 */
  shot: 'flick' | 'tap' | 'cancel' | undefined
  /** 点技能按钮（出战栏的两个技能）、道具按钮的次数；电脑上点 HUD 的技能栏也走这里 */
  skillTaps: number[]
  itemTaps: number
  /** 射手专属动作独立于两个出战栏技能槽，下一帧消费一次。 */
  backshot: boolean
}

export function createVirtualInput(): VirtualInput {
  return { guideId: '', moveX: 0, moveY: 0, aimX: 0, aimY: 0, aiming: false, autoAt: Infinity, shot: undefined, skillTaps: [0, 0], itemTaps: 0, backshot: false }
}

export function updateAimStick(input: VirtualInput, x: number, y: number, aiming: boolean, now = performance.now()) {
  if (aiming) {
    if (!input.aiming) input.shot = 'flick'
    input.autoAt = Infinity
    input.aimX = x
    input.aimY = y
  } else if (!input.aiming && input.autoAt === Infinity) {
    input.autoAt = now + 130
  }
  input.aiming = aiming
}

export function releaseStick(input: VirtualInput, stick: 'move' | 'aim', end: 'tap' | 'release' | 'cancel') {
  if (stick === 'move') {
    input.moveX = input.moveY = 0
    return
  }
  if (end === 'cancel') {
    input.shot = 'cancel'
    input.aimX = input.aimY = 0
  } else if (end === 'tap' && input.autoAt !== 0) {
    input.shot = 'tap'
  }
  input.aiming = false
  input.autoAt = Infinity
}

/** 是否显示触屏控件：手机、平板等主要输入为触摸的设备；URL 带 ?touch=1 时强制显示，便于在电脑上调试 */
export function prefersTouchControls(): boolean {
  if (new URLSearchParams(location.search).get('touch') === '1') return true
  return window.matchMedia('(pointer: coarse)').matches
}
