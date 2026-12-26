<script setup lang="ts">
/**
 * 手机/平板的虚拟操作（双摇杆）：
 * - 左下角移动摇杆：控制移动方向和速度；
 * - 右下角攻击摇杆：往哪个方向拖就朝哪个方向连续攻击；轻点自动瞄准，按住中心持续追击。
 * 两个摇杆各自捕获自己的触点，可以同时操作。
 */
import { onBeforeUnmount, onMounted, reactive, ref } from 'vue'
import { releaseStick, updateAimStick, type VirtualInput } from '@/game/input'

const props = defineProps<{
  input: VirtualInput
  /** 攻击摇杆上的文字，如「射击」「攻击」 */
  label?: string
  /** 攻击摇杆上的图标：近战职业显示刀剑，法师显示法杖，射手显示准星 */
  icon?: 'melee' | 'magic' | 'ranged'
}>()

/** 摇杆可拖动的最大半径（像素） */
const STICK_RADIUS = 52
/** 死区：推动幅度小于该比例时视为未操作，避免误触 */
const MOVE_DEAD_ZONE = 0.15
/** 攻击摇杆的死区大一些：轻微滑动仍算"轻点" */
const AIM_DEAD_ZONE = 0.3

/** 捕获失败时触点可能已抬起，不能再进入按住状态。 */
function capture(e: PointerEvent) {
  try {
    ;(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
    return true
  } catch {
    return false
  }
}

/**
 * 一个摇杆的拖动逻辑。onChange 收到归一化的方向（长度 0~1）和推动幅度；
 * 只有未推出死区、正常松手的操作才算轻点。
 */
function useStick(
  side: 'move' | 'aim',
  deadZone: number,
  onChange: (x: number, y: number, strength: number) => void,
) {
  const knob = reactive({ x: 0, y: 0 })
  const active = ref(false)
  let pointer: number | null = null
  let center = { x: 0, y: 0 }
  let pushed = false

  function update(e: PointerEvent) {
    let dx = e.clientX - center.x
    let dy = e.clientY - center.y
    const len = Math.hypot(dx, dy)
    if (len > STICK_RADIUS) {
      dx = (dx / len) * STICK_RADIUS
      dy = (dy / len) * STICK_RADIUS
    }
    knob.x = dx
    knob.y = dy
    const strength = Math.min(len, STICK_RADIUS) / STICK_RADIUS
    if (strength >= deadZone) pushed = true
    onChange(dx / STICK_RADIUS, dy / STICK_RADIUS, strength)
  }

  function down(e: PointerEvent) {
    if (pointer !== null || !capture(e)) return
    pointer = e.pointerId
    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect()
    center = { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 }
    active.value = true
    pushed = false
    update(e)
  }

  function move(e: PointerEvent) {
    if (e.pointerId === pointer) update(e)
  }

  function release(e?: PointerEvent) {
    // 正常抬手后还会收到 lostpointercapture，不能把刚才的甩射误判为取消。
    if (e && e.pointerId !== pointer) return
    pointer = null
    active.value = false
    knob.x = knob.y = 0
    releaseStick(props.input, side, e?.type === 'pointerup' ? (pushed ? 'release' : 'tap') : 'cancel')
  }

  return reactive({ knob, active, down, move, release })
}

const moveStick = useStick(
  'move',
  MOVE_DEAD_ZONE,
  (x, y, strength) => {
    props.input.moveX = strength < MOVE_DEAD_ZONE ? 0 : x
    props.input.moveY = strength < MOVE_DEAD_ZONE ? 0 : y
  },
)

const aimStick = useStick(
  'aim',
  AIM_DEAD_ZONE,
  (x, y, strength) => updateAimStick(props.input, x, y, strength >= AIM_DEAD_ZONE),
)

// 选卡、营地会卸载控件，但场景仍共享同一份输入。取消不能被当作轻点。
function cancelSticks() {
  moveStick.release()
  aimStick.release()
}
function onVisibilityChange() {
  if (document.hidden) cancelSticks()
}
onMounted(() => {
  window.addEventListener('blur', cancelSticks)
  document.addEventListener('visibilitychange', onVisibilityChange)
})
onBeforeUnmount(() => {
  window.removeEventListener('blur', cancelSticks)
  document.removeEventListener('visibilitychange', onVisibilityChange)
  cancelSticks()
})
</script>

<template>
  <div class="touch-controls">
    <div
      class="stick move"
      :class="{ active: moveStick.active }"
      aria-label="移动摇杆"
      @pointerdown.prevent="moveStick.down"
      @pointermove="moveStick.move"
      @pointerup="moveStick.release"
      @pointercancel="moveStick.release"
      @lostpointercapture="moveStick.release"
    >
      <div class="stick-ring"></div>
      <div class="stick-knob" :style="{ transform: `translate(${moveStick.knob.x}px, ${moveStick.knob.y}px)` }"></div>
    </div>

    <div
      class="stick aim"
      :class="{ active: aimStick.active, aiming: input.aiming }"
      :aria-label="`${label ?? '攻击'}摇杆：拖动瞄准，轻点自动攻击最近的敌人，按住中心连射`"
      @pointerdown.prevent="aimStick.down"
      @pointermove="aimStick.move"
      @pointerup="aimStick.release"
      @pointercancel="aimStick.release"
      @lostpointercapture="aimStick.release"
      @contextmenu.prevent
    >
      <div class="stick-ring"></div>
      <div class="stick-knob" :style="{ transform: `translate(${aimStick.knob.x}px, ${aimStick.knob.y}px)` }">
        <svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
          <template v-if="icon === 'melee'">
            <path d="M14.5 17.5L3 6V3h3l11.5 11.5" />
            <path d="M13 19l6-6" />
            <path d="M16 16l4 4" />
            <path d="M19 21l2-2" />
          </template>
          <template v-else-if="icon === 'magic'">
            <path d="M4 20L14.5 9.5" />
            <path d="M17 2.5v5M14.5 5h5" />
            <path d="M20.5 11v3M19 12.5h3" />
            <path d="M9 3v3M7.5 4.5h3" />
          </template>
          <template v-else>
            <circle cx="12" cy="12" r="7" />
            <circle cx="12" cy="12" r="2" fill="currentColor" />
            <path d="M12 2v3M12 19v3M2 12h3M19 12h3" />
          </template>
        </svg>
      </div>
      <span class="stick-label">{{ label ?? '攻击' }}</span>
    </div>
  </div>
</template>

<style scoped>
.touch-controls {
  position: absolute;
  inset: auto 0 0 0;
  z-index: 12;
  height: 0;
  pointer-events: none;
  user-select: none;
  -webkit-user-select: none;
  -webkit-touch-callout: none;
}

.stick {
  position: absolute;
  bottom: max(var(--stick-gap-y, 20px), env(safe-area-inset-bottom));
  width: 150px;
  height: 150px;
  display: grid;
  place-items: center;
  pointer-events: auto;
  touch-action: none;
}

.stick.move {
  left: max(var(--stick-gap-x, 20px), env(safe-area-inset-left));
}

.stick.aim {
  right: max(var(--stick-gap-x, 20px), env(safe-area-inset-right));
}

.stick-ring {
  position: absolute;
  width: 128px;
  height: 128px;
  border-radius: 50%;
  background: radial-gradient(circle, rgba(13, 25, 58, 0.3), rgba(13, 25, 58, 0.7));
  border: 2px solid rgba(236, 232, 220, 0.22);
  backdrop-filter: blur(6px);
  -webkit-backdrop-filter: blur(6px);
  transition: border-color 0.15s;
}

.stick.move.active .stick-ring {
  border-color: rgba(234, 169, 68, 0.55);
}

.stick-knob {
  position: relative;
  display: grid;
  place-items: center;
  width: 58px;
  height: 58px;
  border-radius: 50%;
  background: radial-gradient(circle at 40% 35%, rgba(255, 255, 255, 0.4), rgba(236, 232, 220, 0.18));
  border: 2px solid rgba(236, 232, 220, 0.45);
  box-shadow: 0 4px 14px rgba(0, 0, 0, 0.35);
}

.stick.move.active .stick-knob {
  background: radial-gradient(circle at 40% 35%, #f5c56f, var(--accent));
  border-color: #b9802a;
}

/* 攻击摇杆：红色系，推出死区（正在攻击）时高亮 */
.stick.aim .stick-ring {
  border-color: rgba(240, 128, 107, 0.45);
  background: radial-gradient(circle, rgba(60, 14, 8, 0.25), rgba(60, 14, 8, 0.55));
}

.stick.aim .stick-knob {
  width: 64px;
  height: 64px;
  color: #fff3ee;
  border-color: rgba(240, 128, 107, 0.7);
  background: radial-gradient(circle at 40% 35%, rgba(240, 128, 107, 0.6), rgba(150, 40, 25, 0.65));
}

.stick.aim.active .stick-knob {
  background: radial-gradient(circle at 40% 35%, #ff9a85, #c8432c);
}

.stick.aim.aiming .stick-ring {
  border-color: rgba(255, 154, 133, 0.9);
  box-shadow: 0 0 18px rgba(240, 96, 79, 0.45);
}

.stick-label {
  position: absolute;
  bottom: 2px;
  font-size: 12px;
  font-weight: 700;
  letter-spacing: 2px;
  color: rgba(255, 243, 238, 0.85);
  text-shadow: 0 1px 4px rgba(0, 0, 0, 0.6);
  pointer-events: none;
}
@media(max-height:520px), (max-width:360px) {
  .stick { width:124px; height:124px }
  .stick-ring { width:110px; height:110px }
  .stick-knob,.stick.aim .stick-knob { width:52px; height:52px }
}
</style>
