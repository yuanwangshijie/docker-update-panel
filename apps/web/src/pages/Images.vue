<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import type { ImageInfo } from '@docker-update-panel/shared'
import { api } from '../api'
import { formatBytes, formatTime } from '../utils/format'
import { toast } from '../composables/toast'
import { confirmDialog } from '../composables/confirm'

const list = ref<ImageInfo[]>([])
const loading = ref(false)
const keyword = ref('')
const filter = ref<'all' | 'used' | 'unused'>('all')
const unusedCount = computed(() => list.value.filter((img) => img.containers === 0).length)
const usedCount = computed(() => list.value.filter((img) => img.containers > 0).length)
const filtered = computed(() => {
  const kw = keyword.value.trim().toLowerCase()
  return list.value.filter((img) => {
    if (filter.value === 'unused' && img.containers > 0) return false
    if (filter.value === 'used' && img.containers === 0) return false
    if (!kw) return true
    return img.repoTags.some((tag) => tag.toLowerCase().includes(kw)) || img.id.toLowerCase().includes(kw)
  })
})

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
  if (row.containers > 0) return
  const name = tagsOf(row)[0] ?? row.id.replace('sha256:', '').slice(0, 12)
  if (!(await confirmDialog({ title: '删除镜像', content: `确定删除未使用镜像 ${name}？删除后不可恢复。`, danger: true }))) return
  try {
    await api.del(`/api/image/${encodeURIComponent(row.id)}`)
    toast.success('镜像已删除')
    await load()
  } catch (err) {
    toast.error(err instanceof Error ? err.message : '删除失败')
  }
}

onMounted(load)
</script>

