import { fileURLToPath } from 'node:url'
import path from 'node:path'
import { loadConfig } from './config.js'
import { createDocker } from './docker.js'
import { buildApp } from './app.js'
import { collectSelfUpdateResult } from './selfupdateHelper.js'

async function main() {
  const config = loadConfig()
  if (!config.webDist) {
    config.webDist = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../web/dist')
  }
  const docker = createDocker(config.dockerHost)
  const app = buildApp(config, docker)
  await app.listen({ port: config.port, host: config.host })
  app.log.info(`Docker 更新面板已启动: http://localhost:${config.port}`)
  // 清理自更新遗留的辅助容器，稍后再执行一次以覆盖刚结束的辅助容器
  void collectSelfUpdateResult(docker)
  setTimeout(() => void collectSelfUpdateResult(docker), 10000).unref()
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err)
  process.exit(1)
})
