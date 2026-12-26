<template>
  <div class="space-y-8">
    <UAlert
      v-if="isCoachingMode"
      data-testid="pricing-coaching-mode-note"
      color="info"
      variant="soft"
      icon="i-ph-info-bold"
      :title="t('coaching_mode_title')"
      :description="t('coaching_mode_desc')"
    />

    <div class="flex flex-wrap justify-center items-center gap-4">
      <div class="inline-flex items-center gap-1 bg-elevated rounded-xl border border-default p-1">
        <button
          type="button"
          :aria-pressed="billingInterval === 'monthly'"
          :class="[
            'min-h-11 rounded-lg px-3 sm:px-5 text-sm font-semibold transition-colors',
            billingInterval === 'monthly'
              ? 'bg-default text-highlighted ring-1 ring-default'
              : 'text-muted hover:text-highlighted'
          ]"
          @click="
            () => {
              billingInterval = 'monthly'
            }
          "
        >
          {{ t('billing.monthly') }}
        </button>
        <button
          type="button"
          :aria-pressed="billingInterval === 'annual'"
          :class="[
            'min-h-11 rounded-lg px-3 sm:px-5 text-sm font-semibold transition-colors flex items-center gap-2',
            billingInterval === 'annual'
              ? 'bg-default text-highlighted ring-1 ring-default'
              : 'text-muted hover:text-highlighted'
          ]"
          @click="
            () => {
              billingInterval = 'annual'
            }
          "
        >
          {{ t('billing.annual') }}
          <span
            v-if="billingInterval !== 'annual' && toggleSavings"
            class="max-[359px]:hidden text-2xs bg-default text-primary px-2 py-0.5 rounded-full border border-primary/25"
          >
            {{ t('billing.save_pct', { pct: toggleSavings }) }}
          </span>
        </button>
      </div>

      <div
        v-if="!subscriptionCurrency"
        class="inline-flex items-center gap-1 bg-elevated rounded-xl border border-default p-1"
      >
        <button
          type="button"
          :aria-pressed="currency === 'usd'"
          :class="[
            'min-h-11 rounded-lg px-3.5 text-sm font-semibold transition-colors',
            currency === 'usd'
              ? 'bg-default text-highlighted ring-1 ring-default'
              : 'text-muted hover:text-highlighted'
          ]"
          @click="
            () => {
              void setCurrency('usd')
            }
          "
        >
          USD
        </button>
        <button
          type="button"
          :aria-pressed="currency === 'eur'"
          :class="[
            'min-h-11 rounded-lg px-3.5 text-sm font-semibold transition-colors',
            currency === 'eur'
              ? 'bg-default text-highlighted ring-1 ring-default'
              : 'text-muted hover:text-highlighted'
          ]"
          @click="
            () => {
              void setCurrency('eur')
            }
          "
        >
          EUR
        </button>
      </div>
    </div>

    <div
      :class="[
        'grid grid-cols-1 lg:grid-cols-3 items-stretch gap-5 xl:gap-6',
        props.conversionGoal === 'pro' ? 'lg:[grid-template-columns:1fr_1.08fr_1fr]' : ''
      ]"
    >
      <div
        v-for="plan in displayedPlans"
        :key="plan.key"
        :class="[
          'relative flex flex-col overflow-hidden rounded-xl border bg-default p-4 sm:p-5',
          getCardClass(plan),
          getPlanOrderClass(plan)
        ]"
      >
        <div class="mb-6">
          <div class="mb-4 flex min-h-7 flex-wrap items-center justify-between gap-2">
            <h3 class="text-base font-semibold text-highlighted">
              {{ t(`plan.${plan.key}.name`) }}
            </h3>
            <div
              v-if="getPlanBadge(plan)"
              class="text-primary text-xs font-semibold px-3 py-1 rounded-full border border-primary/25 bg-primary/5"
            >
              {{ getPlanBadge(plan) }}
            </div>
          </div>

          <div class="mb-1.5 flex items-baseline gap-2">
            <span
              class="text-4xl font-semibold leading-none tracking-tight tabular-nums text-highlighted"
            >
              {{ formatPrice(priceFor(plan, billingInterval, currency), currency) }}
            </span>
            <span class="text-sm text-muted leading-none">
              {{
                plan.key === 'free'
                  ? ''
                  : billingInterval === 'annual'
                    ? t('billing.per_year')
                    : t('billing.per_month')
              }}
            </span>
          </div>

          <div class="min-h-5">
            <template v-if="billingInterval === 'annual' && plan.annualPrice">
              <div class="text-xs font-semibold text-primary mb-1">
                {{ formatPrice(monthlyEquivalent(plan, currency), currency) }} /
                {{ t('billing.per_month') }}
              </div>
              <div class="flex items-center gap-3">
                <span class="text-2xs font-semibold text-toned line-through">
                  {{
                    t('billing.price_per_mo', {
                      price: formatPrice(priceFor(plan, 'monthly', currency), currency)
                    })
                  }}
                </span>
                <span
                  v-if="annualSavings(plan, currency)"
                  class="text-xs font-semibold text-success px-2 py-0.5 rounded-full bg-success/10 border border-success/25"
                >
                  {{ t('billing.save_pct', { pct: annualSavings(plan, currency) }) }}
                </span>
              </div>
            </template>
            <template v-else-if="plan.key !== 'free'">
              <div class="text-sm text-muted">
                {{ t('billing.billed_monthly') }}
              </div>
            </template>
          </div>
        </div>

        <p class="mb-5 text-base text-highlighted font-semibold leading-relaxed">
          {{ t(`plan.${plan.key}.description`) }}
        </p>

        <ul class="flex-grow space-y-3 mb-6">
          <li
            v-for="n in plan.featureCount"
            :key="n"
            class="flex items-start gap-3 text-sm leading-5 text-default"
          >
            <UIcon
              name="i-ph-check-circle-bold"
              class="w-[1.125rem] h-[1.125rem] flex-shrink-0 mt-0.5 text-primary"
            />
            <span class="leading-tight">{{ t(`plan.${plan.key}.feature_${n}`) }}</span>
          </li>
        </ul>

        <div class="mt-auto space-y-3 border-t border-default pt-5">
          <UButton
            block
            size="lg"
            class="min-h-11"
            :color="isPrimaryPlan(plan) ? 'primary' : 'neutral'"
            :variant="isPrimaryPlan(plan) ? 'solid' : 'outline'"
            :disabled="
              isCurrentPlan(plan) ||
              loading ||
              isLifetime ||
              isAccountUnknown ||
              isCoachingMode ||
              (!subscriptionsEnabled && plan.key !== 'free')
            "
            @click.stop="handlePlanSelect(plan)"
          >
            {{ getButtonLabel(plan) }}
          </UButton>
        </div>
      </div>
    </div>

    <UModal
      v-model:open="showConfirmModal"
      :title="pendingModalTitle"
      :description="pendingModalWarning"
    >
      <template #footer>
        <UButton color="neutral" variant="outline" @click="showConfirmModal = false">
          {{ pendingChangeKind === 'downgrade' ? t('modal.keep_plan') : t('modal.cancel') }}
        </UButton>
        <UButton
          :loading="loading || isDueTodayLoading"
          @click="
            () => {
              planToChangeTo && executePlanChange(planToChangeTo)
            }
          "
        >
          {{ pendingModalConfirm }}
        </UButton>
      </template>
    </UModal>
  </div>
