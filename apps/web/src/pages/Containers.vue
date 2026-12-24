<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue'
import type { CSSProperties } from 'vue'
import { useRoute } from 'vue-router'
import type { BatchInfo, ContainerDetail, ContainerInfo, TaskInfo, UpdateCheckMap } from '@docker-update-panel/shared'
import { api } from '../api'
import { formatTime } from '../utils/format'
import Modal from '../components/Modal.vue'
import { toast } from '../composables/toast'
import { confirmDialog } from '../composables/confirm'

const route = useRoute()
const list = ref<ContainerInfo[]>([])
const loading = ref(false)
const checking = ref(false)
const keyword = ref('')
const checkMap = ref<UpdateCheckMap>({})
const filter = ref<'all' | 'running' | 'stopped' | 'updatable'>('all')
const lastChecked = ref<number | null>(null)
const selectedIds = ref<string[]>([])

const isLocal = (row: ContainerInfo) => row.localImage || checkMap.value[row.id] === 'local'
const canUpdate = (row: ContainerInfo) => !isLocal(row) && checkMap.value[row.id] === 'updatable'
const updatableCount = computed(() => list.value.filter(canUpdate).length)
const runningCount = computed(() => list.value.filter((c) => c.state === 'running').length)
const stoppedCount = computed(() => list.value.length - runningCount.value)
const filterLabel = computed(
  () => ({ all: '全部容器', running: '运行中', stopped: '已停止', updatable: '可更新' })[filter.value],
)
const lastCheckedLabel = computed(() =>
  lastChecked.value
    ? `上次检测 ${new Date(lastChecked.value).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })}`
    : '尚未检测更新',
)

const stateType: Record<string, 'default' | 'info' | 'success' | 'warning' | 'error'> = {
  running: 'success',
  exited: 'default',
  paused: 'warning',
  restarting: 'info',
  created: 'info',
  dead: 'error',
}
const stateLabelMap: Record<string, string> = {
  running: '运行中',
  exited: '已停止',
  paused: '已暂停',
  restarting: '重启中',
  created: '已创建',
  dead: '异常',
}
const stateLabel = (state: string) => stateLabelMap[state] ?? state

const filtered = computed(() => {
  const kw = keyword.value.trim().toLowerCase()
  return list.value.filter((c) => {
    if (filter.value === 'running' && c.state !== 'running') return false
    if (filter.value === 'stopped' && c.state === 'running') return false
    if (filter.value === 'updatable' && !canUpdate(c)) return false
    if (!kw) return true
    return c.name.toLowerCase().includes(kw) || c.image.toLowerCase().includes(kw)
  })
})

const selectableRows = computed(() => filtered.value.filter((row) => canUpdate(row) && !row.updating))
const selectedCount = computed(() => selectedIds.value.length)
const allFilteredSelected = computed(
  () => selectableRows.value.length > 0 && selectableRows.value.every((row) => selectedIds.value.includes(row.id)),
)

function toggleSelect(id: string) {
  selectedIds.value = selectedIds.value.includes(id)
    ? selectedIds.value.filter((value) => value !== id)
    : [...selectedIds.value, id]
}

function toggleSelectAll() {
  if (allFilteredSelected.value) {
    const visible = new Set(selectableRows.value.map((row) => row.id))
    selectedIds.value = selectedIds.value.filter((id) => !visible.has(id))
    return
  }
  selectedIds.value = [...new Set([...selectedIds.value, ...selectableRows.value.map((row) => row.id)])]
}

function clearSelection() {
  selectedIds.value = []
}

watch(
  () => route.query.filter,
  (value) => {
    if (value === 'updatable') filter.value = 'updatable'
  },
  { immediate: true },
)

async function checkUpdates(notify = false) {
  checking.value = true
  let succeeded = false
  try {
    checkMap.value = await api.get<UpdateCheckMap>('/api/containers/check')
    window.dispatchEvent(
      new CustomEvent('container-updates-count', {
        detail: Object.values(checkMap.value).filter((value) => value === 'updatable').length,
      }),
    )
    succeeded = true
  } catch {
    checkMap.value = {}
  } finally {
    checking.value = false
    lastChecked.value = Date.now()
    if (notify) {
      if (succeeded) toast.success('更新检测完成')
      else toast.error('更新检测失败，请稍后重试')
    }
  }
}

async function load(silent = false) {
  let loaded = true
  if (!silent) loading.value = true
  try {
    list.value = await api.get<ContainerInfo[]>('/api/containers')
    const available = new Set(list.value.map((container) => container.id))
    selectedIds.value = selectedIds.value.filter((id) => available.has(id))
  } catch (err) {
    loaded = false
    if (!silent) toast.error(err instanceof Error ? err.message : '加载失败')
  } finally {
    if (!silent) loading.value = false
  }
  if (!silent) {
    if (list.value.some((c) => c.updating)) startBatchWatch()
    void checkUpdates()
  }
  return loaded
}

// 一键批量更新（后台执行）
const batchStarting = ref(false)
let batchTimer: ReturnType<typeof setTimeout> | null = null
let batchGeneration = 0

function stopBatchWatch() {
  batchGeneration++
  if (batchTimer) {
    clearTimeout(batchTimer)
    batchTimer = null
  }
}

function startBatchWatch() {
  stopBatchWatch()
  const generation = batchGeneration
  const tick = async () => {
    batchTimer = null
    const loaded = await load(true)
    if (generation !== batchGeneration) return
    if (loaded && !list.value.some((c) => c.updating)) {
      stopBatchWatch()
      toast.info('批量更新任务已结束')
      void checkUpdates()
      return
    }
    batchTimer = setTimeout(tick, loaded ? 1500 : 3000)
  }
  batchTimer = setTimeout(tick, 1500)
}

function pollBatch(batchId: string) {
  stopBatchWatch()
  const generation = batchGeneration
  const tick = async () => {
    batchTimer = null
    try {
      const [batch] = await Promise.all([api.get<BatchInfo>(`/api/batches/${batchId}`), load(true)])
      if (generation !== batchGeneration) return
      if (batch.status === 'running') {
        batchTimer = setTimeout(tick, 1500)
        return
      }
      stopBatchWatch()
      const result = `成功 ${batch.succeeded} 个，跳过 ${batch.skipped} 个，失败 ${batch.failed} 个`
      if (batch.failed > 0) toast.error(`批量更新结束：${result}`)
      else toast.success(`批量更新完成：${result}`)
      void checkUpdates()
    } catch (err) {
      if (generation !== batchGeneration) return
      if (err instanceof Error && err.message.includes('批量任务不存在或已过期')) {
        startBatchWatch()
        return
      }
      batchTimer = setTimeout(tick, 3000)
    }
  }
  void tick()
}

