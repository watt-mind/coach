// @vitest-environment nuxt
import { mockNuxtImport, mountSuspended } from '@nuxt/test-utils/runtime'
import { computed, ref } from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import BillingPage from '../../../../app/pages/settings/billing.vue'

const subscription = vi.hoisted(() => ({ options: null as any, refresh: vi.fn() }))

vi.mock('@tolgee/vue', () => ({
  useTranslate: () => ({ t: computed(() => (key: string) => key) })
}))

mockNuxtImport('useAsyncData', (original) => (...args: any[]) => {
  if (args[0] !== 'billing-current-subscription') return original(...args)
  subscription.options = args[2]
  return { data: ref(null), refresh: subscription.refresh }
})

describe('Billing Checkout Success UI (CW-3)', () => {
  it('determines success message visibility based on confirmed ACTIVE status', () => {
    const isConfirmedActive = (status: string, tier: string) => {
      return status === 'ACTIVE' && tier !== 'FREE'
    }

    expect(isConfirmedActive('ACTIVE', 'PRO')).toBe(true)
    expect(isConfirmedActive('ACTIVE', 'SUPPORTER')).toBe(true)
    expect(isConfirmedActive('NONE', 'FREE')).toBe(false)
    expect(isConfirmedActive('PAST_DUE', 'SUPPORTER')).toBe(false)
  })
})

describe('Billing amount query (CW-904)', () => {
  let fetchMock: any

  beforeEach(() => {
    vi.clearAllMocks()
    fetchMock = vi.fn().mockResolvedValue({})
    // The auth plugin reads the session through $fetch.raw
    fetchMock.raw = vi.fn().mockResolvedValue({ _data: null })
    vi.stubGlobal('$fetch', fetchMock)
  })

  const open = () => mountSuspended(BillingPage, { shallow: true })

  it('is fetched on the client only, without blocking the page', async () => {
    await open()

    expect(subscription.options).toEqual({ lazy: true, server: false })
  })

  it('is fetched again after the sync on page load and after a manual sync', async () => {
    const wrapper = await open()
    await vi.waitFor(() => expect(subscription.refresh).toHaveBeenCalledTimes(1))

    await (wrapper.vm as any).handleSync(true)

    expect(subscription.refresh).toHaveBeenCalledTimes(2)
  })

  it('is fetched again after the sync that follows checkout', async () => {
    const userStore = useUserStore()
    userStore.user = { subscriptionStatus: 'ACTIVE', subscriptionTier: 'PRO' } as any
    vi.spyOn(userStore, 'fetchUser').mockResolvedValue(undefined as any)

    await mountSuspended(BillingPage, { shallow: true, route: '/settings/billing?success=true' })

    await vi.waitFor(() => expect(subscription.refresh).toHaveBeenCalledTimes(1), 5000)
    expect(fetchMock).toHaveBeenCalledWith('/api/stripe/sync', { method: 'POST' })
  })
})
