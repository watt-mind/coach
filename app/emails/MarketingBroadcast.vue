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
      headline?: string
      bodyContent?: string
      ctaLabel?: string
      ctaUrl?: string
    }>(),
    { siteUrl: 'https://coachwatts.com' }
  )
</script>

<template>
  <EmailLayout v-bind="$props" :preview="headline || 'News from Coach Watts'">
    <EmailTitle>{{ headline || 'News from Coach Watts' }}</EmailTitle>
    <EmailText>{{ copy?.greeting }}</EmailText>
    <EmailText style="white-space: pre-line">{{ bodyContent }}</EmailText>
    <EmailButton
      v-if="ctaLabel && ctaUrl"
      :href="ctaUrl"
      :utm-query="utmQuery"
      content="cta_broadcast"
    >
      {{ ctaLabel }}
    </EmailButton>
  </EmailLayout>
</template>
