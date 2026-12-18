<script setup lang="ts">
import { onMounted, ref } from 'vue'
import type { VersionInfo } from '@docker-update-panel/shared'
import { api } from '../api'
import { toast } from '../composables/toast'

const info = ref<VersionInfo | null>(null)

onMounted(async () => {
  try {
    info.value = await api.get<VersionInfo>('/api/version')
  } catch (err) {
    toast.error(err instanceof Error ? err.message : '获取版本信息失败')
  }
})
</script>

<template>
  <div class="page" style="max-width: 760px">
    <div class="card">
      <h3 class="card-title">版本信息</h3>
      <div class="kv-grid">
        <span class="kv-key">面板版本</span>
        <span>{{ info?.version ?? '-' }}</span>
      </div>
    </div>

    <div class="card">
      <h3 class="card-title">升级面板自身</h3>
      <p style="margin: 0; font-size: 13px; line-height: 1.8; color: var(--text)">
        面板镜像发布新版本后，拉取最新镜像并重新创建本面板容器即可完成升级。
      </p>
    </div>

    <div class="card">
      <h3 class="card-title">功能说明</h3>
      <ul style="margin: 0; padding-left: 18px; font-size: 13px; line-height: 2; color: var(--text)">
        <li>容器：启动、停止、重启、重命名、删除、指定镜像与 tag 更新，更新失败自动回滚</li>
        <li>镜像：检测更新（比对本地与远端 registry digest）、删除、清理无标签/未使用镜像</li>
        <li>鉴权：部署时通过环境变量 <code>secretKey</code> 设置访问密码，登录后使用 JWT</li>
      </ul>
    </div>
  </div>
</template>
