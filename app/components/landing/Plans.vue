<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'
  import { formatPrice, PRICING_PLANS } from '~/utils/pricing'

  const { t } = useTranslate('landing')
  const { t: tp } = useTranslate('pricing')
  const { currency } = useCurrency()
  const { priceFor } = useLivePricing()

  const plans = computed(() =>
    PRICING_PLANS.map((plan) => ({
      key: plan.key,
      name: plan.name,
      paid: plan.key !== 'free',
      month: formatPrice(priceFor(plan, 'monthly', currency.value), currency.value),
      year: formatPrice(priceFor(plan, 'annual', currency.value), currency.value)
    }))
  )
</script>

<template>
  <section id="pricing" class="public-section scroll-mt-16">
    <div class="public-wrap">
      <h2 class="landing-heading">{{ tp('headline') }}</h2>
      <p class="public-lead mt-4.5 max-w-[62ch]">{{ tp('description') }}</p>

      <div class="plans">
        <div v-for="plan in plans" :key="plan.key" class="plan">
          <h3 class="text-xl font-semibold text-highlighted">{{ plan.name }}</h3>
          <p class="price">
            {{ plan.month }}<small v-if="plan.paid">{{ tp('billing.a_month') }}</small>
          </p>
          <p class="mt-2 min-h-6.5 text-[15.5px] text-muted max-lg:empty:hidden">
            {{ plan.paid ? tp('billing.or_a_year', { price: plan.year }) : '' }}
          </p>
          <p class="mt-4.5 mb-2 text-lg font-semibold text-highlighted">
            {{ tp(`plan.${plan.key}.description`) }}
          </p>
          <ul>
            <li v-for="n in 4" :key="n">{{ tp(`plan.${plan.key}.feature_${n}`) }}</li>
          </ul>
        </div>
      </div>

      <div class="mt-9 flex flex-wrap items-center gap-x-7 gap-y-3.5 text-muted">
        <UButton
          to="/join"
          class="min-h-14 justify-center rounded-xl px-7.5 text-lg font-semibold max-lg:w-full"
          >{{ t('start_free') }}</UButton
        >
        <p>{{ t('trial_terms') }} {{ t('plans_guarantee') }}</p>
      </div>
    </div>
  </section>
</template>

<style scoped>
  .plans {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    margin-top: clamp(36px, 5vw, 64px);
    border-top: 2px solid var(--ui-text-highlighted);
  }
  .plan {
    padding: 24px 32px 8px;
  }
  .plan:first-child {
    padding-left: 0;
  }
  .plan + .plan {
    border-left: 1px solid var(--ui-border-accented);
  }
  .price {
    margin-top: 16px;
    font-size: clamp(44px, 4.8vw, 70px);
    font-weight: 700;
    font-variant-numeric: tabular-nums;
    line-height: 1;
    letter-spacing: -0.05em;
    color: var(--ui-text-highlighted);
  }
  .price small {
    margin-left: 8px;
    font-size: 16px;
    font-weight: 500;
    letter-spacing: 0;
    color: var(--ui-text-muted);
  }
  li {
    padding: 9px 0;
    font-size: 16px;
    border-top: 1px solid var(--ui-border);
  }
  li:first-child {
    font-weight: 600;
    border: 0;
  }
  @media (max-width: 899px) {
    .plans {
      grid-template-columns: minmax(0, 1fr);
    }
    .plan,
    .plan:first-child {
      padding: 24px 0;
    }
    .plan + .plan {
      border-top: 2px solid var(--ui-text-highlighted);
      border-left: 0;
    }
  }
</style>
