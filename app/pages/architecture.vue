<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'

  definePageMeta({
    layout: 'public',
    auth: false
  })

  const { t } = useTranslate('architecture')

  useHead(
    computed(() => ({
      title: t.value('meta_title'),
      meta: [{ name: 'description', content: t.value('meta_description') }]
    }))
  )
</script>

<template>
  <DocsReadingPage :title="t('headline')">
    <div>
      <h2>{{ t('context_title') }}</h2>
      <p>{{ t('context_desc') }}</p>
    </div>
    <div v-for="step in [1, 2, 3, 4]" :key="step">
      <h2>{{ step }}. {{ t(`feat${step}_title`) }}</h2>
      <p>{{ t(`feat${step}_desc`) }}</p>
    </div>
    <div>
      <UButton to="/join" size="xl" class="public-action">{{ t('cta') }}</UButton>
    </div>
  </DocsReadingPage>
</template>
