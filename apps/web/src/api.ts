import type { ApiResp } from '@docker-update-panel/shared'

export const TOKEN_KEY = 'dc_token'

async function request<T>(method: string, url: string, body?: unknown): Promise<T> {
  const token = localStorage.getItem(TOKEN_KEY)
  const res = await fetch(url, {
    method,
    headers: {
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  })
  let payload: ApiResp<T> | null = null
  try {
    payload = (await res.json()) as ApiResp<T>
  } catch {
    payload = null
  }
  if (res.status === 401 || payload?.code === 401) {
    localStorage.removeItem(TOKEN_KEY)
    if (location.pathname !== '/login') location.href = '/login'
    throw new Error(payload?.msg ?? '未登录或登录已过期')
  }
  if (!res.ok || !payload || payload.code !== 0) {
    throw new Error(payload?.msg ?? `请求失败 (${res.status})`)
  }
  return payload.data
}

export const api = {
  get<T>(url: string) {
    return request<T>('GET', url)
  },
  post<T>(url: string, body?: unknown) {
    return request<T>('POST', url, body ?? {})
  },
  del<T>(url: string) {
    return request<T>('DELETE', url)
  },
}
