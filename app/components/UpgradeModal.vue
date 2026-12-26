<template>
  <UModal
    v-model:open="isOpen"
    :title="modalTitle"
    :ui="{
      content: 'sm:max-w-xl z-[9999]',
      overlay: 'z-[9998]'
    }"
  >
    <template #body>
      <div class="space-y-6">
        <!-- Maintenance Message -->
        <div v-if="!subscriptionsEnabled">
          <UAlert
            icon="i-ph-info-bold"
            color="info"
            variant="soft"
            :title="tp('upgrade_modal.maintenance_title')"
            :description="tp('upgrade_modal.maintenance_body')"
          />
        </div>

        <!-- Momentum Header -->
        <div v-if="shownFeature || shownDescription" class="bg-muted rounded-xl p-4 sm:p-5">
          <div>
            <h3 class="text-sm font-semibold text-highlighted">
              {{ shownFeature }}
            </h3>
            <p class="text-xs sm:text-sm text-toned mt-1 font-medium leading-relaxed">
              {{ shownDescription }}
            </p>
          </div>

          <!-- Specific Value Labels -->
          <div v-if="shownBullets.length > 0" class="mt-4 sm:mt-6 hidden sm:flex flex-wrap gap-2">
            <div
              v-for="bullet in shownBullets"
              :key="bullet"
              class="inline-flex items-center gap-1.5 px-2 py-1 rounded-md bg-primary/10 text-xs font-semibold text-primary"
            >
              <UIcon name="i-ph-check-bold" class="w-3 h-3 shrink-0" />
              {{ bullet }}
            </div>
          </div>
        </div>

        <!-- Recommended Plan -->
        <div v-if="recommendedTier && subscriptionsEnabled">
          <div class="flex items-center gap-2 mb-4">
            <span class="text-xs font-medium text-muted">{{ tp('upgrade_modal.eyebrow') }}</span>
            <div class="h-px bg-elevated flex-1" />
          </div>

          <!-- Selectors -->
          <div class="flex flex-wrap items-center justify-between gap-4 mb-6">
            <div class="inline-flex items-center gap-2 bg-elevated p-1 rounded-lg">
              <button
                v-for="interval in ['monthly', 'annual'] as const"
                :key="interval"
                :aria-pressed="billingInterval === interval"
                class="px-3 py-1.5 rounded-md text-xs font-semibold capitalize transition-all"
                :class="
                  billingInterval === interval
                    ? 'bg-default shadow-sm text-primary'
                    : 'text-muted hover:text-highlighted'
                "
                @click="
                  () => {
                    billingInterval = interval
                  }
                "
              >
                {{ tp(`billing.${interval}`) }}
                <span v-if="interval === 'annual' && toggleSavings" class="ml-1 text-success">
                  -{{ toggleSavings }}%
                </span>
              </button>
            </div>

            <div class="inline-flex items-center gap-2 bg-elevated p-1 rounded-lg">
              <button
                v-for="curr in ['usd', 'eur'] as const"
                :key="curr"
                :aria-pressed="currency === curr"
                class="px-3 py-1.5 rounded-md text-xs font-semibold transition-all"
                :class="
                  currency === curr
                    ? 'bg-default shadow-sm text-primary'
                    : 'text-muted hover:text-highlighted'
                "
                @click="
                  () => {
                    void setCurrency(curr)
                  }
                "
              >
                {{ curr.toUpperCase() }}
              </button>
            </div>
          </div>

          <PricingPlanCard
            :plan="recommendedPlan!"
            :show-popular="false"
            :highlight="true"
            :loading="submitting"
            :currency="currency"
            :interval="billingInterval"
            @select="handlePlanSelect"
          />
          <p class="mt-3 text-center text-xs text-muted font-medium">
            {{ tp('upgrade_modal.reassurance') }}
          </p>
        </div>
      </div>
    </template>

    <template #footer>
      <div class="flex justify-between items-center w-full">
        <UButton
          variant="outline"
          color="neutral"
          @click="
            () => {
              void close()
            }
          "
        >
          {{ subscriptionsEnabled ? tp('upgrade_modal.maybe_later') : tp('upgrade_modal.close') }}
        </UButton>
        <div class="flex items-center gap-3">
          <UButton
            variant="link"
            color="primary"
            to="/pricing"
            @click="
              () => {
                trackPricingView('upgrade_modal')
                void close()
              }
            "
          >
            {{ tp('upgrade_modal.compare_plans') }}
            <UIcon name="i-ph-arrow-right-bold" class="w-4 h-4 ml-1" />
          </UButton>
          <UButton
            variant="link"
            color="neutral"
            :to="'/settings/billing'"
            @click="
              () => {
                void close()
              }
            "
          >
            {{ tp('upgrade_modal.billing_details') }}
          </UButton>
        </div>
      </div>
    </template>
  </UModal>
