// @vitest-environment nuxt

import { mockNuxtImport } from '@nuxt/test-utils/runtime'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ref } from 'vue'
import { useStripe } from '../../../../app/composables/useStripe'

const STORE_SUBSCRIBER_409 =
  'Your subscription is billed through the App Store. Manage or cancel it in your Apple ID subscription settings before subscribing on the web, so you are not charged twice.'

const { toastAdd, mockFetch } = vi.hoisted(() => ({
  toastAdd: vi.fn(),
  mockFetch: vi.fn()
}))

vi.mock('@tolgee/vue', async (importOriginal) => {
  const { default: messages } = await import('../../../../app/i18n/en/settings.json')
  return {
    ...(await importOriginal<object>()),
    useTranslate: () => ({
      t: {
        value: (key: string) =>
          key.startsWith('stripe_') ? (messages as Record<string, string>)[key] : key
      }
    })
  }
})
mockNuxtImport('useToast', () => () => ({ add: toastAdd }))
mockNuxtImport('useFetch', () => mockFetch)

function fetchError(bodyMessage: string) {
  return {
    data: ref(null),
    error: ref({
      message: '[POST] "/api/stripe/checkout-session": 409 Conflict',
      data: {
        statusCode: 409,
        message: bodyMessage,
        data: { code: 'STORE_SUBSCRIPTION_ACTIVE', provider: 'APPLE' }
      }
    })
  }
}

describe('useStripe', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('surfaces error.data.message in checkout toast for store-subscriber 409', async () => {
    mockFetch.mockResolvedValue(fetchError(STORE_SUBSCRIBER_409))

    const { createCheckoutSession } = useStripe()
    await createCheckoutSession('price_test')

    expect(toastAdd).toHaveBeenCalledWith(
      expect.objectContaining({
        title: 'Checkout failed',
        description: STORE_SUBSCRIBER_409,
        color: 'error'
      })
    )
  })

  it('surfaces error.data.message in portal toast', async () => {
    mockFetch.mockResolvedValue({
      data: ref(null),
      error: ref({
        message: '[POST] "/api/stripe/portal-session": 409 Conflict',
        data: { message: STORE_SUBSCRIBER_409 }
      })
    })

    const { openCustomerPortal } = useStripe()
    await openCustomerPortal()

    expect(toastAdd).toHaveBeenCalledWith(
      expect.objectContaining({
        title: 'Billing page not available',
        description: STORE_SUBSCRIBER_409,
        color: 'error'
      })
    )
  })

  it('shows a note instead of an error when the plan comes from the old Stripe account', async () => {
    mockFetch.mockResolvedValue({
      data: ref(null),
      error: ref({ data: { message: 'Conflict', data: { code: 'OLD_STRIPE_ACCOUNT' } } })
    })

    await useStripe().openCustomerPortal()

    expect(toastAdd).toHaveBeenCalledTimes(1)
    expect(toastAdd).toHaveBeenCalledWith({
      title: 'billing_old_account_title',
      description: 'billing_old_account_desc',
      color: 'info'
    })
  })

  it('surfaces error.data.message in changePlan toast', async () => {
    mockFetch.mockResolvedValue({
      data: ref(null),
      error: ref({
        message: '[POST] "/api/stripe/change-plan": 409 Conflict',
        data: { message: STORE_SUBSCRIBER_409 }
      })
    })

    const { changePlan } = useStripe()
    const ok = await changePlan('price_test', 'upgrade')

    expect(ok).toBe(false)
    expect(toastAdd).toHaveBeenCalledWith(
      expect.objectContaining({
        title: 'Upgrade failed',
        description: STORE_SUBSCRIBER_409,
        color: 'error'
      })
    )
  })

  it.each([
    ['CHARGE_NOT_CONFIRMED', 'billing_charge_unconfirmed_desc'],
    ['AMOUNT_OUTDATED', 'billing_amount_outdated_desc']
  ])('asks in the own language to confirm again after %s', async (code, description) => {
    mockFetch.mockResolvedValue({
      data: ref(null),
      error: ref({ data: { message: 'Conflict', data: { code } } })
    })

    expect(await useStripe().changePlan('price_test', 'downgrade')).toBe(false)

    expect(toastAdd).toHaveBeenCalledTimes(1)
    expect(toastAdd).toHaveBeenCalledWith({
      title: 'billing_charge_unconfirmed_title',
      description,
      color: 'warning'
    })
  })

  it.each([true, false])('sends whether the charge was confirmed (%s)', async (confirmed) => {
    mockFetch.mockResolvedValue({ data: ref({ status: 'success' }), error: ref(null) })

    const preview = {
      amount: 4.35,
      currency: 'usd',
      prorationDate: 1_800_000_000,
      currentPriceId: 'price_old'
    }
    await useStripe().changePlan('price_test', 'upgrade', confirmed, preview)

    expect(mockFetch.mock.calls[0]![1].body).toMatchObject({
      chargeNowConfirmed: confirmed,
      prorationDate: 1_800_000_000,
      currentPriceId: 'price_old'
    })
  })

  it('falls back to generic message when error.data.message is absent', async () => {
    mockFetch.mockResolvedValue({
      data: ref(null),
      error: ref({
        message: '[POST] "/api/stripe/checkout-session": 500 Internal Server Error'
      })
    })

    const { createCheckoutSession } = useStripe()
    await createCheckoutSession('price_test')

    expect(toastAdd).toHaveBeenCalledWith(
      expect.objectContaining({
        title: 'Checkout failed',
        description: 'The checkout could not be started.',
        color: 'error'
      })
    )
  })

  describe('changePlan outcomes', () => {
    const answer = (data: object) =>
      mockFetch.mockResolvedValue({ data: ref(data), error: ref(null) })

    afterEach(() => {
      vi.useRealTimers()
      vi.unstubAllGlobals()
    })

    it('opens the invoice page when the payment is not finished', async () => {
      vi.useFakeTimers()
      const location = { href: 'https://coachwatts.test/settings/billing' }
      vi.stubGlobal('location', location)
      const paymentUrl = 'https://invoice.stripe.com/i/test'
      answer({ status: 'requires_action', paymentUrl })

      const result = useStripe().changePlan('price_test', 'upgrade')
      await vi.advanceTimersByTimeAsync(2000)

      expect(await result).toBe(false)
      expect(location.href).toBe(paymentUrl)
      expect(mockFetch).toHaveBeenCalledTimes(1)
    })

    it('shows the message of a failed payment', async () => {
      answer({ status: 'payment_failed', message: 'Declined' })

      expect(await useStripe().changePlan('price_test', 'upgrade')).toBe(false)
      expect(toastAdd).toHaveBeenCalledWith(
        expect.objectContaining({ description: 'Declined', color: 'error' })
      )
    })

    it.each([
      ['upgrade', 'Upgrade successful'],
      ['downgrade', 'Plan changed']
    ] as const)('confirms a finished %s', async (direction, title) => {
      answer({ status: 'success' })

      expect(await useStripe().changePlan('price_test', direction)).toBe(true)
      expect(toastAdd).toHaveBeenCalledWith(expect.objectContaining({ title, color: 'success' }))
    })
  })
})
