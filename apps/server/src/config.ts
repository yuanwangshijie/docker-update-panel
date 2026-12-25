export interface AppConfig {
  port: number
  host: string
  secretKey: string
  dockerHost: string
  webDist: string
  trustProxy: boolean | string
  buildId: string
}

function parseTrustProxy(value: string | undefined): boolean | string {
  if (!value) return false
  const normalized = value.trim().toLowerCase()
  if (['1', 'true', 'yes', '*'].includes(normalized)) return true
  if (['0', 'false', 'no'].includes(normalized)) return false
  return value.trim()
}

export function loadConfig(): AppConfig {
  const secretKey = process.env.secretKey ?? process.env.SECRET_KEY ?? ''
  if (secretKey.length < 8 || /^\d+$/.test(secretKey)) {
    throw new Error('secretKey 必须设置，长度不少于 8 位且不能是纯数字')
  }
  return {
    port: Number(process.env.PORT ?? 3000),
    host: '0.0.0.0',
    secretKey,
    dockerHost: process.env.DOCKER_HOST ?? '',
    webDist: process.env.WEB_DIST ?? '',
    trustProxy: parseTrustProxy(process.env.TRUST_PROXY),
    buildId: process.env.BUILD_ID?.trim() || 'dev',
  }
}
