// @vitest-environment nuxt

import { mockNuxtImport } from '@nuxt/test-utils/runtime'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const { addToast, reload, guards } = vi.hoisted(() => ({
  addToast: vi.fn(),
  reload: vi.fn(),
  guards: {} as Record<string, () => void>
}))

mockNuxtImport('useToast', () => () => ({ add: addToast }))
mockNuxtImport('reloadNuxtApp', () => reload)
mockNuxtImport('useRouter', () => () => ({
  beforeEach: (callback: () => void) => (guards.beforeEach = callback),
  afterEach: (callback: () => void) => (guards.afterEach = callback),
  onError: (callback: () => void) => (guards.onError = callback),
  beforeResolve: () => {}
}))

async function start(isHydrating = false) {
  const { default: plugin } = await import('../../../../app/plugins/chunk-error.client')
  const hooks: Record<string, (payload: any) => void> = {}
  await (plugin as any)({
    isHydrating,
    $tolgee: { t: ({ key }: { key: string }) => key },
    hook: (name: string, callback: (payload: any) => void) => (hooks[name] = callback)
  })
  return ({ prefetch = false } = {}) => {
    const error = new Error('Failed to fetch dynamically imported module')
    hooks['app:chunkError']!({ error })
    if (!prefetch) hooks['vue:error']!(error)
  }
}

describe('chunk error plugin', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.spyOn(console, 'warn').mockImplementation(() => {})
  })

  it('asks before it reloads when a dialog cannot be loaded', async () => {
    const fail = await start()
    fail()

    expect(reload).not.toHaveBeenCalled()
    expect(addToast).toHaveBeenCalledTimes(1)

    addToast.mock.calls[0]![0].actions[0].onClick()
    expect(reload).toHaveBeenCalledWith({ force: true })
  })

  it('leaves a failed page change to Nuxt', async () => {
    const fail = await start()
    guards.beforeEach!()
    fail()
    expect(addToast).not.toHaveBeenCalled()

    guards.onError!()
    fail()
    expect(addToast).toHaveBeenCalledTimes(1)
  })

  it('reloads at once while the page is still starting', async () => {
    const fail = await start(true)
    fail()

    expect(reload).toHaveBeenCalledTimes(1)
  })

  it('stays silent when only a link could not be prefetched', async () => {
    const fail = await start()
    fail({ prefetch: true })

    expect(addToast).not.toHaveBeenCalled()
  })
})
