<template>
  <div class="camp" aria-hidden="true">
    <i v-for="n in 26" :key="n" :style="{left: (n*37%99)+'%', bottom: (n*13%37)+'%', animationDelay: -n*.73+'s'}"></i>
  </div>
</template>

<style scoped>
.camp {
  position: fixed;
  inset: 0;
  pointer-events: none;
  background: #101c38 url('/camp.png') 32% center / cover no-repeat;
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
