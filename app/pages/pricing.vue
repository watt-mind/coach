<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'
  import { PLAN_LIMITS } from '~/utils/plan-limits'
  import { PRICING_PLANS } from '~/utils/pricing'

  const { t } = useTranslate('pricing')

  definePageMeta({
    layout: 'public',
    auth: false
  })

  const route = useRoute()
  const { trackPricingView } = useAnalytics()
  const subscriptionsEnabled = useRuntimeConfig().public.subscriptionsEnabled

  const { status } = useAuth()
  const userStore = useUserStore()

  onMounted(() => {
    // The buttons depend on the plan that somebody signed in already has.
    if (status.value === 'authenticated') void userStore.fetchUser()

    const entryPoint =
      typeof route.query.from === 'string'
        ? route.query.from
        : document.referrer
          ? 'referral'
          : 'direct'
    trackPricingView(entryPoint)
  })

  useSeoMeta({
    title: () => t.value('page_meta_title'),
    ogTitle: () => t.value('page_meta_title'),
    description: () => t.value('page_meta_description'),
    ogDescription: () => t.value('page_meta_description')
  })
</script>

<template>
  <div>
    <section class="brand-surface bg-default">
      <div class="public-wrap py-10 lg:py-16">
        <h1 class="public-title">{{ t('headline') }}</h1>
        <p class="public-lead mt-4 max-w-[62ch]">{{ t('description') }}</p>
      </div>
    </section>

    <section class="public-wrap py-10 lg:py-14">
      <h2 class="sr-only">{{ t('page_meta_title') }}</h2>
      <SettingsBillingPlans conversion-goal="supporter" />
      <p v-if="subscriptionsEnabled" class="mt-8 text-center text-muted">
        {{ t('cancel_anytime') }} {{ t('guarantee') }}
      </p>
    </section>

    <section class="bg-default">
      <div class="public-wrap public-section">
        <h2 class="public-heading">{{ t('limits.title') }}</h2>
        <table class="mt-8 w-full text-left text-sm sm:text-base">
          <thead>
            <tr class="border-b-2 border-inverted">
              <td />
              <th
                v-for="plan in PRICING_PLANS"
                :key="plan.key"
                scope="col"
                class="py-3 ps-3 text-right font-semibold text-highlighted max-sm:text-sm sm:w-[18%]"
              >
                {{ t(`plan.${plan.key}.name`) }}
              </th>
            </tr>
          </thead>
          <tbody class="tabular-nums">
            <tr
              v-for="(limits, operation) in PLAN_LIMITS"
              :key="operation"
              class="border-b border-default"
            >
              <th scope="row" class="py-3.5 font-normal text-default">
                {{ t(`limits.${operation}`) }}
              </th>
              <td
                v-for="plan in PRICING_PLANS"
                :key="plan.key"
                class="ps-3 text-right font-semibold text-highlighted"
              >
                {{ limits[plan.key] }}
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </section>
  </div>
</template>
