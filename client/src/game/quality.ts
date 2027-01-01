// 渲染比例只作用于画布，战场、输入和 HUD 始终使用原有逻辑坐标。
export const presets = {
  smooth: { label: '流畅', scale: .75, particles: 0 },
  hd: { label: '高清', scale: 1, particles: 18 },
  ultra: { label: '极致', scale: 1.25, particles: 36 },
} as const
export type Quality = keyof typeof presets
/** 连续掉帧时临时降低一级，不改玩家设置或战场逻辑坐标。 */
export function battleTier(preference:Quality,limited:boolean):Quality {
  return limited?(preference==='ultra'?'hd':'smooth'):preference
}
export const frameCaps = [30, 60, 120, 144, 0] as const

/** 下一帧按原时间线推进，保留余量。例如 144 Hz 下限到 60 FPS，不能每次都等满三帧。 */
export function createFrameGate() {
  let lastCap = -1, next = 0
  return (now: number, cap: number) => {
    if (!cap || cap !== lastCap) {
      next = now
      lastCap = cap
      if (!cap) return true
    }
    if (now + .5 < next) return false
    const interval = 1000 / cap
    next = (now - next >= interval ? now : next) + interval
    return true
  }
}

export const adaptiveScale = .65

export function renderSize(width: number, height: number, quality: Quality, adaptive = false) {
  if (width <= 0 || height <= 0) return { width: 1, height: 1 }
  // 限制超宽屏、高分屏的显存开销；1920×1080 的极致档为 2400×1350。
  const scale = adaptive ? adaptiveScale : presets[quality].scale
  const ratio = Math.min(scale, 4096 / Math.max(width, height),
    Math.sqrt(4_500_000 / (width * height)))
  const round = ratio < scale ? Math.floor : Math.round
  return {
    width: Math.max(1, round(width * ratio)),
    height: Math.max(1, round(height * ratio)),
  }
}
