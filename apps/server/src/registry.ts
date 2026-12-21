import type { ImageInfo, UpdateCheckMap } from '@docker-update-panel/shared'

const ACCEPT =
  'application/vnd.docker.distribution.manifest.v2+json, application/vnd.docker.distribution.manifest.list.v2+json, application/vnd.oci.image.index.v1+json, application/vnd.oci.image.manifest.v1+json'

interface ParsedRef {
  host: string
  repo: string
  tag: string
}

function parseImageRef(full: string): ParsedRef | null {
  let ref = full.split('@')[0]
  if (!ref) return null
  let tag = 'latest'
  const lastColon = ref.lastIndexOf(':')
  const lastSlash = ref.lastIndexOf('/')
  if (lastColon > lastSlash) {
    tag = ref.slice(lastColon + 1)
    ref = ref.slice(0, lastColon)
  }
  const firstSlash = ref.indexOf('/')
  const first = firstSlash === -1 ? ref : ref.slice(0, firstSlash)
  let host = 'registry-1.docker.io'
  let repo: string
  if (first.includes('.') || first.includes(':') || first === 'localhost') {
    host = first
    repo = ref.slice(firstSlash + 1)
  } else {
    repo = firstSlash === -1 ? `library/${ref}` : ref
  }
  if (!repo || !tag || tag === '<none>') return null
  return { host, repo, tag }
}

async function getBearerToken(header: string, repo: string): Promise<string> {
  const params: Record<string, string> = {}
  const re = /(\w+)="([^"]*)"/g
  let m: RegExpExecArray | null
  while ((m = re.exec(header))) params[m[1]] = m[2]
  if (!params.realm) throw new Error('registry 未返回 realm')
  const url = new URL(params.realm)
  if (params.service) url.searchParams.set('service', params.service)
  url.searchParams.set('scope', params.scope ?? `repository:${repo}:pull`)
  const res = await fetch(url, { signal: AbortSignal.timeout(15000) })
  if (!res.ok) throw new Error(`获取 registry token 失败: ${res.status}`)
  const data = (await res.json()) as { token?: string; access_token?: string }
  const token = data.token ?? data.access_token
  if (!token) throw new Error('registry 未返回 token')
  return token
}

async function headManifest(host: string, repo: string, tag: string, token?: string) {
  const headers: Record<string, string> = { Accept: ACCEPT }
  if (token) headers.Authorization = `Bearer ${token}`
  return fetch(`https://${host}/v2/${repo}/manifests/${tag}`, {
    method: 'HEAD',
    headers,
    signal: AbortSignal.timeout(15000),
  })
}

const digestCache = new Map<string, { digest: string; exp: number }>()
const DIGEST_TTL = 60 * 1000

async function fetchRemoteDigest(ref: ParsedRef): Promise<string> {
  const key = `${ref.host}/${ref.repo}:${ref.tag}`
  const cached = digestCache.get(key)
  if (cached && cached.exp > Date.now()) return cached.digest
  let res = await headManifest(ref.host, ref.repo, ref.tag)
  if (res.status === 401) {
    const challenge = res.headers.get('www-authenticate') ?? ''
    if (!/^bearer/i.test(challenge)) throw new Error('registry 需要账号认证')
    const token = await getBearerToken(challenge, ref.repo)
    res = await headManifest(ref.host, ref.repo, ref.tag, token)
  }
  if (!res.ok) throw new Error(`查询远端镜像失败: HTTP ${res.status}`)
  const digest = res.headers.get('docker-content-digest')
  if (!digest) throw new Error('远端未返回 Docker-Content-Digest')
  digestCache.set(key, { digest, exp: Date.now() + DIGEST_TTL })
  return digest
}

function localDigests(image: ImageInfo): string[] {
  return image.repoDigests
    .map((d) => d.split('@')[1])
    .filter((d): d is string => Boolean(d))
}

// 返回 true=有新版本，false=已是最新，null=无法判断
async function checkOne(image: ImageInfo): Promise<boolean | null> {
  const tag = image.repoTags.find((t) => t && !t.endsWith(':<none>'))
  if (!tag) return null
  const ref = parseImageRef(tag)
  if (!ref) return null
  const locals = localDigests(image)
  if (locals.length === 0) return null
  const remote = await fetchRemoteDigest(ref)
  return !locals.includes(remote)
}

export async function checkUpdates(images: ImageInfo[]): Promise<UpdateCheckMap> {
  const targets = images.filter((img) => img.repoTags.some((t) => t && !t.endsWith(':<none>')))
  const result: UpdateCheckMap = {}
  const concurrency = 6
  let cursor = 0
  const worker = async () => {
    while (cursor < targets.length) {
      const img = targets[cursor++]
      try {
        const need = await checkOne(img)
        if (need !== null) result[img.id] = need
      } catch {
        // 无法访问 registry 时不写入，前端显示未检测
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, targets.length) }, () => worker()))
  return result
}
