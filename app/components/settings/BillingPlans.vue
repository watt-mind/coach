<template>
  <div class="space-y-8">
    <div class="flex flex-wrap justify-center items-center gap-4">
      <div class="inline-flex items-center gap-1 bg-elevated rounded-2xl border border-default p-1">
        <button
          :class="[
            'rounded-xl px-5 py-2 text-[10px] font-black uppercase tracking-widest transition-all',
            billingInterval === 'monthly'
              ? 'bg-primary-500 text-black shadow-lg shadow-primary-500/20'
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
          :class="[
            'rounded-xl px-5 py-2 text-[10px] font-black uppercase tracking-widest transition-all flex items-center gap-2',
            billingInterval === 'annual'
              ? 'bg-primary-500 text-black shadow-lg shadow-primary-500/20'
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
            class="text-[9px] bg-primary-500/20 text-primary-700 dark:text-primary-400 px-2 py-0.5 rounded-full border border-primary-500/20"
          >
            {{ t('billing.save_pct', { pct: toggleSavings }) }}
          </span>
        </button>
      </div>

      <div class="inline-flex items-center gap-1 bg-elevated rounded-2xl border border-default p-1">
        <button
          :class="[
            'rounded-xl px-3.5 py-2 text-[10px] font-black uppercase tracking-widest transition-all',
            currency === 'usd'
              ? 'bg-default text-highlighted shadow-sm'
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
          :class="[
            'rounded-xl px-3.5 py-2 text-[10px] font-black uppercase tracking-widest transition-all',
            currency === 'eur'
              ? 'bg-default text-highlighted shadow-sm'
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
        'grid grid-cols-1 lg:grid-cols-3 items-stretch max-w-7xl mx-auto gap-5 xl:gap-6',
        props.conversionGoal === 'pro' ? 'lg:[grid-template-columns:1fr_1.08fr_1fr]' : ''
      ]"
    >
      <div
        v-for="plan in displayedPlans"
        :key="plan.key"
        :class="[
          'flex flex-col relative overflow-hidden rounded-[2rem] p-6 sm:p-7 floating-card-base grain-overlay transition-all duration-500 group border-white/10',
          getCardClass(plan),
          getPlanOrderClass(plan),
          isPrimaryPlan(plan) ? 'shadow-2xl shadow-primary-500/10' : ''
        ]"
      >
        <div
          v-if="isPrimaryPlan(plan)"
          class="absolute inset-0 pointer-events-none ring-2 ring-primary-500/50 animate-pulse-border rounded-[2rem]"
        />

        <div
          v-if="getPlanBadge(plan)"
          class="absolute top-5 right-5 text-primary-500 text-[9px] font-black px-3 py-1 rounded-full border border-primary-500/20 bg-primary-500/5 uppercase tracking-widest"
        >
          {{ getPlanBadge(plan) }}
        </div>

        <div class="mb-6">
          <h3
            class="mb-4 text-[10px] font-black uppercase tracking-[0.3em] text-gray-500 group-hover:text-primary-500 transition-colors"
          >
            {{ t(`plan.${plan.key}.name`) }}
          </h3>

          <div class="flex items-baseline gap-2 font-athletic italic mb-1.5">
            <span class="font-black text-white leading-none text-5xl xl:text-[3.75rem]">
              {{ formatPrice(priceFor(plan, billingInterval, currency), currency) }}
            </span>
            <span
              class="text-[10px] font-black text-gray-600 uppercase tracking-widest leading-none mb-1"
            >
              {{
                plan.key === 'free'
                  ? ''
                  : billingInterval === 'annual'
                    ? t('billing.per_year')
                    : t('billing.per_month')
              }}
            </span>
          </div>

          <div class="min-h-[2rem]">
            <template v-if="billingInterval === 'annual' && plan.annualPrice">
              <div class="text-[10px] font-black text-primary-500 uppercase tracking-widest mb-1">
                {{ formatPrice(monthlyEquivalent(plan, currency), currency) }} /
                {{ t('billing.per_month') }}
              </div>
              <div class="flex items-center gap-3">
                <span class="text-[10px] font-bold text-gray-600 line-through tracking-wider">
                  {{
                    t('billing.price_per_mo', {
                      price: formatPrice(priceFor(plan, 'monthly', currency), currency)
                    })
                  }}
                </span>
                <span
                  v-if="annualSavings(plan, currency)"
                  class="text-[9px] font-black text-emerald-500 uppercase tracking-widest px-2 py-0.5 rounded-full bg-emerald-500/5 border border-emerald-500/20"
                >
                  {{ t('billing.save_pct', { pct: annualSavings(plan, currency) }) }}
                </span>
              </div>
            </template>
            <template v-else-if="plan.key !== 'free'">
              <div class="text-[10px] font-black text-gray-600 uppercase tracking-widest">
                {{ t('billing.billed_monthly') }}
              </div>
            </template>
          </div>
        </div>

        <p class="mb-6 min-h-[3.25rem] text-base text-gray-400 font-medium leading-relaxed">
          {{ t(`plan.${plan.key}.description`) }}
        </p>

        <ul class="flex-grow space-y-3 mb-6">
          <li
            v-for="(feature, fIndex) in getVisibleFeatures(plan)"
            :key="fIndex"
            class="flex items-start gap-3 text-[13px] leading-5 font-medium text-gray-300"
          >
            <UIcon
              name="i-heroicons-check-circle-solid"
              class="w-[1.125rem] h-[1.125rem] flex-shrink-0 mt-0.5 text-primary-500"
            />
            <span class="leading-tight">{{ t(`plan.${plan.key}.feature_${fIndex + 1}`) }}</span>
          </li>
        </ul>

        <div class="mt-auto space-y-3 pt-5 border-t border-white/5">
          <UButton
            block
            size="lg"
            class="h-[3.25rem] rounded-2xl text-[12px] font-black uppercase tracking-[0.2em] transition-all"
            :color="isPrimaryPlan(plan) ? 'primary' : 'neutral'"
            :variant="isPrimaryPlan(plan) ? 'solid' : 'outline'"
            :disabled="isCurrentPlan(plan) || loading"
            @click.stop="handlePlanSelect(plan)"
          >
            {{ getButtonLabel(plan) }}
          </UButton>
        </div>
      </div>
    </div>

    <UModal v-model:open="showConfirmModal">
      <template #content>
        <div
          class="floating-card-base grain-overlay rounded-[2.5rem] p-10 overflow-hidden relative"
        >
          <div class="absolute top-0 right-0 p-8 opacity-5">
            <UIcon name="i-heroicons-exclamation-triangle-solid" class="w-24 h-24" />
          </div>

          <div class="relative z-10">
            <h3 class="text-3xl font-black text-white font-athletic italic uppercase mb-6">
              {{ pendingModalTitle }}
            </h3>
            <p class="text-lg text-gray-400 font-medium leading-relaxed mb-8">
              {{ pendingModalWarning }}
            </p>

            <div class="flex flex-col sm:flex-row gap-4">
              <UButton
                color="neutral"
                variant="outline"
                size="xl"
                class="flex-1 h-14 rounded-xl text-[11px] font-black uppercase tracking-widest"
                @click="
                  () => {
                    showConfirmModal = false
                  }
                "
              >
                {{ pendingChangeKind === 'downgrade' ? t('modal.keep_plan') : t('modal.cancel') }}
              </UButton>
              <UButton
                color="primary"
                variant="solid"
                size="xl"
                class="flex-1 h-14 rounded-xl text-[11px] font-black uppercase tracking-widest"
                :loading="loading"
                @click="
                  () => {
                    planToChangeTo && executePlanChange(planToChangeTo)
                  }
                "
              >
                {{ pendingModalConfirm }}
              </UButton>
            </div>
          </div>
        </div>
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
    type BillingInterval,
    type PricingPlan,
    type PricingTier
  } from '~/utils/pricing'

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
  }>()

  const { status } = useAuth()
  const userStore = useUserStore()
  const { createCheckoutSession, openCustomerPortal, changePlan } = useStripe()
  const { currency, setCurrency } = useCurrency()
  const { priceFor, monthlyEquivalent, annualSavings, bestAnnualSavings } = useLivePricing()
  const { data: currentSubscription } = useAsyncData<{
    priceId: string | null
    interval: 'monthly' | 'annual' | null
    oldStripeAccount?: boolean
  }>('current-stripe-subscription', () => ($fetch as any)('/api/stripe/subscription'), {
    lazy: true
  })

  // Best real saving across paid plans — the toggle used to promise a flat 33%
  // while the cards below it showed the actual (different) figures.
  const toggleSavings = computed(() => bestAnnualSavings(PRICING_PLANS, currency.value))

  /** Matches server proration: upgrade → always_invoice; interval/downgrade → next invoice. */
  type PlanChangeKind = 'upgrade' | 'interval' | 'downgrade'

  const PLAN_TIERS = ['FREE', 'SUPPORTER', 'PRO'] as const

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

  const pendingModalWarning = computed(() => {
    if (pendingChangeKind.value === 'upgrade') {
      return (t.value as (key: string, params?: Record<string, string>) => string)(
        'modal.upgrade_warning',
        { price: pendingPriceLabel.value }
      )
    }
    if (pendingChangeKind.value === 'interval') {
      return (t.value as (key: string, params?: Record<string, string>) => string)(
        'modal.interval_warning',
        { interval: pendingIntervalLabel.value, price: pendingPriceLabel.value }
      )
    }
    return translate('modal.warning')
  })

  const pendingModalConfirm = computed(() => {
    if (pendingChangeKind.value === 'upgrade') return translate('modal.upgrade_confirm')
    if (pendingChangeKind.value === 'interval') return translate('modal.interval_confirm')
    return translate('modal.confirm_change')
  })

  function planChangeKind(plan: PricingPlan): PlanChangeKind {
    const currentTier = (userStore.user?.subscriptionTier || 'FREE').toUpperCase()
    const currentLevel = PLAN_TIERS.indexOf(currentTier as (typeof PLAN_TIERS)[number])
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

  function isCurrentTier(plan: PricingPlan): boolean {
    if (!userStore.user || status.value !== 'authenticated') return false
    return userStore.user.subscriptionTier?.toLowerCase() === plan.key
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
      return 'border-primary-500/50 lg:scale-[1.02] z-10'
    }
    return 'border-white/5 opacity-85 hover:opacity-100'
  }

  function getPlanOrderClass(plan: PricingPlan): string {
    if (props.conversionGoal !== 'pro') return ''
    if (plan.key === 'supporter') return 'lg:order-1'
    if (plan.key === 'pro') return 'lg:order-2'
    return 'lg:order-3'
  }

  function getButtonLabel(plan: PricingPlan): string {
    if (isCurrentPlan(plan)) return translate('btn.current_plan')
    if (status.value !== 'authenticated') {
      if (plan.key === 'free') return translate('btn.start_free')
      if (plan.key === 'supporter') return translate('btn.get_supporter')
      return translate('btn.get_pro')
    }

    const currentTier = (userStore.user?.subscriptionTier || 'FREE').toUpperCase()
    const tiers = ['FREE', 'SUPPORTER', 'PRO']
    const currentLevel = tiers.indexOf(currentTier)
    const planLevel = tiers.indexOf(plan.key.toUpperCase())

    if (planLevel > currentLevel) {
      return plan.key === 'pro' ? translate('btn.upgrade_pro') : translate('btn.choose_supporter')
    }
    if (planLevel < currentLevel) {
      return plan.key === 'free'
        ? translate('btn.downgrade_free')
        : translate('btn.switch_supporter')
    }
    // Same tier, different interval — a switch, not a no-op.
    return billingInterval.value === 'annual'
      ? translate('billing.annual')
      : translate('billing.monthly')
  }

  /** Every feature: truncating hid the differentiator that justifies Pro. */
  function getVisibleFeatures(plan: PricingPlan): string[] {
    return plan.features
  }

  async function executePlanChange(plan: PricingPlan) {
    loading.value = true
    selectedPlan.value = plan.key

    const priceId = getStripePriceId(plan, billingInterval.value, currency.value)
    if (priceId) {
      // API contract is upgrade | downgrade. Same-tier interval switches share the
      // create_prorations path with downgrades (next invoice, not charged now).
      const kind = planChangeKind(plan)
      const direction = kind === 'upgrade' ? 'upgrade' : 'downgrade'

      const success = await changePlan(priceId, direction)
      if (success) {
        showConfirmModal.value = false
        emit('close')
        navigateTo('/settings/billing?success=true')
        return
      }
    }
    loading.value = false
    selectedPlan.value = null
    showConfirmModal.value = false
  }

  async function handlePlanSelect(plan: PricingPlan) {
    // A plan from the old Stripe account can't be changed there: another one is a new purchase.
    const isNewPurchase = currentSubscription.value?.oldStripeAccount && plan.key !== 'free'
    if (
      !isNewPurchase &&
      userStore.user?.stripeCustomerId &&
      userStore.user?.subscriptionTier !== 'FREE'
    ) {
      const kind = planChangeKind(plan)

      // Paid upgrades, interval switches, and paid downgrades all confirm first.
      // Only true tier upgrades invoice immediately (always_invoice on the server).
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

<style scoped>
  @keyframes pulseBorder {
    0%,
    100% {
      opacity: 0.3;
      transform: scale(1);
    }
    50% {
      opacity: 0.6;
      transform: scale(1.01);
    }
  }

  .animate-pulse-border {
    animation: pulseBorder 3s ease-in-out infinite;
  }
</style>
