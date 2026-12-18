<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import type { ImageInfo, UpdateCheckMap } from '@docker-update-panel/shared'
import { api } from '../api'
import { formatBytes, formatTime } from '../utils/format'
import { toast } from '../composables/toast'
import { confirmDialog } from '../composables/confirm'

const list = ref<ImageInfo[]>([])
const loading = ref(false)
const checking = ref(false)
const checkMap = ref<UpdateCheckMap>({})
const updatable = computed(() => Object.values(checkMap.value).filter(Boolean).length)

async function load() {
  loading.value = true
  try {
    list.value = await api.get<ImageInfo[]>('/api/images')
  } catch (err) {
    toast.error(err instanceof Error ? err.message : '加载失败')
  } finally {
    loading.value = false
  }
}

async function checkUpdates() {
  checking.value = true
  try {
    checkMap.value = await api.get<UpdateCheckMap>('/api/images/check')
    toast.success(updatable.value > 0 ? `检测完成，${updatable.value} 个镜像可更新` : '检测完成，全部镜像已是最新')
  } catch (err) {
    toast.error(err instanceof Error ? err.message : '检测失败')
  } finally {
    checking.value = false
  }
}

function tagsOf(row: ImageInfo): string[] {
  return row.repoTags.filter((t) => t && !t.endsWith(':<none>'))
}

async function remove(row: ImageInfo) {
  const name = tagsOf(row)[0] ?? row.id.replace('sha256:', '').slice(0, 12)
  if (!(await confirmDialog({ title: '删除镜像', content: `确定删除镜像 ${name}？被容器使用时将强制删除。`, danger: true }))) return
  try {
    await api.del(`/api/image/${encodeURIComponent(row.id)}?force=true`)
    toast.success('镜像已删除')
    await load()
  } catch (err) {
    toast.error(err instanceof Error ? err.message : '删除失败')
  }
}

async function prune(mode: 'dangling' | 'unused') {
  const content =
    mode === 'dangling' ? '确定清理所有无标签（dangling）镜像？' : '确定清理所有未被任何容器使用的镜像？'
  if (!(await confirmDialog({ title: '清理镜像', content, danger: true }))) return
  try {
    const res = await api.post<{ reclaimed: number }>('/api/images/prune', { mode })
    toast.success(`清理完成，释放 ${formatBytes(res.reclaimed)}`)
    await load()
  } catch (err) {
    toast.error(err instanceof Error ? err.message : '清理失败')
  }
}

onMounted(load)
</script>

<template>
  <div class="page">
    <div class="page-header">
      <div class="toolbar">
        <button class="btn btn-primary" :disabled="checking" @click="checkUpdates">
          <span v-if="checking" class="spinner" />
          检测更新
        </button>
        <button class="btn" @click="prune('dangling')">清理无标签镜像</button>
        <button class="btn" @click="prune('unused')">清理未使用镜像</button>
      </div>
      <button class="btn" :disabled="loading" @click="load">
        <span v-if="loading" class="spinner" />
        刷新
      </button>
    </div>

    <div class="table-wrap">
      <div v-if="loading && list.length === 0" class="empty">加载中...</div>
      <div v-else-if="list.length === 0" class="empty">没有镜像</div>
      <div v-else class="table-scroll">
        <table class="table">
          <thead>
            <tr>
              <th>镜像</th>
              <th>镜像 ID</th>
              <th>大小</th>
              <th>创建时间</th>
              <th>更新状态</th>
              <th>操作</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="row in list" :key="row.id">
              <td>
                <template v-if="tagsOf(row).length">
                  <div v-for="t in tagsOf(row)" :key="t" class="mono">{{ t }}</div>
                </template>
                <span v-else class="tag tag-default">&lt;none&gt;</span>
              </td>
              <td><span class="mono text-dim">{{ row.id.replace('sha256:', '').slice(0, 12) }}</span></td>
              <td>{{ formatBytes(row.size) }}</td>
              <td>{{ formatTime(row.created) }}</td>
              <td>
                <span v-if="checkMap[row.id] === undefined" class="text-muted">未检测</span>
                <span v-else class="tag" :class="checkMap[row.id] ? 'tag-success' : 'tag-default'">
                  {{ checkMap[row.id] ? '可更新' : '最新' }}
                </span>
              </td>
              <td>
                <button class="btn btn-sm btn-ghost-danger" @click="remove(row)">删除</button>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>
  </div>
</template>
