import assert from 'node:assert/strict'
import { Readable } from 'node:stream'
import test from 'node:test'
import type Docker from 'dockerode'
import { pullAndCheckChanged, updateContainer } from './updater.js'

function createConflictDocker(options: { running: boolean; paused?: boolean; staticIp?: boolean; macAddress?: string }) {
  const calls: string[] = []
  let oldNameReleased = false
  const oldContainer = {
    async inspect() {
      return {
        Id: 'old-container-id-1234567890abcdef',
        Name: '/app',
        Image: 'sha256:old',
        Config: { Image: 'nginx:latest', Env: ['A=1'], MacAddress: options.macAddress },
        HostConfig: { NetworkMode: 'net' },
        NetworkSettings: {
          Networks: { net: options.staticIp === false ? {} : { IPAMConfig: { IPv4Address: '172.18.0.10' } } },
        },
        State: { Running: options.running, Paused: options.paused ?? false },
      }
    },
    async stop() {
      calls.push('stop')
    },
    async rename() {
      assert.equal(oldNameReleased, false)
      oldNameReleased = true
      calls.push('rename-old')
    },
    async remove() {
      calls.push('remove-old')
    },
  }
  const newContainer = {
    async rename() {
      calls.push('rename-new')
    },
    async start() {
      calls.push('start-new')
    },
    async pause() {
      calls.push('pause-new')
    },
    async inspect() {
      return { State: { Running: true, Restarting: false, Status: 'running', ExitCode: 0 } }
    },
    async remove() {
      calls.push('remove-new')
    },
  }
  const docker = {
    getContainer(id: string) {
      return id === 'new' ? newContainer : oldContainer
    },
    async createContainer(options: { name?: string }) {
      assert.equal(oldNameReleased, true)
      assert.equal(options.name, 'app')
      calls.push('create')
      return { id: 'new' }
    },
  }
  return { docker: docker as unknown as Docker, calls }
}

test('固定 IP 的运行中容器先让出名称再创建并启动新容器', async () => {
  const { docker, calls } = createConflictDocker({ running: true })
  await updateContainer(docker, 'old', undefined, () => {}, { skipPull: true })
  assert.deepEqual(calls.slice(0, 4), ['stop', 'rename-old', 'create', 'start-new'])
})

test('固定 IP 的停止容器更新后保持停止', async () => {
  const { docker, calls } = createConflictDocker({ running: false })
  await updateContainer(docker, 'old', undefined, () => {}, { skipPull: true })
  assert.deepEqual(calls.slice(0, 3), ['rename-old', 'create', 'remove-old'])
  assert.equal(calls.includes('start-new'), false)
})

test('暂停容器更新后恢复暂停状态', async () => {
  const { docker, calls } = createConflictDocker({ running: true, paused: true })
  await updateContainer(docker, 'old', undefined, () => {}, { skipPull: true })
  assert.deepEqual(calls.slice(0, 5), ['stop', 'rename-old', 'create', 'start-new', 'pause-new'])
  assert.equal(calls.includes('remove-old'), true)
})

test('显式 MAC 地址的容器先停止旧容器再创建新容器', async () => {
  const { docker, calls } = createConflictDocker({ running: true, staticIp: false, macAddress: '02:42:ac:11:00:02' })
  await updateContainer(docker, 'old', undefined, () => {}, { skipPull: true })
  assert.deepEqual(calls.slice(0, 4), ['stop', 'rename-old', 'create', 'start-new'])
})

test('显式切换镜像引用时即使镜像 ID 相同也会重建', async () => {
  const docker = {
    getImage() {
      return {
        async inspect() {
          return { Id: 'sha256:same', RepoDigests: ['ghcr.io/example/app@sha256:remote'] }
        },
      }
    },
    pull(_ref: string, _options: object, callback: (err: Error | null, stream?: NodeJS.ReadableStream) => void) {
      callback(null, Readable.from([Buffer.from('{"status":"Pulled"}\n')]))
    },
  } as unknown as Docker

  const changed = await pullAndCheckChanged(
    docker,
    'sha256:same',
    'ghcr.io/example/app:stable',
    'ghcr.io/example/app:latest',
    () => {},
  )
  assert.equal(changed, true)
})
