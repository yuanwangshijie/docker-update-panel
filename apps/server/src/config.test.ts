import assert from 'node:assert/strict'
import test from 'node:test'
import { loadConfig } from './config.js'

test('TRUST_PROXY 支持布尔值与可信代理列表', () => {
  const previousKey = process.env.secretKey
  const previousProxy = process.env.TRUST_PROXY
  const previousBuild = process.env.BUILD_ID
  try {
    process.env.secretKey = 'TestSecret123'
    delete process.env.TRUST_PROXY
    assert.equal(loadConfig().trustProxy, false)
    process.env.TRUST_PROXY = 'true'
    assert.equal(loadConfig().trustProxy, true)
    process.env.TRUST_PROXY = '127.0.0.1,10.0.0.0/8'
    assert.equal(loadConfig().trustProxy, '127.0.0.1,10.0.0.0/8')
    process.env.BUILD_ID = 'build-123'
    assert.equal(loadConfig().buildId, 'build-123')
  } finally {
    if (previousKey === undefined) delete process.env.secretKey
    else process.env.secretKey = previousKey
    if (previousProxy === undefined) delete process.env.TRUST_PROXY
    else process.env.TRUST_PROXY = previousProxy
    if (previousBuild === undefined) delete process.env.BUILD_ID
    else process.env.BUILD_ID = previousBuild
  }
})
