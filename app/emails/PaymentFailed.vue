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
      tier?: string
      amount?: string
    }>(),
    { siteUrl: 'https://coachwatts.com' }
  )
</script>

<template>
  <EmailLayout v-bind="$props" :preview="copy?.preview" kind="account">
    <EmailTitle>{{ copy?.heading }}</EmailTitle>
    <EmailText>{{ copy?.greeting }}</EmailText>
    <EmailText>{{ copy?.intro }}</EmailText>
    <EmailButton
      :href="siteUrl + '/settings/billing'"
      :utm-query="utmQuery"
      content="cta_update_payment"
    >
      {{ copy?.action }}
    </EmailButton>
  </EmailLayout>
</template>
