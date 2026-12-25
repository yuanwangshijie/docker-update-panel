<script setup lang="ts">
import { ref } from 'vue'
import { useRouter } from 'vue-router'
import { api } from '../api'
import { setToken } from '../auth'
import ThemeSwitch from '../components/ThemeSwitch.vue'
import Icon from '../components/Icon.vue'
import { GITHUB_REPO_URL } from '../constants'
import { toast } from '../composables/toast'
import type { LoginResp } from '@docker-update-panel/shared'

const router = useRouter()
const secretKey = ref('')
const loading = ref(false)
const errorText = ref('')

async function submit() {
  if (!secretKey.value) {
    errorText.value = '请输入访问密码'
    return
  }
  loading.value = true
  errorText.value = ''
  try {
    const { token } = await api.post<LoginResp>('/api/auth', { secretKey: secretKey.value })
    setToken(token)
    toast.success('登录成功')
    router.replace('/containers')
  } catch (err) {
    errorText.value = err instanceof Error ? err.message : '登录失败'
  } finally {
    loading.value = false
  }
}
</script>

<template>
  <div class="login-page">
    <ThemeSwitch class="login-theme" />
    <form class="login-card" @submit.prevent="submit">
      <div class="login-logo">
        <svg viewBox="0 0 24 24" width="28" height="28" fill="currentColor" aria-hidden="true">
          <path
            d="M20.5 5A2.5 2.5 0 0 0 18 7.5 2.5 2.5 0 0 0 15.5 5H12v2a3 3 0 0 0 3 3h1.5v1.5H15A4.5 4.5 0 0 1 10.5 7V5H4a4 4 0 0 0-4 4v6a4 4 0 0 0 4 4h11a4 4 0 0 0 4-4v-5h2a3 3 0 0 0 3-3V5Z"
          />
        </svg>
      </div>
      <h1>Docker 更新面板</h1>
      <p class="login-sub">请输入部署时设置的 secretKey</p>
      <input
        v-model="secretKey"
        class="input"
        style="padding: 10px 12px; font-size: 14px"
        type="password"
        placeholder="访问密码"
        autocomplete="current-password"
      />
      <div v-if="errorText" class="form-error">{{ errorText }}</div>
      <button class="btn btn-primary btn-lg btn-block" type="submit" :disabled="loading">
        <span v-if="loading" class="spinner" />
        登录
      </button>
      <a class="repo-link" :href="GITHUB_REPO_URL" target="_blank" rel="noopener noreferrer">
        <Icon name="github" :size="15" />
        <span>查看 GitHub 仓库</span>
      </a>
    </form>
  </div>
</template>

<style scoped>
.login-page {
  position: relative;
  min-height: 100vh;
  padding: 16px;
  display: flex;
  align-items: center;
  justify-content: center;
  background:
    radial-gradient(650px circle at 15% 15%, var(--body-glow), transparent 60%),
    var(--bg);
}
.login-theme {
  position: absolute;
  top: 16px;
  right: 16px;
}
.login-card {
  width: 100%;
  max-width: 380px;
  padding: 36px 32px 32px;
  border-radius: 16px;
  background: var(--surface-panel);
  border: 1px solid var(--border-light);
  box-shadow: var(--shadow-panel);
  display: flex;
  flex-direction: column;
  gap: 14px;
}
.login-logo {
  width: 48px;
  height: 48px;
  border-radius: 14px;
  background: linear-gradient(135deg, #4285f4, #3f68dc);
  display: flex;
  align-items: center;
  justify-content: center;
  color: #fff;
  box-shadow: 0 8px 22px rgba(79, 140, 255, 0.35);
}
@media (max-width: 420px) {
  .login-card {
    padding: 28px 20px 24px;
  }
}
.login-card h1 {
  margin: 4px 0 0;
  font-size: 20px;
  color: var(--text);
}
.login-sub {
  margin: 0 0 6px;
  font-size: 13px;
  color: var(--text-dim);
}
.repo-link {
  display: inline-flex;
  align-items: center;
  align-self: center;
  gap: 6px;
  margin-top: 2px;
  color: var(--text-muted);
  font-size: 12px;
  text-decoration: none;
  transition: color 0.15s;
}
.repo-link:hover {
  color: var(--text-accent);
}

@media (min-width: 769px) {
  .login-card {
    max-width: 410px;
    padding: 40px 36px 34px;
  }

  .login-card h1 {
    font-size: 22px;
  }

  .login-sub {
    font-size: 14px;
  }
}
</style>
