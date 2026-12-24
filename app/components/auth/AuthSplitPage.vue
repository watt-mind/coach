<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'
  import { SESSIONS } from '~/utils/landing-example'

  defineProps<{ title: string; text: string }>()

  const { t } = useTranslate('landing')
</script>

<!-- The form for signing in or up, beside one example of what the coach does. -->
<template>
  <div class="grid min-h-[calc(100dvh-4rem)] lg:min-h-[calc(100dvh-72px)] lg:grid-cols-2">
    <aside class="brand-surface hidden flex-col justify-between bg-default pt-20 lg:flex">
      <div class="public-gutter max-w-[620px]">
        <p class="text-sm text-muted">{{ t('example_label') }}</p>
        <p class="mt-3 text-5xl font-semibold tracking-tight text-primary">
          {{ t('verdict_heavy') }}
        </p>
        <p class="mt-4 text-lg leading-relaxed text-default">{{ t('reason_heavy') }}</p>
        <LandingMorningSignals morning="heavy" class="mt-5" />
      </div>
      <div class="mt-12 h-[34vh]">
        <LandingSessionBars :steps="SESSIONS.short" :planned="SESSIONS.full" starts-as-planned />
      </div>
    </aside>

    <div class="public-gutter flex flex-col justify-center bg-default py-10">
      <div class="mx-auto w-full max-w-[420px]">
        <h1 class="text-4xl font-semibold tracking-tight text-highlighted">{{ title }}</h1>
        <p class="mt-3 text-lg text-muted">{{ text }}</p>
        <slot />
      </div>
    </div>
  </div>
</template>
