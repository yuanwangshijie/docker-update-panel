<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue'
import type { BatchInfo, ContainerInfo, TaskInfo, UpdateCheckMap } from '@docker-update-panel/shared'
import { api } from '../api'
import { formatTime } from '../utils/format'
import Modal from '../components/Modal.vue'
import { toast } from '../composables/toast'
import { confirmDialog } from '../composables/confirm'

const list = ref<ContainerInfo[]>([])
const loading = ref(false)
const checking = ref(false)
const keyword = ref('')
const checkMap = ref<UpdateCheckMap>({})
const filter = ref<'all' | 'updatable'>('all')

const isLocal = (row: ContainerInfo) => row.localImage || checkMap.value[row.id] === 'local'
const canUpdate = (row: ContainerInfo) => !isLocal(row) && checkMap.value[row.id] === 'updatable'
const updatableCount = computed(() => list.value.filter(canUpdate).length)
const runningCount = computed(() => list.value.filter((c) => c.state === 'running').length)

const stateType: Record<string, 'default' | 'info' | 'success' | 'warning' | 'error'> = {
  running: 'success',
  exited: 'default',
  paused: 'warning',
  restarting: 'info',
  created: 'info',
  dead: 'error',
}

const filtered = computed(() => {
  const kw = keyword.value.trim().toLowerCase()
  return list.value.filter((c) => {
    if (filter.value === 'updatable' && !canUpdate(c)) return false
    if (!kw) return true
    return c.name.toLowerCase().includes(kw) || c.image.toLowerCase().includes(kw)
  })
})

async function checkUpdates() {
  checking.value = true
  try {
    checkMap.value = await api.get<UpdateCheckMap>('/api/containers/check')
  } catch {
    checkMap.value = {}
  } finally {
    checking.value = false
  }
}

async function load(silent = false) {
  let loaded = true
  if (!silent) loading.value = true
  try {
    list.value = await api.get<ContainerInfo[]>('/api/containers')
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
  const ids = list.value.filter((c) => checkMap.value[c.id] === 'updatable' && !c.updating).map((c) => c.id)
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
  } catch (err) {
    toast.error(err instanceof Error ? err.message : '批量更新失败')
  } finally {
    batchStarting.value = false
  }
}

async function doAction(row: ContainerInfo, action: 'start' | 'stop' | 'restart') {
  try {
    await api.post(`/api/container/${row.id}/${action}`)
    toast.success(action === 'start' ? '已启动' : action === 'stop' ? '已停止' : '已重启')
    await load()
  } catch (err) {
    toast.error(err instanceof Error ? err.message : '操作失败')
  }
}

async function remove(row: ContainerInfo) {
  if (!(await confirmDialog({ title: '删除容器', content: `确定删除容器 ${row.name}？该操作不可恢复。`, danger: true }))) return
  try {
    await api.del(`/api/container/${row.id}`)
    toast.success('容器已删除')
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
let timer: ReturnType<typeof setTimeout> | null = null
let pollGeneration = 0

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
    pollTask(res.taskId)
  } catch (err) {
    toast.error(err instanceof Error ? err.message : '提交更新失败')
  } finally {
    updateStarting.value = false
  }
}

onMounted(load)
onUnmounted(() => {
  stopPolling()
  stopBatchWatch()
})
</script>