async function batchUpdate() {
  const ids = list.value
    .filter((container) => selectedIds.value.includes(container.id) && !container.updating)
    .map((container) => container.id)
  if (!ids.length || batchStarting.value) return
  batchStarting.value = true
  try {
    const res = await api.post<{
      batchId?: string
      started: number
      skippedSelf: boolean
      skippedLocal: number
      alreadyUpdating: number
      alreadyBusy: number
    }>(
      '/api/containers/update-batch',
      { ids },
    )
    if (res.started === 0) {
      const reasons: string[] = []
      if (res.alreadyUpdating > 0) reasons.push(`${res.alreadyUpdating} 个正在更新`)
      if (res.alreadyBusy > 0) reasons.push(`${res.alreadyBusy} 个正在执行其他操作`)
      if (res.skippedSelf) reasons.push('面板自身不支持批量更新，请单独更新')
      if (res.skippedLocal > 0) reasons.push(`已跳过 ${res.skippedLocal} 个本地构建镜像`)
      toast.info(reasons.join('；') || '没有可更新的容器')
      if (res.alreadyUpdating > 0) startBatchWatch()
      return
    }
    toast.info(`已开始后台更新 ${res.started} 个容器`)
    if (res.skippedSelf) toast.info('已跳过面板自身，请单独更新')
    if (res.skippedLocal) toast.info(`已跳过 ${res.skippedLocal} 个本地构建镜像`)
    if (res.alreadyBusy > 0) toast.info(`${res.alreadyBusy} 个容器正在执行其他操作，已跳过`)
    if (res.batchId) pollBatch(res.batchId)
    else startBatchWatch()
    clearSelection()
  } catch (err) {
    toast.error(err instanceof Error ? err.message : '批量更新失败')
  } finally {
    batchStarting.value = false
  }
}

const actionMenu = ref<{ row: ContainerInfo; style: CSSProperties } | null>(null)

function openActionMenu(row: ContainerInfo, event: MouseEvent) {
  if (row.updating) return
  const button = event.currentTarget as HTMLElement
  const rect = button.getBoundingClientRect()
  const mobile = window.innerWidth <= 720
  const style = mobile
    ? { left: '12px', right: '12px', bottom: '12px' }
    : {
        top: `${Math.min(rect.bottom + 6, window.innerHeight - 190)}px`,
        left: `${Math.max(12, Math.min(rect.right - 196, window.innerWidth - 208))}px`,
      }
  actionMenu.value = { row, style }
}

function closeActionMenu() {
  actionMenu.value = null
}

function handleKeydown(event: KeyboardEvent) {
  if (event.key !== 'Escape') return
  closeActionMenu()
  closeDetail()
}

function menuRestart() {
  const row = actionMenu.value?.row
  closeActionMenu()
  if (row) void doAction(row, 'restart')
}

function menuRename() {
  const row = actionMenu.value?.row
  closeActionMenu()
  if (row) openRename(row)
}

function menuRemove() {
  const row = actionMenu.value?.row
  closeActionMenu()
  if (row) void remove(row)
}

const detailVisible = ref(false)
const detailLoading = ref(false)
const detailTarget = ref<ContainerInfo | null>(null)
const detail = ref<ContainerDetail | null>(null)

async function loadDetail(row: ContainerInfo) {
  detailLoading.value = true
  try {
    detail.value = await api.get<ContainerDetail>(`/api/container/${encodeURIComponent(row.id)}`)
  } catch (err) {
    toast.error(err instanceof Error ? err.message : '加载容器详情失败')
  } finally {
    detailLoading.value = false
  }
}

function openDetail(row: ContainerInfo) {
  detailTarget.value = row
  detail.value = null
  detailVisible.value = true
  void loadDetail(row)
}

function closeDetail() {
  detailVisible.value = false
}

function updateFromDetail() {
  const row = detailTarget.value
  if (!row) return
  detailVisible.value = false
  openUpdate(row)
}

async function doAction(row: ContainerInfo, action: 'start' | 'stop' | 'restart') {
  try {
    await api.post(`/api/container/${row.id}/${action}`)
    toast.success(action === 'start' ? '已启动' : action === 'stop' ? '已停止' : '已重启')
    await load()
    if (detailVisible.value && detailTarget.value?.id === row.id) await loadDetail(row)
  } catch (err) {
    toast.error(err instanceof Error ? err.message : '操作失败')
  }
}

async function remove(row: ContainerInfo) {
  if (!(await confirmDialog({ title: '删除容器', content: `确定删除容器 ${row.name}？该操作不可恢复。`, danger: true }))) return
  try {
    await api.del(`/api/container/${row.id}`)
    toast.success('容器已删除')
    if (detailTarget.value?.id === row.id) closeDetail()
    await load()
  } catch (err) {
    toast.error(err instanceof Error ? err.message : '删除失败')
  }
}

// 重命名
const renameVisible = ref(false)
const renameTarget = ref<ContainerInfo | null>(null)
const newName = ref('')
const renameLoading = ref(false)

function openRename(row: ContainerInfo) {
  closeDetail()
  renameTarget.value = row
  newName.value = row.name
  renameVisible.value = true
}

async function submitRename() {
  if (!renameTarget.value || !newName.value.trim()) return
  renameLoading.value = true
  try {
    await api.post(`/api/container/${renameTarget.value.id}/rename`, { newName: newName.value.trim() })
    toast.success('重命名成功')
    renameVisible.value = false
    await load()
  } catch (err) {
    toast.error(err instanceof Error ? err.message : '重命名失败')
  } finally {
    renameLoading.value = false
  }
}

// 更新
const updateVisible = ref(false)
const updateTarget = ref<ContainerInfo | null>(null)
const targetImage = ref('')
const updateStarting = ref(false)
const task = ref<TaskInfo | null>(null)
const selfUpdating = ref(false)
const restarting = ref(false)
const logBox = ref<HTMLElement | null>(null)
const logsExpanded = ref(false)
let timer: ReturnType<typeof setTimeout> | null = null
let pollGeneration = 0

const targetImagePreview = computed(() => targetImage.value.trim() || updateTarget.value?.image || '保持当前镜像')
const updateSteps = computed(() => {
  const current = task.value
  if (!current) return []
  const logs = current.logs
  const has = (text: string) => logs.some((line) => line.includes(text))
  let completed = 0
  if (has('清理') || has('旧容器已删除') || has('新容器已启动') || has('旧容器原本未运行')) completed = 3
  else if (has('新容器已创建')) completed = 2
  else if (has('创建新容器') || has('替换容器') || has('停止旧容器')) completed = 1
  if (current.skipped) completed = 1
  if (current.status === 'success' && !current.skipped) completed = 4
  return ['拉取镜像', '重建容器', '切换并启动', '清理旧资源'].map((label, index) => {
    let state: 'pending' | 'active' | 'done' | 'error' = 'pending'
    if (index < completed) state = 'done'
    else if (index === completed) {
      if (current.status === 'error') state = 'error'
      else if (current.status === 'running') state = 'active'
    }
    return { label, state }
  })
})

function stopPolling() {
  pollGeneration++
  if (timer) {
    clearTimeout(timer)
    timer = null
  }
}

watch(updateVisible, (visible) => {
  if (!visible) stopPolling()
})

function openUpdate(row: ContainerInfo) {
  updateTarget.value = row
  targetImage.value = isLocal(row) || row.image.startsWith('sha256:') ? '' : row.image
  task.value = null
  selfUpdating.value = false
  restarting.value = false
  logsExpanded.value = false
  updateVisible.value = true
}

async function scrollLog() {
  await nextTick()
  if (logBox.value) logBox.value.scrollTop = logBox.value.scrollHeight
}

