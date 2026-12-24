<script setup lang="ts">
import type { GameMode } from '../../../shared/protocol'
defineProps<{ mode?: GameMode; reduced?: boolean }>()
</script>

<template>
  <div class="camp" :class="mode" aria-hidden="true">
    <i v-for="n in (reduced ? 0 : 26)" :key="n"
      :style="{left: (n*37%99)+'%', bottom: (n*13%37)+'%', animationDelay: -n*.73+'s'}"></i>
  </div>
</template>

<style scoped>
.camp {
  position: fixed;
  inset: 0;
  overflow: hidden;
  pointer-events: none;
  background: #101c38 url('/camp.png') 32% center / cover no-repeat;
}
.camp::before {
  content: ''; position: absolute; inset: 0;
  background: radial-gradient(ellipse at 10% 90%, var(--light,transparent), transparent 50%),
              radial-gradient(ellipse at 90% 15%, var(--sky,transparent), transparent 54%);
}
.campaign { --light: #fca42d36; --sky: #50ffb91c }
.arena { --light: #fa552b44; --sky: #ffba3936 }
.team { --light: #ff4b473d; --sky: #478aff52 }
.siege { --light: #43f9f62f; --sky: #8667ff55 }
.arena i,.team i:nth-child(odd) { background: #ffe0b5; box-shadow: 0 0 9px 2px #f75f31 }
.team i:nth-child(even),.siege i { background: #cdffff; box-shadow: 0 0 9px 2px #3fcfff }
.siege i { width: 4px; height: 4px; animation-name: drift; animation-duration: 8s }
@keyframes drift {
  0%,100% { opacity: 0 }
  45% { opacity: .9 }
  100% { transform: translate(-28px,-190px) rotate(135deg) }
}
i {
  position: absolute;
  width: 3px;
  height: 3px;
  background: #fff7ae;
  box-shadow: 0 0 8px 2px #ffb744;
  animation: float 6s infinite ease-in-out;
}
@keyframes float {
  0%,100% { opacity: 0 }
  40% { opacity: .95 }
  100% { transform: translate(26px,-105px) }
}
</style>
