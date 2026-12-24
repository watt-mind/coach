<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'

  const { t } = useTranslate('common')

  const isOpen = ref(false)
  const query = ref('')

  // The text of all pages, read once the search opens for the first time.
  const { data: sections, execute: loadSections } = useAsyncData(
    'docs-search',
    () => queryCollectionSearchSections('content'),
    { immediate: false, server: false }
  )
  watch(isOpen, (open) => {
    if (open && !sections.value) void loadSections()
  })

  const groups = computed(() =>
    query.value.trim() && sections.value
      ? [
          {
            id: 'docs',
            label: t.value('docs_search_results'),
            items: sections.value.map((section) => ({
              id: section.id,
              label: section.title,
              description: section.titles[0] || section.content.slice(0, 160),
              content: section.content,
              to: section.id,
              icon: 'i-ph-file-text-bold'
            }))
          }
        ]
      : []
  )
  const fuse = {
    resultLimit: 12,
    fuseOptions: {
      // Every word has to appear, in any order.
      useExtendedSearch: true,
      ignoreLocation: true,
      threshold: 0.1,
      keys: [
        { name: 'label', weight: 3 },
        { name: 'description', weight: 2 },
        { name: 'content', weight: 1 }
      ]
    }
  }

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
          v-model:search-term="query"
          :placeholder="t('docs_search_placeholder')"
          :groups="groups"
          :fuse="fuse"
          class="h-[400px]"
          @update:model-value="onSelect"
        />
      </template>
    </UModal>
  </div>
</template>
