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
      class="absolute top-0 right-0 bg-primary text-white text-xs font-bold px-3 py-1 rounded-bl-lg"
    >
      {{ t('plan_card_popular') }}
    </div>

    <!-- Current Plan Badge -->
    <div
      v-if="isCurrentPlan"
      class="absolute top-0 left-0 bg-blue-500 text-white text-xs font-bold px-3 py-1 rounded-br-lg"
    >
      {{ t('plan_card_current') }}
    </div>

    <template #header>
      <h3 :class="compact ? 'text-lg' : 'text-xl'" class="font-bold">
        {{ t(`plan.${plan.key}.name`) }}
      </h3>
      <div :class="compact ? 'mt-2' : 'mt-4'" class="flex items-baseline gap-1">
        <span :class="compact ? 'text-2xl' : 'text-4xl'" class="font-extrabold">
          {{ formatPrice(priceFor(plan, interval, currency), currency) }}
        </span>
        <span class="text-sm text-gray-500 dark:text-gray-400">
          {{ interval === 'annual' ? t('billing.per_year') : t('billing.per_month') }}
        </span>
      </div>
      <p
        :class="compact ? 'mt-1 text-xs' : 'mt-2 text-sm'"
        class="text-gray-500 dark:text-gray-400"
      >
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
          name="i-heroicons-check"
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
        :disabled="isCurrentPlan || (!subscriptionsEnabled && plan.key !== 'free')"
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
    currency?: SupportedCurrency
    interval?: BillingInterval
  }

  const props = withDefaults(defineProps<Props>(), {
    compact: false,
    showPopular: true,
    highlight: false,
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
    const features = props.plan.features.map((_, index) =>
      t.value(`plan.${props.plan.key}.feature_${index + 1}`)
    )
    return props.compact ? features.slice(0, 3) : features
  })

  const buttonLabel = computed(() => {
    if (isCurrentPlan.value) return t.value('plan_card_current_plan')
    return t.value('plan_card_upgrade')
  })
</script>