</template>

<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'
  import {
    PRICING_PLANS,
    formatPrice,
    getStripePriceId,
    planChangeNotice,
    saysChargedNow,
    type BillingInterval,
    type PlanChangeKind,
    type PricingPlan,
    type PricingTier,
    type SupportedCurrency
  } from '~/utils/pricing'
  import type { PlanChangePreview } from '~~/shared/plan-change-preview'

  const { t } = useTranslate('pricing')
  function translate(key: string): string {
    return (t.value as (key: string) => string)(key)
  }

  type ConversionGoal = Exclude<PricingTier, 'free'>

  const props = withDefaults(
    defineProps<{
      conversionGoal?: ConversionGoal
    }>(),
    {
      conversionGoal: 'pro'
    }
  )

  const emit = defineEmits<{
    close: []
    changed: []
  }>()

  const route = useRoute()
  const toast = useToast()
  const config = useRuntimeConfig()
  const subscriptionsEnabled = computed(() => config.public.subscriptionsEnabled !== false)
  const { status } = useAuth()
  const userStore = useUserStore()
  const coachingStore = useCoachingStore()
  const isCoachingMode = computed(() => coachingStore.isCoachingMode)
  const { createCheckoutSession, openCustomerPortal, previewPlanChange, changePlan } = useStripe()
  /** Lifetime access covers every plan, so there is nothing to buy or change. */
  const isLifetime = computed(() => userStore.user?.subscriptionStatus === 'CONTRIBUTOR')
  const { currency: preferredCurrency, setCurrency } = useCurrency()
  const { priceFor, monthlyEquivalent, annualSavings, bestAnnualSavings } = useLivePricing()
  const {
    data: currentSubscription,
    pending: isSubscriptionLoading,
    refresh: refreshSubscription
  } = useAsyncData<{
    tier: Exclude<Uppercase<PricingTier>, 'FREE'> | null
    priceId: string | null
    interval: 'monthly' | 'annual' | null
    currency?: string | null
    oldStripeAccount?: boolean
  }>(
    'current-stripe-subscription',
    () =>
      coachingStore.isCoachingMode
        ? Promise.resolve({ tier: null, priceId: null, interval: null })
        : ($fetch as any)('/api/stripe/subscription'),
    {
      lazy: true,
      // The request needs the session cookie of the browser.
      server: false,
      // Visitors see the same plans on /pricing.
      immediate: status.value === 'authenticated' && !coachingStore.isCoachingMode
    }
  )

  /** Stripe can't change the currency of a running subscription, so its own counts, not the switch. */
  const subscriptionCurrency = computed<SupportedCurrency | null>(() => {
    const own = currentSubscription.value?.tier && currentSubscription.value.currency
    return own === 'usd' || own === 'eur' ? own : null
  })
  const currency = computed(() => subscriptionCurrency.value ?? preferredCurrency.value)

  // Best real saving across paid plans — the toggle used to promise a flat 33%
  // while the cards below it showed the actual (different) figures.
  const toggleSavings = computed(() => bestAnnualSavings(PRICING_PLANS, currency.value))

  const PLAN_TIERS = ['FREE', 'SUPPORTER', 'PRO'] as const

  /** Stripe's plan first, as the server compares with it: the stored one can be behind. */
  const currentTier = computed<(typeof PLAN_TIERS)[number]>(
    () => currentSubscription.value?.tier ?? userStore.user?.subscriptionTier ?? 'FREE'
  )

  const billingInterval = ref<BillingInterval>('monthly')
  const loading = ref(false)
  const selectedPlan = ref<string | null>(null)
  const showConfirmModal = ref(false)
  const planToChangeTo = ref<PricingPlan | null>(null)
  const pendingChangeKind = ref<PlanChangeKind>('downgrade')

  const pendingPriceLabel = computed(() =>
    planToChangeTo.value
      ? formatPrice(
          priceFor(planToChangeTo.value, billingInterval.value, currency.value),
          currency.value
        )
      : ''
  )

  const pendingIntervalLabel = computed(() =>
    billingInterval.value === 'annual' ? translate('billing.annual') : translate('billing.monthly')
  )

  const pendingModalTitle = computed(() => {
    if (pendingChangeKind.value === 'upgrade') return translate('modal.upgrade_title')
    if (pendingChangeKind.value === 'interval') return translate('modal.interval_title')
    return translate('modal.title')
  })

  const pendingNotice = computed(() =>
    planChangeNotice(
      pendingChangeKind.value,
      currentSubscription.value?.interval ?? null,
      billingInterval.value
    )
  )

  /** The exact charge of the open dialog, when Stripe can tell it. */
  const dueToday = ref<PlanChangePreview | null>(null)
  const isDueTodayLoading = ref(false)
  let previewCount = 0

  watch(showConfirmModal, async (isOpen) => {
    const count = ++previewCount
    dueToday.value = null
    isDueTodayLoading.value = false
    const plan = planToChangeTo.value
    if (!isOpen || !plan || !saysChargedNow(pendingNotice.value)) return
    const priceId = getStripePriceId(plan, billingInterval.value, currency.value)
    if (!priceId) return

    isDueTodayLoading.value = true
    const preview = await previewPlanChange(priceId)
    if (count !== previewCount) return
    dueToday.value = preview
    isDueTodayLoading.value = false
  })

  const dueTodayText = computed(() => {
    const due = dueToday.value
    if (!due || (due.currency !== 'usd' && due.currency !== 'eur')) return ''
    return (t.value as (key: string, params?: Record<string, string>) => string)(
      'modal.due_today',
      { amount: formatPrice(due.amount, due.currency) }
    )
  })

  const pendingModalWarning = computed(() => {
    const notice = pendingNotice.value
    const texts = [
      pendingChangeKind.value === 'downgrade' && translate('modal.warning'),
      notice &&
        (t.value as (key: string, params?: Record<string, string>) => string)(`modal.${notice}`, {
          interval: pendingIntervalLabel.value,
          price: pendingPriceLabel.value
        }),
      dueTodayText.value
    ]
    return texts.filter(Boolean).join(' ')
  })

  const pendingModalConfirm = computed(() => {
    if (pendingChangeKind.value === 'upgrade') return translate('modal.upgrade_confirm')
    if (pendingChangeKind.value === 'interval') return translate('modal.interval_confirm')
    return translate('modal.confirm_change')
  })

  function planChangeKind(plan: PricingPlan): PlanChangeKind {
    const currentLevel = PLAN_TIERS.indexOf(currentTier.value)
    const planLevel = PLAN_TIERS.indexOf(plan.key.toUpperCase() as (typeof PLAN_TIERS)[number])
    if (planLevel > currentLevel) return 'upgrade'
    if (planLevel === currentLevel) return 'interval'
    return 'downgrade'
  }

  const displayedPlans = computed(() => {
    const planByKey = new Map(PRICING_PLANS.map((plan) => [plan.key, plan]))
    const orderedKeys: PricingTier[] =
      props.conversionGoal === 'pro' ? ['pro', 'supporter', 'free'] : ['free', 'supporter', 'pro']

    return orderedKeys
      .map((key) => planByKey.get(key))
      .filter((plan): plan is PricingPlan => Boolean(plan))
  })

  /** Signed in, but which plan they have is not loaded: a button could offer the wrong change. */
  const isAccountUnknown = computed(
    () =>
      status.value === 'authenticated' &&
      !isCoachingMode.value &&
      (!userStore.user || isSubscriptionLoading.value)
  )

  function isCurrentTier(plan: PricingPlan): boolean {
    if (!userStore.user || status.value !== 'authenticated') return false
    return currentTier.value.toLowerCase() === plan.key
  }

  /**
   * Same tier *and* same billing interval. Comparing tier alone left monthly
   * subscribers unable to switch to annual — the annual card was disabled as
   * "current plan".
   */
  function isCurrentPlan(plan: PricingPlan): boolean {
    if (!isCurrentTier(plan)) return false
    if (plan.key === 'free') return true
    const current = currentSubscription.value
    // Without a known interval, fall back to tier-only matching rather than
    // offering a "switch" that might be a no-op.
    if (!current?.priceId) return true
    if (current.interval) return current.interval === billingInterval.value
    return current.priceId === getStripePriceId(plan, billingInterval.value, currency.value)
  }

  function isPrimaryPlan(plan: PricingPlan): boolean {
    return plan.key === props.conversionGoal
  }

  function getPlanBadge(plan: PricingPlan): string | null {
    if (isPrimaryPlan(plan)) {
      return props.conversionGoal === 'pro'
        ? translate('badge.best_value')
        : translate('badge.most_popular')
    }
    return null
  }

  function getCardClass(plan: PricingPlan): string {
    if (isPrimaryPlan(plan)) {
      return 'border-primary ring-1 ring-primary'
    }
    return 'border-default'
  }

  function getPlanOrderClass(plan: PricingPlan): string {
    if (props.conversionGoal !== 'pro') return ''
    if (plan.key === 'supporter') return 'lg:order-1'
    if (plan.key === 'pro') return 'lg:order-2'
    return 'lg:order-3'
  }

  function getButtonLabel(plan: PricingPlan): string {
    if (isCurrentPlan(plan)) return translate('btn.current_plan')
    if (!subscriptionsEnabled.value && plan.key !== 'free') return translate('btn.unavailable')
    if (status.value !== 'authenticated') {
      if (plan.key === 'free') return translate('btn.start_free')
      if (plan.key === 'supporter') return translate('btn.get_supporter')
      return translate('btn.get_pro')
    }

    const currentLevel = PLAN_TIERS.indexOf(currentTier.value)
    const planLevel = PLAN_TIERS.indexOf(plan.key.toUpperCase() as (typeof PLAN_TIERS)[number])

    if (planLevel > currentLevel) {
      return plan.key === 'pro' ? translate('btn.upgrade_pro') : translate('btn.choose_supporter')
    }
    if (planLevel < currentLevel) {
      return plan.key === 'free'
        ? translate('btn.downgrade_free')
        : translate('btn.switch_supporter')
    }
    if (plan.key === 'free') return translate('btn.current_plan')
    // Same tier, different interval — a switch, not a no-op.
    return billingInterval.value === 'annual'
      ? translate('billing.annual')
      : translate('billing.monthly')
  }

  async function executePlanChange(plan: PricingPlan) {
    loading.value = true
    selectedPlan.value = plan.key

    const priceId = getStripePriceId(plan, billingInterval.value, currency.value)
    if (priceId) {
      // API contract is upgrade | downgrade. The server decides the proration itself.
      const kind = planChangeKind(plan)
      const direction = kind === 'upgrade' ? 'upgrade' : 'downgrade'

      const success = await changePlan(
        priceId,
        direction,
        saysChargedNow(pendingNotice.value),
        dueToday.value
      )
      if (success) {
        showConfirmModal.value = false
        loading.value = false
        selectedPlan.value = null
        emit('changed')
        emit('close')
        if (route.path !== '/settings/billing') {
          navigateTo('/settings/billing?success=true')
        }
        return
      }
      // The refusal can mean that the plan changed since this page was opened.
      await refreshSubscription()
    }
    loading.value = false
    selectedPlan.value = null
    showConfirmModal.value = false
  }

  async function handlePlanSelect(plan: PricingPlan) {
    if (isCoachingMode.value) return
    if (!subscriptionsEnabled.value && plan.key !== 'free') return
    // A plan from the old Stripe account can't be changed there: another one is a new purchase.
    const isNewPurchase = currentSubscription.value?.oldStripeAccount && plan.key !== 'free'
    if (!isNewPurchase && userStore.user?.stripeCustomerId && currentTier.value !== 'FREE') {
      const kind = planChangeKind(plan)

      // Paid upgrades, interval switches, and paid downgrades all confirm first.
      if (kind === 'upgrade' || kind === 'interval') {
        planToChangeTo.value = plan
        pendingChangeKind.value = kind
        showConfirmModal.value = true
        return
      }

      if (plan.key !== 'free') {
        planToChangeTo.value = plan
        pendingChangeKind.value = 'downgrade'
        showConfirmModal.value = true
        return
      }

      loading.value = true
      selectedPlan.value = plan.key
      await openCustomerPortal(window.location.href)
      loading.value = false
      selectedPlan.value = null
      return
    }

    if (plan.key === 'free') {
      if (status.value === 'authenticated' && currentTier.value !== 'FREE') {
        toast.add({
          title: translate('store_downgrade_title'),
          description: translate('store_downgrade_desc'),
          color: 'info'
        })
        return
      }
      navigateTo(status.value === 'authenticated' ? '/dashboard' : '/join')
      return
    }

    if (status.value !== 'authenticated') {
      navigateTo(`/join?plan=${plan.key}&interval=${billingInterval.value}`)
      return
    }

    const priceId = getStripePriceId(plan, billingInterval.value, currency.value)
    if (!priceId) return

    loading.value = true
    selectedPlan.value = plan.key
    await createCheckoutSession(priceId, {
      successUrl: `${window.location.origin}/settings/billing?success=true`,
      cancelUrl: `${window.location.origin}/settings/billing?canceled=true`
    })
    loading.value = false
  }
</script>
