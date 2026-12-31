<template>
  <div class="space-y-6">
    <header>
      <h1 class="text-2xl font-semibold tracking-tight text-highlighted">
        {{ t('links_header') }}
      </h1>
      <p class="text-sm text-muted">{{ t('links_description') }}</p>
    </header>

    <UAlert
      v-if="coachingStore.isCoachingMode"
      color="warning"
      variant="subtle"
      icon="i-ph-warning-circle-bold"
      :description="t('links_coaching_mode')"
    />

    <div v-else-if="state === 'loading'" class="space-y-3">
      <USkeleton v-for="i in 3" :key="i" class="h-20 w-full" />
    </div>

    <UAlert
      v-else-if="state === 'failed'"
      role="alert"
      color="error"
      variant="subtle"
      icon="i-ph-warning-circle-bold"
      :description="loadError || t('links_load_failed')"
      :actions="[{ label: t('panel_retry'), color: 'neutral', variant: 'outline', onClick: load }]"
    />

    <UiEmptyState
      v-else-if="links.length === 0"
      icon="i-ph-share-network-bold"
      :title="t('links_empty_title')"
      :description="t('links_empty_text')"
    />

    <UCard v-else :ui="{ body: 'p-0 sm:p-0' }" class="overflow-hidden">
      <ul class="divide-y divide-default" data-testid="shared-links">
        <li
          v-for="link in links"
          :key="keyOf(link)"
          class="flex flex-col gap-3 p-4 sm:flex-row sm:items-start sm:justify-between sm:px-5"
        >
          <div class="min-w-0">
            <h2 class="break-words text-sm font-semibold text-highlighted">
              {{ link.title || typeLabel(link) }}
            </h2>
            <p class="mt-0.5 text-sm text-muted">{{ details(link) }}</p>
            <a
              :href="link.url"
              target="_blank"
              rel="noopener"
              class="mt-1 inline-block py-1 text-sm font-medium text-primary underline underline-offset-4"
              :aria-label="`${t('links_open')}: ${link.title || typeLabel(link)}`"
              >{{ t('links_open') }}</a
            >
          </div>
          <ShareStopButton
            class="shrink-0 sm:max-w-64"
            :loading="stopping.has(keyOf(link))"
            :name="link.title || typeLabel(link)"
            @stop="
              () => {
                void stop(link)
              }
            "
          />
        </li>
      </ul>
    </UCard>
  </div>
</template>

<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'

  type SharedLink = {
    resourceType: string
    resourceId: string
    title: string | null
    date: string | null
    url: string
    expiresAt: string | null
  }

  const { t } = useTranslate('share')
  const { formatDate, formatDateUTC } = useFormat()
  const { serverError } = useServerMessage()
  const coachingStore = useCoachingStore()
  const toast = useToast()

  definePageMeta({
    middleware: 'auth'
  })

  useHead(
    computed(() => ({
      title: t.value('links_header'),
      meta: [{ name: 'description', content: t.value('links_description') }]
    }))
  )

  const links = usePageState<SharedLink[]>('shared-links', () => [])
  const state = usePageState<'loading' | 'failed' | 'ready'>('shared-links:state', () => 'loading')
  const fetchPage = usePageFetch()
  const loadError = ref<string>()
  const stopping = ref(new Set<string>())

  const keyOf = (link: SharedLink) => `${link.resourceType}:${link.resourceId}`
  const typeLabel = (link: SharedLink) => t.value(`links_type_${link.resourceType.toLowerCase()}`)

  function details(link: SharedLink) {
    return [
      link.title && typeLabel(link),
      link.date && formatDateUTC(link.date),
      link.expiresAt
        ? t.value('links_until', { date: formatDate(link.expiresAt) })
        : t.value('links_no_end')
    ]
      .filter(Boolean)
      .join(' · ')
  }

  async function load() {
    if (state.value === 'failed') state.value = 'loading'
    try {
      links.value = await fetchPage('/api/share/links')
      state.value = 'ready'
    } catch (error) {
      if (import.meta.server) throw error
      loadError.value = serverError(error)
      state.value = 'failed'
    }
  }

  async function stop(link: SharedLink) {
    const key = keyOf(link)
    if (stopping.value.has(key)) return
    stopping.value.add(key)
    try {
      await $fetch<any, string & {}>('/api/share/stop', {
        method: 'POST',
        body: { resourceType: link.resourceType, resourceId: link.resourceId }
      })
      links.value = links.value.filter((item) => keyOf(item) !== key)
      toast.add({
        title: t.value('stop_done_title'),
        description: t.value('stop_done_text'),
        color: 'success'
      })
    } catch (error) {
      toast.add({ title: serverError(error) || t.value('stop_failed'), color: 'error' })
    } finally {
      stopping.value.delete(key)
    }
  }

  if (!coachingStore.isCoachingMode) await usePageLoad('shared-links', load)
</script>
