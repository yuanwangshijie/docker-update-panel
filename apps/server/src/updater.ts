import type Docker from 'dockerode'
import { hasRemoteRepositoryDigest, sameImageReference } from './imageRef.js'
import type { TaskLog } from './tasks.js'

/* eslint-disable @typescript-eslint/no-explicit-any */
type InspectInfo = {
  Id?: string
  Name: string
  Image?: string
  Config: Record<string, any>
  HostConfig: Record<string, any>
  NetworkSettings?: { Networks?: Record<string, any> }
  State?: { Running?: boolean; Paused?: boolean; Status?: string }
}

const COPYABLE_HOST_CONFIG = new Set([
  'Binds',
  'BlkioDeviceReadBps',
  'BlkioDeviceReadIOps',
  'BlkioDeviceWriteBps',
  'BlkioDeviceWriteIOps',
  'BlkioWeight',
  'BlkioWeightDevice',
  'CapAdd',
  'CapDrop',
  'CgroupParent',
  'CgroupnsMode',
  'CpuCount',
  'CpuPercent',
  'CpuPeriod',
  'CpuQuota',
  'CpuRealtimePeriod',
  'CpuRealtimeRuntime',
  'CpuShares',
  'CpusetCpus',
  'CpusetMems',
  'DeviceCgroupRules',
  'DeviceRequests',
  'Devices',
  'Dns',
  'DnsOptions',
  'DnsSearch',
  'ExtraHosts',
  'GroupAdd',
  'Init',
  'IpcMode',
  'Isolation',
  'KernelMemory',
  'KernelMemoryTCP',
  'Links',
  'LogConfig',
  'Memory',
  'MemoryReservation',
  'MemorySwap',
  'MemorySwappiness',
  'Mounts',
  'NanoCpus',
  'OomKillDisable',
  'OomScoreAdj',
  'PidMode',
  'PidsLimit',
  'PortBindings',
  'Privileged',
  'PublishAllPorts',
  'ReadonlyRootfs',
  'RestartPolicy',
  'Resources',
  'Runtime',
  'SecurityOpt',
  'ShmSize',
  'StorageOpt',
  'Sysctls',
  'Tmpfs',
  'UTSMode',
  'Ulimits',
  'UsernsMode',
  'VolumeDriver',
  'VolumesFrom',
])

function cleanObject<T extends Record<string, any>>(obj: T): T {
  const out: Record<string, any> = {}
  for (const [k, v] of Object.entries(obj)) {
    if (v !== undefined && v !== null) out[k] = v
  }
  return out as T
}

