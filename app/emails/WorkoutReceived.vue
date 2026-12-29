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
      quickTakeBody?: string
      sportLensBody?: string
      efficiencyMessage?: string
      recoveryMessage?: string
      loadContextBody?: string
      consistencyMessage?: string
      streamInsightBullets?: string[]
      streamInsightWhatItMeans?: string
      streamInsightNextSuggestion?: string
      shareUrl?: string
      chatUrl?: string
    }>(),
    { siteUrl: 'https://coachwatts.com' }
  )
</script>

<template>
  <EmailLayout v-bind="$props" :preview="copy?.preview">
    <EmailTitle>{{ copy?.heading }}</EmailTitle>
    <EmailText>{{ copy?.greeting }}</EmailText>
    <EmailText>{{ copy?.intro }}</EmailText>
    <EmailStats :stats="stats" />
    <EmailPanel
      v-if="quickTakeBody || sportLensBody || efficiencyMessage || recoveryMessage"
      :label="copy?.synthesis"
    >
      <EmailText v-if="quickTakeBody">{{ quickTakeBody }}</EmailText>
      <EmailText v-if="sportLensBody">{{ sportLensBody }}</EmailText>
      <EmailText v-if="efficiencyMessage">{{ efficiencyMessage }}</EmailText>
      <EmailText v-if="recoveryMessage">{{ recoveryMessage }}</EmailText>
      <EmailText v-if="loadContextBody">{{ loadContextBody }}</EmailText>
      <EmailText v-if="consistencyMessage">{{ consistencyMessage }}</EmailText>
    </EmailPanel>
    <EmailText>{{ copy?.next }}</EmailText>
    <EmailButton
      :href="workoutUrl || `${siteUrl}/workouts/${workoutId}`"
      :utm-query="utmQuery"
      content="cta_view_analysis"
    >
      {{ copy?.action }}
    </EmailButton>
    <EmailPanel v-if="streamInsightBullets?.length" :label="copy?.insights">
      <EmailList :items="streamInsightBullets" />
      <EmailText v-if="streamInsightWhatItMeans">{{ streamInsightWhatItMeans }}</EmailText>
      <EmailText v-if="streamInsightNextSuggestion">{{ streamInsightNextSuggestion }}</EmailText>
    </EmailPanel>
    <EmailButton v-if="chatUrl" link :href="chatUrl" :utm-query="utmQuery" content="cta_chat">
      {{ copy?.chat }}
    </EmailButton>
    <EmailButton v-if="shareUrl" link :href="shareUrl">{{ copy?.share }}</EmailButton>
  </EmailLayout>
</template>