</template>

<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'
  import {
    PRICING_PLANS,
    getStripePriceId,
    type PricingTier,
    type PricingPlan,
    type BillingInterval
  } from '~/utils/pricing'
  import type { QuotaPaywallQuota } from '~/composables/useQuotaPaywallText'
  import type { QuotaPaywallOperation } from '~~/shared/quota-paywall'

  interface Props {
    title?: string
    featureTitle?: string
    featureDescription?: string
    recommendedTier?: PricingTier
    bullets?: string[]
    operation?: QuotaPaywallOperation
    quota?: QuotaPaywallQuota | null
  }

  const { t: tPricing } = useTranslate('pricing')
  const { t: tQuotas } = useTranslate('quotas')
  const { operationName } = useOperationName()
  const { quotaDescription, quotaBullets } = useQuotaPaywallText()
  function tp(key: string): string {
    return (tPricing.value as (key: string) => string)(key)
  }

  const props = withDefaults(defineProps<Props>(), {
    title: undefined,
    featureTitle: undefined,
    featureDescription: undefined,
    recommendedTier: undefined,
    bullets: undefined,
    operation: undefined,
    quota: undefined
  })

  const modalTitle = computed(() => {
    if (props.title) return props.title
    return props.operation && props.quota?.limit && props.quota.used >= props.quota.limit
      ? tQuotas.value('paywall_title_reached')
      : tp('upgrade_modal.default_title')
  })
  const shownFeature = computed(
    () => props.featureTitle || (props.operation ? operationName(props.operation) : '')
  )
  const shownDescription = computed(
    () =>
      props.featureDescription ||
      (props.operation ? quotaDescription(shownFeature.value, props.quota) : '')
  )
  const shownBullets = computed(
    () => props.bullets || (props.operation ? quotaBullets(props.operation) : [])
  )

  const isOpen = defineModel<boolean>('open', { default: false })
  const userStore = useUserStore()
  const { currency, setCurrency } = useCurrency()
  const { annualSavings } = useLivePricing()
  // The saving of the one plan this window offers
  const toggleSavings = computed(() =>
    recommendedPlan.value ? annualSavings(recommendedPlan.value, currency.value) : null
  )
  const { createCheckoutSession, openCustomerPortal } = useStripe()
  const config = useRuntimeConfig()
  const {
    trackCheckoutStart,
    trackBillingPortalView,
    trackModalComplete,
    trackModalDismiss,
    trackPricingView
  } = useAnalytics()
  const subscriptionsEnabled = computed(() => config.public.subscriptionsEnabled)

  const billingInterval = ref<BillingInterval>('monthly')
  const submitting = ref(false)
  const isOldStripeAccount = ref(false)

  watch(isOpen, async (open) => {
    if (!open || !userStore.user?.stripeCustomerId || userStore.user?.subscriptionTier === 'FREE') {
      isOldStripeAccount.value = false
      return
    }
    try {
      const info = await ($fetch as any)('/api/stripe/subscription')
      isOldStripeAccount.value = Boolean(info?.oldStripeAccount)
    } catch {
      isOldStripeAccount.value = false
    }
  })

  const recommendedPlan = computed(() => {
    if (!props.recommendedTier) return null
    return PRICING_PLANS.find((p) => p.key === props.recommendedTier)
  })

  async function handlePlanSelect(plan: PricingPlan) {
    if (submitting.value) return
    submitting.value = true
    try {
      // If user already has a managed Stripe subscription, open portal to manage/change.
      // Kept plans from the earlier Stripe account start a new checkout instead.
      if (
        !isOldStripeAccount.value &&
        userStore.user?.stripeCustomerId &&
        userStore.user?.subscriptionTier !== 'FREE'
      ) {
        trackBillingPortalView()
        await openCustomerPortal(window.location.href)
        return
      }

      const priceId = getStripePriceId(plan, billingInterval.value, currency.value)
      if (!priceId) {
        console.error('No Stripe price ID found for plan:', plan.key, billingInterval.value)
        return
      }

      // Track begin checkout
      const priceValue = billingInterval.value === 'monthly' ? plan.monthlyPrice : plan.annualPrice
      trackCheckoutStart(priceId, plan.name, billingInterval.value, priceValue || 0, currency.value)
      trackModalComplete('upgrade_modal', 'checkout')

      await createCheckoutSession(priceId, {
        successUrl: `${window.location.origin}/settings/billing?success=true`,
        cancelUrl: window.location.href
      })
    } finally {
      submitting.value = false
    }
  }

  function close() {
    trackModalDismiss('upgrade_modal')
    isOpen.value = false
  }
</script>
