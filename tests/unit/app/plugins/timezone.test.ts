// @vitest-environment nuxt
import { mockNuxtImport } from '@nuxt/test-utils/runtime'
import { expect, it, vi } from 'vitest'

const { fetchProfile, getSession } = vi.hoisted(() => ({
  fetchProfile: vi.fn(),
  getSession: vi.fn()
}))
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
