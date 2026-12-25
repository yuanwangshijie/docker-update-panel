<script setup lang="ts">
import { onMounted, onUnmounted, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import Icon from '../components/Icon.vue'
import ThemeSwitch from '../components/ThemeSwitch.vue'
import { logout as logoutAuth } from '../auth'
import { api } from '../api'
import { GITHUB_REPO_URL } from '../constants'

const route = useRoute()
const router = useRouter()
const updateError = ref('')
const updateCount = ref(0)

const menu = [
  { label: '容器', path: '/containers', icon: 'cube' as const },
  { label: '镜像', path: '/images', icon: 'images' as const },
]

function onUpdateCount(event: Event) {
  updateCount.value = (event as CustomEvent<number>).detail
}

window.addEventListener('container-updates-count', onUpdateCount)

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
  setTimeout(() => {
    if (!updateError.value) void fetchUpdateError()
  }, 3000)
})

onUnmounted(() => {
  window.removeEventListener('container-updates-count', onUpdateCount)
})

function goToUpdates() {
  router.push({ path: '/containers', query: { filter: 'updatable' } })
}

function logout() {
  logoutAuth()
  router.replace('/login')
}
</script>

<template>
  <div class="app-shell">
    <header class="topbar">
      <router-link class="brand" to="/containers">
        <span class="brand-logo">
          <svg viewBox="0 0 24 24" width="19" height="19" fill="currentColor" aria-hidden="true">
            <path
              d="M20.5 5A2.5 2.5 0 0 0 18 7.5 2.5 2.5 0 0 0 15.5 5H12v2a3 3 0 0 0 3 3h1.5v1.5H15A4.5 4.5 0 0 1 10.5 7V5H4a4 4 0 0 0-4 4v6a4 4 0 0 0 4 4h11a4 4 0 0 0 4-4v-5h2a3 3 0 0 0 3-3V5Z"
            />
          </svg>
        </span>
        <span class="brand-copy">
          <strong>Docker Panel</strong>
          <small>更新与容器管理</small>
        </span>
      </router-link>

      <nav class="primary-nav" aria-label="主导航">
        <router-link
          v-for="item in menu"
          :key="item.path"
          :to="item.path"
          class="nav-tab"
          :class="{ active: route.path === item.path }"
        >
          <Icon :name="item.icon" :size="16" />
          <span>{{ item.label }}</span>
        </router-link>
      </nav>

      <div class="topbar-actions">
        <button class="update-pill" :class="{ active: updateCount > 0 }" type="button" @click="goToUpdates">
          <span class="update-dot" />
          <span v-if="updateCount > 0" class="update-count">{{ updateCount }}</span>
          <span class="update-label">{{ updateCount > 0 ? `${updateCount} 个可更新` : '检查更新' }}</span>
        </button>
        <ThemeSwitch />
        <a
          class="github-link"
          :href="GITHUB_REPO_URL"
          target="_blank"
          rel="noopener noreferrer"
          title="GitHub 仓库"
          aria-label="打开 GitHub 仓库"
        >
          <Icon name="github" :size="16" />
          <span>GitHub</span>
        </a>
        <button class="logout-btn" type="button" title="退出登录" @click="logout">
          <Icon name="logout" :size="16" />
          <span>退出</span>
        </button>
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
</template>

<style scoped>
.app-shell {
  display: flex;
  min-height: 100vh;
  flex-direction: column;
  background: var(--bg);
}

.topbar {
  position: sticky;
  top: 0;
  z-index: 50;
  display: grid;
  height: 64px;
  flex: 0 0 64px;
  grid-template-columns: minmax(180px, 1fr) auto minmax(260px, 1fr);
  align-items: center;
  gap: 24px;
  padding: 0 max(24px, calc((100vw - 1440px) / 2 + 28px));
  border-bottom: 1px solid var(--border);
  background: var(--topbar-bg);
  backdrop-filter: blur(18px);
}

.brand {
  display: inline-flex;
  width: fit-content;
  align-items: center;
  gap: 10px;
  color: var(--text);
  text-decoration: none;
}

