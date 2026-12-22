<script setup lang="ts">
/**
 * 对话框外壳：半透明遮罩 + 居中的面板 + 标题栏（标题、右侧插槽、关闭按钮）。
 * 点遮罩空白处或按 Esc 关闭。手机上铺满屏幕。
 */
import { onBeforeUnmount, onMounted } from 'vue'
import AppIcon from './AppIcon.vue'

defineProps<{ title: string }>()
const emit = defineEmits<{ close: [] }>()

function onKey(e: KeyboardEvent) {
  if (e.key === 'Escape') emit('close')
}
onMounted(() => window.addEventListener('keydown', onKey))
onBeforeUnmount(() => window.removeEventListener('keydown', onKey))
</script>

<template>
  <div class="modal-backdrop" @click.self="emit('close')">
    <section class="modal panel" role="dialog" :aria-label="title">
      <header class="modal-head">
        <h2>{{ title }}</h2>
        <div class="modal-extra"><slot name="extra" /></div>
        <button class="close" title="关闭" aria-label="关闭" @click="emit('close')">
          <AppIcon name="x" :size="18" />
        </button>
      </header>
      <div class="modal-body">
        <slot />
      </div>
      <footer v-if="$slots.footer" class="modal-foot"><slot name="footer" /></footer>
    </section>
  </div>
</template>

<style scoped>
.modal-backdrop {
  position: fixed;
  inset: 0;
  z-index: 50;
  display: grid;
  place-items: center;
  padding: 16px;
  background: rgba(3, 6, 4, 0.66);
  backdrop-filter: blur(3px);
  -webkit-backdrop-filter: blur(3px);
}

.modal {
  width: min(780px, 100%);
  max-height: min(720px, 100%);
  display: flex;
  flex-direction: column;
  background: var(--surface-strong);
  box-shadow: var(--shadow);
  overflow: hidden;
}

.modal-head {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 14px 14px 12px 20px;
  border-bottom: 1px solid var(--border);
}

.modal-head h2 {
  margin: 0;
  font-size: 17px;
  letter-spacing: 3px;
}

.modal-extra {
  flex: 1;
  display: flex;
  justify-content: flex-end;
  min-width: 0;
}

.close {
  display: grid;
  place-items: center;
  width: 34px;
  height: 34px;
  border: none;
  border-radius: 8px;
  background: transparent;
  color: var(--text-muted);
  cursor: pointer;
}

.close:hover {
  background: rgba(236, 232, 220, 0.08);
  color: var(--text);
}

.modal-body {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: 16px 20px 20px;
}

.modal-foot {
  padding: 10px 20px;
  border-top: 1px solid var(--border);
}

@media (max-width: 560px) {
  .modal-backdrop {
    padding: 0;
  }

  .modal {
    width: 100%;
    height: 100%;
    max-height: none;
    border-radius: 0;
  }

  .modal-body {
    padding: 14px 16px 20px;
  }
}
</style>
