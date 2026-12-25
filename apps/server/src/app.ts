import { timingSafeEqual } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from 'fastify'
import jwt from '@fastify/jwt'
import fastifyStatic from '@fastify/static'
import type Docker from 'dockerode'
import { z } from 'zod'
import type { BatchInfo, ContainerDetail, ContainerInfo, ImageInfo, TaskInfo } from '@docker-update-panel/shared'
import type { AppConfig } from './config.js'
import { dockerErrorMessage } from './docker.js'
import { checkUpdates, configureRegistryProxy } from './registry.js'
import { getTask, newTaskId, runTask, type TaskLog } from './tasks.js'
import { hasRemoteRepositoryDigest } from './imageRef.js'
import {
  HELPER_NAME_PREFIX,
  collectSelfUpdateResult,
  containerLogs,
  formatHelperLogs,
  takeSelfUpdateFailure,
} from './selfupdateHelper.js'
import { pullAndCheckChanged, updateContainer } from './updater.js'

declare module 'fastify' {
  interface FastifyInstance {
    authenticate: (req: FastifyRequest, reply: FastifyReply) => Promise<void>
  }
}

class HttpError extends Error {
  constructor(public statusCode: number, message: string) {
    super(message)
  }
}

function ok<T>(data: T) {
  return { code: 0, msg: 'ok', data }
}

function parse<T>(schema: z.ZodType<T>, data: unknown): T {
  const r = schema.safeParse(data)
  if (!r.success) throw new HttpError(400, r.error.issues[0]?.message ?? '参数错误')
  return r.data
}

function secretsEqual(left: string, right: string): boolean {
  const a = Buffer.from(left)
  const b = Buffer.from(right)
  return a.length === b.length && timingSafeEqual(a, b)
}

function toImageInfo(i: {
  Id: string
  RepoTags?: string[] | null
  RepoDigests?: string[] | null
  Size: number
  Created: number
  Containers?: number
}): ImageInfo {
  return {
    id: i.Id,
    repoTags: i.RepoTags ?? [],
    repoDigests: i.RepoDigests ?? [],
    size: i.Size,
    created: i.Created,
    containers: i.Containers && i.Containers > 0 ? i.Containers : 0,
  }
}

const IdParam = z.object({ id: z.string().min(1) })
const LoginSchema = z.object({ secretKey: z.string().min(1, '请输入密码') })
const RenameSchema = z.object({
  newName: z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9_.-]*$/, '容器名称只能包含字母、数字、_ . -'),
})
const UpdateSchema = z.object({ imageNameAndTag: z.string().trim().min(1).optional() })
const BatchUpdateSchema = z.object({ ids: z.array(z.string().min(1)).min(1, '没有可更新的容器').max(200) })

interface SelfInspectInfo {
  Id: string
  Image?: string
  Mounts?: { Destination: string; Source: string }[]
  Config?: { Hostname?: string; Image?: string }
}

// 优先从 mountinfo 解析容器完整 ID，兼容自定义 hostname；否则回退到默认的短 ID hostname
function getSelfIdentity(): { fullId?: string; shortId?: string } {
  try {
    const mountinfo = readFileSync('/proc/self/mountinfo', 'utf8')
    const match = mountinfo.match(/\/containers\/([0-9a-f]{64})\//)
    if (match) return { fullId: match[1] }
  } catch {
    // 非 Linux 环境忽略
  }
  const hostname = os.hostname()
  if (/^[0-9a-f]{12}$/.test(hostname)) return { shortId: hostname }
  return {}
}

function isSelfContainer(info: SelfInspectInfo): boolean {
  const { fullId, shortId } = getSelfIdentity()
  if (fullId && info.Id === fullId) return true
  if (shortId && info.Id.startsWith(shortId)) return true
  // 兜底：自定义 hostname 时按 hostname 匹配
  const hostname = info.Config?.Hostname
  return Boolean(hostname && hostname === os.hostname())
}

// 面板自身无法在停止自己后继续重建，改由挂载 docker.sock 的辅助容器完成替换
async function selfUpdate(docker: Docker, info: SelfInspectInfo, image: string, log: TaskLog): Promise<boolean> {
  log('检测到更新面板自身，将使用辅助容器完成更新')
  const changed = await pullAndCheckChanged(docker, info.Image, info.Config?.Image ?? image, image, log)
  if (!changed) return false
  const socketMount = info.Mounts?.find((m) => m.Destination === '/var/run/docker.sock')
  if (!socketMount?.Source) throw new Error('未检测到 /var/run/docker.sock 挂载，无法自动更新面板自身')
  log('启动更新辅助容器...')
  const helper = await docker.createContainer({
    name: `${HELPER_NAME_PREFIX}${Date.now()}`,
    Image: image,
    Entrypoint: ['node'],
    Cmd: ['dist/selfupdate.js', info.Id, image],
    HostConfig: {
      Binds: [`${socketMount.Source}:/var/run/docker.sock`],
    },
  })
  await helper.start()
  // 辅助容器会先等待再执行；若在停止本容器前就失败退出，直接把原因返回给页面
  const deadline = Date.now() + 10000
  while (Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 500))
    const state = await helper
      .inspect()
      .then((i) => i.State)
      .catch(() => null)
    if (!state) break
    if (!state.Running) {
      const logs = await containerLogs(docker, helper.id).catch(() => '')
      await helper.remove({ force: true }).catch(() => {})
      const tail = formatHelperLogs(logs)
      throw new Error(`自更新失败: ${tail || `辅助容器退出码 ${state.ExitCode}`}`)
    }
  }
  log('辅助容器已启动，面板容器即将停止并由新容器接管')
  log('面板更新完成后请手动刷新页面')
  return true
}