.brand-logo {
  display: grid;
  width: 34px;
  height: 34px;
  flex: 0 0 auto;
  place-items: center;
  border-radius: 10px;
  background: linear-gradient(135deg, #3479ed, #315bc9);
  color: #fff;
  box-shadow: 0 6px 16px rgba(37, 99, 235, 0.22);
}

.brand-copy {
  display: flex;
  flex-direction: column;
  line-height: 1.15;
}

.brand-copy strong {
  font-size: 14px;
  font-weight: 650;
  letter-spacing: -0.1px;
}

.brand-copy small {
  margin-top: 3px;
  color: var(--text-muted);
  font-size: 10px;
}

.primary-nav {
  display: inline-flex;
  gap: 4px;
  padding: 4px;
  border: 1px solid var(--border);
  border-radius: 11px;
  background: var(--surface-soft);
}

.nav-tab {
  display: inline-flex;
  height: 34px;
  align-items: center;
  gap: 7px;
  padding: 0 14px;
  border-radius: 8px;
  color: var(--text-dim);
  font-size: 13px;
  font-weight: 500;
  text-decoration: none;
  transition: background 0.16s, color 0.16s, box-shadow 0.16s;
}

.nav-tab:hover {
  color: var(--text);
}

.nav-tab.active {
  background: var(--panel);
  color: var(--text-accent);
  box-shadow: 0 2px 8px color-mix(in srgb, var(--overlay) 12%, transparent), inset 0 0 0 1px var(--border);
}

.topbar-actions {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 8px;
}

.update-pill,
.github-link,
.logout-btn {
  display: inline-flex;
  height: 34px;
  align-items: center;
  gap: 7px;
  padding: 0 10px;
  border: 1px solid var(--border);
  border-radius: 9px;
  background: transparent;
  color: var(--text-dim);
  font: inherit;
  font-size: 12px;
  cursor: pointer;
  text-decoration: none;
  transition: border-color 0.15s, background 0.15s, color 0.15s;
}

.update-pill:hover,
.github-link:hover,
.logout-btn:hover {
  border-color: var(--border-light);
  background: var(--surface-control-hover);
  color: var(--text);
}

.update-pill.active {
  border-color: color-mix(in srgb, var(--primary) 34%, transparent);
  background: var(--primary-soft);
  color: var(--text-accent);
}

.update-dot {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: var(--text-muted);
}

.update-count {
  display: none;
  font-weight: 650;
  font-variant-numeric: tabular-nums;
}

.update-pill.active .update-dot {
  background: var(--primary);
  box-shadow: 0 0 0 4px var(--focus-ring);
}

.content {
  width: 100%;
  flex: 1;
  overflow: auto;
  -webkit-overflow-scrolling: touch;
}

.notice {
  display: flex;
  align-items: flex-start;
  gap: 10px;
  margin: 12px auto 0;
  width: min(1384px, calc(100% - 48px));
  padding: 10px 14px;
  border: 1px solid color-mix(in srgb, var(--danger) 40%, transparent);
  border-radius: 10px;
  background: var(--danger-soft);
  font-size: 13px;
}

.notice-body {
  flex: 1;
  min-width: 0;
}

.notice-title {
  margin-bottom: 4px;
  color: var(--danger-text);
  font-weight: 600;
}

.notice-text {
  margin: 0;
  color: var(--danger-text);
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: 12px;
  line-height: 1.6;
  white-space: pre-wrap;
  word-break: break-all;
}

.notice-close {
  padding: 2px 4px;
  border: 0;
  background: transparent;
  color: var(--danger-text);
  font-size: 18px;
  line-height: 1;
  cursor: pointer;
}

@media (max-width: 900px) {
  .topbar {
    grid-template-columns: auto 1fr auto;
    gap: 10px;
    padding: 0 12px;
  }

  .brand-copy {
    display: none;
  }

  .primary-nav {
    justify-self: center;
  }
}

@media (max-width: 600px) {
  .topbar {
    height: auto;
    flex-basis: auto;
    grid-template-areas:
      'brand actions'
      'nav nav';
    grid-template-columns: 1fr auto;
    gap: 8px 10px;
    padding: 8px 12px 10px;
  }

  .brand {
    grid-area: brand;
  }

  .brand-logo {
    width: 32px;
    height: 32px;
  }

  .primary-nav {
    display: grid;
    width: 100%;
    grid-area: nav;
    grid-template-columns: repeat(2, 1fr);
  }

  .nav-tab {
    justify-content: center;
    padding: 0 8px;
  }

  .topbar-actions {
    grid-area: actions;
  }

  .update-pill {
    width: auto;
    min-width: 32px;
    justify-content: center;
    padding: 0 8px;
  }

  .update-pill.active {
    width: 32px;
    padding: 0;
  }

  .update-dot {
    display: none;
  }

  .update-count {
    display: inline;
  }

  .update-pill:not(.active) .update-label {
    display: inline;
    font-size: 11px;
  }

  .update-pill.active .update-label,
  .logout-btn span {
    display: none;
  }

  .logout-btn {
    width: 32px;
    justify-content: center;
    padding: 0;
  }

  .github-link {
    width: 32px;
    justify-content: center;
    padding: 0;
  }

  .github-link span {
    display: none;
  }

  .notice {
    width: calc(100% - 24px);
  }
}

@media (min-width: 769px) {
  .topbar {
    height: 68px;
    flex-basis: 68px;
  }

  .brand-logo {
    width: 38px;
    height: 38px;
    border-radius: 11px;
  }

  .brand-copy strong {
    font-size: 15px;
  }

  .brand-copy small {
    font-size: 11px;
  }

  .nav-tab {
    height: 38px;
    gap: 8px;
    padding: 0 18px;
    font-size: 14px;
  }

  .update-pill,
  .github-link,
  .logout-btn {
    height: 38px;
    gap: 8px;
    padding: 0 12px;
    font-size: 13px;
  }
}
</style>
