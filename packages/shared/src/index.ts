export interface ApiResp<T = unknown> {
  code: number
  msg: string
  data: T
}

export interface LoginResp {
  token: string
}

export interface ContainerInfo {
  id: string
  name: string
  image: string
  imageId: string
  state: string
  status: string
  created: number
  updating: boolean
  localImage: boolean
}

export interface ContainerPort {
  containerPort: string
  hostIp?: string
  hostPort?: string
  protocol: string
}

export interface ContainerMount {
  type: string
  source: string
  destination: string
  readOnly: boolean
}

export interface ContainerDetail extends ContainerInfo {
  statusDetail: string
  startedAt?: string
  finishedAt?: string
  restartCount: number
  ports: ContainerPort[]
  mounts: ContainerMount[]
  networks: string[]
  command: string[]
}

export interface ImageInfo {
  id: string
  repoTags: string[]
  repoDigests: string[]
  size: number
  created: number
  containers: number
}

export type UpdateCheckResult = 'updatable' | 'latest' | 'unknown' | 'local'
export type UpdateCheckMap = Record<string, UpdateCheckResult>

export type TaskStatus = 'running' | 'success' | 'error'

export interface TaskInfo {
  taskId: string
  status: TaskStatus
  logs: string[]
  error?: string
  skipped?: boolean
  createdAt: number
}

export interface BatchInfo {
  batchId: string
  status: 'running' | 'success' | 'error'
  total: number
  completed: number
  succeeded: number
  skipped: number
  failed: number
  errors: string[]
  createdAt: number
}
