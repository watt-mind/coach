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
      workoutLine?: string
      report?: Record<string, any>
      chatUrl?: string
    }>(),
    { siteUrl: 'https://coachwatts.com' }
  )
</script>

<template>
  <EmailLayout v-bind="$props" :preview="report?.summary ?? copy?.preview">
    <EmailWorkout :copy="copy" :workout-line="workoutLine" :report="report">
      <EmailButton
        :href="
          workoutUrl || (workoutId ? `${siteUrl}/workouts/${workoutId}` : `${siteUrl}/dashboard`)
        "
        :utm-query="utmQuery"
        content="cta_review_priorities"
      >
        {{ copy?.action }}
      </EmailButton>
    </EmailWorkout>
    <EmailButton v-if="chatUrl" link :href="chatUrl" :utm-query="utmQuery" content="cta_chat">
      {{ copy?.chat }}
    </EmailButton>
  </EmailLayout>
</template>
