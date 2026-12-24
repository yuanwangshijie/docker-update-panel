import assert from 'node:assert/strict'
import test from 'node:test'
import { registryAuthorization } from './registry.js'

test('从 Docker auth 配置读取对应仓库的 Basic 凭据', () => {
  const config = JSON.stringify({
    auths: {
      'https://ghcr.io': { auth: Buffer.from('user:token').toString('base64') },
      'https://index.docker.io/v1/': { username: 'docker-user', password: 'docker-pass' },
    },
  })
  assert.equal(registryAuthorization('ghcr.io', config), `Basic ${Buffer.from('user:token').toString('base64')}`)
  assert.equal(
    registryAuthorization('registry-1.docker.io', config),
    `Basic ${Buffer.from('docker-user:docker-pass').toString('base64')}`,
  )
  assert.equal(registryAuthorization('registry.example.com', config), undefined)
})
