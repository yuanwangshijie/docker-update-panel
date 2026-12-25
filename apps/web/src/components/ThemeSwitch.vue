<script setup lang="ts">
import { setThemePreference, themePreference, type ThemePreference } from '../theme'

const options: Array<{ value: ThemePreference; label: string }> = [
  { value: 'system', label: '跟随系统' },
  { value: 'light', label: '日间' },
  { value: 'dark', label: '夜间' },
]
</script>

<template>
  <div class="theme-switch" role="group" aria-label="主题模式">
    <button
      v-for="option in options"
      :key="option.value"
      type="button"
      :class="{ active: themePreference === option.value }"
      :title="option.label"
      :aria-label="option.label"
      :aria-pressed="themePreference === option.value"
      @click="setThemePreference(option.value)"
    >
      <svg v-if="option.value === 'system'" viewBox="0 0 24 24" aria-hidden="true">
        <rect x="3" y="4" width="18" height="13" rx="2" />
        <path d="M8 21h8M12 17v4M7 8h10" />
      </svg>
      <svg v-else-if="option.value === 'light'" viewBox="0 0 24 24" aria-hidden="true">
        <circle cx="12" cy="12" r="4" />
        <path d="M12 2v2M12 20v2M4.93 4.93l1.42 1.42M17.65 17.65l1.42 1.42M2 12h2M20 12h2M4.93 19.07l1.42-1.42M17.65 6.35l1.42-1.42" />
      </svg>
      <svg v-else viewBox="0 0 24 24" aria-hidden="true">
        <path d="M20.5 14.2A8.5 8.5 0 0 1 9.8 3.5 8.5 8.5 0 1 0 20.5 14.2Z" />
      </svg>
      <span>{{ option.label }}</span>
    </button>
  </div>
</template>

<style scoped>
.theme-switch {
  display: inline-flex;
  gap: 2px;
  padding: 2px;
  border: 1px solid var(--border);
  border-radius: 9px;
  background: var(--surface-soft);
}

button {
  display: inline-flex;
  height: 28px;
  align-items: center;
  gap: 5px;
  padding: 0 8px;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: var(--text-muted);
  font: inherit;
  font-size: 11px;
  cursor: pointer;
  transition: background 0.15s, color 0.15s;
}

button:hover {
  color: var(--text);
}

button.active {
  background: var(--panel-3);
  color: var(--text-accent-muted);
  box-shadow: inset 0 0 0 1px var(--border-light);
}

svg {
  width: 14px;
  height: 14px;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.7;
  stroke-linecap: round;
  stroke-linejoin: round;
}

@media (max-width: 600px) {
  button {
    width: 30px;
    justify-content: center;
    padding: 0;
  }

  button span {
    display: none;
  }
}

@media (min-width: 769px) {
  button {
    height: 32px;
    gap: 6px;
    padding: 0 10px;
    font-size: 12px;
  }

  svg {
    width: 15px;
    height: 15px;
  }
}
</style>