function pollTask(taskId: string) {
  stopPolling()
  const generation = pollGeneration
  const tick = async () => {
    timer = null
    try {
      const t = await api.get<TaskInfo>(`/api/progress/${taskId}`)
      if (generation !== pollGeneration) return
      task.value = t
      await scrollLog()
      if (generation !== pollGeneration) return
      if (t.status !== 'running') {
        stopPolling()
        if (t.status === 'success' && t.skipped) {
          restarting.value = false
          if (selfUpdating.value) selfUpdating.value = false
          toast.info('镜像已是最新，无需更新')
          await load(true)
        } else if (selfUpdating.value && t.status === 'success') {
          restarting.value = true
          toast.info('面板正在重启更新，请稍后手动刷新页面')
        } else if (t.status === 'success') {
          toast.success('容器更新完成')
          await load()
        } else {
          logsExpanded.value = true
          toast.error(t.error ?? '更新失败')
          await load(true)
        }
        return
      }
      timer = setTimeout(tick, 800)
    } catch (err) {
      if (generation !== pollGeneration) return
      stopPolling()
      if (selfUpdating.value) {
        restarting.value = true
        toast.info('面板正在重启更新，请稍后手动刷新页面')
      } else {
        toast.error(err instanceof Error ? err.message : '查询进度失败')
        void load(true)
      }
    }
  }
  void tick()
}

async function startUpdate() {
  if (!updateTarget.value) return
  updateStarting.value = true
  try {
    const res = await api.post<{ taskId: string; self?: boolean }>(`/api/container/${updateTarget.value.id}/update`, {
      imageNameAndTag: targetImage.value.trim() || undefined,
    })
    selfUpdating.value = res.self === true
    restarting.value = false
    const row = list.value.find((c) => c.id === updateTarget.value?.id)
    if (row) row.updating = true
    task.value = { taskId: res.taskId, status: 'running', logs: [], createdAt: Date.now() }
    logsExpanded.value = false
    pollTask(res.taskId)
  } catch (err) {
    toast.error(err instanceof Error ? err.message : '提交更新失败')
  } finally {
    updateStarting.value = false
  }
}

onMounted(() => {
  window.addEventListener('keydown', handleKeydown)
  void load()
})
onUnmounted(() => {
  window.removeEventListener('keydown', handleKeydown)
  stopPolling()
  stopBatchWatch()
})
</script>

