import { existsSync, readFileSync } from 'node:fs'
import https from 'node:https'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import tls from 'node:tls'
import type { ImageInfo, UpdateCheckMap } from '@docker-update-panel/shared'
import { parseImageReference, repositoryDigests, type ImageReference } from './imageRef.js'

const ACCEPT =
  'application/vnd.docker.distribution.manifest.v2+json, application/vnd.docker.distribution.manifest.list.v2+json, application/vnd.oci.image.index.v1+json, application/vnd.oci.image.manifest.v1+json'

export interface UpdateCheckTarget {
  key: string
  tag: string
  image: ImageInfo
}

interface SimpleResponse {
  status: number
  headers: Record<string, string>
  body: string
}

// 检测请求使用的代理：优先容器环境变量，其次复用 Docker daemon 的代理配置
let dockerInfoProvider: { info(): Promise<unknown> } | null = null
let proxyLoading: Promise<void> | null = null
const registryProxy = { http: '', https: '', noProxy: '' }

export function configureRegistryProxy(docker: { info(): Promise<unknown> }): void {
  dockerInfoProvider = docker
}

function ensureProxyLoaded(): Promise<void> {
  if (proxyLoading) return proxyLoading
  proxyLoading = (async () => {
    const envHttp = process.env.HTTP_PROXY || process.env.http_proxy || ''
    const envHttps = process.env.HTTPS_PROXY || process.env.https_proxy || ''
    const envNo = process.env.NO_PROXY || process.env.no_proxy || ''
    if (envHttp || envHttps) {
      registryProxy.http = envHttp
      registryProxy.https = envHttps
      registryProxy.noProxy = envNo
      return
    }
    if (!dockerInfoProvider) return
    try {
      const info = (await Promise.race([
        dockerInfoProvider.info(),
        new Promise<null>((resolve) => {
          const timer = setTimeout(() => resolve(null), 3000)
          timer.unref?.()
        }),
      ])) as Record<string, unknown> | null
      if (!info) return
      registryProxy.http = typeof info.HttpProxy === 'string' ? info.HttpProxy : ''
      registryProxy.https = typeof info.HttpsProxy === 'string' ? info.HttpsProxy : ''
      registryProxy.noProxy = typeof info.NoProxy === 'string' ? info.NoProxy : ''
    } catch {
      // 读取 daemon 代理配置失败时直接连接
    }
  })()
  return proxyLoading
}

function bypassProxy(hostname: string, noProxy: string): boolean {
  if (!noProxy) return false
  const host = hostname.toLowerCase()
  return noProxy
    .split(',')
    .map((item) => item.trim().toLowerCase())
    .filter(Boolean)
    .some((entry) => {
      if (entry === '*') return true
      const p = entry.replace(/^\./, '')
      return host === p || host.endsWith(`.${p}`)
    })
}

function proxyFor(url: URL): URL | null {
  const raw =
    url.protocol === 'https:' ? registryProxy.https || registryProxy.http : registryProxy.http || registryProxy.https
  if (!raw || bypassProxy(url.hostname, registryProxy.noProxy)) return null
  try {
    return new URL(raw.includes('://') ? raw : `http://${raw}`)
  } catch {
    return null
  }
}

function connectTunnel(proxy: URL, targetHost: string, targetPort: number, timeoutMs: number): Promise<net.Socket> {
  return new Promise((resolve, reject) => {
    const socket = net.connect({ host: proxy.hostname, port: Number(proxy.port) || 80 })
    let settled = false
    let buf: Buffer = Buffer.alloc(0)
    const finish = (err: Error | null, sock?: net.Socket) => {
      if (settled) return
      settled = true
      socket.removeAllListeners()
      socket.setTimeout(0)
      if (err) {
        socket.destroy()
        reject(err)
      } else {
        resolve(sock!)
      }
    }
    socket.setTimeout(timeoutMs, () => finish(new Error('连接代理超时')))
    socket.once('error', (err) => finish(err))
    socket.once('connect', () => {
      const lines = [`CONNECT ${targetHost}:${targetPort} HTTP/1.1`, `Host: ${targetHost}:${targetPort}`]
      if (proxy.username || proxy.password) {
        const auth = Buffer.from(
          `${decodeURIComponent(proxy.username)}:${decodeURIComponent(proxy.password)}`,
        ).toString('base64')
        lines.push(`Proxy-Authorization: Basic ${auth}`)
      }
      socket.write(`${lines.join('\r\n')}\r\n\r\n`)
    })
    const onData = (chunk: Buffer) => {
      buf = Buffer.concat([buf, chunk])
      const idx = buf.indexOf('\r\n\r\n')
      if (idx === -1) {
        if (buf.length > 16384) finish(new Error('代理响应异常'))
        return
      }
      const head = buf.subarray(0, idx).toString('latin1')
      const statusLine = head.split('\r\n')[0] ?? ''
      const code = Number(statusLine.split(' ')[1])
      if (code !== 200) {
        finish(new Error(`代理连接失败: ${statusLine}`))
        return
      }
      socket.removeListener('data', onData)
      const rest = buf.subarray(idx + 4)
      if (rest.length) socket.unshift(rest)
      finish(null, socket)
    }
    socket.on('data', onData)
  })
}

