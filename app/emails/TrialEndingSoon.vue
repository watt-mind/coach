<script setup lang="ts">
  withDefaults(
    defineProps<{
      lang?: string
      copy?: Record<string, string>
      name?: string
      siteUrl?: string
      logoUrl?: string
      unsubscribeUrl?: string
      utmQuery?: string
      trialEndsAt: string
      usageHighlights?: Array<{ operation: string; count: number }>
      supporterHighlights?: Array<{ label: string; value: string }>
      pricingUrl?: string
    }>(),
    { siteUrl: 'https://coachwatts.com' }
  )
</script>

<template>
  <EmailLayout v-bind="$props" :preview="copy?.preview">
    <EmailTitle>{{ copy?.heading }}</EmailTitle>
    <EmailText>{{ copy?.greeting }}</EmailText>
    <EmailText>{{ copy?.intro }}</EmailText>
    <EmailPanel v-if="supporterHighlights?.length" :label="copy?.benefits">
      <EmailFacts :rows="supporterHighlights" />
    </EmailPanel>
    <EmailPanel v-if="usageHighlights?.length" :label="copy?.usage">
      <EmailFacts
        :rows="usageHighlights.map(({ operation, count }) => ({ label: operation, value: count }))"
      />
    </EmailPanel>
    <EmailButton
      :href="pricingUrl || siteUrl + '/settings/billing'"
      :utm-query="utmQuery"
      content="cta_view_plans"
    >
      {{ copy?.action }}
    </EmailButton>
  </EmailLayout>
</template>
