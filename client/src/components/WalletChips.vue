<script setup lang="ts">
/** 金币和钻石的余额：两个小胶囊 */
import AppIcon from './AppIcon.vue'

defineProps<{ gold: number; diamonds: number }>()
</script>

<template>
  <span class="wallet">
    <span class="chip gold" title="金币"><AppIcon name="coin" :size="14" />{{ gold }}</span>
    <span class="chip diamond" title="钻石"><AppIcon name="gem" :size="14" />{{ diamonds }}</span>
  </span>
</template>

<style scoped>
.wallet {
  display: inline-flex;
  gap: 6px;
}

.chip {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 4px 10px 4px 7px;
  border-radius: 999px;
  font-family: var(--mono);
  font-size: 13px;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
  background: rgba(0, 0, 0, 0.3);
  border: 1px solid var(--border);
}

.gold {
  color: #f2c14e;
}

.diamond {
  color: #8fd4ff;
}
</style>