<template>
  <div class="page images-page">
    <div class="content-heading">
      <div class="heading-copy">
        <span class="eyebrow">Local Images</span>
        <h1>镜像 <span class="heading-count">{{ list.length }}</span></h1>
        <p>查看本地镜像占用，并清理不再被容器使用的版本。</p>
      </div>
      <div class="heading-actions">
        <button class="btn btn-sm" :disabled="loading" @click="load">
          <span v-if="loading" class="spinner" />
          刷新
        </button>
      </div>
    </div>

    <div class="summary-strip image-summary" aria-label="镜像统计">
      <button :class="{ active: filter === 'all' }" @click="filter = 'all'">
        <span><i class="summary-dot muted" />全部镜像</span><strong>{{ list.length }}</strong>
      </button>
      <button :class="{ active: filter === 'used' }" @click="filter = 'used'">
        <span><i class="summary-dot success" />使用中</span><strong>{{ usedCount }}</strong>
      </button>
      <button :class="{ active: filter === 'unused', alert: unusedCount > 0 }" @click="filter = 'unused'">
        <span><i class="summary-dot primary" />未使用</span><strong>{{ unusedCount }}</strong>
      </button>
    </div>

    <div class="command-bar image-command-bar">
      <div class="command-left">
        <label class="search-box">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true">
            <circle cx="11" cy="11" r="7" />
            <path d="m20 20-4-4" />
          </svg>
          <input v-model="keyword" class="search-input" placeholder="搜索镜像名称或 ID" />
        </label>
      </div>
      <span class="image-filter-note">当前：{{ filter === 'all' ? '全部镜像' : filter === 'used' ? '使用中' : '未使用' }}</span>
    </div>

    <div class="table-wrap image-list">
      <div v-if="loading && list.length === 0" class="image-skeleton">
        <div v-for="n in 4" :key="n" class="image-skeleton-row">
          <span class="skeleton image-name" />
          <span class="skeleton image-id" />
          <span class="skeleton image-size" />
          <span class="skeleton image-action" />
        </div>
      </div>
      <div v-else-if="filtered.length === 0" class="image-empty">
        <div class="image-empty-icon">
          <svg width="25" height="25" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6">
            <path d="M3 5h18v14H3z" />
            <path d="M3 15l5-5 4 4 3-3 6 6" />
          </svg>
        </div>
        <strong>{{ keyword || filter !== 'all' ? '没有符合条件的镜像' : '还没有镜像' }}</strong>
        <span>{{ filter === 'unused' ? '当前没有可以清理的未使用镜像' : '拉取镜像后，它们会显示在这里' }}</span>
        <button v-if="keyword || filter !== 'all'" class="btn btn-sm" @click="keyword = ''; filter = 'all'">清除筛选</button>
      </div>
      <template v-else>
        <div class="table-scroll image-table">
          <table class="table">
            <thead>
              <tr>
                <th>镜像</th>
                <th>镜像 ID</th>
                <th>大小与创建时间</th>
                <th>使用状态</th>
                <th class="image-action-column">操作</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="row in filtered" :key="row.id" :class="{ unused: row.containers === 0 }">
                <td>
                  <div v-if="tagsOf(row).length" class="image-tags">
                    <span v-for="tag in tagsOf(row)" :key="tag" class="mono" :title="tag">{{ tag }}</span>
                  </div>
                  <span v-else class="tag tag-default">&lt;none&gt;</span>
                </td>
                <td><span class="mono image-digest">{{ row.id.replace('sha256:', '').slice(0, 12) }}</span></td>
                <td>
                  <div class="image-meta">
                    <strong>{{ formatBytes(row.size) }}</strong>
                    <span>{{ formatTime(row.created) }}</span>
                  </div>
                </td>
                <td>
                  <span class="tag" :class="row.containers > 0 ? 'tag-info' : 'tag-default'">
                    {{ row.containers > 0 ? `使用中 · ${row.containers}` : '未使用' }}
                  </span>
                </td>
                <td class="image-action-column">
                  <button v-if="row.containers === 0" class="btn btn-sm btn-ghost-danger" @click="remove(row)">删除</button>
                  <span v-else class="text-muted">正在引用</span>
                </td>
              </tr>
            </tbody>
          </table>
        </div>

        <div class="image-cards">
          <article v-for="row in filtered" :key="row.id" class="image-card">
            <div class="image-card-head">
              <div class="image-tags">
                <template v-if="tagsOf(row).length">
                  <span v-for="tag in tagsOf(row)" :key="tag" class="mono">{{ tag }}</span>
                </template>
                <span v-else class="tag tag-default">&lt;none&gt;</span>
              </div>
              <span class="tag" :class="row.containers > 0 ? 'tag-info' : 'tag-default'">
                {{ row.containers > 0 ? `使用中 · ${row.containers}` : '未使用' }}
              </span>
            </div>
            <div class="image-card-info">
              <span class="mono">{{ row.id.replace('sha256:', '').slice(0, 12) }}</span>
              <span>{{ formatBytes(row.size) }}</span>
              <span>{{ formatTime(row.created) }}</span>
            </div>
            <button v-if="row.containers === 0" class="btn btn-sm btn-ghost-danger" @click="remove(row)">删除未使用镜像</button>
          </article>
        </div>
      </template>
    </div>
  </div>
</template>

<style scoped>
.image-command-bar {
  display: flex;
  align-items: center;
  gap: 8px;
  min-height: 48px;
  margin-bottom: 12px;
  padding: 7px 9px;
  border: 1px solid var(--border);
  border-radius: var(--radius-lg);
  background: var(--surface-command);
}

.image-filter-note {
  color: var(--text-muted);
  font-size: 11px;
  white-space: nowrap;
}

.image-search {
  display: flex;
  width: min(320px, 100%);
  height: 34px;
  align-items: center;
  gap: 8px;
  padding: 0 10px;
  border: 1px solid var(--border);
  border-radius: var(--radius);
  background: var(--surface-input);
  color: var(--text-muted);
}

.image-search:focus-within {
  border-color: color-mix(in srgb, var(--primary) 55%, transparent);
  box-shadow: 0 0 0 3px var(--focus-ring);
}

.image-search input {
  width: 100%;
  min-width: 0;
  border: 0;
  outline: 0;
  background: transparent;
  color: var(--text);
  font: inherit;
}

.image-search input::placeholder {
  color: var(--text-muted);
}

.image-filters {
  display: flex;
  gap: 3px;
  padding: 3px;
  border: 1px solid var(--border);
  border-radius: 9px;
  background: var(--surface-soft);
}

