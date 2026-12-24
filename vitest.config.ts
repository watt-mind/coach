import { defineVitestConfig } from '@nuxt/test-utils/config'
import path from 'path'
import { fileURLToPath } from 'url'

const rootDir = path.dirname(fileURLToPath(import.meta.url))

export default defineVitestConfig({
  plugins: [
    {
      name: 'coach-wattz:mock-pg-for-tests',
      enforce: 'pre',
      resolveId(source) {
        if (source === 'pg') {
          return path.resolve(rootDir, 'tests/unit/mocks/pg.ts')
        }
        if (
          source === '#build/fetch' ||
          source.endsWith('/fetch.mjs') ||
          source.includes('fetch.mjs')
        ) {
          return path.resolve(rootDir, 'tests/unit/mocks/fetch.ts')
        }
      },
      // Nuxt resolves its own `#build/*` modules before the hook above runs, so
      // swap the contents of the ones that create the real `$fetch` instead.
      transform(_code, id) {
        const file = decodeURIComponent(id).match(
          /#build\/(fetch(?:-global|-setup)?)(?:\.client|\.server)?\.mjs$/
        )?.[1]
        if (!file) return
        if (file !== 'fetch') return { code: 'export {}', map: null }
        const mock = JSON.stringify(path.resolve(rootDir, 'tests/unit/mocks/fetch.ts'))
        return { code: `export * from ${mock}`, map: null }
      }
    }
  ],
  resolve: {
    alias: {
      '#build/fetch': path.resolve(rootDir, './tests/unit/mocks/fetch.ts'),
      '#auth': path.resolve(rootDir, './tests/unit/mocks/auth.ts'),
      pg: path.resolve(rootDir, './tests/unit/mocks/pg.ts')
    }
  },
  test: {
    environment: 'node',
    pool: 'threads',
    globals: true,
    // Unbundled, date-fns is ~300 ES modules that every isolated test file loads
    // again (~1s each). Prebundling cut the full run by about 30%.
    deps: {
      optimizer: {
        ssr: { enabled: true, include: ['date-fns', 'date-fns-tz'] },
        client: { enabled: true, include: ['date-fns', 'date-fns-tz'] }
      }
    },
    hookTimeout: 180_000,
    testTimeout: 30_000,
    exclude: ['**/node_modules/**', '**/dist/**', 'e2e/**', '**/.claude/**'],

    setupFiles: [path.resolve(rootDir, './tests/unit/setup.ts')],
    coverage: {
      provider: 'v8',
      include: ['server/**', 'app/**'],
      reporter: ['text', 'json', 'html']
    }
  }
})