async function httpsRequest(
  url: URL,
  method: string,
  headers: Record<string, string>,
  timeoutMs = 15000,
): Promise<SimpleResponse> {
  await ensureProxyLoaded()
  const proxy = proxyFor(url)
  let tlsSocket: tls.TLSSocket | null = null
  if (proxy) {
    const tunnel = await connectTunnel(proxy, url.hostname, Number(url.port) || 443, timeoutMs)
    tlsSocket = tls.connect({ socket: tunnel, servername: url.hostname })
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('连接 registry TLS 超时')), timeoutMs)
      tlsSocket!.once('secureConnect', () => {
        clearTimeout(timer)
        resolve()
      })
      tlsSocket!.once('error', (err) => {
        clearTimeout(timer)
        reject(err)
      })
    })
  }
  return new Promise((resolve, reject) => {
    let agent: https.Agent | undefined
    if (tlsSocket) {
      const socket = tlsSocket
      agent = new https.Agent({ keepAlive: false, maxSockets: 1 })
      agent.createConnection = () => socket
    }
    const req = https.request(
      {
        host: url.hostname,
        servername: url.hostname,
        method,
        path: `${url.pathname}${url.search}`,
        headers: { ...headers, Host: url.host },
        agent,
      },
      (res) => {
        const chunks: Buffer[] = []
        res.on('data', (chunk: Buffer) => chunks.push(chunk))
        res.on('end', () => {
          const respHeaders: Record<string, string> = {}
          for (const [k, v] of Object.entries(res.headers)) {
            if (typeof v === 'string') respHeaders[k.toLowerCase()] = v
            else if (Array.isArray(v)) respHeaders[k.toLowerCase()] = v.join(', ')
          }
          resolve({
            status: res.statusCode ?? 0,
            headers: respHeaders,
            body: Buffer.concat(chunks).toString('utf8'),
          })
        })
        res.on('error', reject)
      },
    )
    req.setTimeout(timeoutMs, () => req.destroy(new Error('请求 registry 超时')))
    req.on('error', reject)
    req.end()
  })
}

function registryHost(value: string): string {
  const host = value.replace(/^[a-z]+:\/\//i, '').split('/')[0]?.toLowerCase() ?? ''
  return ['docker.io', 'index.docker.io', 'registry-1.docker.io'].includes(host) ? 'registry-1.docker.io' : host
}

export function registryAuthorization(host: string, configText?: string): string | undefined {
  let raw = configText ?? process.env.DOCKER_AUTH_CONFIG ?? ''
  if (!raw) {
    const directory = process.env.DOCKER_CONFIG || path.join(os.homedir(), '.docker')
    const file = path.join(directory, 'config.json')
    if (!existsSync(file)) return undefined
    try {
      raw = readFileSync(file, 'utf8')
    } catch {
      return undefined
    }
  }
  try {
    const data = JSON.parse(raw) as { auths?: Record<string, { auth?: string; username?: string; password?: string }> }
    const target = registryHost(host)
    for (const [key, value] of Object.entries(data.auths ?? {})) {
      if (registryHost(key) !== target) continue
      if (value.auth) return `Basic ${value.auth}`
      if (value.username !== undefined && value.password !== undefined) {
        return `Basic ${Buffer.from(`${value.username}:${value.password}`).toString('base64')}`
      }
    }
  } catch {
    // 无效凭据配置按匿名处理
  }
  return undefined
}

async function getBearerToken(header: string, repo: string, authorization?: string): Promise<string> {
  const params: Record<string, string> = {}
  const re = /(\w+)="([^"]*)"/g
  let m: RegExpExecArray | null
  while ((m = re.exec(header))) params[m[1]] = m[2]
  if (!params.realm) throw new Error('registry 未返回 realm')
  const url = new URL(params.realm)
  if (params.service) url.searchParams.set('service', params.service)
  url.searchParams.set('scope', params.scope ?? `repository:${repo}:pull`)
  const res = await httpsRequest(url, 'GET', authorization ? { Authorization: authorization } : {}, 15000)
  if (res.status < 200 || res.status >= 300) throw new Error(`获取 registry token 失败: ${res.status}`)
  const data = JSON.parse(res.body) as { token?: string; access_token?: string }
  const token = data.token ?? data.access_token
  if (!token) throw new Error('registry 未返回 token')
  return token
}

