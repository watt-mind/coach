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
      workoutId?: string
      workoutUrl?: string
      recommendationUrl?: string
      metric?: string
      oldText?: string
      newText?: string
      peakDurationMinutes?: number
      percentIncrease?: number
    }>(),
    { siteUrl: 'https://coachwatts.com' }
  )
</script>

<template>
  <EmailLayout v-bind="$props" :preview="copy?.preview">
    <EmailTitle>{{ copy?.heading }}</EmailTitle>
    <EmailText>{{ copy?.greeting }}</EmailText>
    <EmailText>{{ copy?.intro }}</EmailText>
    <EmailPanel :label="metric">
      <EmailStats
        :stats="[
          ...(oldText ? [{ label: copy?.before ?? '', value: oldText, unit: '' }] : []),
          {
            label: copy?.now ?? '',
            value: newText ?? '',
            unit: percentIncrease && percentIncrease > 0 ? `(+${percentIncrease}%)` : ''
          }
        ]"
      />
      <EmailText muted>{{ peakDurationMinutes ? copy?.peakEffort : copy?.peak }}</EmailText>
    </EmailPanel>
    <EmailText>{{ copy?.why }}</EmailText>
    <EmailButton
      :href="recommendationUrl || workoutUrl || `${siteUrl}/dashboard`"
      :utm-query="utmQuery"
      content="cta_update_threshold"
    >
      {{ copy?.action }}
    </EmailButton>
  </EmailLayout>
</template>
