<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'

  const { t } = useTranslate('common')

  const isOpen = ref(false)
  const query = ref('')

  // Search documentation using Nuxt Content v3 search
  const { data: results } = await useAsyncData(
    `docs-search-${query.value}`,
    () => {
      if (!query.value) return Promise.resolve([])
      return queryCollection('content').all()
    },
    {
      watch: [query]
    }
  )

  const groups = computed(() => {
    const items = (results.value as any[]) || []
    if (!items.length) return []

    return [
      {
        id: 'docs',
        label: t.value('docs_search_results'),
        items: items.map((item) => ({
          id: item.id,
          label: item.title,
          suffix: item.description,
          to: item.path,
          icon: 'i-ph-file-text-bold'
        }))
      }
    ]
  })

  function onSelect(item: any) {
    isOpen.value = false
    navigateTo(item.to)
  }

  // Keyboard shortcut (CMD+K or CTRL+K)
  defineShortcuts({
    meta_k: () => (isOpen.value = true),
    ctrl_k: () => (isOpen.value = true)
  })
</script>

<template>
  <div>
    <UButton
      icon="i-ph-magnifying-glass-bold"
      color="neutral"
      variant="outline"
      size="lg"
      class="min-h-11"
      :aria-label="t('docs_search_placeholder')"
      @click="
        () => {
          isOpen = true
        }
      "
    >
      <span class="hidden sm:inline-block">{{ t('docs_search_placeholder') }}</span>
      <UKbd class="ml-2 hidden sm:inline-flex">K</UKbd>
    </UButton>

    <UModal
      v-model:open="isOpen"
      :title="t('docs_search_placeholder')"
      :ui="{ content: 'public-site' }"
    >
      <template #content>
        <UCommandPalette
          v-model:search-query="query"
          :placeholder="t('docs_search_placeholder')"
          :groups="groups"
          :fuse="{}"
          class="h-[400px]"
          @update:model-value="onSelect"
        />
      </template>
    </UModal>
  </div>
</template>
