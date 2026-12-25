<script setup lang="ts">
import type { ContainerDetail, ContainerInfo } from '@docker-update-panel/shared'
import { formatTime } from '../utils/format'

defineProps<{
  show: boolean
  target: ContainerInfo | null
  detail: ContainerDetail | null
  loading: boolean
  isUpdatable: boolean
  isLocal: boolean
}>()

const emit = defineEmits<{
  close: []
  update: []
  action: [action: 'start' | 'stop' | 'restart']
  rename: []
  remove: []
}>()

const stateType: Record<string, string> = {
  running: 'success',
  exited: 'default',
  paused: 'warning',
  restarting: 'info',
  created: 'info',
  dead: 'error',
}
const stateLabels: Record<string, string> = {
  running: '运行中',
  exited: '已停止',
  paused: '已暂停',
  restarting: '重启中',
  created: '已创建',
  dead: '异常',
}
</script>

<template>
  <Teleport to="body">
    <div v-if="show && target" class="drawer-layer" @click.self="emit('close')">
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
              <h2>{{ target.name }}</h2>
            </div>
          </div>
          <button class="drawer-close" type="button" aria-label="关闭详情" @click="emit('close')">×</button>
        </header>

        <div class="drawer-body">
          <div v-if="loading" class="drawer-loading">
            <span class="skeleton drawer-skeleton wide" />
            <span class="skeleton drawer-skeleton" />
            <span class="skeleton drawer-skeleton short" />
          </div>
          <template v-else-if="detail">
            <section class="detail-hero">
              <div>
                <span class="runtime-state" :class="stateType[detail.state] ?? 'default'">
                  <i />{{ stateLabels[detail.state] ?? detail.state }}
                </span>
                <p>创建于 {{ formatTime(detail.created) }} · 已重启 {{ detail.restartCount }} 次</p>
              </div>
              <span v-if="isUpdatable" class="tag tag-success">发现新版本</span>
              <span v-else-if="isLocal" class="tag tag-default">本地镜像</span>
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
                <span
                  v-for="port in detail.ports"
                  :key="`${port.hostIp ?? ''}:${port.hostPort ?? ''}:${port.containerPort}/${port.protocol}`"
                  class="detail-chip mono"
                >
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
          <button class="btn btn-soft-primary" :disabled="target.updating" @click="emit('update')">更新容器</button>
          <button
            class="btn"
            :disabled="target.updating"
            @click="emit('action', target.state === 'running' ? 'stop' : 'start')"
          >
            {{ target.state === 'running' ? '停止' : '启动' }}
          </button>
          <button class="btn btn-ghost" :disabled="target.updating" @click="emit('action', 'restart')">重启</button>
          <button class="btn btn-ghost" :disabled="target.updating" @click="emit('rename')">重命名</button>
          <button class="btn btn-ghost-danger" :disabled="target.updating" @click="emit('remove')">删除</button>
        </footer>
      </aside>
    </div>
  </Teleport>
</template>

<style scoped>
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
  border-radius: 999px;
  background: linear-gradient(90deg, var(--skeleton-base), var(--skeleton-shine), var(--skeleton-base));
  background-size: 220% 100%;
  animation: drawer-shimmer 1.4s ease infinite;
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

.runtime-state {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  color: var(--text-dim);
  font-size: 12px;
}

.runtime-state i {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: currentColor;
}

.runtime-state.success { color: var(--success-text); }
.runtime-state.info { color: var(--text-accent); }
.runtime-state.warning { color: var(--warning-text); }
.runtime-state.error { color: var(--danger-text); }

@keyframes drawer-fade {
  from { opacity: 0; }
}

@keyframes drawer-slide {
  from { transform: translateX(24px); opacity: 0.6; }
}

@keyframes drawer-shimmer {
  to { background-position: -220% 0; }
}

@media (max-width: 720px) {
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

@media (min-width: 769px) {
  .container-drawer {
    width: min(540px, 46vw);
  }

  .drawer-header {
    padding: 22px 24px 18px;
  }

  .drawer-icon {
    width: 42px;
    height: 42px;
  }

  .drawer-title h2 {
    font-size: 20px;
  }

  .drawer-body {
    padding: 20px 24px 28px;
  }

  .detail-hero p,
  .detail-list dt,
  .detail-chip,
  .mount-row {
    font-size: 12px;
  }

  .detail-list dd,
  .detail-empty,
  .runtime-state {
    font-size: 13px;
  }

  .detail-list > div {
    grid-template-columns: 86px minmax(0, 1fr);
    padding: 12px 14px;
  }

  .drawer-footer {
    padding: 15px 24px;
  }
}
</style>
