import { createDocker } from './docker.js'
import { updateContainer } from './updater.js'

async function main() {
  const [containerId, image] = process.argv.slice(2)
  if (!containerId || !image) throw new Error('usage: selfupdate <containerId> <image>')
  const docker = createDocker(process.env.DOCKER_HOST ?? '')
  const log = (msg: string) => console.log(`[selfupdate] ${msg}`)
  // 等待父容器把响应写回后再停止它
  await new Promise((resolve) => setTimeout(resolve, 2000))
  await updateContainer(docker, containerId, image, log, { skipPull: true })
}

main().catch((err) => {
  console.error(`[selfupdate] ${err instanceof Error ? err.message : String(err)}`)
  process.exit(1)
})
