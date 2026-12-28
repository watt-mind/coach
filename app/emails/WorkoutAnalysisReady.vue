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
      workoutTitle: string
      stats?: Array<{ label: string; value: string; unit: string }>
      workoutDate?: string
      workoutType?: string
      overallScore?: number
      analysisSummary?: string
      recommendationHighlights?: string[]
      adherenceSummary?: string
      adherenceScore?: number
    }>(),
    { siteUrl: 'https://coachwatts.com' }
  )
</script>

<template>
  <EmailLayout v-bind="$props" :preview="copy?.preview">
    <EmailTitle>{{ copy?.heading }}</EmailTitle>
    <EmailText>{{ copy?.greeting }}</EmailText>
    <EmailText>{{ copy?.intro }}</EmailText>
    <EmailText v-if="workoutDate || workoutType" muted>
      {{ [workoutDate, workoutType].filter(Boolean).join(' · ') }}
    </EmailText>
    <EmailStats :stats="stats" />
    <EmailPanel v-if="overallScore || analysisSummary" :label="copy?.insight">
      <EmailText v-if="analysisSummary">{{ analysisSummary }}</EmailText>
      <EmailFacts
        v-if="overallScore"
        :rows="[{ label: copy?.overall ?? '', value: `${overallScore}/10` }]"
      />
    </EmailPanel>
    <EmailPanel v-if="recommendationHighlights?.length" :label="copy?.observations">
      <EmailList :items="recommendationHighlights.slice(0, 3)" />
    </EmailPanel>
    <EmailPanel
      v-if="adherenceSummary || adherenceScore != null"
      :label="
        adherenceScore != null ? `${copy?.adherence}: ${adherenceScore}/100` : copy?.adherence
      "
    >
      <EmailText v-if="adherenceSummary">{{ adherenceSummary }}</EmailText>
    </EmailPanel>
    <EmailButton
      :href="
        workoutUrl || (workoutId ? `${siteUrl}/workouts/${workoutId}` : `${siteUrl}/dashboard`)
      "
      :utm-query="utmQuery"
      content="cta_review_priorities"
    >
      {{ copy?.action }}
    </EmailButton>
  </EmailLayout>
</template>
