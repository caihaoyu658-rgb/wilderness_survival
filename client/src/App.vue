<script setup lang="ts">
import { navigation } from './router'
</script>

<template>
  <RouterView />
  <div v-if="navigation" class="route-loading" :class="{ failed: navigation.retry }" role="status">
    <div class="panel">
      <span v-if="!navigation.retry" class="spinner"></span>
      {{ navigation.label }}
      <a v-if="navigation.retry" class="btn btn-primary" :href="navigation.retry">重新加载</a>
    </div>
  </div>
</template>

<style scoped>
.route-loading {
  position:fixed; inset:0; z-index:2000; display:grid; place-items:center;
  padding:18px; background:#070f24ba; animation:reveal .15s .25s backwards;
}
.route-loading.failed { animation:none }
.panel { display:flex; flex-wrap:wrap; justify-content:center; align-items:center; gap:15px; padding:22px; line-height:1.6 }
.btn { text-decoration:none }
@keyframes reveal { from { opacity:0 } }
</style>
