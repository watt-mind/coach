import { defineVitestConfig } from '@nuxt/test-utils/config'
import { defineConfig } from 'vitest/config'
import type { UserConfigFnPromise } from 'vitest/config'
import type { InlineConfig } from 'vitest/node'
import { mkdtempSync, rmSync } from 'fs'
import { tmpdir } from 'os'
import path from 'path'
import { fileURLToPath } from 'url'
// Keeps the image library loaded for the whole run. Loaded only by a test's worker thread, it is
// unloaded with that thread, and Node's thread pool, which drew the image, crashes at the end.
import '@resvg/resvg-js'

const rootDir = path.dirname(fileURLToPath(import.meta.url))

// Loading the Nuxt config makes @nuxt/content rebuild its SQLite database, which
// starts by dropping the tables. Each run gets its own, so it cannot empty the one
// that another test run or a dev server is using in this checkout.
const contentDir = mkdtempSync(path.join(tmpdir(), 'vitest-content-'))
process.on('exit', () => rmSync(contentDir, { recursive: true, force: true }))
const contentOverrides = {
  _localDatabase: { type: 'sqlite', filename: path.join(contentDir, 'contents.sqlite') }
}

const nuxtConfig = defineVitestConfig({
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
    environmentOptions: { nuxt: { overrides: { content: contentOverrides } } },
    pool: 'threads',
    globals: true,
    // Unbundled, date-fns is ~300 ES modules that every isolated test file loads
    // again (~1s each). Prebundling cut the full run by about 30%.
    deps: {
      optimizer: {
        ssr: { enabled: true, include: ['date-fns', 'date-fns/locale', 'date-fns-tz'] },
        client: { enabled: true, include: ['date-fns', 'date-fns/locale', 'date-fns-tz'] }
      }
    },
    hookTimeout: 180_000,
    testTimeout: 30_000,
    exclude: ['**/node_modules/**', '**/dist/**', 'e2e/**', 'tests/db/**', '**/.claude/**'],

    setupFiles: [path.resolve(rootDir, './tests/unit/setup.ts')],
    coverage: {
      provider: 'v8',
      include: ['server/**', 'app/**'],
      reporter: ['text', 'json', 'html']
    }
  }
})

/** Loads the setup file of @nuxt/test-utils through tests/unit/nuxt-setup.ts. */
export default defineConfig(async (env) => {
  const config = await (nuxtConfig as UserConfigFnPromise)(env)
  for (const { test } of config.test!.projects as { test: InlineConfig }[]) {
    const setupFiles = test.setupFiles as string[]
    const nuxtSetup = setupFiles.find((file) => file.includes('@nuxt/test-utils/'))
    if (!nuxtSetup) throw new Error('The setup file of @nuxt/test-utils was not found')
    test.alias = { '#nuxt-test-setup': nuxtSetup }
    test.setupFiles = setupFiles.map((file) =>
      file === nuxtSetup ? path.resolve(rootDir, 'tests/unit/nuxt-setup.ts') : file
    )
  }
  return config
})
