import type Docker from 'dockerode'
import type { TaskLog } from './tasks.js'
import { checkImageUpdate } from './registry.js'

/* eslint-disable @typescript-eslint/no-explicit-any */
type InspectInfo = {
  Name: string
  Config: Record<string, any>
  HostConfig: Record<string, any>
  NetworkSettings?: { Networks?: Record<string, any> }
  State?: { Running?: boolean }
}

const HOST_CONFIG_KEYS = [
  'Binds', 'PortBindings', 'RestartPolicy', 'NetworkMode', 'AutoRemove', 'Privileged',
  'CapAdd', 'CapDrop', 'Devices', 'Dns', 'DnsOptions', 'DnsSearch', 'ExtraHosts', 'IpcMode',
  'Links', 'LogConfig', 'Memory', 'MemorySwap', 'NanoCpus', 'CpuShares', 'CpuPeriod',
  'CpuQuota', 'CpusetCpus', 'PidMode', 'PublishAllPorts', 'ReadonlyRootfs', 'SecurityOpt',
  'ShmSize', 'Ulimits', 'UsernsMode', 'UTSMode', 'Tmpfs', 'Sysctls', 'Runtime', 'Init',
  'CgroupParent', 'CgroupnsMode', 'OomScoreAdj', 'OomKillDisable', 'PidsLimit', 'StorageOpt',
  'VolumeDriver', 'Isolation', 'Mounts', 'Resources',
]

function cleanObject<T extends Record<string, any>>(obj: T): T {
  const out: Record<string, any> = {}
  for (const [k, v] of Object.entries(obj)) {
    if (v !== undefined && v !== null) out[k] = v
  }
  return out as T
}

