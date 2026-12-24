<template>
  <div>
    <LandingPricing />
  </div>
</template>

<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'

  const { t } = useTranslate('pricing')

  definePageMeta({
    layout: 'home',
    colorMode: 'dark',
    auth: false
  })

  const route = useRoute()
  const { trackPricingView } = useAnalytics()

  onMounted(() => {
    const entryPoint =
      typeof route.query.from === 'string'
        ? route.query.from
        : document.referrer
          ? 'referral'
          : 'direct'
    trackPricingView(entryPoint)
  })

  useHead({
    title: () => t.value('page_meta_title'),
    meta: [
      {
        name: 'description',
        content: () => t.value('page_meta_description')
      }
    ]
  })
</script>
