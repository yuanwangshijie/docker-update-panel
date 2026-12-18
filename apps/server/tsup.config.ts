import { defineConfig } from 'tsup'

export default defineConfig({
  entry: ['src/index.ts', 'src/selfupdate.ts'],
  format: ['esm'],
  target: 'node22',
  platform: 'node',
  clean: true,
  sourcemap: true,
  noExternal: ['@docker-update-panel/shared'],
})
