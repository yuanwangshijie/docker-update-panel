import { computed, ref, watch } from 'vue'

export type ThemePreference = 'system' | 'light' | 'dark'

export const THEME_KEY = 'dc_theme'
export const themePreference = ref<ThemePreference>('system')
const systemDark = ref(false)
let initialized = false

function readPreference(): ThemePreference {
  const value = localStorage.getItem(THEME_KEY)
  return value === 'light' || value === 'dark' ? value : 'system'
}

export const resolvedTheme = computed<'light' | 'dark'>(() =>
  themePreference.value === 'system' ? (systemDark.value ? 'dark' : 'light') : themePreference.value,
)

export function setThemePreference(value: ThemePreference) {
  themePreference.value = value
}

export function initTheme() {
  if (initialized) return
  initialized = true
  themePreference.value = readPreference()
  const media = window.matchMedia('(prefers-color-scheme: dark)')
  systemDark.value = media.matches
  media.addEventListener('change', (event) => {
    systemDark.value = event.matches
  })
  watch(
    resolvedTheme,
    (theme) => {
      document.documentElement.dataset.theme = theme
      document.documentElement.style.colorScheme = theme
    },
    { immediate: true },
  )
  watch(themePreference, (value) => localStorage.setItem(THEME_KEY, value))
}
