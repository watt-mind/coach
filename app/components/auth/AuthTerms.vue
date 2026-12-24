<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'

  const { t } = useTranslate('auth')
</script>

<template>
  <p class="mt-3 text-sm leading-relaxed text-muted">
    {{ t('login.terms_agree') }}
    <NuxtLink to="/terms" class="underline underline-offset-2">{{ t('login.terms') }}</NuxtLink>
    {{ t('login.and') }}
    <NuxtLink to="/privacy" class="underline underline-offset-2">{{
      t('login.privacy')
    }}</NuxtLink>.
  </p>
</template>