<template>
  <div class="page container-page">
    <div class="content-heading">
      <div class="heading-copy">
        <span class="eyebrow">Docker Engine</span>
        <h1>容器 <span class="heading-count">{{ list.length }}</span></h1>
        <p>查看运行状态、检查镜像更新并控制容器生命周期。</p>
      </div>
      <div class="heading-actions">
        <button class="btn btn-sm" :disabled="checking || loading" @click="checkUpdates(true)">
          <span v-if="checking" class="spinner" />
          {{ checking ? '检测中' : '检测更新' }}
        </button>
        <button class="btn btn-sm" :disabled="loading" @click="load()">
          <span v-if="loading" class="spinner" />
          刷新
        </button>
      </div>
    </div>

    <div class="summary-strip" aria-label="容器统计">
      <button :class="{ active: filter === 'all' }" @click="filter = 'all'">
        <span>全部</span><strong>{{ list.length }}</strong>
      </button>
      <button :class="{ active: filter === 'running' }" @click="filter = 'running'">
        <span><i class="summary-dot success" />运行中</span><strong>{{ runningCount }}</strong>
      </button>
      <button :class="{ active: filter === 'stopped' }" @click="filter = 'stopped'">
        <span><i class="summary-dot muted" />已停止</span><strong>{{ stoppedCount }}</strong>
      </button>
      <button :class="{ active: filter === 'updatable', alert: updatableCount > 0 }" @click="filter = 'updatable'">
        <span><i class="summary-dot primary" />可更新</span><strong>{{ updatableCount }}</strong>
      </button>
    </div>

    <div class="command-bar">
      <div class="command-left">
        <label class="search-box">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true">
            <circle cx="11" cy="11" r="7" />
            <path d="m20 20-4-4" />
          </svg>
          <input v-model="keyword" class="search-input" placeholder="搜索容器名称或镜像" />
        </label>
        <span class="active-filter">当前：<strong>{{ filterLabel }}</strong></span>
      </div>
      <span class="check-meta">{{ lastCheckedLabel }}</span>
    </div>

    <div v-if="selectedCount > 0" class="selection-bar">
      <span>已选择 <strong>{{ selectedCount }}</strong> 个可更新容器</span>
      <div>
        <button class="btn btn-sm btn-ghost" @click="clearSelection">清除选择</button>
        <button class="btn btn-sm btn-primary" :disabled="batchStarting" @click="batchUpdate">
          <span v-if="batchStarting" class="spinner" />
          批量更新
        </button>
      </div>
    </div>

    <div class="table-wrap container-list">
      <div v-if="loading && list.length === 0" class="skeleton-list" aria-label="正在加载容器">
        <div v-for="n in 5" :key="n" class="skeleton-row">
          <span class="skeleton skeleton-check" />
          <span class="skeleton skeleton-main" />
          <span class="skeleton skeleton-medium" />
          <span class="skeleton skeleton-short" />
        </div>
      </div>
      <div v-else-if="filtered.length === 0" class="empty-state">
        <div class="empty-icon">
          <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6">
            <path d="M12 2 3 7v10l9 5 9-5V7l-9-5Z" />
            <path d="M3 7l9 5 9-5M12 12v10" />
          </svg>
        </div>
        <strong>{{ keyword || filter !== 'all' ? '没有符合条件的容器' : '还没有容器' }}</strong>
        <span>{{ keyword || filter !== 'all' ? '尝试调整搜索内容或筛选条件' : '连接到 Docker 后，容器会显示在这里' }}</span>
        <button v-if="keyword || filter !== 'all'" class="btn btn-sm" @click="keyword = ''; filter = 'all'">清除筛选</button>
      </div>
      <template v-else>
        <div class="table-scroll desktop-table">
          <table class="table container-table">
            <thead>
              <tr>
                <th class="check-column">
                  <input
                    type="checkbox"
                    class="row-checkbox"
                    :checked="allFilteredSelected"
                    :indeterminate.prop="selectedCount > 0 && !allFilteredSelected"
                    :disabled="selectableRows.length === 0"
                    aria-label="选择当前列表中所有可更新容器"
                    @change="toggleSelectAll"
                  />
                </th>
                <th>容器</th>
                <th>镜像</th>
                <th>运行状态</th>
                <th>更新状态</th>
                <th class="actions-column">操作</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="row in filtered" :key="row.id" :class="{ 'row-updating': row.updating, selected: selectedIds.includes(row.id) }">
                <td class="check-column">
                  <input
                    type="checkbox"
                    class="row-checkbox"
                    :checked="selectedIds.includes(row.id)"
                    :disabled="!canUpdate(row) || row.updating"
                    :title="canUpdate(row) ? '选择用于批量更新' : '只有可更新容器可以批量选择'"
                    :aria-label="`选择 ${row.name}`"
                    @change="toggleSelect(row.id)"
                  />
                </td>
                <td>
                  <button class="container-link" type="button" @click="openDetail(row)">
                    <span class="identity-mark" :class="stateType[row.state] ?? 'default'" />
                    <span class="identity-text">
                      <span class="cell-main" :title="row.name">{{ row.name }}</span>
                      <span class="cell-sub mono">{{ row.id.slice(0, 12) }}</span>
                    </span>
                    <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m9 18 6-6-6-6" /></svg>
                  </button>
                </td>
                <td>
                  <span class="image-ref mono" :title="row.image">{{ row.image }}</span>
                </td>
                <td>
                  <span class="runtime-state" :class="stateType[row.state] ?? 'default'" :title="row.status">
                    <i />{{ stateLabel(row.state) }}
                  </span>
                </td>
                <td>
                  <span v-if="row.updating" class="tag tag-info update-tag"><span class="mini-spinner" />更新中</span>
                  <span v-else-if="isLocal(row)" class="tag tag-default" title="本地构建镜像可在更新时手动填写镜像">本地镜像</span>
                  <span v-else-if="!checking && checkMap[row.id] === 'unknown'" class="tag tag-default">无法检测</span>
                  <span v-else-if="checkMap[row.id] === 'updatable'" class="tag tag-success">可更新</span>
                  <span v-else-if="checkMap[row.id] === 'latest'" class="tag tag-default">已是最新</span>
                  <span v-else class="tag tag-default">等待检测</span>
                </td>
                <td class="actions-column">
                  <div class="row-actions">
                    <button
                      class="btn btn-sm"
                      :class="canUpdate(row) ? 'btn-soft-primary' : 'btn-ghost'"
                      :disabled="row.updating"
                      @click.stop="openUpdate(row)"
                    >
                      更新
                    </button>
                    <button
                      class="btn btn-sm"
                      :class="row.state === 'running' ? 'btn-ghost' : 'btn-soft-success'"
                      :disabled="row.updating"
                      @click.stop="doAction(row, row.state === 'running' ? 'stop' : 'start')"
                    >
                      {{ row.state === 'running' ? '停止' : '启动' }}
                    </button>
                    <button class="btn btn-sm btn-ghost more-button" :disabled="row.updating" @click.stop="openActionMenu(row, $event)">
                      更多
                    </button>
                  </div>
                </td>
              </tr>
            </tbody>
          </table>
        </div>

        <div class="mobile-cards">
          <article
            v-for="row in filtered"
            :key="row.id"
            class="container-card"
            :class="{ updating: row.updating, selected: selectedIds.includes(row.id) }"
          >
            <div class="card-head">
              <button class="container-link" type="button" @click="openDetail(row)">
                <span class="identity-mark" :class="stateType[row.state] ?? 'default'" />
                <span class="identity-text">
                  <span class="cell-main">{{ row.name }}</span>
                  <span class="cell-sub mono">{{ row.id.slice(0, 12) }}</span>
                </span>
              </button>
              <label class="card-select" title="选择用于批量更新">
                <input
                  type="checkbox"
                  class="row-checkbox"
                  :checked="selectedIds.includes(row.id)"
                  :disabled="!canUpdate(row) || row.updating"
                  @change="toggleSelect(row.id)"
                />
              </label>
            </div>
            <div class="card-image mono" :title="row.image">{{ row.image }}</div>
            <div class="card-meta">
              <span class="runtime-state" :class="stateType[row.state] ?? 'default'"><i />{{ stateLabel(row.state) }}</span>
              <span v-if="row.updating" class="tag tag-info update-tag"><span class="mini-spinner" />更新中</span>
              <span v-else-if="checkMap[row.id] === 'updatable'" class="tag tag-success">可更新</span>
              <span v-else-if="checkMap[row.id] === 'latest'" class="tag tag-default">已是最新</span>
              <span v-else-if="isLocal(row)" class="tag tag-default">本地镜像</span>
              <span v-else class="tag tag-default">等待检测</span>
            </div>
            <div class="card-actions">
              <button class="btn btn-sm" :class="canUpdate(row) ? 'btn-soft-primary' : 'btn-ghost'" :disabled="row.updating" @click="openUpdate(row)">更新</button>
              <button
                class="btn btn-sm"
                :class="row.state === 'running' ? 'btn-ghost' : 'btn-soft-success'"
                :disabled="row.updating"
                @click="doAction(row, row.state === 'running' ? 'stop' : 'start')"
              >
                {{ row.state === 'running' ? '停止' : '启动' }}
              </button>
              <button class="btn btn-sm btn-ghost" :disabled="row.updating" @click="openActionMenu(row, $event)">更多</button>
            </div>
          </article>
        </div>
      </template>
    </div>

    <Teleport to="body">
      <div v-if="detailVisible && detailTarget" class="drawer-layer" @click.self="closeDetail">
        <aside class="container-drawer" aria-label="容器详情">
          <header class="drawer-header">
            <div class="drawer-title">
              <span class="drawer-icon">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true">
                  <path d="M12 2 3 7v10l9 5 9-5V7l-9-5Z" />
                  <path d="M3 7l9 5 9-5M12 12v10" />
                </svg>
              </span>
              <div>
                <span class="eyebrow">容器详情</span>
                <h2>{{ detailTarget.name }}</h2>
              </div>
            </div>
            <button class="drawer-close" type="button" aria-label="关闭详情" @click="closeDetail">×</button>
          </header>

          <div class="drawer-body">
            <div v-if="detailLoading" class="drawer-loading">
              <span class="skeleton drawer-skeleton wide" />
              <span class="skeleton drawer-skeleton" />
              <span class="skeleton drawer-skeleton short" />
            </div>
            <template v-else-if="detail">
              <section class="detail-hero">
                <div>
                  <span class="runtime-state" :class="stateType[detail.state] ?? 'default'">
                    <i />{{ stateLabel(detail.state) }}
                  </span>
                  <p>创建于 {{ formatTime(detail.created) }} · 已重启 {{ detail.restartCount }} 次</p>
                </div>
                <span v-if="checkMap[detail.id] === 'updatable'" class="tag tag-success">发现新版本</span>
                <span v-else-if="isLocal(detail)" class="tag tag-default">本地镜像</span>
                <span v-else class="tag tag-default">镜像已是最新</span>
              </section>

              <section class="detail-section">
                <h3>基本信息</h3>
                <dl class="detail-list">
                  <div><dt>镜像</dt><dd class="mono">{{ detail.image }}</dd></div>
                  <div><dt>容器 ID</dt><dd class="mono">{{ detail.id.slice(0, 20) }}</dd></div>
                  <div><dt>启动时间</dt><dd>{{ detail.startedAt ? new Date(detail.startedAt).toLocaleString('zh-CN') : '—' }}</dd></div>
                  <div><dt>启动命令</dt><dd class="mono">{{ detail.command.join(' ') || '—' }}</dd></div>
                </dl>
              </section>

              <section class="detail-section">
                <h3>端口映射</h3>
                <div v-if="detail.ports.length" class="detail-chips">
                  <span v-for="port in detail.ports" :key="`${port.hostIp ?? ''}:${port.hostPort ?? ''}:${port.containerPort}/${port.protocol}`" class="detail-chip mono">
                    {{ port.hostPort ? `${port.hostIp || '0.0.0.0'}:${port.hostPort} → ` : '' }}{{ port.containerPort }}/{{ port.protocol }}
                  </span>
                </div>
                <p v-else class="detail-empty">未配置端口映射</p>
              </section>

              <section class="detail-section">
                <h3>挂载与网络</h3>
                <div class="detail-chips">
                  <span v-for="network in detail.networks" :key="network" class="detail-chip">网络 · {{ network }}</span>
                </div>
                <div v-if="detail.mounts.length" class="mount-list">
                  <div v-for="mount in detail.mounts" :key="`${mount.source}:${mount.destination}`" class="mount-row">
                    <span class="mono">{{ mount.source }}</span>
                    <span>→</span>
                    <span class="mono">{{ mount.destination }}</span>
                    <small>{{ mount.readOnly ? '只读' : '读写' }}</small>
                  </div>
                </div>
                <p v-else class="detail-empty">未配置数据卷或目录挂载</p>
              </section>
            </template>
            <div v-else class="drawer-empty">暂时无法读取容器详情</div>
          </div>

          <footer class="drawer-footer">
            <button class="btn btn-soft-primary" :disabled="detailTarget.updating" @click="updateFromDetail">更新容器</button>
            <button class="btn" :disabled="detailTarget.updating" @click="doAction(detailTarget, detailTarget.state === 'running' ? 'stop' : 'start')">
              {{ detailTarget.state === 'running' ? '停止' : '启动' }}
            </button>
            <button class="btn btn-ghost" :disabled="detailTarget.updating" @click="doAction(detailTarget, 'restart')">重启</button>
            <button class="btn btn-ghost" :disabled="detailTarget.updating" @click="openRename(detailTarget)">重命名</button>
            <button class="btn btn-ghost-danger" :disabled="detailTarget.updating" @click="remove(detailTarget)">删除</button>
          </footer>
        </aside>
      </div>
    </Teleport>

    <Teleport to="body">
      <div v-if="actionMenu" class="action-menu-layer" @click.self="closeActionMenu">
        <div class="action-menu" :style="actionMenu.style" role="menu">
          <div class="action-menu-heading">
            <span>{{ actionMenu.row.name }}</span>
            <small class="mono">{{ actionMenu.row.id.slice(0, 12) }}</small>
          </div>
          <button role="menuitem" @click="menuRestart"><span>重启容器</span><small>保持现有配置重新启动</small></button>
          <button role="menuitem" @click="menuRename"><span>重命名</span><small>修改容器名称</small></button>
          <button class="danger" role="menuitem" @click="menuRemove"><span>删除容器</span><small>此操作不可恢复</small></button>
        </div>
      </div>
    </Teleport>

    <Modal v-model:show="updateVisible" title="更新容器" :width="620">
      <div v-if="updateTarget" class="update-dialog">
        <div class="update-summary">
          <div class="summary-block">
            <span class="summary-label">当前容器</span>
            <strong>{{ updateTarget.name }}</strong>
            <code>{{ updateTarget.image }}</code>
          </div>
          <span class="summary-arrow">→</span>
          <div class="summary-block target">
            <span class="summary-label">更新目标</span>
            <strong>{{ targetImagePreview }}</strong>
            <small>保留端口、挂载和环境变量</small>
          </div>
        </div>
        <div class="form-field">
          <label for="target-image">目标镜像与标签</label>
          <input
            id="target-image"
            v-model="targetImage"
            class="input"
            :placeholder="updateTarget.image.startsWith('sha256:') ? '例如 nginx:latest' : updateTarget.image"
            :disabled="task?.status === 'running' || restarting"
          />
          <small>留空时使用容器当前的镜像名称。</small>
        </div>
        <div v-if="task" class="task-panel">
          <div class="task-head">
            <div>
              <span class="summary-label">更新进度</span>
              <strong v-if="restarting">面板正在重启</strong>
              <strong v-else-if="task.status === 'running'">正在处理容器</strong>
              <strong v-else-if="task.status === 'success' && task.skipped">镜像已是最新</strong>
              <strong v-else-if="task.status === 'success'">更新完成</strong>
              <strong v-else>更新失败</strong>
            </div>
            <span class="tag" :class="restarting ? 'tag-warning' : task.status === 'running' ? 'tag-info' : task.status === 'success' ? (task.skipped ? 'tag-info' : 'tag-success') : 'tag-error'">
              {{ restarting ? '重启中' : task.status === 'running' ? '进行中' : task.status === 'success' ? (task.skipped ? '无需更新' : '成功') : '失败' }}
            </span>
          </div>
          <div v-if="!task.skipped" class="update-steps">
            <div v-for="(step, index) in updateSteps" :key="step.label" class="update-step" :class="step.state">
              <span class="step-index"><span v-if="step.state === 'done'">✓</span><span v-else-if="step.state === 'error'">!</span><span v-else>{{ index + 1 }}</span></span>
              <span>{{ step.label }}</span>
            </div>
          </div>
          <div v-else class="task-message success">当前镜像已经是最新版本，无需重建容器。</div>
          <div v-if="restarting" class="task-message warning">辅助容器正在接管更新，请稍后手动刷新页面。</div>
          <div v-else-if="task.status === 'error'" class="task-message error">{{ task.error ?? '更新失败' }}</div>
          <button class="log-toggle" @click="logsExpanded = !logsExpanded"><span>{{ logsExpanded ? '收起详细日志' : '查看详细日志' }}</span><small>{{ task.logs.length }} 条</small></button>
          <div v-show="logsExpanded" ref="logBox" class="log-box">{{ task.logs.join('\n') || '等待日志...' }}</div>
        </div>
        <div v-else class="update-note">拉取镜像后会对比镜像 ID；没有变化时不会重建容器。更新失败会自动恢复旧容器。</div>
      </div>
      <template #footer>
        <button class="btn" @click="updateVisible = false">关闭</button>
        <button class="btn btn-primary" :disabled="updateStarting || task?.status === 'running' || restarting" @click="startUpdate">
          <span v-if="updateStarting" class="spinner" />{{ task?.status === 'error' ? '重试更新' : '开始更新' }}
        </button>
      </template>
    </Modal>

    <Modal v-model:show="renameVisible" title="重命名容器" :width="420">
      <div class="rename-content">
        <label for="rename-input">新的容器名称</label>
        <input id="rename-input" v-model="newName" class="input" placeholder="输入容器名称" @keyup.enter="submitRename" />
        <small>名称只能包含字母、数字以及 <code>_ . -</code>。</small>
      </div>
      <template #footer>
        <button class="btn" @click="renameVisible = false">取消</button>
        <button class="btn btn-primary" :disabled="renameLoading" @click="submitRename"><span v-if="renameLoading" class="spinner" />确定重命名</button>
      </template>
    </Modal>
  </div>
