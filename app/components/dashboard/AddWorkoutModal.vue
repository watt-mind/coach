<template>
  <UModal
    v-model:open="isOpen"
    :title="t('quick_add_title')"
    :description="t('quick_add_description')"
    :ui="{ content: 'sm:max-w-2xl' }"
  >
    <template #body>
      <UTabs v-model="tab" :items="tabs" :content="false" variant="link" />
      <UInput
        v-model="search"
        class="mt-4 w-full"
        size="lg"
        icon="i-ph-magnifying-glass-bold"
        :placeholder="t('quick_add_search')"
        :aria-label="t('quick_add_search')"
      />

      <div class="mt-3 min-h-80" :aria-busy="isLoading">
        <div v-if="isLoading" class="space-y-3 py-3">
          <USkeleton v-for="i in 5" :key="i" class="h-14 w-full" />
        </div>
        <div v-else-if="failed[tab]" class="space-y-2 py-3">
          <p class="text-sm text-muted" role="alert">{{ t('quick_add_load_failed') }}</p>
          <UButton size="sm" color="neutral" variant="outline" @click="load(tab)">
            {{ $t({ key: 'retry', ns: 'common' }) }}
          </UButton>
        </div>
        <p v-else-if="!shown.length" class="py-3 text-sm text-muted">
          {{
            t(
              search.trim()
                ? 'quick_add_no_match'
                : tab === 'library'
                  ? 'quick_add_library_empty'
                  : 'quick_add_recent_empty'
            )
          }}
        </p>
        <ul v-else class="divide-y divide-default">
          <DashboardWorkoutIdeaRow
            v-for="idea in shown"
            :key="idea.id"
            :idea="idea"
            v-bind="chartProps(idea)"
            :loading="adding === keyOf(idea)"
            :disabled="adding !== null"
            @add="$emit('add', idea)"
          />
        </ul>
        <p v-if="matching.length > shown.length" class="py-3 text-sm text-muted">
          {{ t('quick_add_more', { count: matching.length - shown.length }) }}
        </p>
      </div>
    </template>
  </UModal>
</template>

<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'
  import type { WorkoutIdea } from '#shared/today-ideas'
  import DashboardWorkoutIdeaRow from '~/components/dashboard/WorkoutIdeaRow.vue'

  type Tab = 'recent' | 'library'
  const MAX_SHOWN = 50

  defineProps<{
    adding: string | null
    keyOf: (idea: WorkoutIdea) => string
    chartProps: (idea: WorkoutIdea) => Record<string, unknown>
  }>()
  defineEmits<{ add: [idea: WorkoutIdea] }>()
  const isOpen = defineModel<boolean>('open', { default: false })

  const { t } = useTranslate('dashboard')

  const tab = ref<Tab>('recent')
  const search = ref('')
  const tabs = computed(() => [
    { label: t.value('quick_add_tab_recent'), value: 'recent' },
    { label: t.value('quick_add_tab_library'), value: 'library' }
  ])

  const lists = ref<Record<Tab, WorkoutIdea[] | null>>({ recent: null, library: null })
  const failed = ref<Record<Tab, boolean>>({ recent: false, library: false })
  const isLoading = computed(() => !lists.value[tab.value] && !failed.value[tab.value])

  async function read(which: Tab): Promise<WorkoutIdea[]> {
    if (which === 'recent') {
      return await $fetch<WorkoutIdea[], string & {}>('/api/workouts/repeatable')
    }
    const templates = await $fetch<any[], string & {}>('/api/library/workouts')
    return templates.map((template) => ({ ...template, source: 'library', day: undefined }))
  }

  async function load(which: Tab) {
    failed.value[which] = false
    try {
      lists.value[which] = await read(which)
    } catch (error) {
      console.error('Failed to load workouts to choose from:', error)
      failed.value[which] = true
    }
  }

  // Every opening reads again: a workout may have been saved or done since.
  // The window is created by its first opening, so that one counts too.
  watch(
    isOpen,
    (open) => {
      if (!open) return
      search.value = ''
      lists.value = { recent: null, library: null }
      void load(tab.value)
    },
    { immediate: true }
  )
  watch(tab, (which) => {
    if (!lists.value[which]) void load(which)
  })

  const matching = computed(() => {
    const words = search.value.trim().toLowerCase().split(/\s+/)
    return (lists.value[tab.value] ?? []).filter(({ title, type }) =>
      words.every((word) => `${title} ${type}`.toLowerCase().includes(word))
    )
  })
  const shown = computed(() => matching.value.slice(0, MAX_SHOWN))
</script>
