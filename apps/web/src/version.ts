const VERSION_KEY = 'dc_build_version'
const POLL_INTERVAL = 5 * 60 * 1000

let started = false
let restartWatcher = false

async function fetchBuildVersion(): Promise<string | null> {
  try {
    const response = await fetch('/api/version', { cache: 'no-store' })
    if (!response.ok) return null
    const payload = (await response.json()) as { code?: number; data?: { version?: string } }
    return payload.code === 0 ? payload.data?.version ?? null : null
  } catch {
    return null
  }
}

async function checkVersion(): Promise<boolean> {
  const current = await fetchBuildVersion()
  if (!current) return false
  const previous = sessionStorage.getItem(VERSION_KEY)
  if (!previous) {
    sessionStorage.setItem(VERSION_KEY, current)
    return false
  }
  if (previous === current) return false
  sessionStorage.setItem(VERSION_KEY, current)
  window.location.reload()
  return true
}

export function startVersionRefresh() {
  if (started) return
  started = true
  void checkVersion()
  setInterval(() => void checkVersion(), POLL_INTERVAL)
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') void checkVersion()
  })
  window.addEventListener('online', () => void checkVersion())
}

export async function watchForPanelRestart() {
  if (restartWatcher) return
  restartWatcher = true
  while (true) {
    if (await checkVersion()) return
    await new Promise((resolve) => setTimeout(resolve, 1500))
  }
}
