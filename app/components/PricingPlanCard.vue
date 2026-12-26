<template>
  <UCard
    class="flex flex-col relative overflow-hidden"
    :class="{
      'ring-2 ring-primary border-primary': highlight || plan.popular,
      'opacity-90 hover:opacity-100 transition-opacity': !highlight && !plan.popular
    }"
    :ui="{ body: compact ? 'p-4' : undefined }"
  >
    <!-- Popular Badge -->
    <div
      v-if="showPopular && plan.popular"
      class="absolute top-0 right-0 bg-primary text-inverted text-xs font-semibold px-3 py-1 rounded-bl-lg"
    >
      {{ t('plan_card_popular') }}
    </div>

    <!-- Current Plan Badge -->
    <div
      v-if="isCurrentPlan"
      class="absolute top-0 left-0 bg-inverted text-inverted text-xs font-semibold px-3 py-1 rounded-br-lg"
    >
      {{ t('plan_card_current') }}
    </div>

    <template #header>
      <h3 :class="compact ? 'text-lg' : 'text-xl'" class="font-semibold">
        {{ t(`plan.${plan.key}.name`) }}
      </h3>
      <div :class="compact ? 'mt-2' : 'mt-4'" class="flex items-baseline gap-1">
        <span :class="compact ? 'text-2xl' : 'text-4xl'" class="font-semibold tabular-nums">
          {{ formatPrice(priceFor(plan, interval, currency), currency) }}
        </span>
        <span class="text-sm text-muted">
          {{ interval === 'annual' ? t('billing.per_year') : t('billing.per_month') }}
        </span>
      </div>
      <p :class="compact ? 'mt-1 text-xs' : 'mt-2 text-sm'" class="text-muted">
        {{ t(`plan.${plan.key}.description`) }}
      </p>
    </template>

    <ul
      :class="[compact ? 'space-y-2 hidden sm:block' : 'space-y-3', 'mb-4 flex-grow']"
      class="mb-4 flex-grow"
    >
      <li
        v-for="(feature, fIndex) in displayFeatures"
        :key="fIndex"
        class="flex items-start gap-2"
        :class="compact ? 'text-xs' : 'text-sm'"
      >
        <UIcon
          name="i-ph-check-bold"
          :class="compact ? 'w-4 h-4' : 'w-5 h-5'"
          class="text-primary flex-shrink-0"
        />
        <span>{{ feature }}</span>
      </li>
    </ul>

    <template #footer>
      <UButton
        :color="plan.popular || highlight ? 'primary' : 'neutral'"
        :variant="plan.popular || highlight ? 'solid' : 'outline'"
        block
        :loading="loading"
        :disabled="loading || isCurrentPlan || (!subscriptionsEnabled && plan.key !== 'free')"
        @click="
          () => {
            void $emit('select', plan)
          }
        "
      >
        {{ subscriptionsEnabled || plan.key === 'free' ? buttonLabel : t('plan_card_unavailable') }}
      </UButton>
    </template>
  </UCard>
</template>

<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'
  import {
    formatPrice,
    type PricingPlan,
    type SupportedCurrency,
    type BillingInterval
  } from '~/utils/pricing'

  const { t } = useTranslate('pricing')

  // Prices come from Stripe so the card cannot disagree with the invoice.
  const { priceFor } = useLivePricing()

  interface Props {
    plan: PricingPlan
    compact?: boolean
    showPopular?: boolean
    highlight?: boolean
    loading?: boolean
    currency?: SupportedCurrency
    interval?: BillingInterval
  }

  const props = withDefaults(defineProps<Props>(), {
    compact: false,
    showPopular: true,
    highlight: false,
    loading: false,
    currency: undefined,
    interval: 'monthly'
  })

  defineEmits<{
    select: [plan: PricingPlan]
  }>()

  const userStore = useUserStore()
  const { currency: detectedCurrency } = useCurrency()
  const currency = computed(() => props.currency || detectedCurrency.value)
  const config = useRuntimeConfig()
  const subscriptionsEnabled = computed(() => config.public.subscriptionsEnabled)

  const isCurrentPlan = computed(() => {
    const currentTier = userStore.user?.subscriptionTier?.toLowerCase()
    return currentTier === props.plan.key
  })

  const displayFeatures = computed(() => {
    const features = Array.from({ length: props.plan.featureCount }, (_, index) =>
      t.value(`plan.${props.plan.key}.feature_${index + 1}`)
    )
    return props.compact ? features.slice(0, 3) : features
  })

  const buttonLabel = computed(() => {
    if (isCurrentPlan.value) return t.value('plan_card_current_plan')
    return t.value('plan_card_upgrade')
  })
</script>
