<script setup lang="ts">
import Modal from './Modal.vue'
import { confirmState, settleConfirm } from '../composables/confirm'
</script>

<template>
  <Modal
    :show="confirmState.open"
    :title="confirmState.title"
    :width="420"
    @update:show="(v: boolean) => { if (!v) settleConfirm(false) }"
  >
    <div style="font-size: 13px; line-height: 1.7; color: var(--text)">{{ confirmState.content }}</div>
    <template #footer>
      <button class="btn" @click="settleConfirm(false)">取消</button>
      <button class="btn" :class="confirmState.danger ? 'btn-danger' : 'btn-primary'" @click="settleConfirm(true)">
        确定
      </button>
    </template>
  </Modal>
</template>
