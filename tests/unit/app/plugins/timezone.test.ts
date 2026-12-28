// @vitest-environment nuxt
import { mockNuxtImport } from '@nuxt/test-utils/runtime'
import { expect, it, vi } from 'vitest'

const { fetchProfile, getSession } = vi.hoisted(() => ({
  fetchProfile: vi.fn(),
  getSession: vi.fn()
}))
const { coaching, impersonation } = vi.hoisted(() => ({
  coaching: { isCoachingMode: false },
  impersonation: { value: null as { impersonatedUserId: string } | null }
}))
mockNuxtImport('useCoachingStore', () => () => coaching)
mockNuxtImport('useCookie', () => () => impersonation)
mockNuxtImport('useUserStore', () => () => ({ fetchProfile }))
mockNuxtImport('useAuth', () => () => ({ data: { value: { user: {} } }, getSession }))
mockNuxtImport('useToast', () => () => ({ add: vi.fn() }))
mockNuxtImport('onNuxtReady', () => () => {})

it('refreshes the cached profile after saving the detected timezone', async () => {
  const { default: plugin } = await import('../../../../app/plugins/timezone.client')
  const hooks: Record<string, () => Promise<void>> = {}
  const save = vi.fn().mockResolvedValue({})
  vi.stubGlobal('$fetch', save)
  try {
    await (plugin as any)({
      hook: (key: string, callback: () => Promise<void>) => {
        hooks[key] = callback
      }
    })
    await hooks['app:mounted']!()
    expect(save).toHaveBeenCalledWith('/api/profile', {
      method: 'PATCH',
      body: { timezone: Intl.DateTimeFormat().resolvedOptions().timeZone }
    })
    expect(getSession).toHaveBeenCalledOnce()
    expect(fetchProfile).toHaveBeenCalledWith(true)
    expect(save).toHaveBeenCalledBefore(fetchProfile)
  } finally {
    vi.unstubAllGlobals()
  }
})

it.each(['coach', 'admin'])(
  'skips browser timezone detection when acting as an athlete (%s)',
  async (mode) => {
    const { default: plugin } = await import('../../../../app/plugins/timezone.client')
    vi.clearAllMocks()
    coaching.isCoachingMode = mode === 'coach'
    impersonation.value = mode === 'admin' ? { impersonatedUserId: 'athlete' } : null
    const save = vi.fn()
    vi.stubGlobal('$fetch', save)
    const hooks: Record<string, () => Promise<void>> = {}
    try {
      await (plugin as any)({
        hook: (key: string, callback: () => Promise<void>) => {
          hooks[key] = callback
        }
      })
      await hooks['app:mounted']?.()
      expect(save).not.toHaveBeenCalled()
      expect(getSession).not.toHaveBeenCalled()
      expect(fetchProfile).not.toHaveBeenCalled()
    } finally {
      coaching.isCoachingMode = false
      impersonation.value = null
      vi.unstubAllGlobals()
    }
  }
)

it('does not replace a detected zone after losing the save response', async () => {
  const { default: plugin } = await import('../../../../app/plugins/timezone.client')
  const save = vi.fn().mockRejectedValueOnce(new Error('lost response'))
  vi.stubGlobal('$fetch', save)
  const hooks: Record<string, () => Promise<void>> = {}
  try {
    await (plugin as any)({
      hook: (name: string, fn: () => Promise<void>) => {
        hooks[name] = fn
      }
    })
    await hooks['app:mounted']!()
    expect(save).toHaveBeenCalledOnce()
  } finally {
    vi.unstubAllGlobals()
  }
})
