// @vitest-environment nuxt
import { mockNuxtImport, mountSuspended } from '@nuxt/test-utils/runtime'
import { computed, ref } from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import BillingPage from '../../../../app/pages/settings/billing.vue'

const subscription = vi.hoisted(() => ({
  options: null as any,
  data: null as any,
  refresh: vi.fn()
}))
const trackPurchase = vi.hoisted(() => vi.fn())

vi.mock('@tolgee/vue', () => ({
  useTranslate: () => ({ t: computed(() => (key: string) => key) })
}))

mockNuxtImport('useAnalytics', () => () => ({
  trackPurchase,
  trackBillingPortalView: vi.fn(),
  trackUpgradeView: vi.fn(),
  trackCheckoutStart: vi.fn(),
  trackPricingView: vi.fn()
}))

mockNuxtImport('useAsyncData', (original) => (...args: any[]) => {
  if (args[0] !== 'billing-current-subscription') return original(...args)
  subscription.options = args[2]
  return { data: ref(subscription.data), refresh: subscription.refresh }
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

  it('shows the verifying banner and hides free pricing cards while polling after checkout', async () => {
    let resolveSync!: () => void
    const userStore = useUserStore()
    userStore.user = { subscriptionStatus: 'NONE', subscriptionTier: 'FREE' } as any
    vi.spyOn(userStore, 'fetchUser').mockResolvedValue(undefined as any)

    const wrapper = await mountSuspended(BillingPage, {
      global: {
        stubs: {
          UCard: { template: '<div><slot name="header" /><slot /><slot name="footer" /></div>' },
          UAlert: { props: ['title'], template: '<div>{{ title }}</div>' },
          UButton: { template: '<button><slot /></button>' },
          UModal: { props: ['open'], template: '<div v-if="open"><slot name="body" /></div>' },
          SettingsBillingPlans: { template: '<div data-testid="free-pricing-grid" />' }
        }
      }
    })

    await vi.waitFor(() => expect(subscription.refresh).toHaveBeenCalledTimes(1))
    fetchMock.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          resolveSync = resolve
        })
    )

    const pollPromise = (wrapper.vm as any).pollSubscription(1, 0)
    await wrapper.vm.$nextTick()

    expect((wrapper.vm as any).polling).toBe(true)
    expect(wrapper.find('[data-testid="billing-verifying-alert"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="free-pricing-grid"]').exists()).toBe(false)

    userStore.user = { subscriptionStatus: 'ACTIVE', subscriptionTier: 'PRO' } as any
    resolveSync()
    await pollPromise
    expect((wrapper.vm as any).polling).toBe(false)
  })
})

describe('Billing page for a plan from the old Stripe account (CW-1191)', () => {
  it.each([
    [true, 1],
    [false, 0]
  ])('with oldStripeAccount %s', async (oldStripeAccount, notes) => {
    const fetchMock: any = vi.fn().mockResolvedValue({})
    fetchMock.raw = vi.fn().mockResolvedValue({ _data: null })
    vi.stubGlobal('$fetch', fetchMock)
    subscription.data = { amount: null, currency: null, interval: null, oldStripeAccount }
    const userStore = useUserStore()
    userStore.user = {
      stripeCustomerId: 'cus_old',
      subscriptionStatus: 'ACTIVE',
      subscriptionTier: 'PRO'
    } as any
    vi.spyOn(userStore, 'fetchUser').mockResolvedValue(undefined as any)

    const wrapper = await mountSuspended(BillingPage, {
      global: {
        stubs: {
          UCard: { template: '<div><slot name="header" /><slot /><slot name="footer" /></div>' },
          UAlert: { props: ['title'], template: '<div>{{ title }}</div>' },
          UButton: { template: '<button><slot /></button>' }
        }
      }
    })
    subscription.data = null

    expect(wrapper.findAll('[data-testid="old-stripe-plan-note"]')).toHaveLength(notes)
    expect(wrapper.text().includes('billing_button_portal_manage')).toBe(!oldStripeAccount)
    expect(wrapper.text().includes('billing_button_invoices')).toBe(!oldStripeAccount)
    expect(wrapper.text()).toContain('billing_button_change_plan')
  })
})

