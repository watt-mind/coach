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

  const discordUrl = 'https://discord.gg/dPYkzg49T9'
</script>

<template>
  <EmailLayout v-bind="$props" :preview="copy?.preview" kind="account">
    <EmailTitle>{{ copy?.heading }}</EmailTitle>
    <EmailText>{{ copy?.greeting }}</EmailText>
    <EmailText>{{ copy?.intro }}</EmailText>
    <EmailButton
      :href="siteUrl + '/settings/apps'"
      :utm-query="utmQuery"
      content="cta_connect_first_source"
    >
      {{ copy?.action }}
    </EmailButton>
    <EmailPanel :label="copy?.why">
      <EmailList :items="[copy?.analysisText, copy?.guidanceText, copy?.predictionText]" />
    </EmailPanel>
    <EmailText muted>{{ copy?.join }}</EmailText>
    <EmailButton link :href="discordUrl">{{ copy?.discord }}</EmailButton>
  </EmailLayout>
</template>
