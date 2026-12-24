<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import Icon from '../components/Icon.vue'
import ThemeSwitch from '../components/ThemeSwitch.vue'
import { logout as logoutAuth } from '../auth'
import { api } from '../api'

const route = useRoute()
const router = useRouter()
const drawerOpen = ref(false)
const updateError = ref('')

const menu = [
  { label: '容器管理', path: '/containers', icon: 'cube' as const },
  { label: '镜像管理', path: '/images', icon: 'images' as const },
]

const title = computed(() => (route.meta.title as string | undefined) ?? '')

watch(
  () => route.fullPath,
  () => {
    drawerOpen.value = false
  },
)

async function fetchUpdateError() {
  try {
    const res = await api.get<{ error: string }>('/api/selfupdate/last-error')
    if (res.error) updateError.value = res.error
  } catch {
    // 忽略读取失败
  }
}

onMounted(() => {
  void fetchUpdateError()
  // 辅助容器可能在新面板启动后才退出，稍后再取一次
  setTimeout(() => {
    if (!updateError.value) void fetchUpdateError()
  }, 3000)
})

function logout() {
  logoutAuth()
  router.replace('/login')
}
</script>

<template>
  <div class="layout">
    <aside class="sider" :class="{ open: drawerOpen }">
      <div class="brand">
        <div class="brand-logo">
          <svg viewBox="0 0 24 24" width="20" height="20" fill="currentColor" aria-hidden="true">
            <path
              d="M20.5 5A2.5 2.5 0 0 0 18 7.5 2.5 2.5 0 0 0 15.5 5H12v2a3 3 0 0 0 3 3h1.5v1.5H15A4.5 4.5 0 0 1 10.5 7V5H4a4 4 0 0 0-4 4v6a4 4 0 0 0 4 4h11a4 4 0 0 0 4-4v-5h2a3 3 0 0 0 3-3V5Z"
            />
          </svg>
        </div>
        <div>
          <div class="brand-name">Docker 更新面板</div>
          <div class="brand-sub">Container Update Panel</div>
        </div>
      </div>
      <nav class="nav">
        <router-link
          v-for="m in menu"
          :key="m.path"
          :to="m.path"
          class="nav-item"
          :class="{ active: route.path === m.path }"
        >
          <Icon :name="m.icon" :size="17" />
          <span>{{ m.label }}</span>
        </router-link>
      </nav>
      <div class="sider-footer">
        <button class="btn btn-ghost btn-block" @click="logout">
          <Icon name="logout" :size="16" />
          退出登录
        </button>
      </div>
    </aside>
    <div v-if="drawerOpen" class="sider-mask" @click="drawerOpen = false" />
    <div class="main">
      <header class="topbar">
        <div class="topbar-left">
          <button class="menu-btn" aria-label="打开菜单" @click="drawerOpen = true">
            <Icon name="menu" :size="20" />
          </button>
          <span class="topbar-title">{{ title }}</span>
        </div>
        <div class="topbar-actions">
          <ThemeSwitch />
          <span class="topbar-status"><span class="dot" />已连接 Docker</span>
        </div>
      </header>
      <div v-if="updateError" class="notice">
        <div class="notice-body">
          <div class="notice-title">上次面板自更新失败</div>
          <pre class="notice-text">{{ updateError }}</pre>
        </div>
        <button class="notice-close" aria-label="关闭" @click="updateError = ''">×</button>
      </div>
      <main class="content">
        <router-view />
      </main>
    </div>
  </div>
</template>

<style scoped>
.layout {
  display: flex;
  height: 100vh;
  background: var(--bg);
}

.sider {
  width: 216px;
  flex-shrink: 0;
  background: var(--sidebar-bg);
  border-right: 1px solid var(--border);
  display: flex;
  flex-direction: column;
  z-index: 60;
}

.brand {
  display: flex;
  align-items: center;
  gap: 11px;
  padding: 18px 16px 15px;
}

