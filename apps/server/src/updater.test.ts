import assert from 'node:assert/strict'
import test from 'node:test'
import type Docker from 'dockerode'
import { updateContainer } from './updater.js'

function createStaticIpDocker(running: boolean) {
  const calls: string[] = []
  let oldNameReleased = false
  const oldContainer = {
    async inspect() {
      return {
        Name: '/app',
        Image: 'sha256:old',
        Config: { Image: 'nginx:latest', Env: ['A=1'] },
        HostConfig: { NetworkMode: 'net' },
        NetworkSettings: { Networks: { net: { IPAMConfig: { IPv4Address: '172.18.0.10' } } } },
        State: { Running: running },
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
    async pruneImages() {
      return { SpaceReclaimed: 0 }
    },
    async pruneBuilder() {
      return { SpaceReclaimed: 0 }
    },
  }
  return { docker: docker as unknown as Docker, calls }
}

test('固定 IP 的运行中容器先让出名称再创建并启动新容器', async () => {
  const { docker, calls } = createStaticIpDocker(true)
  await updateContainer(docker, 'old', undefined, () => {}, { skipPull: true })
  assert.deepEqual(calls.slice(0, 4), ['stop', 'rename-old', 'create', 'start-new'])
})

test('固定 IP 的停止容器更新后保持停止', async () => {
  const { docker, calls } = createStaticIpDocker(false)
  await updateContainer(docker, 'old', undefined, () => {}, { skipPull: true })
  assert.deepEqual(calls.slice(0, 3), ['rename-old', 'create', 'remove-old'])
  assert.equal(calls.includes('start-new'), false)
})
