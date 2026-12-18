import { existsSync, readFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from 'fastify'
import jwt from '@fastify/jwt'
import fastifyStatic from '@fastify/static'
import type Docker from 'dockerode'
import { z } from 'zod'
import type { ContainerInfo, ImageInfo, TaskInfo } from '@docker-update-panel/shared'
import type { AppConfig } from './config.js'
import { dockerErrorMessage } from './docker.js'
import { checkUpdates } from './registry.js'
import { getTask, newTaskId, runTask, type TaskLog } from './tasks.js'
import { checkImageUpdateByRef, pullImage, updateContainer } from './updater.js'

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
const PruneSchema = z.object({ mode: z.enum(['dangling', 'unused']) })

interface SelfInspectInfo {
  Id: string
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
  log('检查镜像是否有更新...')
  const hasUpdate = await checkImageUpdateByRef(docker, image, log)
  if (hasUpdate === false) {
    log('镜像已是最新，无需更新面板')
    return false
  }
  log('拉取新镜像...')
  await pullImage(docker, image, log)
  log('镜像拉取完成')
  const socketMount = info.Mounts?.find((m) => m.Destination === '/var/run/docker.sock')
  if (!socketMount?.Source) throw new Error('未检测到 /var/run/docker.sock 挂载，无法自动更新面板自身')
  log('启动更新辅助容器...')
  const helper = await docker.createContainer({
    name: `dup-selfupdate-helper-${Date.now()}`,
    Image: image,
    Entrypoint: ['node'],
    Cmd: ['dist/selfupdate.js', info.Id, image],
    HostConfig: {
      AutoRemove: true,
      Binds: [`${socketMount.Source}:/var/run/docker.sock`],
    },
  })
  await helper.start()
  // 辅助容器启动后会先等待再停止本容器，这里短暂确认它没有立即退出
  await new Promise((resolve) => setTimeout(resolve, 1200))
  const alive = await helper
    .inspect()
    .then(() => true)
    .catch(() => false)
  if (!alive) throw new Error('更新辅助容器启动后立即退出，请确认目标镜像包含自更新脚本（需新版本镜像）')
  log('辅助容器已启动，面板容器即将停止并由新容器接管')
  log('面板更新完成后请手动刷新页面')
  return true
}

export function buildApp(config: AppConfig, docker: Docker): FastifyInstance {
  const app = Fastify({ logger: { level: 'info' } })

  app.register(jwt, { secret: config.secretKey })
  app.decorate('authenticate', async (req: FastifyRequest, reply: FastifyReply) => {
    try {
      await req.jwtVerify()
    } catch {
      await reply.code(401).send({ code: 401, msg: '未登录或登录已过期' })
    }
  })
  const auth = { preHandler: [app.authenticate] }

  app.setErrorHandler((err, _req, reply) => {
    if (err instanceof HttpError) {
      return reply.code(err.statusCode).send({ code: err.statusCode, msg: err.message })
    }
    const status = (err as { statusCode?: number }).statusCode ?? 500
    const code = status >= 400 && status < 600 ? status : 500
    return reply.code(code).send({ code, msg: dockerErrorMessage(err) })
  })

  // 认证
  app.post('/api/auth', async (req) => {
    const body = parse(LoginSchema, req.body)
    if (body.secretKey !== config.secretKey) throw new HttpError(401, '密码错误')
    const token = app.jwt.sign({ sub: 'admin' }, { expiresIn: '7d' })
    return ok({ token })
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
    const list = await docker.listContainers({ all: true })
    const data: ContainerInfo[] = list.map((c) => ({
      id: c.Id,
      name: (c.Names?.[0] ?? '').replace(/^\//, ''),
      image: c.Image,
      imageId: c.ImageID,
      state: c.State,
      status: c.Status,
      created: c.Created,
    }))
    return ok(data)
  })

  app.get('/api/containers/check', auth, async () => {
    const [containers, images] = await Promise.all([
      docker.listContainers({ all: true }),
      docker.listImages({ all: false }),
    ])
    const usedImageIds = new Set(containers.map((c) => c.ImageID))
    const updateMap = await checkUpdates(images.filter((i) => usedImageIds.has(i.Id)).map(toImageInfo))
    const result: Record<string, boolean> = {}
    for (const c of containers) result[c.Id] = Boolean(updateMap[c.ImageID])
    return ok(result)
  })

  for (const action of ['start', 'stop', 'restart'] as const) {
    app.post(`/api/container/:id/${action}`, auth, async (req) => {
      const { id } = parse(IdParam, req.params)
      const container = docker.getContainer(id) as unknown as Record<string, () => Promise<unknown>>
      await container[action]()
      return ok({ id, action })
    })
  }

  app.post('/api/container/:id/rename', auth, async (req) => {
    const { id } = parse(IdParam, req.params)
    const { newName } = parse(RenameSchema, req.body)
    await docker.getContainer(id).rename({ name: newName })
    return ok({ id, newName })
  })

  app.delete('/api/container/:id', auth, async (req) => {
    const { id } = parse(IdParam, req.params)
    const container = docker.getContainer(id)
    try {
      const info = await container.inspect()
      if (info.State?.Running) await container.stop({ t: 10 })
    } catch (err) {
      if ((err as { statusCode?: number }).statusCode !== 404) throw err
    }
    await container.remove({ force: true })
    return ok({ id })
  })

  app.post('/api/container/:id/update', auth, async (req) => {
    const { id } = parse(IdParam, req.params)
    const body = parse(UpdateSchema, req.body ?? {})
    const container = docker.getContainer(id)
    const info = (await container.inspect()) as unknown as SelfInspectInfo & { Config: { Image: string } }
    const image = body.imageNameAndTag?.trim() || info.Config.Image
    if (image.startsWith('sha256:')) {
      throw new HttpError(400, '当前容器镜像以镜像 ID 记录，请在目标镜像中填写完整镜像名:标签')
    }
    const taskId = newTaskId()
    if (isSelfContainer(info)) {
      runTask(taskId, (log) => selfUpdate(docker, info, image, log))
      return ok({ taskId, self: true })
    }
    runTask(taskId, (log) => updateContainer(docker, id, image, log))
    return ok({ taskId })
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

  app.post('/api/images/prune', auth, async (req) => {
    const { mode } = parse(PruneSchema, req.body)
    const filters = mode === 'dangling' ? { dangling: ['true'] } : {}
    const res = (await docker.pruneImages({ filters } as never)) as
      | { SpaceReclaimed?: number; ImagesDeleted?: unknown[] }
      | undefined
    return ok({ reclaimed: res?.SpaceReclaimed ?? 0, deleted: res?.ImagesDeleted ?? [] })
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
