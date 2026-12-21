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
}

export interface ImageInfo {
  id: string
  repoTags: string[]
  repoDigests: string[]
  size: number
  created: number
  containers: number
}

export type UpdateCheckResult = 'updatable' | 'latest' | 'unknown'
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
