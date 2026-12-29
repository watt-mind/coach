<script setup lang="ts">
  withDefaults(
    defineProps<{
      lang?: string
      copy?: Record<string, string>
      siteUrl?: string
      logoUrl?: string
      unsubscribeUrl?: string
      utmQuery?: string
      teamName?: string
      role?: string
      joinUrl?: string
      code?: string
    }>(),
    { siteUrl: 'https://coachwatts.com' }
  )
</script>

<template>
  <EmailLayout v-bind="$props" :preview="copy?.preview" kind="invite">
    <EmailTitle>{{ copy?.heading }}</EmailTitle>
    <EmailText>{{ copy?.intro }}</EmailText>
    <EmailButton :href="joinUrl || siteUrl" :utm-query="utmQuery" content="cta_accept_team_invite">
      {{ copy?.action }}
    </EmailButton>
    <EmailPanel v-if="code">
      <EmailFacts
        :rows="[
          ...(role ? [{ label: copy?.role ?? '', value: copy?.[role] ?? role }] : []),
          ...(code ? [{ label: copy?.code ?? '', value: code.toUpperCase() }] : [])
        ]"
      />
    </EmailPanel>
    <EmailText muted>{{ copy?.unexpected }}</EmailText>
  </EmailLayout>
</template>