async function headManifest(host: string, repo: string, tag: string, authorization?: string): Promise<SimpleResponse> {
  const headers: Record<string, string> = { Accept: ACCEPT }
  if (authorization) headers.Authorization = authorization
  return httpsRequest(new URL(`https://${host}/v2/${repo}/manifests/${tag}`), 'HEAD', headers, 15000)
}

const digestCache = new Map<string, { digest: string; exp: number }>()
const DIGEST_TTL = 60 * 1000

async function fetchRemoteDigest(ref: ImageReference): Promise<string> {
  if (!ref.tag) throw new Error('缺少镜像标签')
  const key = `${ref.host}/${ref.repo}:${ref.tag}`
  const cached = digestCache.get(key)
  if (cached && cached.exp > Date.now()) return cached.digest
  const basic = registryAuthorization(ref.host)
  let res = await headManifest(ref.host, ref.repo, ref.tag, basic)
  if (res.status === 401) {
    const challenge = res.headers['www-authenticate'] ?? ''
    if (/^bearer/i.test(challenge)) {
      const token = await getBearerToken(challenge, ref.repo, basic)
      res = await headManifest(ref.host, ref.repo, ref.tag, `Bearer ${token}`)
    } else if (!basic) {
      throw new Error('registry 需要账号认证，请配置 DOCKER_AUTH_CONFIG')
    }
  }
  if (res.status < 200 || res.status >= 300) throw new Error(`查询远端镜像失败: HTTP ${res.status}`)
  const digest = res.headers['docker-content-digest']
  if (!digest) throw new Error('远端未返回 Docker-Content-Digest')
  digestCache.set(key, { digest, exp: Date.now() + DIGEST_TTL })
  return digest
}

// 返回 true=有新版本，false=已是最新，null=无法判断，local=本地构建无远端仓库
async function checkOne(image: ImageInfo, tag: string): Promise<boolean | null | 'local'> {
  if (!tag || tag.endsWith(':<none>') || tag.startsWith('sha256:') || tag.includes('@')) return null
  const ref = parseImageReference(tag)
  if (!ref) return null
  if (image.repoDigests.length === 0) return 'local'
  const locals = repositoryDigests({ RepoDigests: image.repoDigests }, ref)
  if (locals.length === 0) return null
  let remote = ''
  let lastErr: unknown = null
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      remote = await fetchRemoteDigest(ref)
      lastErr = null
      break
    } catch (err) {
      lastErr = err
      if (attempt === 0) await new Promise((resolve) => setTimeout(resolve, 300))
    }
  }
  if (lastErr) throw lastErr
  return !locals.includes(remote)
}

export async function checkUpdates(targets: UpdateCheckTarget[]): Promise<UpdateCheckMap> {
  const result: UpdateCheckMap = {}
  const concurrency = 6
  let cursor = 0
  const worker = async () => {
    while (cursor < targets.length) {
      const target = targets[cursor++]
      try {
        const need = await checkOne(target.image, target.tag)
        result[target.key] = need === 'local' ? 'local' : need === true ? 'updatable' : need === false ? 'latest' : 'unknown'
      } catch {
        result[target.key] = 'unknown'
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, targets.length) }, () => worker()))
  return result
}
