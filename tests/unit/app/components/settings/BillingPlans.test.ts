// @vitest-environment nuxt
import { mockNuxtImport, mountSuspended } from '@nuxt/test-utils/runtime'
import { computed, ref } from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import BillingPlans from '../../../../../app/components/settings/BillingPlans.vue'

const { state, refresh, changePlan, previewPlanChange, createCheckoutSession } = vi.hoisted(() => ({
  state: {
    tier: null as string | null,
    interval: 'monthly' as string | null,
    currency: null as string | null,
    oldStripeAccount: false
  },
  refresh: vi.fn(),
  changePlan: vi.fn(),
  previewPlanChange: vi.fn(async (): Promise<object | null> => null),
  createCheckoutSession: vi.fn()
}))

vi.mock('@tolgee/vue', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useTranslate: () => ({
    t: computed(
      () => (key: string, params?: { amount?: string }) =>
        params?.amount ? `${key} ${params.amount}` : key
    )
  })
}))
mockNuxtImport('useAuth', () => () => ({ status: ref('authenticated'), data: ref(null) }))
mockNuxtImport('useStripe', () => () => ({ changePlan, previewPlanChange, createCheckoutSession }))
mockNuxtImport('useAsyncData', (original) => (...args: any[]) => {
  if (args[0] !== 'current-stripe-subscription') return original(...args)
  return { data: ref({ priceId: 'price_current', ...state }), pending: ref(false), refresh }
})

async function select(planKey: string, tier: string, interval: 'monthly' | 'annual') {
  useUserStore().user = {
    stripeCustomerId: 'cus_1',
    subscriptionStatus: 'ACTIVE',
    subscriptionTier: tier
  } as any
  const wrapper = await mountSuspended(BillingPlans, {
    global: {
      stubs: {
        UModal: {
          props: ['open', 'title', 'description'],
          template: '<div v-if="open">{{ title }} {{ description }}<slot name="footer" /></div>'
        }
      }
    }
  })
  const vm = wrapper.vm as any
  vm.billingInterval = interval
  await vm.handlePlanSelect(vm.displayedPlans.find((plan: any) => plan.key === planKey))
  await wrapper.vm.$nextTick()
  return wrapper
}

it('goes by the plan at Stripe when the stored one is behind (CW-1259)', async () => {
  state.tier = 'SUPPORTER'
  refresh.mockClear()
  changePlan.mockResolvedValueOnce(false)
  const config = useRuntimeConfig().public as any
  const { stripeProMonthlyPriceId } = config
  config.stripeProMonthlyPriceId = 'price_pro'
  localStorage.setItem('preferred-currency', 'usd')
  const wrapper = await select('pro', 'PRO', 'monthly')
  expect(wrapper.text()).toContain('modal.upgrade_warning')

  const vm = wrapper.vm as any
  await vm.executePlanChange(vm.planToChangeTo)
  config.stripeProMonthlyPriceId = stripeProMonthlyPriceId

  expect(changePlan).toHaveBeenCalledWith('price_pro', 'upgrade', true, null)
  expect(refresh).toHaveBeenCalledOnce()
})

it('changes a running subscription in its own currency (CW-1285)', async () => {
  Object.assign(state, { tier: 'SUPPORTER', currency: 'eur' })
  localStorage.setItem('preferred-currency', 'usd')

  const wrapper = await select('pro', 'SUPPORTER', 'monthly')

  expect((wrapper.vm as any).pendingPriceLabel).toContain('€')
  expect(wrapper.text()).not.toContain('USD')
  Object.assign(state, { tier: null, currency: null })
})

it('offers the choice of a currency without a running subscription', async () => {
  localStorage.setItem('preferred-currency', 'usd')
  Object.assign(state, { currency: 'eur' })

  const wrapper = await select('pro', 'SUPPORTER', 'monthly')

  expect((wrapper.vm as any).pendingPriceLabel).toContain('$')
  expect(wrapper.text()).toContain('USD')
  Object.assign(state, { currency: null })
})

it('names the exact charge and changes the plan for the same moment (CW-1286)', async () => {
  Object.assign(state, { tier: 'SUPPORTER' })
  const config = useRuntimeConfig().public as any
  const { stripeProMonthlyPriceId } = config
  config.stripeProMonthlyPriceId = 'price_pro'
  localStorage.setItem('preferred-currency', 'usd')
  let answer!: (preview: object) => void
  previewPlanChange.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)))
  changePlan.mockResolvedValueOnce(false)

  const wrapper = await select('pro', 'SUPPORTER', 'monthly')
  const vm = wrapper.vm as any
  expect(vm.isDueTodayLoading).toBe(true)
  const shown = {
    amount: 4.35,
    currency: 'usd',
    prorationDate: 1_800_000_000,
    currentPriceId: 'price_supporter'
  }
  answer(shown)
  await vi.waitFor(() => expect(wrapper.text()).toContain('modal.due_today $4.35'))

  await vm.executePlanChange(vm.planToChangeTo)
  config.stripeProMonthlyPriceId = stripeProMonthlyPriceId
  expect(changePlan).toHaveBeenLastCalledWith('price_pro', 'upgrade', true, shown)
  state.tier = null
})

