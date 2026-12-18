<script setup lang="ts">
import { onUnmounted, watch } from 'vue'

const props = withDefaults(defineProps<{ show: boolean; title?: string; width?: number }>(), { width: 520 })
const emit = defineEmits<{ (e: 'update:show', value: boolean): void }>()

function close() {
  emit('update:show', false)
}

function onKey(e: KeyboardEvent) {
  if (e.key === 'Escape') close()
}

watch(
  () => props.show,
  (visible) => {
    if (visible) window.addEventListener('keydown', onKey)
    else window.removeEventListener('keydown', onKey)
  },
)

onUnmounted(() => window.removeEventListener('keydown', onKey))
</script>

<template>
  <Teleport to="body">
    <Transition name="modal">
      <div v-if="show" class="modal-overlay" @mousedown.self="close">
        <div class="modal" :style="{ width: width + 'px' }" role="dialog" aria-modal="true">
          <div class="modal-header">
            <span class="modal-title">{{ title }}</span>
            <button class="modal-close" aria-label="关闭" @click="close">×</button>
          </div>
          <div class="modal-body">
            <slot />
          </div>
          <div v-if="$slots.footer" class="modal-footer">
            <slot name="footer" />
          </div>
        </div>
      </div>
    </Transition>
  </Teleport>
</template>
