import type Docker from 'dockerode'

export const HELPER_NAME_PREFIX = 'dup-selfupdate-helper-'

let lastFailure = ''

export function takeSelfUpdateFailure(): string {
  const msg = lastFailure
  lastFailure = ''
  return msg
}

function decodeDockerLogs(buf: Buffer): string {
  const chunks: string[] = []
  let offset = 0
  while (offset + 8 <= buf.length) {
    const size = buf.readUInt32BE(offset + 4)
    const start = offset + 8
    if (size <= 0 || start + size > buf.length) break
    chunks.push(buf.subarray(start, start + size).toString('utf8'))
    offset = start + size
  }
  return chunks.length ? chunks.join('') : buf.toString('utf8')
}

export async function containerLogs(docker: Docker, containerId: string): Promise<string> {
  const data = await docker.getContainer(containerId).logs({ stdout: true, stderr: true, tail: 100 })
  const buf = Buffer.isBuffer(data) ? data : Buffer.from(String(data))
  return decodeDockerLogs(buf)
}

export function formatHelperLogs(logs: string): string {
  return logs
    .split('\n')
    .map((l) => l.replace(/^\[selfupdate\]\s?/, '').trim())
    .filter(Boolean)
    .slice(-5)
    .join('\n')
}

// 清理上次自更新遗留的辅助容器；失败退出时记录日志供页面展示
export async function collectSelfUpdateResult(docker: Docker): Promise<void> {
  try {
    const list = await docker.listContainers({ all: true })
    for (const c of list) {
      const name = (c.Names?.[0] ?? '').replace(/^\//, '')
      if (!name.startsWith(HELPER_NAME_PREFIX)) continue
      const cont = docker.getContainer(c.Id)
      const info = await cont.inspect().catch(() => null)
      if (!info) continue
      if (info.State?.Running) continue
      if (info.State?.ExitCode !== 0) {
        const logs = await containerLogs(docker, c.Id).catch(() => '')
        const text = formatHelperLogs(logs)
        if (text) lastFailure = text
      }
      await cont.remove({ force: true }).catch(() => {})
    }
  } catch {
    // 忽略清理失败
  }
}
