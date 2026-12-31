<script setup lang="ts">
  import { computed } from 'vue'

  const props = withDefaults(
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

  const news = computed(() =>
    ['app', 'plan', 'break', 'race', 'week'].map((key) => ({
      title: props.copy?.[`${key}Title`],
      text: props.copy?.[`${key}Text`]
    }))
  )
</script>

<template>
  <EmailLayout v-bind="$props" :preview="copy?.preview">
    <EmailTitle>{{ copy?.heading }}</EmailTitle>
    <EmailText>{{ copy?.greeting }}</EmailText>
    <EmailText>{{ copy?.intro }}</EmailText>
    <EmailText v-for="item in news" :key="item.title">
      <strong class="cw-strong" style="color: #1f2923">{{ item.title }}</strong><br />{{
        item.text
      }}
    </EmailText>
    <EmailText>{{ copy?.outro }}</EmailText>
    <EmailButton :href="siteUrl + '/dashboard'" :utm-query="utmQuery" content="cta_product_news">
      {{ copy?.action }}
    </EmailButton>
    <EmailText style="margin-top: 24px; white-space: pre-line">{{ copy?.closing }}</EmailText>
  </EmailLayout>
</template>
