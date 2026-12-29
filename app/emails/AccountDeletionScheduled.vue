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
      initiatedBy: 'self' | 'admin'
      actorEmail?: string | null
      requestedAt: string
      requestedText?: string
    }>(),
    { siteUrl: 'https://coachwatts.com' }
  )

  const supportEmail = 'hello@coachwatts.com'
</script>

<template>
  <EmailLayout v-bind="$props" :preview="copy?.preview" kind="account" :settings-link="false">
    <EmailTitle>{{ copy?.heading }}</EmailTitle>
    <EmailText>{{ copy?.greeting }}</EmailText>
    <EmailText>{{ copy?.intro }}</EmailText>
    <EmailPanel>
      <EmailFacts
        :rows="[
          { label: copy?.requested ?? '', value: requestedText ?? requestedAt },
          {
            label: copy?.by ?? '',
            value: (initiatedBy === 'admin' ? copy?.staff : copy?.you) ?? ''
          },
          ...(initiatedBy === 'admin' && actorEmail
            ? [{ label: copy?.contact ?? '', value: actorEmail }]
            : [])
        ]"
      />
    </EmailPanel>
    <EmailText>{{ copy?.unexpected }}</EmailText>
    <EmailButton link :href="`mailto:${supportEmail}`">{{ supportEmail }}</EmailButton>
  </EmailLayout>
</template>
