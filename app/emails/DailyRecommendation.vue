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
      date: string
      recommendation: string
      reasoning: string
      showShortWorkout?: boolean
    }>(),
    { siteUrl: 'https://coachwatts.com' }
  )
</script>

<template>
  <EmailLayout v-bind="$props" :preview="`${recommendation}. ${reasoning}`">
    <EmailText muted>{{ date }}</EmailText>
    <EmailTitle>{{ recommendation }}</EmailTitle>
    <EmailText>{{ copy?.greeting }}</EmailText>
    <EmailPanel :label="copy?.why">
      <EmailText style="white-space: pre-line">{{ reasoning }}</EmailText>
    </EmailPanel>
    <EmailPanel v-if="showShortWorkout" :label="copy?.short">
      <EmailText>{{ copy?.tip }}</EmailText>
    </EmailPanel>
    <EmailText muted>{{ copy?.intro }}</EmailText>
    <EmailButton
      :href="siteUrl + '/dashboard'"
      :utm-query="utmQuery"
      content="cta_view_today_options"
    >
      {{ copy?.cta }}
    </EmailButton>
  </EmailLayout>
</template>
