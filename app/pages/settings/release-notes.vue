<template>
  <div class="space-y-6">
    <header class="px-1 sm:px-0">
      <div class="flex items-center gap-4">
        <UButton
          :aria-label="$t({ key: 'a11y_back', ns: 'common' })"
          to="/settings/developer"
          color="neutral"
          variant="ghost"
          icon="i-ph-arrow-left-bold"
          size="sm"
        />
        <div>
          <h1 class="text-2xl font-semibold tracking-tight text-highlighted">
            {{ t('release_notes_header') }}
          </h1>
          <p class="text-sm text-muted">
            {{ t('release_notes_description') }}
          </p>
        </div>
      </div>
    </header>

    <div v-if="pending" class="space-y-6">
      <UCard v-for="i in 3" :key="i" :ui="profileSettingsCardUi">
        <template #header>
          <div class="flex items-center justify-between">
            <USkeleton class="h-6 w-24" />
            <USkeleton class="h-4 w-32" />
          </div>
        </template>
        <div class="space-y-2">
          <USkeleton class="h-4 w-full" />
          <USkeleton class="h-4 w-5/6" />
          <USkeleton class="h-4 w-4/6" />
        </div>
      </UCard>
    </div>

    <div v-else-if="error" class="py-12 text-center">
      <UIcon name="i-ph-warning-circle-bold" class="w-12 h-12 text-error mx-auto mb-4" />
      <p class="text-highlighted font-semibold">{{ t('release_notes_load_failed') }}</p>
      <UButton
        :label="t('release_notes_try_again')"
        color="neutral"
        variant="outline"
        class="mt-4"
        @click="() => refresh()"
      />
    </div>

    <div v-else-if="!data || data.length === 0" class="py-12 text-center">
      <UIcon name="i-ph-megaphone-bold" class="w-12 h-12 text-dimmed mx-auto mb-4" />
      <p class="text-muted">{{ t('release_notes_empty') }}</p>
    </div>

    <div v-else class="space-y-6">
      <UCard v-for="release in data" :key="release.version" :ui="profileSettingsCardUi">
        <template #header>
          <div class="flex items-center justify-between">
            <div class="flex items-center gap-2">
              <UIcon name="i-ph-tag-bold" class="w-5 h-5 text-primary" />
              <h2 class="text-base font-semibold text-highlighted">
                {{ release.version }}
              </h2>
            </div>
            <span class="text-sm text-muted">
              {{ formatDate(release.date) }}
            </span>
          </div>
        </template>

        <div class="max-w-none text-default">
          <p v-if="release.title" class="font-semibold text-highlighted">{{ release.title }}</p>
          <ReleaseNoteContent :content="release.content" />
        </div>
      </UCard>
    </div>
  </div>
</template>

<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'
  import { profileSettingsCardUi } from '~/utils/mobile-surface-ui'

  const { t } = useTranslate('settings')

  // Forwards the visitor's cookies during server rendering; plain $fetch does not (401 on reload).
  const requestFetch = useRequestFetch() as any
  const { data, pending, error, refresh } = useAsyncData<any[]>('releases', () =>
    requestFetch('/api/releases')
  ) as any

  useHead(
    computed(() => ({
      title: t.value('release_notes_header'),
      meta: [
        {
          name: 'description',
          content: t.value('release_notes_description')
        }
      ]
    }))
  )

  function formatDate(date: string | null) {
    if (!date) return ''
    return new Date(date).toLocaleDateString(undefined, {
      year: 'numeric',
      month: 'long',
      day: 'numeric',
      timeZone: 'UTC'
    })
  }
</script>
