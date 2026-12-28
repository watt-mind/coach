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
      tier: string
    }>(),
    { siteUrl: 'https://coachwatts.com' }
  )
</script>

<template>
  <EmailLayout v-bind="$props" :preview="copy?.preview" kind="account">
    <EmailTitle>{{ copy?.heading }}</EmailTitle>
    <EmailText>{{ copy?.greeting }}</EmailText>
    <EmailText>{{ copy?.intro }}</EmailText>
    <EmailPanel :label="copy?.changes">
      <EmailList
        :items="[copy?.sync, copy?.automatic, tier === 'PRO' ? copy?.model : '', copy?.limits]"
      />
    </EmailPanel>
    <EmailButton
      :href="siteUrl + '/dashboard'"
      :utm-query="utmQuery"
      content="cta_use_pro_features"
    >
      {{ copy?.action }}
    </EmailButton>
  </EmailLayout>
</template>