describe('confirming a plan change (CW-1223)', () => {
  beforeEach(() => {
    state.tier = null
    state.interval = 'monthly'
    changePlan.mockClear()
  })

  it.each([
    ['monthly', 'pro', 'PRO', 'annual', ['interval_warning']],
    ['monthly', 'pro', 'SUPPORTER', 'annual', ['interval_warning']],
    ['monthly', 'supporter', 'PRO', 'annual', ['warning', 'interval_warning']],
    ['monthly', 'pro', 'SUPPORTER', 'monthly', ['upgrade_warning']],
    ['monthly', 'supporter', 'PRO', 'monthly', ['warning']],
    ['annual', 'pro', 'PRO', 'monthly', ['interval_credit_warning']],
    ['annual', 'supporter', 'PRO', 'monthly', ['warning', 'interval_credit_warning']],
    ['annual', 'pro', 'SUPPORTER', 'monthly', ['interval_warning']],
    ['annual', 'supporter', 'PRO', 'annual', ['warning']],
    [null, 'supporter', 'PRO', 'annual', ['warning', 'interval_warning']]
  ] as const)('says what is due: from %s to %s, on %s, %s', async (from, plan, tier, to, keys) => {
    state.interval = from
    const text = (await select(plan, tier, to)).text()

    const shown = [
      'interval_warning',
      'interval_credit_warning',
      'upgrade_warning',
      'warning'
    ].filter((key) => text.includes(`modal.${key}`))
    expect(shown.sort()).toEqual([...keys].sort())
    expect(changePlan).not.toHaveBeenCalled()
  })

  it.each([
    [
      'monthly',
      'pro',
      'PRO',
      'annual',
      'interval_confirm',
      ['price_pro_annual', 'downgrade', true]
    ],
    ['annual', 'pro', 'PRO', 'monthly', 'interval_confirm', ['price_pro', 'downgrade', false]],
    ['monthly', 'pro', 'SUPPORTER', 'monthly', 'upgrade_confirm', ['price_pro', 'upgrade', true]]
  ] as const)(
    'sends whether the text named a charge now: from %s to %s, on %s, %s',
    async (from, plan, tier, to, button, call) => {
      const config = useRuntimeConfig().public as any
      const { stripeProMonthlyPriceId, stripeProAnnualPriceId } = config
      Object.assign(config, {
        stripeProMonthlyPriceId: 'price_pro',
        stripeProAnnualPriceId: 'price_pro_annual'
      })
      localStorage.setItem('preferred-currency', 'usd')
      state.interval = from
      const wrapper = await select(plan, tier, to)

      await wrapper
        .findAll('button')
        .find((item) => item.text() === `modal.${button}`)!
        .trigger('click')
      Object.assign(config, { stripeProMonthlyPriceId, stripeProAnnualPriceId })

      expect(changePlan).toHaveBeenCalledExactlyOnceWith(...call, null)
    }
  )

  it('opens the checkout page for a plan of the old Stripe account', async () => {
    const config = useRuntimeConfig().public as any
    const { stripeProMonthlyPriceId } = config
    config.stripeProMonthlyPriceId = 'price_pro'
    localStorage.setItem('preferred-currency', 'usd')
    Object.assign(state, { interval: null, oldStripeAccount: true })
    const wrapper = await select('pro', 'SUPPORTER', 'monthly')
    Object.assign(state, { oldStripeAccount: false })
    config.stripeProMonthlyPriceId = stripeProMonthlyPriceId

    expect(createCheckoutSession).toHaveBeenCalledExactlyOnceWith('price_pro', expect.anything())
    expect(wrapper.text()).not.toContain('modal.upgrade_title')
    expect(changePlan).not.toHaveBeenCalled()
  })

  it('disables paid plan actions when subscriptionsEnabled is false', async () => {
    const config = useRuntimeConfig().public as any
    const prev = config.subscriptionsEnabled
    config.subscriptionsEnabled = false
    createCheckoutSession.mockClear()
    changePlan.mockClear()
    try {
      const wrapper = await select('pro', 'FREE', 'monthly')
      expect(wrapper.text()).toContain('btn.unavailable')
      expect(createCheckoutSession).not.toHaveBeenCalled()
      expect(changePlan).not.toHaveBeenCalled()
    } finally {
      config.subscriptionsEnabled = prev
    }
  })

  it('shows guidance instead of redirecting when a store subscriber clicks downgrade to free', async () => {
    useUserStore().user = {
      stripeCustomerId: null,
      subscriptionStatus: 'ACTIVE',
      subscriptionTier: 'PRO'
    } as any
    const wrapper = await mountSuspended(BillingPlans)
    const vm = wrapper.vm as any
    await vm.handlePlanSelect(vm.displayedPlans.find((plan: any) => plan.key === 'free'))
    expect(createCheckoutSession).not.toHaveBeenCalled()
    expect(changePlan).not.toHaveBeenCalled()
  })
})
