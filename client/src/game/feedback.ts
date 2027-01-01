import { reactive, ref, watch } from 'vue'
import { lowFrameRate, recordLagFrame } from '../net/lagMonitor'
import { frameCaps, presets, type Quality } from './quality'

const key = 'wilderness.battle-feedback.v1'
export const feedback = reactive({
  quality: 'hd' as Quality,
  frameCap: 60,
  sound: false,
  music: 'forest' as 'off' | 'forest' | 'adaptive',
  volume: 35,
  reduced: window.matchMedia('(prefers-reduced-motion: reduce)').matches,
  fps: false,
  lagReports: true,
})

try {
  const prefs = JSON.parse(localStorage.getItem(key) ?? '{}')
  if (typeof prefs.quality === 'string' && Object.prototype.hasOwnProperty.call(presets, prefs.quality)) {
    feedback.quality = prefs.quality
  }
  if (frameCaps.includes(prefs.frameCap)) feedback.frameCap = prefs.frameCap
  if (typeof prefs.sound === 'boolean') feedback.sound = prefs.sound
  if (['off', 'forest', 'adaptive'].includes(prefs.music)) feedback.music = prefs.music
  else if (typeof prefs.music === 'boolean') feedback.music = prefs.music ? 'adaptive' : 'off'
  if (Number.isFinite(prefs.volume)) feedback.volume = Math.min(100, Math.max(0, prefs.volume))
  if (typeof prefs.reduced === 'boolean') feedback.reduced = prefs.reduced
  if (typeof prefs.fps === 'boolean') feedback.fps = prefs.fps
  if (typeof prefs.lagReports === 'boolean') feedback.lagReports = prefs.lagReports
} catch { /* 禁用存储或旧配置损坏时使用默认值 */ }

watch(feedback, value => {
  try { localStorage.setItem(key, JSON.stringify(value)) } catch { /* 只在当前页面生效 */ }
})

export function lightEffects() {
  return lowFrameRate.value || feedback.reduced || feedback.quality === 'smooth'
}

// 在两个模式各自的绘制循环里计数，不另外启动动画循环。
export const frameRate = ref(0)
let start = 0
let frames = 0
export function resetFrames() {
  start = frames = frameRate.value = 0
}
export function sampleFrame(now: number, pressure:number|null=0) {
  recordLagFrame(now)
  if (pressure!==null && feedback.music === 'adaptive' && feedback.volume) score(pressure)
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
  select:  [65,  587, 784, .075, .043],
  deploy:  [115, 294, 196, .15,  .085],
  gate:    [260, 523, 784, .24,  .072],
  shot:    [95,  710, 180, .065, .07],
  hit:     [90,  230,  58, .10,  .19],
  skill:   [160, 330, 920, .19,  .13],
  hurt:    [260, 150,  42, .19,  .22],
  kill:    [105, 520, 780, .12,  .12],
  pickup:  [160, 660, 990, .16,  .11],
  legend:  [800, 784, 1568, .38, .13],
  warning: [900, 196,  98, .35,  .20],
  win:     [600, 523, 659, .22,  .15],
  loss:    [600, 294, 147, .38,  .14],
  crystalBreak: [850, 1175, 1109, .19, .082],
  crystalHeavy: [320,  185,   73, .23, .174],
  crystalWard:  [450,  440,  440, .31, .084],
  art:          [180,  395,  107, .13, .10],
  concord:      [550,  523,  784, .28, .085],
  riposte:      [650,  880,  196, .21, .13],
  lastBell:     [700,  880,  880, .17, .069],
} as const
type Cue = keyof typeof cues

// 同一次敲击的泛音，与主音共用限频。首破用失谐的碎响，守护用纯五度，尾钟只留轻触感。
type PartialTone = readonly [delay: number, from: number, to: number, seconds: number, peak: number]
const accents: Partial<Record<Cue, PartialTone>> = {
  crystalBreak: [.013, 2780, 2220, .092, .029],
  crystalHeavy: [.003,  940,  367, .057, .038],
  crystalWard:  [.018,  659,  659, .265, .044],
  art:          [.012,  1240,  510, .061, .022],
  concord:      [.066,   784, 1175, .250, .038],
  riposte:      [.015,  1976,  988, .145, .044],
  lastBell:     [0,    1896, 1887, .052, .016],
}
let context: AudioContext | undefined
const last = new Map<Cue, number>()

