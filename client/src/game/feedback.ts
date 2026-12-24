import { reactive, ref, watch } from 'vue'

const key = 'wilderness.battle-feedback.v1'
export const feedback = reactive({
  sound: false,
  volume: 35,
  reduced: window.matchMedia('(prefers-reduced-motion: reduce)').matches,
  fps: false,
})

try {
  const prefs = JSON.parse(localStorage.getItem(key) ?? '{}')
  if (typeof prefs.sound === 'boolean') feedback.sound = prefs.sound
  if (Number.isFinite(prefs.volume)) feedback.volume = Math.min(100, Math.max(0, prefs.volume))
  if (typeof prefs.reduced === 'boolean') feedback.reduced = prefs.reduced
  if (typeof prefs.fps === 'boolean') feedback.fps = prefs.fps
} catch { /* 禁用存储或旧配置损坏时使用默认值 */ }

watch(feedback, value => {
  try { localStorage.setItem(key, JSON.stringify(value)) } catch { /* 只在当前页面生效 */ }
})

// 在两个模式各自的绘制循环里计数，不另外启动动画循环。
export const frameRate = ref(0)
let start = 0
let frames = 0
export function resetFrames() {
  start = frames = frameRate.value = 0
}
export function sampleFrame(now: number) {
  if (!feedback.fps) return
  if (!start || now < start || now - start > 2500) {
    resetFrames()
    start = now
    return
  }
  ++frames
  if (now - start >= 1000) {
    frameRate.value = Math.round(frames * 1000 / (now - start))
    frames = 0
    start = now
  }
}

// 只为本人动作与重要事件发声。同一批齐射、范围击杀或攻防快照不会叠出几十个声音。
const cues = {
  shot:    [95,  710, 180, .065, .07],
  hit:     [90,  230,  58, .10,  .19],
  skill:   [160, 330, 920, .19,  .13],
  hurt:    [260, 150,  42, .19,  .22],
  kill:    [105, 520, 780, .12,  .12],
  pickup:  [160, 660, 990, .16,  .11],
  warning: [900, 196,  98, .35,  .20],
  win:     [600, 523, 659, .22,  .15],
  loss:    [600, 294, 147, .38,  .14],
} as const
type Cue = keyof typeof cues
let context: AudioContext | undefined
const last = new Map<Cue, number>()

// 仅在用户交互手势内调用；没有 Web Audio 时不影响游戏。
export function unlockSound() {
  if (!feedback.sound || document.hidden || !window.AudioContext) return
  try {
    context ??= new AudioContext()
    if (context.state === 'suspended') void context.resume().catch(() => {})
  } catch { /* 浏览器可能禁止创建音频上下文 */ }
}

export function stopSound() {
  const old = context
  context = undefined
  last.clear()
  if (old && old.state !== 'closed') void old.close().catch(() => {})
}

export function playCue(cue: Cue) {
  const ctx = context
  if (!ctx || ctx.state !== 'running' || !feedback.sound || !feedback.volume || document.hidden) return
  const [interval, from, to, length, peak] = cues[cue]
  const now = ctx.currentTime
  if ((now - (last.get(cue) ?? -Infinity)) * 1000 < interval) return
  last.set(cue, now)
  const tone = (at: number, a: number, b: number) => {
    const osc = ctx.createOscillator()
    const gain = ctx.createGain()
    osc.type = cue === 'shot' || cue === 'hit' || cue === 'hurt' ? 'triangle' : 'sine'
    osc.frequency.setValueAtTime(a, at)
    osc.frequency.exponentialRampToValueAtTime(b, at + length)
    gain.gain.setValueAtTime(0, at)
    gain.gain.linearRampToValueAtTime(peak * feedback.volume / 100, at + .006)
    gain.gain.exponentialRampToValueAtTime(.0001, at + length)
    osc.connect(gain).connect(ctx.destination)
    osc.start(at)
    osc.stop(at + length)
  }
  if (cue === 'win') {
    tone(now, 523, 523)
    tone(now + .10, 659, 659)
    tone(now + .20, 784, 784)
  } else tone(now, from, to)
}
