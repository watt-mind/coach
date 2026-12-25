import { afterEach, vi } from 'vitest'

process.env.TASK_QUEUE_DRIVER = 'inline'

const cacheResetters = new Set<() => void>()
;(globalThis as { __cwRegisterCacheReset?: (fn: () => void) => void }).__cwRegisterCacheReset = (
  fn: () => void
) => {
  cacheResetters.add(fn)
}
afterEach(() => {
  for (const reset of cacheResetters) reset()
})

class MockPool {
  query = vi.fn().mockResolvedValue({ rows: [] })
  connect = vi.fn().mockResolvedValue({ release: vi.fn() })
  end = vi.fn().mockResolvedValue(undefined)
  on = vi.fn().mockReturnThis()
}

class MockClient {
  query = vi.fn().mockResolvedValue({ rows: [] })
  connect = vi.fn().mockResolvedValue(undefined)
  end = vi.fn().mockResolvedValue(undefined)
  on = vi.fn().mockReturnThis()
}

function MockPrismaPg(_pool: unknown) {}

function MockPrismaClient(_options?: unknown) {}

vi.mock('pg', () => ({
  default: { Pool: MockPool, Client: MockClient },
  Pool: MockPool,
  Client: MockClient
}))

vi.mock('@prisma/adapter-pg', () => ({
  PrismaPg: MockPrismaPg
}))

vi.mock('@prisma/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@prisma/client')>()
  return {
    ...actual,
    PrismaClient: MockPrismaClient
  }
})

// Provide runtime config defaults for happy-dom unit tests in Nuxt 4.5.0
const appConfig: any = { baseURL: '/', buildAssetsDir: '/_nuxt/', cdnURL: '' }
appConfig.app = appConfig

const mockConfig: any = {
  app: appConfig,
  public: { siteUrl: 'http://localhost:3099' }
}

// Nuxt 4.5.0 useRuntimeConfig fallback when outside active NuxtApp context
// @ts-expect-error global fallback
globalThis.__NUXT_CONFIG__ = mockConfig

const dynamicFetch = (...args: any[]) => {
  if (typeof globalThis.$fetch === 'function' && globalThis.$fetch !== dynamicFetch) {
    return (globalThis.$fetch as any)(...args)
  }
  return (globalThis.fetch || fetch)(...(args as [any, any]))
}

// @ts-expect-error global fetch fallback for Nuxt 4.5.0 fetch.mjs
globalThis.$fetch = dynamicFetch

const mockNuxtApp = {
  $config: mockConfig,
  appConfig,
  app: appConfig,
  $fetch: dynamicFetch,
  _route: { sync: () => {} },
  runWithContext: (fn: any) => fn()
}

const origUseNuxtApp = (globalThis as any).useNuxtApp
vi.stubGlobal('useNuxtApp', (...args: any[]) => {
  let app: any
  if (typeof origUseNuxtApp === 'function') {
    try {
      app = origUseNuxtApp(...args)
    } catch {
      // ignore fallback
    }
  }
  if (!app) app = mockNuxtApp

  if (app) {
    if (!app._route) app._route = {}
    if (!app._route.sync) app._route.sync = () => {}
    if (app.$config && app.$config.app && !app.$config.app.app) {
      app.$config.app.app = app.$config.app
    }
    Object.defineProperty(app, '$fetch', {
      configurable: true,
      get: () => dynamicFetch,
      set: () => {}
    })
  }
  return app
})

vi.stubGlobal('useRuntimeConfig', () => {
  if (typeof origUseNuxtApp === 'function') {
    try {
      const app = origUseNuxtApp()
      if (app && app.$config) {
        if (app.$config.app && !app.$config.app.app) {
          app.$config.app.app = app.$config.app
        }
        return app.$config
      }
    } catch {
      // ignore fallback
    }
  }
  return mockConfig
})

if (typeof (globalThis as any).useRuntimeConfig !== 'function') {
  vi.stubGlobal('useRuntimeConfig', () => mockConfig)
}

if (typeof (globalThis as any).useAppConfig !== 'function') {
  vi.stubGlobal('useAppConfig', () => appConfig)
}

// Mock ESM imports for Nuxt virtual modules in Nuxt 4.5.0
vi.mock('#imports', async (importOriginal) => {
  const actual = await importOriginal<any>().catch(() => ({}))
  return {
    ...actual,
    $fetch: dynamicFetch,
    useRuntimeConfig: () => mockConfig,
    useAppConfig: () => appConfig,
    useNuxtApp: () => mockNuxtApp
  }
})

vi.mock('nitropack/runtime', async (importOriginal) => {
  const actual = await importOriginal<any>().catch(() => ({}))
  return {
    ...actual,
    useRuntimeConfig: () => mockConfig
  }
})

// Templates call the `$t` that the Tolgee plugin registers globally, e.g. for the shared
// `a11y_*` button labels. Component tests don't install that plugin, so return the key.
if (typeof document !== 'undefined') {
  const { config } = await import('@vue/test-utils')
  config.global.mocks = {
    ...config.global.mocks,
    $t: (key: string | { key: string }) => (typeof key === 'string' ? key : key.key)
  }
}