// 只在战场绘制时排下一拍，不设常驻定时器。切到后台或卡顿后不追补音符。
const bass = [147, 116.54, 174.61, 130.81]
const melody = [
  293.66, 0, 440, 523.25, 0, 440, 349.23, 0,
  0, 349.23, 440, 0, 523.25, 0, 293.66, 0,
  349.23, 0, 523.25, 0, 659.25, 587.33, 523.25, 0,
  392, 0, 329.63, 0, 293.66, 0, 0, 0,
]
let bus: GainNode | undefined
let beat = 0, nextBeat = 0
watch(() => [feedback.music, feedback.volume], () => {
  if (!bus || !context) return
  const volume = feedback.music === 'adaptive' ? feedback.volume / 100 : 0
  bus.gain.setTargetAtTime(volume, context.currentTime, .025)
})

function score(pressure:number) {
  const ctx = context
  if (!ctx || ctx.state !== 'running' || document.hidden || ctx.currentTime + .08 < nextBeat) return
  if (!bus) {
    bus = ctx.createGain()
    bus.gain.value = feedback.volume / 100
    bus.connect(ctx.destination)
  }
  const output = bus
  const at = Math.max(nextBeat, ctx.currentTime + .01)
  // 只改变后续音符的时值，不放大音量、不回放错过的拍子。非攻防模式保持原速。
  const pace=1-.25*Math.max(0,Math.min(1,pressure))
  function note(hz: number, peak: number, seconds: number) {
    seconds*=pace
    const osc = output.context.createOscillator()
    const env = output.context.createGain()
    osc.frequency.value = hz
    env.gain.setValueAtTime(0, at)
    env.gain.linearRampToValueAtTime(peak, at + .08)
    env.gain.exponentialRampToValueAtTime(.0001, at + seconds)
    osc.connect(env).connect(output)
    osc.start(at)
    osc.stop(at + seconds)
  }
  if (beat % 8 === 0) note(bass[beat / 8], .06, 4.4)
  if (melody[beat]) note(melody[beat], .035, 1.8)
  beat = (beat + 1) % melody.length
  nextBeat = at + .48*pace
}

// 仅在用户交互手势内调用；没有 Web Audio 时不影响游戏。
export function unlockSound() {
  if ((!feedback.sound && feedback.music !== 'adaptive') || document.hidden || !window.AudioContext) return
  try {
    context ??= new AudioContext()
    if (context.state === 'suspended') void context.resume().catch(() => {})
  } catch { /* 浏览器可能禁止创建音频上下文 */ }
}

export function stopSound() {
  const old = context
  context = undefined
  bus = undefined
  beat = nextBeat = 0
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
  const tone = (at: number, a: number, b: number, seconds: number = length,
                level: number = peak, shape: OscillatorType = 'sine') => {
    const osc = ctx.createOscillator()
    const gain = ctx.createGain()
    osc.type = shape
    osc.frequency.setValueAtTime(a, at)
    osc.frequency.exponentialRampToValueAtTime(b, at + seconds)
    gain.gain.setValueAtTime(0, at)
    gain.gain.linearRampToValueAtTime(level * feedback.volume / 100, at + (cue === 'crystalWard' ? .018 : .006))
    gain.gain.exponentialRampToValueAtTime(.0001, at + seconds)
    osc.connect(gain).connect(ctx.destination)
    osc.start(at)
    osc.stop(at + seconds)
  }
  if (cue === 'gate') {
    tone(now, 523, 523)
    tone(now + .065, 784, 784)
  } else if (cue === 'legend') {
    tone(now, 784, 784)
    tone(now + .13, 1175, 1175)
    tone(now + .27, 1568, 1568)
  } else if (cue === 'win') {
    tone(now, 523, 523)
    tone(now + .10, 659, 659)
    tone(now + .20, 784, 784)
  } else {
    const percussive = cue === 'shot' || cue === 'hit' || cue === 'hurt' || cue === 'crystalHeavy'
    tone(now, from, to, length, peak, percussive ? 'triangle' : 'sine')
    const accent = accents[cue]
    if (accent) {
      const [delay, a, b, seconds, level] = accent
      tone(now + delay, a, b, seconds, level)
    }
  }
}