.brand-logo {
  width: 36px;
  height: 36px;
  border-radius: 10px;
  background: linear-gradient(135deg, #4285f4, #3f68dc);
  display: flex;
  align-items: center;
  justify-content: center;
  color: #fff;
  flex-shrink: 0;
  box-shadow: 0 6px 16px rgba(79, 140, 255, 0.24);
}

.brand-name {
  font-size: 14px;
  font-weight: 600;
  color: var(--text);
}

.brand-sub {
  font-size: 11px;
  color: var(--text-muted);
  margin-top: 2px;
}

.nav {
  flex: 1;
  padding: 10px 12px;
  display: flex;
  flex-direction: column;
  gap: 4px;
  overflow-y: auto;
}

.nav-item {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 10px 12px;
  border-radius: 10px;
  font-size: 13px;
  color: var(--text-dim);
  text-decoration: none;
  transition: background 0.15s, color 0.15s;
}

.nav-item:hover {
  background: var(--surface-control-hover);
  color: var(--text);
}

.nav-item.active {
  background: var(--primary-soft);
  color: var(--text-accent);
  box-shadow: inset 3px 0 0 var(--primary), inset 0 0 0 1px var(--border);
}

.sider-footer {
  padding: 14px;
  border-top: 1px solid var(--border);
}

.sider-mask {
  display: none;
}

.main {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
}

.topbar {
  height: 60px;
  flex-shrink: 0;
  padding: 0 28px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  border-bottom: 1px solid var(--border);
  background: var(--topbar-bg);
  backdrop-filter: blur(14px);
}

.topbar-left {
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 0;
}

.topbar-actions {
  display: flex;
  align-items: center;
  gap: 10px;
}

.menu-btn {
  display: none;
  align-items: center;
  justify-content: center;
  width: 36px;
  height: 36px;
  border-radius: 10px;
  border: 1px solid var(--border);
  background: var(--panel-2);
  color: var(--text);
  cursor: pointer;
  flex-shrink: 0;
}

.menu-btn:hover {
  background: var(--panel-3);
}

.topbar-title {
  font-size: 15px;
  font-weight: 600;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.topbar-status {
  font-size: 12px;
  color: var(--text-dim);
  display: flex;
  align-items: center;
  gap: 6px;
  white-space: nowrap;
  padding: 4px 10px;
  border-radius: 999px;
  background: var(--success-soft);
  border: 1px solid color-mix(in srgb, var(--success) 25%, transparent);
}

.dot {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: var(--success);
  box-shadow: 0 0 8px var(--success);
}

.content {
  flex: 1;
  overflow: auto;
  -webkit-overflow-scrolling: touch;
}

.notice {
  display: flex;
  align-items: flex-start;
  gap: 10px;
  margin: 12px 30px 0;
  padding: 10px 14px;
  border-radius: 10px;
  border: 1px solid color-mix(in srgb, var(--danger) 40%, transparent);
  background: var(--danger-soft);
  font-size: 13px;
}

.notice-body {
  flex: 1;
  min-width: 0;
}

.notice-title {
  font-weight: 600;
  color: var(--danger-text);
  margin-bottom: 4px;
}

.notice-text {
  margin: 0;
  white-space: pre-wrap;
  word-break: break-all;
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: 12px;
  line-height: 1.6;
  color: var(--danger-text);
}

.notice-close {
  background: transparent;
  border: none;
  color: var(--danger-text);
  font-size: 18px;
  line-height: 1;
  cursor: pointer;
  padding: 2px 4px;
}

@media (max-width: 900px) {
  .sider {
    position: fixed;
    top: 0;
    left: 0;
    bottom: 0;
    width: 240px;
    transform: translateX(-100%);
    transition: transform 0.22s ease;
    box-shadow: 16px 0 40px color-mix(in srgb, var(--overlay) 80%, transparent);
  }

  .sider.open {
    transform: translateX(0);
  }

  .sider-mask {
    display: block;
    position: fixed;
    inset: 0;
    z-index: 50;
    background: var(--overlay);
    backdrop-filter: blur(2px);
  }

  .menu-btn {
    display: inline-flex;
  }

  .topbar {
    padding: 0 16px;
    height: 56px;
  }

  .notice {
    margin: 10px 14px 0;
  }
}

@media (max-width: 480px) {
  .topbar-status {
    font-size: 0;
    gap: 0;
    padding: 6px;
  }
}
</style>