</template>

<style scoped>
.container-page {
  min-width: 0;
}

.stat-hint {
  color: var(--text-muted);
  font-size: 11px;
}

.command-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 12px;
  padding: 10px;
  border: 1px solid var(--border);
  border-radius: var(--radius-lg);
  background: var(--surface-command);
}

.command-left,
.command-actions {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}

.command-left {
  flex: 1;
}

.search-box {
  display: flex;
  align-items: center;
  gap: 8px;
  width: min(300px, 100%);
  height: 34px;
  padding: 0 10px;
  border: 1px solid var(--border);
  border-radius: var(--radius);
  background: var(--surface-input);
  color: var(--text-muted);
  transition: border-color 0.15s, box-shadow 0.15s;
}

.search-box:focus-within {
  border-color: color-mix(in srgb, var(--primary) 55%, transparent);
  box-shadow: 0 0 0 3px var(--focus-ring);
}

.search-input {
  width: 100%;
  min-width: 0;
  border: 0;
  outline: 0;
  background: transparent;
  color: var(--text);
  font: inherit;
}

.search-input::placeholder {
  color: var(--text-muted);
}

.segmented {
  display: flex;
  gap: 3px;
  padding: 3px;
  border: 1px solid var(--border);
  border-radius: 9px;
  background: var(--surface-soft);
}