describe('Billing page with lifetime access (CW-1223)', () => {
  it.each([
    ['CONTRIBUTOR', false],
    ['ACTIVE', true]
  ])('for status %s offers another plan: %s', async (subscriptionStatus, offered) => {
    const fetchMock: any = vi.fn().mockResolvedValue({})
    fetchMock.raw = vi.fn().mockResolvedValue({ _data: null })
    vi.stubGlobal('$fetch', fetchMock)
    const userStore = useUserStore()
    userStore.user = {
      stripeCustomerId: 'cus_1',
      subscriptionStatus,
      subscriptionTier: 'PRO'
    } as any
    vi.spyOn(userStore, 'fetchUser').mockResolvedValue(undefined as any)

    const wrapper = await mountSuspended(BillingPage, {
      global: {
        stubs: {
          UCard: { template: '<div><slot name="header" /><slot /><slot name="footer" /></div>' },
          UButton: { template: '<button><slot /></button>' }
        }
      }
    })

    expect(wrapper.text().includes('billing_button_change_plan')).toBe(offered)
    expect(wrapper.text()).toContain('billing_button_portal_manage')
  })
})

describe('Billing display for trials, plan changes, and manual sync (CW-1314)', () => {
  let fetchMock: any

  beforeEach(() => {
    vi.clearAllMocks()
    fetchMock = vi.fn().mockResolvedValue({})
    fetchMock.raw = vi.fn().mockResolvedValue({ _data: null })
    vi.stubGlobal('$fetch', fetchMock)
  })

  it('shows active trial and promotional grant entitlements from userStore', async () => {
    const userStore = useUserStore()
    userStore.user = {
      subscriptionStatus: 'NONE',
      subscriptionTier: 'FREE',
      subscriptionPeriodEnd: null,
      trialEndsAt: new Date(Date.now() + 5 * 86_400_000),
      entitlements: {
        tier: 'SUPPORTER',
        autoSync: true,
        autoAnalysis: true,
        aiModel: 'flash',
        priorityProcessing: true,
        proactivity: false
      }
    } as any
    vi.spyOn(userStore, 'fetchUser').mockResolvedValue(undefined as any)

    const wrapper = await mountSuspended(BillingPage, {
      global: {
        stubs: {
          UCard: { template: '<div><slot name="header" /><slot /><slot name="footer" /></div>' },
          UButton: { template: '<button><slot /></button>' }
        }
      }
    })

    expect(wrapper.text()).toContain('billing_entitlements_automatic')
    expect(wrapper.text()).toContain('billing_entitlements_always_on')
    expect(wrapper.text()).not.toContain('billing_entitlements_manual')
  })

  it('refreshes user and subscription when a plan change finishes on the billing page', async () => {
    const userStore = useUserStore()
    userStore.user = {
      stripeCustomerId: 'cus_1',
      subscriptionStatus: 'ACTIVE',
      subscriptionTier: 'SUPPORTER'
    } as any
    const fetchUserSpy = vi.spyOn(userStore, 'fetchUser').mockResolvedValue(undefined as any)

    const wrapper = await mountSuspended(BillingPage, { shallow: true })
    await vi.waitFor(() => expect(subscription.refresh).toHaveBeenCalledTimes(1))
    fetchUserSpy.mockClear()
    subscription.refresh.mockClear()
    fetchMock.mockClear()

    await (wrapper.vm as any).handlePlanChanged()

    expect(fetchMock).toHaveBeenCalledWith('/api/stripe/sync', { method: 'POST' })
    expect(fetchUserSpy).toHaveBeenCalledWith(true)
    expect(subscription.refresh).toHaveBeenCalledTimes(1)
  })

  it('does not show celebration or track a purchase when syncing an already active subscription', async () => {
    const userStore = useUserStore()
    userStore.user = {
      stripeSubscriptionId: 'sub_1',
      subscriptionStatus: 'ACTIVE',
      subscriptionTier: 'PRO'
    } as any
    vi.spyOn(userStore, 'fetchUser').mockResolvedValue(undefined as any)

    const wrapper = await mountSuspended(BillingPage, { shallow: true })
    await vi.waitFor(() => expect(subscription.refresh).toHaveBeenCalledTimes(1))

    await (wrapper.vm as any).handleSync(true)

    expect((wrapper.vm as any).showSuccessMessage).toBe(false)
    expect(trackPurchase).not.toHaveBeenCalled()
  })

  it('shows a calm note and skips billing sync while acting as an athlete', async () => {
    const coachingStore = useCoachingStore()
    coachingStore.actingAsUserId = 'athlete_1'
    try {
      const wrapper = await mountSuspended(BillingPage, {
        global: {
          stubs: {
            UAlert: {
              props: ['title', 'description'],
              template: '<div>{{ title }} {{ description }}</div>'
            }
          }
        }
      })

      expect(wrapper.find('[data-testid="billing-coaching-mode-note"]').exists()).toBe(true)
      expect(fetchMock).not.toHaveBeenCalledWith('/api/stripe/sync', expect.anything())
    } finally {
      coachingStore.actingAsUserId = null
    }
  })
})