function buildCreateOptions(info: InspectInfo, image: string, name: string) {
  const c = info.Config ?? {}
  const h = info.HostConfig ?? {}
  const exposedPorts: Record<string, any> = { ...(c.ExposedPorts ?? {}) }
  for (const key of Object.keys(h.PortBindings ?? {})) exposedPorts[key] = {}

  // 尽量完整复制 HostConfig，只剔除不可复用字段
  const hostConfig: Record<string, any> = {}
  for (const [key, value] of Object.entries(h)) {
    if (value === undefined || value === null || !COPYABLE_HOST_CONFIG.has(key)) continue
    hostConfig[key] = value
  }
  hostConfig.NetworkMode = h.NetworkMode ?? 'default'

  const networks = info.NetworkSettings?.Networks ?? {}
  const networkMode = typeof h.NetworkMode === 'string' ? h.NetworkMode : ''
  const specialNetwork =
    networkMode === 'host' || networkMode === 'none' || networkMode.startsWith('container:')
  const endpoints: Record<string, any> = {}
  if (!specialNetwork) {
    for (const [net, cfg] of Object.entries(networks)) {
      // 内置网络无需也不能通过 EndpointsConfig 重建
      if (net === 'bridge' || net === 'host' || net === 'none') continue
      endpoints[net] = cleanObject({
        Aliases: cfg.Aliases ?? undefined,
        IPAMConfig: cfg.IPAMConfig ?? undefined,
        Links: cfg.Links ?? undefined,
        DriverOpts: cfg.DriverOpts ?? undefined,
      })
    }
  }

  const options = cleanObject({
    name,
    Image: image,
    Cmd: c.Cmd,
    Entrypoint: c.Entrypoint,
    Env: c.Env,
    ExposedPorts: Object.keys(exposedPorts).length ? exposedPorts : undefined,
    Labels: c.Labels,
    WorkingDir: c.WorkingDir,
    User: c.User,
    // 默认 hostname 是旧容器短 ID，不复制，让新容器使用自己的 ID
    Hostname: c.Hostname && !/^[0-9a-f]{12}$/.test(c.Hostname) ? c.Hostname : undefined,
    Domainname: c.Domainname,
    Tty: c.Tty,
    OpenStdin: c.OpenStdin,
    StdinOnce: c.StdinOnce,
    StopSignal: c.StopSignal,
    StopTimeout: c.StopTimeout,
    Healthcheck: c.Healthcheck,
    Volumes: c.Volumes,
    MacAddress: c.MacAddress,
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

// 拉取镜像后与容器当前镜像 ID 对比，判断是否有实际更新
export async function pullAndCheckChanged(
  docker: Docker,
  currentImageId: string | undefined,
  currentImage: string,
  targetImage: string,
  log: TaskLog,
): Promise<boolean> {
  const sameReference = sameImageReference(currentImage, targetImage)
  const existing = await docker.getImage(targetImage).inspect().catch(() => null)
  if (sameReference && existing && !hasRemoteRepositoryDigest(existing, targetImage)) {
    log('本地构建镜像，无远端仓库，跳过拉取与更新')
    return false
  }
  log('拉取新镜像...')
  await pullImage(docker, targetImage, log)
  log('镜像拉取完成')
  const pulled = await docker
    .getImage(targetImage)
    .inspect()
    .catch(() => null)
  if (pulled?.Id && currentImageId && pulled.Id === currentImageId) {
    if (!sameReference) {
      log('镜像引用发生变化，将重建容器以更新镜像名称')
      return true
    }
    log('镜像已是最新，无需更新，跳过容器重启')
    return false
  }
  return true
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
  const wasPaused = Boolean(info.State?.Paused)
  const image = targetImage?.trim() || info.Config.Image
  log(`容器: ${name}`)
  log(`目标镜像: ${image}`)

  if (!options.skipPull) {
    const changed = await pullAndCheckChanged(docker, info.Image, info.Config.Image, image, log)
    if (!changed) return false
  }

  const networkMode = typeof info.HostConfig.NetworkMode === 'string' ? info.HostConfig.NetworkMode : ''
  if (networkMode.startsWith('container:')) {
    const target = networkMode.slice('container:'.length)
    const isSelf =
      target === info.Id ||
      target === name ||
      (info.Id !== undefined && target.length >= 12 && info.Id.startsWith(target))
    if (isSelf) throw new Error('容器正在共享自身网络命名空间，无法自动重建')
  }

  const ts = Date.now()
  const tempName = `${name}-new-${ts}`
  const oldName = `${name}-old-${ts}`
  // 静态 IP 需先停止并让出容器名，再创建新容器
  const networks = info.NetworkSettings?.Networks ?? {}
  const hasStaticIp = Object.values(networks).some(
    (c) => Boolean(c?.IPAMConfig?.IPv4Address || c?.IPAMConfig?.IPv6Address),
  )
  const requiresPreStop = hasStaticIp || Boolean(info.Config?.MacAddress)
  const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

  let newContainerId = ''
  let oldStopped = false
  let oldRenamed = false
  try {
    if (!requiresPreStop) {
      log('创建新容器...')
      const created = await docker.createContainer(buildCreateOptions(info, image, tempName))
      newContainerId = created.id
      log('新容器已创建')
    }
    if (wasRunning) {
      log('停止旧容器...')
      try {
        await container.stop({ t: 10 })
      } catch (err) {
        // 304 表示容器已经停止
        if ((err as { statusCode?: number }).statusCode !== 304) throw err
      }
      oldStopped = true
    }
    log('替换容器...')
    await container.rename({ name: oldName })
    oldRenamed = true
    if (requiresPreStop) {
      log('创建新容器...')
      const created = await docker.createContainer(buildCreateOptions(info, image, name))
      newContainerId = created.id
      log('新容器已创建')
    }
    const newContainer = docker.getContainer(newContainerId)
    if (!requiresPreStop) await newContainer.rename({ name })
    if (wasRunning) {
      await newContainer.start()
      log('新容器已启动')
      // 旧容器原本在运行则确认新容器没有启动后立即退出
      await sleep(1500)
      const state = (await newContainer.inspect()).State
      if (state && (!state.Running || state.Restarting)) {
        throw new Error(`新容器启动后未正常运行（状态 ${state.Status}，退出码 ${state.ExitCode}）`)
      }
      if (wasPaused) {
        await newContainer.pause()
        log('新容器已恢复暂停状态')
      }
    } else {
      log('旧容器原本未运行，新容器保持停止状态')
    }
  } catch (err) {
    log(`更新失败，开始回滚: ${err instanceof Error ? err.message : String(err)}`)
    if (newContainerId) {
      try {
        await docker.getContainer(newContainerId).remove({ force: true })
      } catch {
        // 忽略回滚清理错误
      }
    }
    if (oldRenamed) {
      try {
        await docker.getContainer(oldName).rename({ name })
        log('已恢复旧容器名称')
      } catch (e) {
        log(`恢复旧容器名称失败，请手动处理 ${oldName}: ${e instanceof Error ? e.message : String(e)}`)
      }
    }
    if (oldStopped && wasRunning) {
      try {
        await docker.getContainer(name).start()
        log('旧容器已重新启动')
        if (wasPaused) {
          await docker.getContainer(name).pause()
          log('旧容器已恢复暂停状态')
        }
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

  log('更新完成')
  return true
}