<template>
  <div class="page">
    <div class="page-header">
      <div class="toolbar">
        <input v-model="keyword" class="input input-sm" style="max-width: 280px" placeholder="搜索容器名称或镜像" />
        <button class="btn btn-primary" :disabled="updatableCount === 0 || batchStarting" @click="batchUpdate">
          <span v-if="batchStarting" class="spinner" />
          一键批量更新 ({{ updatableCount }})
        </button>
      </div>
      <button class="btn" :disabled="loading" @click="load()">
        <span v-if="loading" class="spinner" />
        刷新
      </button>
    </div>

    <div class="stats">
      <div class="stat">
        <span class="stat-label">容器总数</span>
        <span class="stat-value">{{ list.length }}</span>
      </div>
      <div class="stat">
        <span class="stat-label">运行中</span>
        <span class="stat-value stat-success">{{ runningCount }}</span>
      </div>
      <div class="stat">
        <span class="stat-label">可更新</span>
        <span class="stat-value stat-primary">{{ updatableCount }}</span>
      </div>
    </div>

    <div class="toolbar" style="margin-bottom: 12px">
      <button class="btn btn-sm" :class="filter === 'all' ? 'btn-primary' : ''" @click="filter = 'all'">
        全部 ({{ list.length }})
      </button>
      <button class="btn btn-sm" :class="filter === 'updatable' ? 'btn-primary' : ''" @click="filter = 'updatable'">
        可更新 ({{ updatableCount }})
      </button>
    </div>

    <div class="table-wrap">
      <div v-if="loading && list.length === 0" class="empty">加载中...</div>
      <div v-else-if="filtered.length === 0" class="empty">
        {{ filter === 'updatable' ? '没有可更新的容器' : '没有容器' }}
      </div>
      <div v-else class="table-scroll">
        <table class="table table-containers">
          <thead>
            <tr>
              <th>名称</th>
              <th>镜像</th>
              <th>状态</th>
              <th>状态详情</th>
              <th>创建时间</th>
              <th>更新状态</th>
              <th style="min-width: 280px">操作</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="row in filtered" :key="row.id">
              <td>
                <div class="cell-main" :title="row.name">{{ row.name }}</div>
                <div class="cell-sub mono">{{ row.id.slice(0, 12) }}</div>
              </td>
              <td>
                <span class="mono cell-ellipsis cell-image" :title="row.image">{{ row.image }}</span>
              </td>
              <td>
                <span class="tag" :class="`tag-${stateType[row.state] ?? 'default'}`">{{ row.state }}</span>
              </td>
              <td>
                <span class="cell-ellipsis" :title="row.status" style="display: block">{{ row.status }}</span>
              </td>
              <td class="col-time">{{ formatTime(row.created) }}</td>
              <td>
                <span v-if="row.updating" class="tag tag-info">更新中</span>
                <span v-else-if="checking" class="text-muted">检测中...</span>
                <span v-else-if="checkMap[row.id] === undefined" class="text-muted" title="检测请求失败，请点击刷新重试">检测失败</span>
                <span v-else-if="isLocal(row)" class="tag tag-default" title="本地构建镜像，无远端仓库，面板不会拉取更新">
                  本地镜像
                </span>
                <span
                  v-else-if="checkMap[row.id] === 'unknown'"
                  class="tag tag-default"
                  title="无法访问 registry，或镜像没有远端 digest"
                >
                  无法检测
                </span>
                <span
                  v-else
                  class="tag"
                  :class="checkMap[row.id] === 'updatable' ? 'tag-success' : 'tag-default'"
                >
                  {{ checkMap[row.id] === 'updatable' ? '可更新' : '最新' }}
                </span>
              </td>
              <td>
                <div class="actions">
                  <button
                    class="btn btn-sm"
                    :class="isLocal(row) ? 'btn-ghost' : 'btn-soft-primary'"
                    :title="isLocal(row) ? '本地构建镜像无远端仓库，请在弹窗中填写完整镜像名:标签' : ''"
                    :disabled="row.updating"
                    @click="openUpdate(row)"
                  >
                    更新
                  </button>
                  <button v-if="row.state === 'running'" class="btn btn-sm btn-ghost" :disabled="row.updating" @click="doAction(row, 'stop')">停止</button>
                  <button v-else class="btn btn-sm btn-soft-success" :disabled="row.updating" @click="doAction(row, 'start')">启动</button>
                  <button class="btn btn-sm btn-ghost" :disabled="row.updating" @click="doAction(row, 'restart')">重启</button>
                  <button class="btn btn-sm btn-ghost" :disabled="row.updating" @click="openRename(row)">重命名</button>
                  <button class="btn btn-sm btn-ghost-danger" :disabled="row.updating" @click="remove(row)">删除</button>
                </div>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>

    <Modal v-model:show="updateVisible" :title="`更新容器：${updateTarget?.name ?? ''}`" :width="640">
      <div style="display: flex; flex-direction: column; gap: 14px">
        <div class="form-field">
          <label class="form-label">目标镜像（镜像名:标签，留空则重新拉取当前镜像）</label>
          <input
            v-model="targetImage"
            class="input"
            :placeholder="
              updateTarget?.image.startsWith('sha256:')
                ? '当前镜像以 ID 记录，请填写完整镜像名:标签，如 ghcr.io/owner/app:latest'
                : '例如 nginx:latest'
            "
            :disabled="task?.status === 'running' || restarting"
          />
        </div>
        <div v-if="task">
          <div style="display: flex; align-items: center; justify-content: space-between; margin-bottom: 6px">
            <span class="form-label">更新进度</span>
            <span
              class="tag"
              :class="
                restarting
                  ? 'tag-warning'
                  : task.status === 'running'
                    ? 'tag-info'
                    : task.status === 'success'
                      ? task.skipped
                        ? 'tag-info'
                        : 'tag-success'
                      : 'tag-error'
              "
            >
              {{
                restarting
                  ? '面板重启中'
                  : task.status === 'running'
                    ? '进行中'
                    : task.status === 'success'
                      ? task.skipped
                        ? '无需更新'
                        : '成功'
                      : '失败'
              }}
            </span>
          </div>
          <div ref="logBox" class="log-box">{{ task.logs.join('\n') || '等待日志...' }}</div>
        </div>
      </div>
      <template #footer>
        <button class="btn" @click="updateVisible = false">关闭</button>
        <button
          class="btn btn-primary"
          :disabled="updateStarting || task?.status === 'running' || restarting"
          @click="startUpdate"
        >
          <span v-if="updateStarting" class="spinner" />
          开始更新
        </button>
      </template>
    </Modal>

    <Modal v-model:show="renameVisible" title="重命名容器" :width="420">
      <input v-model="newName" class="input" placeholder="新的容器名称" @keyup.enter="submitRename" />
      <template #footer>
        <button class="btn" @click="renameVisible = false">取消</button>
        <button class="btn btn-primary" :disabled="renameLoading" @click="submitRename">
          <span v-if="renameLoading" class="spinner" />
          确定
        </button>
      </template>
    </Modal>
  </div>
</template>
