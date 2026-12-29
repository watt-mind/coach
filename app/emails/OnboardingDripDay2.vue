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
    }>(),
    { siteUrl: 'https://coachwatts.com' }
  )
</script>

<template>
  <EmailLayout v-bind="$props" :preview="copy?.preview">
    <EmailTitle>{{ copy?.heading }}</EmailTitle>
    <EmailText>{{ copy?.greeting }}</EmailText>
    <EmailText>{{ copy?.intro }}</EmailText>
    <EmailButton
      :href="siteUrl + '/settings/apps'"
      :utm-query="utmQuery"
      content="cta_connect_integrations"
    >
      {{ copy?.action }}
    </EmailButton>
  </EmailLayout>
</template>