.segmented button {
  border: 0;
  border-radius: 6px;
  padding: 5px 9px;
  background: transparent;
  color: var(--text-dim);
  font: inherit;
  font-size: 12px;
  cursor: pointer;
  white-space: nowrap;
}

.segmented button span {
  margin-left: 2px;
  color: var(--text-muted);
  font-variant-numeric: tabular-nums;
}

.segmented button:hover {
  color: var(--text);
}

.segmented button.active {
  background: var(--panel-3);
  color: var(--text-accent-muted);
  box-shadow: inset 0 0 0 1px var(--border-light);
}

.actions-column {
  width: 1%;
  white-space: nowrap;
  text-align: right !important;
}

.row-actions {
  display: flex;
  justify-content: flex-end;
  gap: 6px;
}

.more-button {
  min-width: 52px;
}

.container-identity {
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 165px;
}

.identity-mark {
  width: 3px;
  height: 28px;
  border-radius: 999px;
  background: var(--text-muted);
  flex: 0 0 auto;
}

.identity-mark.success {
  background: var(--success);
  box-shadow: 0 0 10px color-mix(in srgb, var(--success) 30%, transparent);
}

.identity-mark.info {
  background: var(--primary);
}

.identity-mark.warning {
  background: var(--warning);
}

.identity-mark.error {
  background: var(--danger);
}

.identity-text {
  min-width: 0;
}

