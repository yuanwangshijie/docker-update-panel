export interface ImageReference {
  host: string
  repo: string
  tag?: string
  digest?: string
}

export function normalizeRepository(input: string): string {
  const value = input.trim().toLowerCase()
  const slash = value.indexOf('/')
  const first = slash === -1 ? value : value.slice(0, slash)
  let host = 'registry-1.docker.io'
  let repo = value
  if (first.includes('.') || first.includes(':') || first === 'localhost') {
    host = first
    repo = value.slice(slash + 1)
  }
  if (host === 'docker.io' || host === 'index.docker.io' || host === 'registry-1.docker.io') {
    host = 'registry-1.docker.io'
    if (!repo.includes('/')) repo = `library/${repo}`
  }
  return `${host}/${repo}`
}

export function parseImageReference(full: string): ImageReference | null {
  const value = full.trim()
  if (!value || value.startsWith('sha256:')) return null
  const at = value.lastIndexOf('@')
  const digest = at > 0 ? value.slice(at + 1) : undefined
  let name = at > 0 ? value.slice(0, at) : value
  let tag: string | undefined
  const lastColon = name.lastIndexOf(':')
  const lastSlash = name.lastIndexOf('/')
  if (lastColon > lastSlash) {
    tag = name.slice(lastColon + 1)
    name = name.slice(0, lastColon)
  } else if (!digest) {
    tag = 'latest'
  }
  if (!name || tag === '<none>') return null
  const firstSlash = name.indexOf('/')
  const first = firstSlash === -1 ? name : name.slice(0, firstSlash)
  let host = 'registry-1.docker.io'
  let repo: string
  if (first.includes('.') || first.includes(':') || first === 'localhost') {
    host = first
    repo = name.slice(firstSlash + 1)
  } else {
    repo = firstSlash === -1 ? `library/${name}` : name
  }
  if (!repo) return null
  return {
    host: host.toLowerCase(),
    repo: repo.toLowerCase(),
    tag,
    digest,
  }
}

export function normalizedReference(full: string): string | null {
  const ref = parseImageReference(full)
  if (!ref) return null
  const repo = normalizeRepository(`${ref.host}/${ref.repo}`)
  return ref.digest ? `${repo}@${ref.digest}` : `${repo}:${ref.tag ?? 'latest'}`
}

export function sameImageReference(a: string, b: string): boolean {
  const left = normalizedReference(a)
  const right = normalizedReference(b)
  return Boolean(left && right && left === right)
}

export function repositoryDigests(
  info: { RepoDigests?: string[] | null } | null | undefined,
  ref: ImageReference,
): string[] {
  const repository = normalizeRepository(`${ref.host}/${ref.repo}`)
  return (info?.RepoDigests ?? []).flatMap((value) => {
    const at = value.lastIndexOf('@')
    if (at <= 0) return []
    if (normalizeRepository(value.slice(0, at)) !== repository) return []
    return [value.slice(at + 1)]
  })
}

export function hasRemoteRepositoryDigest(
  info: { RepoDigests?: string[] | null } | null | undefined,
  reference: string,
): boolean {
  const ref = parseImageReference(reference)
  return Boolean(ref && repositoryDigests(info, ref).length > 0)
}
