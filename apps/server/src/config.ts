export interface AppConfig {
  port: number
  host: string
  secretKey: string
  dockerHost: string
  webDist: string
  version: string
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
    version: process.env.APP_VERSION ?? '0.1.0',
  }
}