export function buildApp(config: AppConfig, docker: Docker): FastifyInstance {
  const app = Fastify({ logger: { level: 'info' }, trustProxy: config.trustProxy })
  configureRegistryProxy(docker)
  const updatingContainers = new Set<string>()
  const busyContainers = new Set<string>()
  const batches = new Map<string, BatchInfo>()

  const cleanupBatches = () => {
    const now = Date.now()
    for (const [id, batch] of batches) {
      if (now - batch.createdAt > 30 * 60 * 1000) batches.delete(id)
    }
  }

  const beginContainerOperation = (id: string) => {
    if (busyContainers.has(id)) return false
    busyContainers.add(id)
    return true
  }
  const finishContainerOperation = (id: string) => {
    busyContainers.delete(id)
    updatingContainers.delete(id)
  }
  const busyError = (id: string) =>
    new HttpError(409, updatingContainers.has(id) ? '该容器正在更新中，请稍候' : '该容器正在执行其他操作，请稍候')

  app.register(jwt, { secret: config.secretKey })
  app.decorate('authenticate', async (req: FastifyRequest, reply: FastifyReply) => {
    try {
      await req.jwtVerify()
    } catch {
      await reply.code(401).send({ code: 401, msg: '未登录或登录已过期' })
    }
  })
  const auth = { preHandler: [app.authenticate] }

  app.get('/api/version', async () => ok({ version: config.buildId }))

  app.setErrorHandler((err, _req, reply) => {
    if (err instanceof HttpError) {
      return reply.code(err.statusCode).send({ code: err.statusCode, msg: err.message })
    }
    const status = (err as { statusCode?: number }).statusCode ?? 500
    const code = status >= 400 && status < 600 ? status : 500
    return reply.code(code).send({ code, msg: dockerErrorMessage(err) })
  })

  // 认证
  const loginFailures = new Map<string, { count: number; resetAt: number }>()
  app.post('/api/auth', async (req) => {
    const key = req.ip
    const now = Date.now()
    for (const [k, v] of loginFailures) if (v.resetAt <= now) loginFailures.delete(k)
    const rec = loginFailures.get(key)
    if (rec && rec.count >= 5) throw new HttpError(429, '密码错误次数过多，请 5 分钟后再试')
    const body = parse(LoginSchema, req.body)
    if (!secretsEqual(body.secretKey, config.secretKey)) {
      loginFailures.set(key, {
        count: (rec?.count ?? 0) + 1,
        resetAt: now + 5 * 60 * 1000,
      })
      throw new HttpError(401, '密码错误')
    }
    loginFailures.delete(key)
    const token = app.jwt.sign({ sub: 'admin' }, { expiresIn: '7d' })
    return ok({ token })
  })

  // 上次面板自更新失败信息（读取一次后清空）
  app.get('/api/selfupdate/last-error', auth, async () => {
    await collectSelfUpdateResult(docker)
    return ok({ error: takeSelfUpdateFailure() })
  })

  app.get('/api/batches/:batchid', auth, async (req) => {
    const { batchid } = req.params as { batchid: string }
    cleanupBatches()
    const batch = batches.get(batchid)
    if (!batch) throw new HttpError(404, '批量任务不存在或已过期')
    return ok(batch)
  })

  // 任务进度
  app.get('/api/progress/:taskid', auth, async (req) => {
    const { taskid } = req.params as { taskid: string }
    const task = getTask(taskid)
    if (!task) throw new HttpError(404, '任务不存在或已过期')
    const data: TaskInfo = task
    return ok(data)
  })

  // 容器
  app.get('/api/containers', auth, async () => {
    const [list, images] = await Promise.all([
      docker.listContainers({ all: true }),
      docker.listImages({ all: false }),
    ])
    const imageMap = new Map(images.map((image) => [image.Id, image]))
    const data: ContainerInfo[] = list.map((c) => ({
      id: c.Id,
      name: (c.Names?.[0] ?? '').replace(/^\//, ''),
      image: c.Image,
      imageId: c.ImageID,
      state: c.State,
      status: c.Status,
      created: c.Created,
      updating: updatingContainers.has(c.Id),
      localImage: !hasRemoteRepositoryDigest(imageMap.get(c.ImageID), c.Image),
    }))
    return ok(data)
  })

  app.post('/api/containers/update-batch', auth, async (req) => {
    cleanupBatches()
    const { ids } = parse(BatchUpdateSchema, req.body ?? {})
    const queue: string[] = []
    const seen = new Set<string>()
    let skippedSelf = false
    let skippedLocal = 0
    let alreadyUpdating = 0
    let alreadyBusy = 0
    for (const requestedId of ids) {
      const info = await docker.getContainer(requestedId).inspect().catch(() => null)
      if (!info) continue
      const id = String(info.Id)
      if (seen.has(id)) continue
      seen.add(id)
      if (updatingContainers.has(id)) {
        alreadyUpdating++
        continue
      }
      if (!beginContainerOperation(id)) {
        alreadyBusy++
        continue
      }
      let queued = false
      try {
        if (isSelfContainer(info as unknown as SelfInspectInfo)) {
          skippedSelf = true
          continue
        }
        if (info.Config?.Image?.startsWith('sha256:')) continue
        const img = await docker.getImage(info.Image).inspect().catch(() => null)
        if (!hasRemoteRepositoryDigest(img, info.Config.Image)) {
          skippedLocal++
          continue
        }
        updatingContainers.add(id)
        queue.push(id)
        queued = true
      } finally {
        if (!queued) finishContainerOperation(id)
      }
    }
    const batchId = queue.length ? newTaskId() : undefined
    if (queue.length) {
      const now = Date.now()
      const batch: BatchInfo = {
        batchId: batchId!,
        status: 'running',
        total: queue.length,
        completed: 0,
        succeeded: 0,
        skipped: 0,
        failed: 0,
        errors: [],
        createdAt: now,
      }
      batches.set(batch.batchId, batch)
      void (async () => {
        let cursor = 0
        const worker = async () => {
          while (cursor < queue.length) {
            const id = queue[cursor++]
            try {
              const updated = await updateContainer(docker, id, undefined, (msg) =>
                console.log(`[batch:${id.slice(0, 12)}] ${msg}`),
              )
              if (updated === false) batch.skipped++
              else batch.succeeded++
            } catch (err) {
              console.error(`[batch:${id.slice(0, 12)}] 更新失败: ${err instanceof Error ? err.message : String(err)}`)
              batch.failed++
              batch.errors.push(`${id.slice(0, 12)}: ${err instanceof Error ? err.message : String(err)}`)
            } finally {
              batch.completed++
              finishContainerOperation(id)
            }
          }
        }
        await Promise.all(Array.from({ length: Math.min(2, queue.length) }, () => worker()))
        batch.status = batch.failed > 0 ? 'error' : 'success'
      })()
    }
    return ok({ batchId, started: queue.length, skippedSelf, skippedLocal, alreadyUpdating, alreadyBusy })
  })

  app.get('/api/containers/check', auth, async () => {
    const [containers, images] = await Promise.all([
      docker.listContainers({ all: true }),
      docker.listImages({ all: false }),
    ])
    const imageMap = new Map(images.map((image) => [image.Id, toImageInfo(image)]))
    const targets = containers.flatMap((container) => {
      const image = imageMap.get(container.ImageID)
      return image ? [{ key: container.Id, tag: container.Image, image }] : []
    })
    const updateMap = await checkUpdates(targets)
    const result = Object.fromEntries(containers.map((container) => [container.Id, updateMap[container.Id] ?? 'unknown']))
    return ok(result)
  })

  app.get('/api/container/:id', auth, async (req) => {
    const { id } = parse(IdParam, req.params)
    const info = await docker.getContainer(id).inspect()
    const imageInfo = await docker.getImage(info.Image).inspect().catch(() => null)
    const ports = Object.entries(info.NetworkSettings?.Ports ?? {}).flatMap(([target, bindings]) => {
      const [containerPort, protocol = 'tcp'] = target.split('/')
      if (!bindings?.length) return [{ containerPort, protocol }]
      return bindings.map((binding) => ({
        containerPort,
        hostIp: binding.HostIp || undefined,
        hostPort: binding.HostPort || undefined,
        protocol,
      }))
    })
    const detail: ContainerDetail = {
      id: info.Id,
      name: info.Name.replace(/^\//, ''),
      image: info.Config.Image,
      imageId: info.Image,
      state: info.State.Status,
      status: info.State.Status,
      statusDetail: info.State.Status,
      created: Math.floor(new Date(info.Created).getTime() / 1000),
      updating: updatingContainers.has(info.Id),
      localImage: !hasRemoteRepositoryDigest(imageInfo, info.Config.Image),
      startedAt: info.State.StartedAt,
      finishedAt: info.State.FinishedAt,
      restartCount: info.RestartCount,
      ports,
      mounts: (info.Mounts ?? []).map((mount: Record<string, unknown>) => ({
        type: String(mount.Type ?? 'bind'),
        source: String(mount.Source ?? ''),
        destination: String(mount.Destination ?? ''),
        readOnly: mount.RW === false,
      })),
      networks: Object.keys(info.NetworkSettings?.Networks ?? {}),
      command: Array.isArray(info.Config.Cmd) ? info.Config.Cmd.map(String) : [],
    }
    return ok(detail)
  })

  for (const action of ['start', 'stop', 'restart'] as const) {
    app.post(`/api/container/:id/${action}`, auth, async (req) => {
      const requested = parse(IdParam, req.params).id
      const id = String((await docker.getContainer(requested).inspect()).Id)
      if (!beginContainerOperation(id)) throw busyError(id)
      try {
        const container = docker.getContainer(id) as unknown as Record<string, () => Promise<unknown>>
        await container[action]()
        return ok({ id, action })
      } finally {
        finishContainerOperation(id)
      }
    })
  }

  app.post('/api/container/:id/rename', auth, async (req) => {
    const requested = parse(IdParam, req.params).id
    const { newName } = parse(RenameSchema, req.body)
    const id = String((await docker.getContainer(requested).inspect()).Id)
    if (!beginContainerOperation(id)) throw busyError(id)
    try {
      await docker.getContainer(id).rename({ name: newName })
      return ok({ id, newName })
    } finally {
      finishContainerOperation(id)
    }
  })

  app.delete('/api/container/:id', auth, async (req) => {
    const requested = parse(IdParam, req.params).id
    const id = String((await docker.getContainer(requested).inspect()).Id)
    if (!beginContainerOperation(id)) throw busyError(id)
    try {
      const container = docker.getContainer(id)
      try {
        const info = await container.inspect()
        if (info.State?.Running) await container.stop({ t: 10 })
      } catch (err) {
        if ((err as { statusCode?: number }).statusCode !== 404) throw err
      }
      await container.remove({ force: true })
      return ok({ id })
    } finally {
      finishContainerOperation(id)
    }
  })

  app.post('/api/container/:id/update', auth, async (req) => {
    const requested = parse(IdParam, req.params).id
    const body = parse(UpdateSchema, req.body ?? {})
    const id = String((await docker.getContainer(requested).inspect()).Id)
    if (!beginContainerOperation(id)) throw busyError(id)
    let taskStarted = false
    try {
      const container = docker.getContainer(id)
      const info = (await container.inspect()) as unknown as SelfInspectInfo & { Config: { Image: string } }
      const image = body.imageNameAndTag?.trim() || info.Config.Image
      if (image.startsWith('sha256:')) {
        throw new HttpError(400, '当前容器镜像以镜像 ID 记录，请在目标镜像中填写完整镜像名:标签')
      }
      if (
        !body.imageNameAndTag &&
        !hasRemoteRepositoryDigest(await docker.getImage(image).inspect().catch(() => null), image)
      ) {
        throw new HttpError(400, '本地构建镜像无远端仓库可拉取，请在目标镜像中填写完整镜像名:标签')
      }
      updatingContainers.add(id)
      const taskId = newTaskId()
      const run = (fn: (log: TaskLog) => Promise<boolean>) => async (log: TaskLog) => {
        try {
          return await fn(log)
        } finally {
          finishContainerOperation(id)
        }
      }
      if (isSelfContainer(info)) {
        runTask(taskId, run((log) => selfUpdate(docker, info, image, log)))
        taskStarted = true
        return ok({ taskId, self: true })
      }
      runTask(taskId, run((log) => updateContainer(docker, id, image, log)))
      taskStarted = true
      return ok({ taskId })
    } finally {
      if (!taskStarted) finishContainerOperation(id)
    }
  })

  // 镜像
  app.get('/api/images', auth, async () => {
    const list = await docker.listImages({ all: false })
    return ok(list.map(toImageInfo))
  })

  app.delete('/api/image/:id', auth, async (req) => {
    const { id } = parse(IdParam, req.params)
    const query = req.query as { force?: string }
    await docker.getImage(id).remove({ force: query.force === 'true' })
    return ok({ id })
  })

  // 生产环境托管前端静态文件
  if (config.webDist && existsSync(path.join(config.webDist, 'index.html'))) {
    app.register(fastifyStatic, { root: config.webDist })
    app.setNotFoundHandler((req, reply) => {
      if (req.raw.url?.startsWith('/api')) {
        return reply.code(404).send({ code: 404, msg: '接口不存在' })
      }
      return reply.sendFile('index.html')
    })
  }

  return app
}
