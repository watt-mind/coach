<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'

  const { t } = useTranslate('common')

  definePageMeta({
    layout: 'docs'
  })

  useSeoMeta({
    title: () => t.value('docs_hub_title'),
    description: () => t.value('docs_hub_description')
  })

  const sections = ['athletes', 'coaches', 'developers', 'help']

  const quickLinks = [
    { key: 'docs_index_getting_started', to: '/documentation/athletes/getting-started' },
    { key: 'docs_index_integrations', to: '/documentation/athletes/integrations' },
    { key: 'docs_index_training_plans', to: '/documentation/athletes/training-plans' },
    { key: 'docs_index_ai_assistants', to: '/documentation/athletes/mcp-server' },
    { key: 'docs_index_coach_guides', to: '/documentation/coaches' },
    { key: 'docs_index_api_reference', to: '/documentation/developers/api-reference' },
    { key: 'docs_index_faq', to: '/documentation/help/faq' },
    { key: 'docs_index_github', to: 'https://github.com/watt-mind/coach' }
  ]
</script>

<template>
  <div>
    <header class="mb-8">
      <h1 class="text-3xl font-semibold tracking-tight text-balance text-highlighted lg:text-4xl">
        {{ t('docs_index_heading') }}
      </h1>
      <p class="mt-3 max-w-[65ch] text-lg text-muted">{{ t('docs_index_intro') }}</p>
    </header>

    <div class="grid grid-cols-1 gap-4 xl:grid-cols-2">
      <NuxtLink
        v-for="section in sections"
        :key="section"
        :to="`/documentation/${section}`"
        class="flex flex-col rounded-xl border border-default p-5 hover:border-primary"
      >
        <h2 class="text-lg font-semibold text-highlighted">{{ t(`docs_index_${section}`) }}</h2>
        <p class="mt-2 mb-4">{{ t(`docs_index_${section}_desc`) }}</p>
        <span class="mt-auto font-medium text-primary">{{
          t(`docs_index_browse_${section}`)
        }}</span>
      </NuxtLink>
    </div>

    <div class="mt-12 border-t border-default pt-8">
      <h2 class="mb-2 text-lg font-semibold text-highlighted">{{ t('docs_index_quick_links') }}</h2>
      <ul class="grid sm:grid-cols-2 sm:gap-x-6">
        <li v-for="link in quickLinks" :key="link.to">
          <NuxtLink
            :to="link.to"
            :target="link.to.startsWith('http') ? '_blank' : undefined"
            class="inline-flex min-h-11 items-center text-primary underline-offset-4 hover:underline"
            >{{ t(link.key) }}</NuxtLink
          >
        </li>
      </ul>
    </div>
  </div>
</template>
