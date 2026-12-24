// @vitest-environment nuxt

import { readFileSync } from 'node:fs'
import { mockNuxtImport, mountSuspended } from '@nuxt/test-utils/runtime'
import { computed, ref } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import CoachingBanner from '../../../../app/components/CoachingBanner.vue'
import ImpersonationBanner from '../../../../app/components/ImpersonationBanner.vue'
import { useCoachingStore } from '../../../../app/stores/coaching'

vi.mock('@tolgee/vue', () => ({
  useTranslate: () => ({ t: computed(() => (key: string) => key) })
}))

const { cookies } = vi.hoisted(() => ({ cookies: {} as Record<string, unknown> }))
mockNuxtImport('useCookie', () => (name: string) => ref(cookies[name] ?? null))
mockNuxtImport('useToast', () => () => ({ add: vi.fn() }))

const meta = { adminEmail: 'admin@example.com', impersonatedUserEmail: 'athlete@example.com' }
const stubs = {
  UModal: { template: '<div />' },
  UButton: { props: ['label'], template: '<button>{{ label }}</button>' },
  UIcon: { template: '<span />' }
}

describe('ImpersonationBanner (CW-638)', () => {
  beforeEach(() => {
    delete cookies['auth.impersonation_meta']
  })

  afterEach(() => {
    useCoachingStore().clearActingAs()
    vi.unstubAllGlobals()
  })

  it('is mounted by app.vue only', () => {
    const mounts = (path: string) =>
      readFileSync(path, 'utf8').match(/<ImpersonationBanner\b/g)?.length ?? 0

    expect(mounts('app/app.vue')).toBe(1)
    expect(mounts('app/layouts/default.vue')).toBe(0)
    expect(mounts('app/layouts/admin.vue')).toBe(0)
  })

  it('renders nothing without an active impersonation', async () => {
    const wrapper = await mountSuspended(ImpersonationBanner, { global: { stubs } })

    expect(wrapper.find('button').exists()).toBe(false)
  })

  it('offers an exit that ends the impersonation', async () => {
    cookies['auth.impersonation_meta'] = meta
    const fetchMock = vi.fn().mockRejectedValue(new Error('offline'))
    vi.stubGlobal('$fetch', fetchMock)
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const wrapper = await mountSuspended(ImpersonationBanner, { global: { stubs } })

    await wrapper.get('button').trigger('click')

    expect(fetchMock).toHaveBeenCalledWith('/api/admin/stop-impersonation', { method: 'POST' })
  })

  it('ends an act-as session that was started while impersonating', async () => {
    cookies['auth.impersonation_meta'] = meta
    vi.stubGlobal('$fetch', vi.fn().mockResolvedValue({}))
    vi.useFakeTimers()
    const store = useCoachingStore()
    store.actingAsUserId = 'athlete-1'
    const wrapper = await mountSuspended(ImpersonationBanner, { global: { stubs } })

    await wrapper.get('button').trigger('click')
    await vi.waitFor(() => expect(store.actingAsUserId).toBeNull())

    vi.clearAllTimers()
    vi.useRealTimers()
  })

  it.each([
    [false, 'bottom-[calc(1rem+var(--tab-bar,0px))]'],
    [true, 'bottom-[calc(5rem+var(--tab-bar,0px))]']
  ])('with impersonation %s the act-as banner sits at %s', async (impersonating, position) => {
    if (impersonating) cookies['auth.impersonation_meta'] = meta
    const store = useCoachingStore()
    store.actingAsUserId = 'athlete-1'
    store.actingAsUserName = 'Ada Athlete'

    const coaching = await mountSuspended(CoachingBanner, { global: { stubs } })
    const impersonation = await mountSuspended(ImpersonationBanner, { global: { stubs } })

    expect(coaching.get('[role="status"]').classes()).toContain(position)
    expect(impersonation.html().includes('bottom-[calc(1rem+var(--tab-bar,0px))]')).toBe(
      impersonating
    )
  })
})
