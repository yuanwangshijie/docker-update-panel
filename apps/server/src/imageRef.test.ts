import assert from 'node:assert/strict'
import test from 'node:test'
import {
  hasRemoteRepositoryDigest,
  normalizeRepository,
  normalizedReference,
  parseImageReference,
  repositoryDigests,
  sameImageReference,
} from './imageRef.js'

test('规范化 Docker Hub 镜像引用', () => {
  assert.equal(normalizedReference('nginx'), 'registry-1.docker.io/library/nginx:latest')
  assert.equal(normalizedReference('docker.io/library/nginx:1.25'), 'registry-1.docker.io/library/nginx:1.25')
  assert.equal(sameImageReference('nginx:latest', 'docker.io/library/nginx:latest'), true)
  assert.equal(sameImageReference('nginx:latest', 'nginx:1.25'), false)
  assert.deepEqual(parseImageReference('nginx:1.25@sha256:abc'), {
    host: 'registry-1.docker.io',
    repo: 'library/nginx',
    tag: '1.25',
    digest: 'sha256:abc',
  })
})

test('只匹配实际仓库对应的 RepoDigest', () => {
  const image = {
    RepoDigests: [
      'ghcr.io/example/app@sha256:remote',
      'mirror.example.com/example/app@sha256:mirror',
    ],
  }
  const ref = { host: 'ghcr.io', repo: 'example/app', tag: 'latest' }
  assert.deepEqual(repositoryDigests(image, ref), ['sha256:remote'])
  assert.equal(hasRemoteRepositoryDigest(image, 'ghcr.io/example/app:latest'), true)
  assert.equal(hasRemoteRepositoryDigest(image, 'local/app:dev'), false)
  assert.equal(normalizeRepository('nginx'), 'registry-1.docker.io/library/nginx')
})