.image-ref {
  display: block;
  max-width: 270px;
  overflow: hidden;
  color: var(--text-image);
  font-size: 12px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.runtime-state {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  color: var(--text-dim);
  font-size: 12px;
  white-space: nowrap;
}

.runtime-state i {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: currentColor;
}

.runtime-state.success {
  color: var(--success-text);
}

.runtime-state.info {
  color: var(--text-accent);
}

.runtime-state.warning {
  color: var(--warning-text);
}

.runtime-state.error {
  color: var(--danger-text);
}

.row-updating td {
  background: var(--surface-hover) !important;
}

.row-updating td:first-child {
  box-shadow: inset 3px 0 0 var(--primary);
}

.update-tag {
  display: inline-flex;
  align-items: center;
  gap: 5px;
}

.mini-spinner {
  width: 10px;
  height: 10px;
  border: 1.5px solid currentColor;
  border-right-color: transparent;
  border-radius: 50%;
  animation: spin 0.7s linear infinite;
}

.skeleton-list {
  padding: 4px 16px;
}

.skeleton-row {
  display: flex;
  align-items: center;
  gap: 16px;
  height: 62px;
  border-bottom: 1px solid var(--border);
}

.skeleton-row:last-child {
  border-bottom: 0;
}

.skeleton {
  height: 12px;
  border-radius: 999px;
  background: linear-gradient(90deg, var(--skeleton-base), var(--skeleton-shine), var(--skeleton-base));
  background-size: 220% 100%;
  animation: shimmer 1.4s ease infinite;
}

.skeleton-avatar {
  width: 3px;
  height: 28px;
}

.skeleton-main {
  width: 22%;
}

.skeleton-medium {
  width: 28%;
}

.skeleton-short {
  width: 12%;
  margin-left: auto;
}

.empty-state {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 8px;
  padding: 54px 20px;
  color: var(--text-muted);
  text-align: center;
}

.empty-state strong {
  color: var(--text-dim);
  font-size: 14px;
}

.empty-state span {
  font-size: 12px;
}

.empty-icon {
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

.mobile-cards {
  display: none;
}

.action-menu-layer {
  position: fixed;
  inset: 0;
  z-index: 120;
}

.action-menu {
  position: fixed;
  width: 196px;
  padding: 6px;
  overflow: hidden;
  border: 1px solid var(--border-light);
  border-radius: 12px;
  background: var(--menu-bg);
  box-shadow: var(--shadow-panel);
}

.action-menu-heading {
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding: 8px 10px 10px;
  border-bottom: 1px solid var(--border);
  margin-bottom: 4px;
}

.action-menu-heading span {
  overflow: hidden;
  font-size: 12px;
  font-weight: 600;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.action-menu-heading small {
  color: var(--text-muted);
  font-size: 10px;
}

.action-menu button {
  display: flex;
  width: 100%;
  flex-direction: column;
  gap: 1px;
  padding: 9px 10px;
  border: 0;
  border-radius: 8px;
  background: transparent;
  color: var(--text);
  font: inherit;
  text-align: left;
  cursor: pointer;
}

.action-menu button:hover {
  background: var(--panel-3);
}

.action-menu button span {
  font-size: 13px;
}

.action-menu button small {
  color: var(--text-muted);
  font-size: 11px;
}

.action-menu button.danger {
  color: var(--danger-text);
}

.action-menu button.danger:hover {
  background: var(--danger-soft);
}

.update-dialog {
  display: flex;
  flex-direction: column;
  gap: 16px;
}

.update-summary {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto minmax(0, 1fr);
  align-items: stretch;
  gap: 10px;
}

.summary-block {
  display: flex;
  min-width: 0;
  flex-direction: column;
  gap: 5px;
  padding: 12px 13px;
  border: 1px solid var(--border);
  border-radius: 10px;
  background: var(--surface-soft);
}

.summary-block.target {
  border-color: color-mix(in srgb, var(--primary) 24%, transparent);
  background: var(--primary-soft);
}

.summary-block strong {
  overflow: hidden;
  font-size: 13px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.summary-block code {
  overflow: hidden;
  color: var(--text-dim);
  font-size: 11px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.summary-label {
  color: var(--text-muted);
  font-size: 11px;
}

.summary-block small {
  color: var(--text-muted);
  font-size: 11px;
}

.summary-arrow {
  display: grid;
  place-items: center;
  color: var(--text-muted);
}

.form-field small,
.rename-content small {
  color: var(--text-muted);
  font-size: 11px;
}

.task-panel {
  padding: 14px;
  border: 1px solid var(--border);
  border-radius: 12px;
  background: var(--surface-deep);
}

.task-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 14px;
}

.task-head > div {
  display: flex;
  flex-direction: column;
  gap: 3px;
}

.task-head strong {
  font-size: 14px;
}

.update-steps {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 8px;
  margin-bottom: 12px;
}

.update-step {
  display: flex;
  align-items: center;
  gap: 7px;
  color: var(--text-muted);
  font-size: 11px;
}

.step-index {
  display: grid;
  width: 22px;
  height: 22px;
  flex: 0 0 auto;
  place-items: center;
  border: 1px solid var(--border-light);
  border-radius: 50%;
  background: var(--panel);
  font-size: 10px;
}

.update-step.done {
  color: var(--text-dim);
}

.update-step.done .step-index {
  border-color: color-mix(in srgb, var(--success) 35%, transparent);
  background: var(--success-soft);
  color: var(--success-text);
}

.update-step.active {
  color: var(--text-accent);
}

.update-step.active .step-index {
  border-color: color-mix(in srgb, var(--primary) 55%, transparent);
  background: var(--primary-soft-hover);
  color: var(--text-accent);
  box-shadow: 0 0 0 4px var(--focus-ring);
}

.update-step.error {
  color: var(--danger-text);
}

.update-step.error .step-index {
  border-color: color-mix(in srgb, var(--danger) 45%, transparent);
  background: var(--danger-soft);
  color: var(--danger-text);
}

.task-message {
  margin-bottom: 10px;
  padding: 9px 11px;
  border-radius: 8px;
  font-size: 12px;
}

.task-message.success {
  background: var(--success-soft);
  color: var(--success-text);
}

.task-message.warning {
  background: var(--warning-soft);
  color: var(--warning-text);
}

.task-message.error {
  background: var(--danger-soft);
  color: var(--danger-text);
}

.log-toggle {
  display: flex;
  width: 100%;
  align-items: center;
  justify-content: space-between;
  margin: 4px 0 8px;
  padding: 0;
  border: 0;
  background: transparent;
  color: var(--text-dim);
  font: inherit;
  font-size: 12px;
  cursor: pointer;
}

.log-toggle:hover {
  color: var(--text);
}

.log-toggle small {
  color: var(--text-muted);
}

.update-note {
  padding: 11px 12px;
  border: 1px dashed var(--border-light);
  border-radius: 10px;
  color: var(--text-muted);
  font-size: 12px;
}

.rename-content {
  display: flex;
  flex-direction: column;
  gap: 7px;
}

.rename-content label {
  color: var(--text-dim);
  font-size: 12px;
}

.rename-content code {
  color: var(--text-dim);
}

@keyframes shimmer {
  to {
    background-position: -220% 0;
  }
}

@media (max-width: 1080px) {
  .command-bar {
    align-items: stretch;
    flex-direction: column;
  }

  .command-actions {
    justify-content: flex-end;
  }

  .segmented {
    margin-left: auto;
  }
}

@media (max-width: 720px) {
  .container-page {
    padding: 14px 12px 28px;
  }

  .container-page .stats {
    grid-template-columns: repeat(3, minmax(105px, 1fr));
    overflow-x: auto;
    padding-bottom: 2px;
  }

  .command-bar {
    padding: 8px;
  }

  .command-left {
    align-items: stretch;
    flex-direction: column;
  }

  .search-box {
    width: 100%;
  }

  .segmented {
    margin-left: 0;
    overflow-x: auto;
  }

  .segmented button {
    flex: 1;
  }

  .command-actions {
    display: grid;
    grid-template-columns: 1fr 1fr 1.35fr;
  }

  .command-actions .btn {
    justify-content: center;
    padding-inline: 8px;
  }

  .container-list {
    overflow: visible;
    border: 0;
    background: transparent;
    box-shadow: none;
  }

  .desktop-table {
    display: none;
  }

  .mobile-cards {
    display: flex;
    flex-direction: column;
    gap: 10px;
  }

  .container-card {
    display: flex;
    flex-direction: column;
    gap: 11px;
    padding: 13px;
    border: 1px solid var(--border);
    border-radius: 12px;
    background: var(--surface-card);
    box-shadow: 0 8px 24px var(--shadow-panel);
  }

  .container-card.updating {
    border-color: color-mix(in srgb, var(--primary) 42%, transparent);
    box-shadow: inset 3px 0 0 var(--primary), 0 8px 24px var(--shadow-panel);
  }

  .card-head,
  .card-meta,
  .card-actions {
    display: flex;
    align-items: center;
  }

  .card-head,
  .card-meta {
    justify-content: space-between;
    gap: 10px;
  }

  .card-image {
    overflow: hidden;
    padding: 7px 9px;
    border-radius: 7px;
    background: var(--surface-code);
    color: var(--text-dim);
    font-size: 11px;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .card-time {
    color: var(--text-muted);
    font-size: 11px;
  }

  .card-actions {
    gap: 7px;
  }

  .card-actions .btn {
    flex: 1;
    justify-content: center;
  }

  .update-summary {
    grid-template-columns: 1fr;
  }

  .summary-arrow {
    display: none;
  }

  .update-steps {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }

  .action-menu {
    top: auto !important;
    right: 12px;
    bottom: 12px !important;
    left: 12px !important;
    width: auto;
    border-radius: 16px;
  }
}

.content-heading {
  display: flex;
  align-items: flex-end;
  justify-content: space-between;
  gap: 18px;
  margin: 2px 0 18px;
}

.heading-copy {
  min-width: 0;
}

.eyebrow {
  color: var(--text-muted);
  font-size: 10px;
  font-weight: 650;
  letter-spacing: 0.1em;
  text-transform: uppercase;
}

.heading-copy h1 {
  display: flex;
  align-items: center;
  gap: 9px;
  margin: 4px 0 4px;
  color: var(--text);
  font-size: 26px;
  line-height: 1.2;
  letter-spacing: -0.6px;
}

.heading-count {
  display: inline-grid;
  min-width: 28px;
  height: 24px;
  padding: 0 8px;
  place-items: center;
  border: 1px solid var(--border);
  border-radius: 999px;
  background: var(--surface-soft);
  color: var(--text-dim);
  font-size: 11px;
  font-weight: 600;
  letter-spacing: 0;
}

.heading-copy p {
  margin: 0;
  color: var(--text-dim);
  font-size: 12px;
}

.heading-actions {
  display: flex;
  gap: 7px;
}

.summary-strip {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 8px;
  margin-bottom: 12px;
}

.summary-strip button {
  display: flex;
  min-width: 0;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 10px 12px;
  border: 1px solid var(--border);
  border-radius: 10px;
  background: var(--surface-panel);
  color: var(--text-dim);
  font: inherit;
  font-size: 12px;
  cursor: pointer;
  transition: border-color 0.15s, background 0.15s, transform 0.15s;
}

.summary-strip button:hover {
  border-color: var(--border-light);
  transform: translateY(-1px);
}

.summary-strip button.active {
  border-color: color-mix(in srgb, var(--primary) 35%, var(--border));
  background: var(--primary-soft);
  color: var(--text);
}

.summary-strip button.alert:not(.active) {
  border-color: color-mix(in srgb, var(--success) 28%, var(--border));
}

.summary-strip button > span {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.summary-strip strong {
  color: var(--text);
  font-size: 16px;
  font-variant-numeric: tabular-nums;
}

.summary-dot {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: var(--text-muted);
}

.summary-dot.success {
  background: var(--success);
}

.summary-dot.primary {
  background: var(--primary);
}

.container-page .command-bar {
  min-height: 48px;
  padding: 7px 9px;
}

.active-filter,
.check-meta {
  color: var(--text-muted);
  font-size: 11px;
  white-space: nowrap;
}

.active-filter strong {
  color: var(--text-dim);
  font-weight: 550;
}

.selection-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 10px;
  padding: 8px 10px 8px 13px;
  border: 1px solid color-mix(in srgb, var(--primary) 28%, var(--border));
  border-radius: 10px;
  background: var(--primary-soft);
  color: var(--text-dim);
  font-size: 12px;
}

.selection-bar strong {
  color: var(--text-accent);
}

.selection-bar > div {
  display: flex;
  gap: 6px;
}

.container-table {
  min-width: 920px;
}

.check-column {
  width: 38px;
  padding-right: 4px !important;
  text-align: center !important;
}

.row-checkbox {
  width: 15px;
  height: 15px;
  margin: 0;
  accent-color: var(--primary);
  cursor: pointer;
}

.row-checkbox:disabled {
  cursor: not-allowed;
  opacity: 0.35;
}

.container-table tbody tr.selected td {
  background: color-mix(in srgb, var(--primary) 5%, transparent);
}

.container-link {
  display: inline-flex;
  max-width: 100%;
  align-items: center;
  gap: 10px;
  padding: 0;
  border: 0;
  background: transparent;
  color: inherit;
  font: inherit;
  text-align: left;
  cursor: pointer;
}

.container-link:hover .cell-main {
  color: var(--text-accent);
}

.container-link > svg {
  width: 14px;
  height: 14px;
  flex: 0 0 auto;
  fill: none;
  stroke: var(--text-muted);
  stroke-width: 1.8;
  stroke-linecap: round;
  stroke-linejoin: round;
  transition: transform 0.15s, stroke 0.15s;
}

.container-link:hover > svg {
  stroke: var(--text-accent);
  transform: translateX(2px);
}

.identity-text {
  display: flex;
  min-width: 0;
  flex-direction: column;
}

.container-link .identity-text {
  align-items: flex-start;
}

.skeleton-check {
  width: 15px;
  height: 15px;
}

.mobile-cards .container-link {
  flex: 1;
}

.card-select {
  display: grid;
  width: 28px;
  height: 28px;
  place-items: center;
  border-radius: 7px;
}

.card-meta {
  flex-wrap: wrap;
}

.container-card.selected {
  border-color: color-mix(in srgb, var(--primary) 38%, var(--border));
  background: color-mix(in srgb, var(--primary) 5%, var(--surface-card));
}

.drawer-layer {
  position: fixed;
  inset: 0;
  z-index: 80;
  display: flex;
  justify-content: flex-end;
  background: var(--overlay);
  backdrop-filter: blur(3px);
  animation: drawer-fade 0.18s ease;
}

.container-drawer {
  display: flex;
  width: min(490px, 96vw);
  height: 100%;
  flex-direction: column;
  border-left: 1px solid var(--border-light);
  background: var(--modal-bg);
  box-shadow: -24px 0 64px color-mix(in srgb, var(--overlay) 65%, transparent);
  animation: drawer-slide 0.22s ease;
}

.drawer-header {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 14px;
  padding: 20px 20px 16px;
  border-bottom: 1px solid var(--border);
}

.drawer-title {
  display: flex;
  min-width: 0;
  align-items: center;
  gap: 11px;
}

.drawer-icon {
  display: grid;
  width: 38px;
  height: 38px;
  flex: 0 0 auto;
  place-items: center;
  border: 1px solid var(--border);
  border-radius: 11px;
  background: var(--primary-soft);
  color: var(--text-accent);
}

.drawer-icon svg {
  width: 20px;
  height: 20px;
}

.drawer-title > div {
  min-width: 0;
}

.drawer-title h2 {
  overflow: hidden;
  margin: 2px 0 0;
  color: var(--text);
  font-size: 18px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.drawer-close {
  display: grid;
  width: 32px;
  height: 32px;
  flex: 0 0 auto;
  place-items: center;
  border: 0;
  border-radius: 8px;
  background: transparent;
  color: var(--text-dim);
  font-size: 22px;
  cursor: pointer;
}

.drawer-close:hover {
  background: var(--surface-control-hover);
  color: var(--text);
}

.drawer-body {
  flex: 1;
  padding: 18px 20px 24px;
  overflow: auto;
}

.drawer-loading {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.drawer-skeleton {
  width: 72%;
  height: 14px;
}

.drawer-skeleton.wide {
  width: 100%;
  height: 68px;
  border-radius: 11px;
}

.drawer-skeleton.short {
  width: 42%;
}

.detail-hero {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 13px;
  border: 1px solid var(--border);
  border-radius: 11px;
  background: var(--surface-soft);
}

.detail-hero p {
  margin: 5px 0 0;
  color: var(--text-muted);
  font-size: 11px;
}

.detail-section {
  margin-top: 20px;
}

.detail-section h3 {
  margin: 0 0 9px;
  color: var(--text-dim);
  font-size: 11px;
  font-weight: 650;
  letter-spacing: 0.04em;
  text-transform: uppercase;
}

.detail-list {
  margin: 0;
  border: 1px solid var(--border);
  border-radius: 10px;
  background: var(--surface-soft);
}

.detail-list > div {
  display: grid;
  grid-template-columns: 78px minmax(0, 1fr);
  gap: 12px;
  padding: 10px 12px;
  border-bottom: 1px solid var(--border);
}

.detail-list > div:last-child {
  border-bottom: 0;
}

.detail-list dt {
  color: var(--text-muted);
  font-size: 11px;
}

.detail-list dd {
  min-width: 0;
  margin: 0;
  overflow-wrap: anywhere;
  color: var(--text-dim);
  font-size: 12px;
}

.detail-chips {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.detail-chip {
  padding: 5px 8px;
  border: 1px solid var(--border);
  border-radius: 7px;
  background: var(--surface-soft);
  color: var(--text-dim);
  font-size: 11px;
}

.detail-empty {
  margin: 0;
  color: var(--text-muted);
  font-size: 12px;
}

.mount-list {
  display: flex;
  flex-direction: column;
  gap: 6px;
  margin-top: 8px;
}

.mount-row {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto minmax(0, 1fr) auto;
  align-items: center;
  gap: 7px;
  padding: 8px 9px;
  border: 1px solid var(--border);
  border-radius: 8px;
  background: var(--surface-soft);
  color: var(--text-dim);
  font-size: 10px;
}

.mount-row span {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.mount-row small {
  color: var(--text-muted);
}

.drawer-empty {
  padding: 40px 0;
  color: var(--text-muted);
  text-align: center;
}

.drawer-footer {
  display: flex;
  flex-wrap: wrap;
  gap: 7px;
  padding: 13px 20px;
  border-top: 1px solid var(--border);
  background: var(--surface-soft);
}

.drawer-footer .btn:first-child {
  flex: 1;
  justify-content: center;
}

@keyframes drawer-fade {
  from { opacity: 0; }
}

@keyframes drawer-slide {
  from { transform: translateX(24px); opacity: 0.6; }
}

@media (max-width: 720px) {
  .content-heading {
    align-items: flex-start;
    margin-bottom: 14px;
  }

  .heading-copy h1 {
    font-size: 22px;
  }

  .heading-copy p {
    display: none;
  }

  .heading-actions .btn {
    padding-inline: 9px;
  }

  .heading-copy .eyebrow {
    display: none;
  }

  .summary-strip {
    grid-auto-flow: row;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    overflow: visible;
    padding-bottom: 0;
  }

  .summary-strip button {
    padding: 9px 10px;
  }

  .container-page .command-bar {
    align-items: stretch;
    flex-direction: column;
    gap: 0;
  }

  .container-page .command-left {
    flex: none;
    align-items: center;
    flex-direction: row;
  }

  .active-filter {
    display: none;
  }

  .check-meta {
    display: none;
  }

  .selection-bar {
    align-items: flex-start;
    flex-direction: column;
  }

  .selection-bar > div {
    width: 100%;
    justify-content: flex-end;
  }

  .drawer-layer {
    align-items: flex-end;
  }

  .container-drawer {
    width: 100%;
    height: min(88vh, 760px);
    border-top: 1px solid var(--border-light);
    border-left: 0;
    border-radius: 18px 18px 0 0;
    animation-name: drawer-rise;
  }

  .drawer-header,
  .drawer-body,
  .drawer-footer {
    padding-right: 16px;
    padding-left: 16px;
  }

  .drawer-footer .btn {
    flex: 1 1 30%;
    justify-content: center;
  }
}

@keyframes drawer-rise {
  from { transform: translateY(24px); opacity: 0.6; }
}
</style>
