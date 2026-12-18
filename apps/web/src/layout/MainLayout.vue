<script setup lang="ts">
import { computed } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import Icon from '../components/Icon.vue'
import { logout as logoutAuth } from '../auth'

const route = useRoute()
const router = useRouter()

const menu = [
  { label: '容器管理', path: '/containers', icon: 'cube' as const },
  { label: '镜像管理', path: '/images', icon: 'images' as const },
  { label: '设置', path: '/settings', icon: 'settings' as const },
]

const title = computed(() => (route.meta.title as string | undefined) ?? '')

function logout() {
  logoutAuth()
  router.replace('/login')
}
</script>

<template>
  <div class="layout">
    <aside class="sider">
      <div class="brand">
        <div class="brand-logo">
          <svg viewBox="0 0 24 24" width="22" height="22" fill="currentColor" aria-hidden="true">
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
    <div class="main">
      <header class="topbar">
        <span class="topbar-title">{{ title }}</span>
        <span class="topbar-status"><span class="dot" />已连接 Docker</span>
      </header>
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
}
.sider {
  width: 220px;
  flex-shrink: 0;
  background: var(--bg-elev);
  border-right: 1px solid var(--border);
  display: flex;
  flex-direction: column;
}
.brand {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 18px 18px 14px;
}
.brand-logo {
  width: 34px;
  height: 34px;
  border-radius: 8px;
  background: linear-gradient(135deg, #4f8cff, #7a5cff);
  display: flex;
  align-items: center;
  justify-content: center;
  color: #fff;
  flex-shrink: 0;
}
.brand-name {
  font-size: 14px;
  font-weight: 600;
  color: #f3f4f6;
}
.brand-sub {
  font-size: 11px;
  color: #6b7280;
  margin-top: 2px;
}
.nav {
  flex: 1;
  padding: 8px 10px;
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.nav-item {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 9px 12px;
  border-radius: 6px;
  font-size: 13px;
  color: var(--text-dim);
  text-decoration: none;
  transition: background 0.15s, color 0.15s;
}
.nav-item:hover {
  background: rgba(255, 255, 255, 0.04);
  color: var(--text);
}
.nav-item.active {
  background: rgba(79, 140, 255, 0.14);
  color: #8ab4ff;
}
.sider-footer {
  padding: 14px;
  border-top: 1px solid var(--border);
}
.main {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
}
.topbar {
  height: 56px;
  flex-shrink: 0;
  padding: 0 24px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  border-bottom: 1px solid var(--border);
}
.topbar-title {
  font-size: 15px;
  font-weight: 600;
}
.topbar-status {
  font-size: 12px;
  color: var(--text-dim);
  display: flex;
  align-items: center;
  gap: 6px;
}
.dot {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: var(--success);
  box-shadow: 0 0 6px var(--success);
}
.content {
  flex: 1;
  overflow: auto;
}
</style>