function buildCreateOptions(info: InspectInfo, image: string) {
  const c = info.Config ?? {}
  const h = info.HostConfig ?? {}
  const exposedPorts: Record<string, any> = { ...(c.ExposedPorts ?? {}) }
  for (const key of Object.keys(h.PortBindings ?? {})) exposedPorts[key] = {}

  const hostConfig: Record<string, any> = { NetworkMode: 'default' }
  for (const key of HOST_CONFIG_KEYS) {
    if (h[key] !== undefined && h[key] !== null) hostConfig[key] = h[key]
  }
  hostConfig.NetworkMode = h.NetworkMode ?? 'default'

  const networks = info.NetworkSettings?.Networks ?? {}
  const endpoints: Record<string, any> = {}
  for (const [net, cfg] of Object.entries(networks)) {
    endpoints[net] = cleanObject({
      Aliases: cfg.Aliases ?? undefined,
      IPAMConfig: cfg.IPAMConfig ?? undefined,
      Links: cfg.Links ?? undefined,
      DriverOpts: cfg.DriverOpts ?? undefined,
    })
  }

  const options = cleanObject({
    name: info.Name.replace(/^\//, ''),
    Image: image,
    Cmd: c.Cmd,
    Entrypoint: c.Entrypoint,
    Env: c.Env,
    ExposedPorts: Object.keys(exposedPorts).length ? exposedPorts : undefined,
    Labels: c.Labels,
    WorkingDir: c.WorkingDir,
    User: c.User,
    Hostname: c.Hostname,
    Domainname: c.Domainname,
    Tty: c.Tty,
    OpenStdin: c.OpenStdin,
    StopSignal: c.StopSignal,
    StopTimeout: c.StopTimeout,
    Healthcheck: c.Healthcheck,
    Volumes: c.Volumes,
    HostConfig: hostConfig,
    NetworkingConfig: Object.keys(endpoints).length ? { EndpointsConfig: endpoints } : undefined,
  })
  return options as any
}

export function pullImage(docker: Docker, ref: string, log: TaskLog): Promise<void> {
  return new Promise((resolve, reject) => {
    docker.pull(ref, {}, (err: Error | null, stream?: NodeJS.ReadableStream) => {
      if (err) return reject(err)
      if (!stream) return reject(new Error('拉取镜像失败：未返回数据流'))
      let settled = false
      let lastStatus = ''
      let buffer = ''
      stream.on('data', (chunk: Buffer) => {
        buffer += chunk.toString('utf8')
        const lines = buffer.split('\n')
        buffer = lines.pop() ?? ''
        for (const line of lines) {
          if (!line.trim()) continue
          try {
            const msg = JSON.parse(line) as { status?: string; error?: string }
            if (msg.error && !settled) {
              settled = true
              reject(new Error(msg.error))
            } else if (msg.status && msg.status !== lastStatus) {
              lastStatus = msg.status
              log(`  拉取: ${msg.status}`)
            }
          } catch {
            // 非 JSON 行忽略
          }
        }
      })
      stream.on('end', () => {
        if (!settled) resolve()
      })
      stream.on('error', (e: Error) => {
        if (!settled) {
          settled = true
          reject(e)
        }
      })
    })
  })
}

// 判断目标镜像是否有更新：false=已是最新可跳过，true/null=需要拉取
export async function checkImageUpdateByRef(
  docker: Docker,
  image: string,
  log: TaskLog,
): Promise<boolean | null> {
  try {
    const local = await docker.getImage(image).inspect()
    const ts = Date.parse(local.Created)
    return await checkImageUpdate({
      id: local.Id,
      repoTags: local.RepoTags ?? [],
      repoDigests: local.RepoDigests ?? [],
      size: local.Size,
      created: Number.isNaN(ts) ? 0 : Math.floor(ts / 1000),
      containers: 0,
    })
  } catch (e) {
    log(`无法判断镜像是否有更新（${e instanceof Error ? e.message : String(e)}），将直接拉取`)
    return null
  }
}

export async function updateContainer(
  docker: Docker,
  containerId: string,
  targetImage: string | undefined,
  log: TaskLog,
  options: { skipPull?: boolean } = {},
): Promise<boolean> {
  const container = docker.getContainer(containerId)
  const info = (await container.inspect()) as InspectInfo
  const name = info.Name.replace(/^\//, '')
  const wasRunning = Boolean(info.State?.Running)
  const image = targetImage?.trim() || info.Config.Image
  log(`容器: ${name}`)
  log(`目标镜像: ${image}`)

  if (!options.skipPull) {
    log('检查镜像是否有更新...')
    const hasUpdate = await checkImageUpdateByRef(docker, image, log)
    if (hasUpdate === false) {
      log('镜像已是最新，无需更新，跳过容器重启')
      return false
    }
    log('拉取新镜像...')
    await pullImage(docker, image, log)
    log('镜像拉取完成')
  }

  if (wasRunning) {
    log('停止旧容器...')
    await container.stop({ t: 10 })
  }

  const oldName = `${name}-old-${Date.now()}`
  await container.rename({ name: oldName })
  log(`旧容器已重命名为 ${oldName}`)

  let newContainerId = ''
  try {
    const created = await docker.createContainer(buildCreateOptions(info, image))
    newContainerId = created.id
    log('新容器已创建')
    await created.start()
    log('新容器已启动')
  } catch (err) {
    log(`新容器创建/启动失败，开始回滚: ${err instanceof Error ? err.message : String(err)}`)
    if (newContainerId) {
      try {
        await docker.getContainer(newContainerId).remove({ force: true })
      } catch {
        // 忽略回滚清理错误
      }
    }
    try {
      await docker.getContainer(oldName).rename({ name })
      log('已恢复旧容器名称')
    } catch (e) {
      log(`恢复旧容器名称失败，请手动处理 ${oldName}: ${e instanceof Error ? e.message : String(e)}`)
    }
    if (wasRunning) {
      try {
        await docker.getContainer(name).start()
        log('旧容器已重新启动')
      } catch (e) {
        log(`旧容器重新启动失败: ${e instanceof Error ? e.message : String(e)}`)
      }
    }
    throw err
  }

  try {
    await docker.getContainer(oldName).remove({ force: true })
    log('旧容器已删除')
  } catch (e) {
    log(`警告: 旧容器 ${oldName} 清理失败，请手动删除: ${e instanceof Error ? e.message : String(e)}`)
  }

  await pruneUnused(docker, log)
  log('更新完成')
  return true
}

// 清理悬空镜像与构建缓存
async function pruneUnused(docker: Docker, log: TaskLog): Promise<void> {
  try {
    log('清理悬空镜像与构建缓存...')
    let reclaimed = 0
    const images = (await docker.pruneImages({ filters: { dangling: ['true'] } } as never)) as
      | { SpaceReclaimed?: number }
      | undefined
    reclaimed += images?.SpaceReclaimed ?? 0
    const builder = (await docker.pruneBuilder({} as never)) as { SpaceReclaimed?: number } | undefined
    reclaimed += builder?.SpaceReclaimed ?? 0
    log(`清理完成，释放 ${formatSize(reclaimed)}`)
  } catch (e) {
    log(`警告: 清理失败: ${e instanceof Error ? e.message : String(e)}`)
  }
}

function formatSize(bytes: number): string {
  if (!bytes) return '0 B'
  const units = ['B', 'KB', 'MB', 'GB', 'TB']
  const i = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1)
  return `${(bytes / 1024 ** i).toFixed(i === 0 ? 0 : 1)} ${units[i]}`
}
