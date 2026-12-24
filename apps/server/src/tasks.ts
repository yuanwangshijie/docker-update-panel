import { randomUUID } from 'node:crypto'
import type { TaskInfo } from '@docker-update-panel/shared'

const tasks = new Map<string, TaskInfo>()
const TTL = 30 * 60 * 1000

function cleanup() {
  const now = Date.now()
  for (const [id, t] of tasks) {
    if (now - t.createdAt > TTL) tasks.delete(id)
  }
}

export type TaskLog = (msg: string) => void

export function runTask(taskId: string, fn: (log: TaskLog) => Promise<boolean | void>): void {
  cleanup()
  const task: TaskInfo = { taskId, status: 'running', logs: [], createdAt: Date.now() }
  tasks.set(taskId, task)
  const log: TaskLog = (msg) => {
    task.logs.push(msg)
  }
  fn(log)
    .then((updated) => {
      task.status = 'success'
      if (updated === false) task.skipped = true
    })
    .catch((err: unknown) => {
      task.status = 'error'
      task.error = err instanceof Error ? err.message : String(err)
      task.logs.push(`失败: ${task.error}`)
    })
}

export function newTaskId(): string {
  return randomUUID().replaceAll('-', '').slice(0, 16)
}

export function getTask(taskId: string): TaskInfo | undefined {
  cleanup()
  return tasks.get(taskId)
}