.image-filters button {
  border: 0;
  border-radius: 6px;
  padding: 5px 10px;
  background: transparent;
  color: var(--text-dim);
  font: inherit;
  font-size: 12px;
  cursor: pointer;
}

.image-filters button span {
  color: var(--text-muted);
}

.image-filters button.active {
  background: var(--panel-3);
  color: var(--text-accent-muted);
}

.image-command-bar > .btn {
  margin-left: auto;
}

.image-tags {
  display: flex;
  min-width: 0;
  flex-direction: column;
  gap: 2px;
}

.image-tags > span:not(.tag) {
  display: block;
  max-width: 360px;
  overflow: hidden;
  color: var(--text-code);
  font-size: 12px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.image-digest {
  color: var(--text-dim);
  font-size: 12px;
}

.image-meta {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.image-meta strong {
  color: var(--text-dim);
  font-size: 12px;
  font-weight: 500;
}

.image-meta span {
  color: var(--text-muted);
  font-size: 11px;
}

.image-action-column {
  width: 1%;
  text-align: right !important;
  white-space: nowrap;
}

.table tbody tr.unused td:first-child {
  box-shadow: inset 3px 0 0 color-mix(in srgb, var(--warning) 55%, transparent);
}

.image-empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 8px;
  padding: 54px 20px;
  color: var(--text-muted);
  text-align: center;
}

.image-empty strong {
  color: var(--text-dim);
}

.image-empty span {
  font-size: 12px;
}

.image-empty-icon {
  display: grid;
  width: 52px;
  height: 52px;
  margin-bottom: 4px;
  place-items: center;
  border: 1px solid var(--border);
  border-radius: 16px;
  background: var(--primary-soft);
  color: var(--text-accent);
}

.image-skeleton {
  padding: 4px 16px;
}

.image-skeleton-row {
  display: flex;
  align-items: center;
  gap: 18px;
  height: 62px;
  border-bottom: 1px solid var(--border);
}

.skeleton {
  height: 12px;
  border-radius: 999px;
  background: linear-gradient(90deg, var(--skeleton-base), var(--skeleton-shine), var(--skeleton-base));
  background-size: 220% 100%;
  animation: image-shimmer 1.4s ease infinite;
}

.image-name {
  width: 28%;
}

.image-id {
  width: 14%;
}

.image-size {
  width: 20%;
}

.image-action {
  width: 10%;
  margin-left: auto;
}

.image-cards {
  display: none;
}

@keyframes image-shimmer {
  to {
    background-position: -220% 0;
  }
}

@media (max-width: 900px) {
  .image-command-bar {
    flex-wrap: wrap;
  }

  .image-search {
    width: 100%;
  }

  .image-filters {
    overflow-x: auto;
  }

  .image-command-bar > .btn {
    margin-left: auto;
  }
}

@media (max-width: 720px) {
  .images-page {
    padding: 14px 12px 28px;
  }

  .images-page .stats {
    grid-template-columns: repeat(3, minmax(105px, 1fr));
    overflow-x: auto;
  }

  .image-command-bar {
    align-items: stretch;
    padding: 8px;
    flex-direction: column;
  }

  .image-filter-note {
    text-align: right;
  }

  .image-filters {
    flex: 1;
  }

  .image-filters button {
    flex: 1;
  }

  .image-list {
    overflow: visible;
    border: 0;
    background: transparent;
    box-shadow: none;
  }

  .image-table {
    display: none;
  }

  .image-cards {
    display: flex;
    flex-direction: column;
    gap: 10px;
  }

  .image-card {
    display: flex;
    flex-direction: column;
    gap: 11px;
    padding: 13px;
    border: 1px solid var(--border);
    border-radius: 12px;
    background: var(--surface-card);
    box-shadow: 0 8px 24px var(--shadow-panel);
  }

  .image-card-head {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 10px;
  }

  .image-card .image-tags > span:not(.tag) {
    max-width: 220px;
  }

  .image-card-info {
    display: flex;
    flex-wrap: wrap;
    gap: 6px 12px;
    padding: 8px 9px;
    border-radius: 7px;
    background: var(--surface-code);
    color: var(--text-muted);
    font-size: 11px;
  }
}
</style>
