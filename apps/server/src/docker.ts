import Docker from 'dockerode'

export function createDocker(dockerHost: string): Docker {
  if (!dockerHost) {
    if (process.platform === 'win32') return new Docker({ socketPath: '//./pipe/docker_engine' })
    return new Docker({ socketPath: '/var/run/docker.sock' })
  }
  if (dockerHost.startsWith('unix://')) {
    return new Docker({ socketPath: dockerHost.slice('unix://'.length) })
  }
  if (dockerHost.startsWith('npipe://')) {
    return new Docker({ socketPath: dockerHost.slice('npipe://'.length).replace(/^\/+/, '//./') })
  }
  if (dockerHost.startsWith('tcp://') || dockerHost.startsWith('http://') || dockerHost.startsWith('https://')) {
    const url = new URL(dockerHost.replace('tcp://', 'http://'))
    return new Docker({
      host: url.hostname,
      port: url.port || '2375',
      protocol: url.protocol === 'https:' ? 'https' : 'http',
    })
  }
  return new Docker({ socketPath: dockerHost })
}

export function dockerErrorMessage(err: unknown): string {
  const e = err as { statusCode?: number; json?: { message?: string }; message?: string }
  if (e?.json?.message) return e.json.message
  return e?.message ?? 'Docker 操作失败'
}
