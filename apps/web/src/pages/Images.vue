<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import type { ImageInfo } from '@docker-update-panel/shared'
import { api } from '../api'
import { formatBytes, formatTime } from '../utils/format'
import { toast } from '../composables/toast'
import { confirmDialog } from '../composables/confirm'

const list = ref<ImageInfo[]>([])
const loading = ref(false)
const pruning = ref<'dangling' | 'unused' | ''>('')
const filter = ref<'all' | 'unused'>('all')
const unusedCount = computed(() => list.value.filter((img) => img.containers === 0).length)
const usedCount = computed(() => list.value.filter((img) => img.containers > 0).length)
const danglingCount = computed(() => list.value.filter((img) => tagsOf(img).length === 0).length)
const filtered = computed(() => (filter.value === 'unused' ? list.value.filter((img) => img.containers === 0) : list.value))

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

function tagsOf(row: ImageInfo): string[] {
  return row.repoTags.filter((t) => t && !t.endsWith(':<none>'))
}

async function remove(row: ImageInfo) {
  const name = tagsOf(row)[0] ?? row.id.replace('sha256:', '').slice(0, 12)
  if (!(await confirmDialog({ title: '删除镜像', content: `确定删除镜像 ${name}？镜像被容器使用时将无法删除。`, danger: true }))) return
  try {
    await api.del(`/api/image/${encodeURIComponent(row.id)}`)
    toast.success('镜像已删除')
    await load()
  } catch (err) {
    toast.error(err instanceof Error ? err.message : '删除失败')
  }
}

async function prune(mode: 'dangling' | 'unused') {
  if (pruning.value) return
  const content =
    mode === 'dangling'
      ? `确定清理无标签（<none>）的悬空镜像？共 ${danglingCount.value} 个。`
      : `确定清理所有未被任何容器使用的镜像（含带标签但未使用的）？共 ${unusedCount.value} 个。`
  if (!(await confirmDialog({ title: '清理镜像', content, danger: true }))) return
  pruning.value = mode
  try {
    const res = await api.post<{ reclaimed: number; deleted: unknown[] }>('/api/images/prune', { mode })
    if (!res.deleted.length) {
      toast.info('没有可清理的镜像')
    } else {
      toast.success(`清理完成，释放 ${formatBytes(res.reclaimed)}`)
    }
    await load()
  } catch (err) {
    toast.error(err instanceof Error ? err.message : '清理失败')
  } finally {
    pruning.value = ''
  }
}

onMounted(load)
</script>

<template>
  <div class="page">
    <div class="page-header">
      <div class="toolbar">
        <button class="btn" :disabled="!!pruning || danglingCount === 0" @click="prune('dangling')">
          <span v-if="pruning === 'dangling'" class="spinner" />
          清理无标签镜像 ({{ danglingCount }})
        </button>
        <button class="btn" :disabled="!!pruning || unusedCount === 0" @click="prune('unused')">
          <span v-if="pruning === 'unused'" class="spinner" />
          清理未使用镜像 ({{ unusedCount }})
        </button>
      </div>
      <button class="btn" :disabled="loading" @click="load">
        <span v-if="loading" class="spinner" />
        刷新
      </button>
    </div>

    <div class="stats">
      <div class="stat">
        <span class="stat-label">镜像总数</span>
        <span class="stat-value">{{ list.length }}</span>
      </div>
      <div class="stat">
        <span class="stat-label">使用中</span>
        <span class="stat-value stat-success">{{ usedCount }}</span>
      </div>
      <div class="stat">
        <span class="stat-label">未使用</span>
        <span class="stat-value stat-warning">{{ unusedCount }}</span>
      </div>
    </div>

    <div class="toolbar" style="margin-bottom: 12px">
      <button class="btn btn-sm" :class="filter === 'all' ? 'btn-primary' : ''" @click="filter = 'all'">
        全部 ({{ list.length }})
      </button>
      <button class="btn btn-sm" :class="filter === 'unused' ? 'btn-primary' : ''" @click="filter = 'unused'">
        未使用 ({{ unusedCount }})
      </button>
    </div>

    <div class="table-wrap">
      <div v-if="loading && list.length === 0" class="empty">加载中...</div>
      <div v-else-if="filtered.length === 0" class="empty">
        {{ filter === 'unused' ? '没有未使用的镜像' : '没有镜像' }}
      </div>
      <div v-else class="table-scroll">
        <table class="table">
          <thead>
            <tr>
              <th>镜像</th>
              <th>镜像 ID</th>
              <th>大小</th>
              <th>创建时间</th>
              <th>使用状态</th>
              <th>操作</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="row in filtered" :key="row.id">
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
                <span class="tag" :class="row.containers > 0 ? 'tag-info' : 'tag-default'">
                  {{ row.containers > 0 ? `使用中 (${row.containers})` : '未使用' }}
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
