<template>
  <UDashboardPanel id="performance-bests">
    <template #header>
      <UDashboardNavbar :ui="{ title: 'hidden!' }" :title="t('bests_page_title')">
        <template #leading>
          <UiBackButton to="/performance" :label="t('bests_back')" />
        </template>
        <template #right>
          <ClientOnly>
            <DashboardTriggerMonitorButton />
          </ClientOnly>
        </template>
      </UDashboardNavbar>
    </template>

    <template #body>
      <div class="space-y-4 sm:space-y-6">
        <!-- Header Branding -->
        <div>
          <h1 class="text-2xl font-semibold tracking-tight text-highlighted">
            {{ t('bests_page_title') }}
          </h1>
          <UiGarminCredit />
        </div>

        <UiPageSkeleton v-if="pending" />

        <ProfileTrophyCase
          v-else-if="data && !backfillFailed"
          :personal-bests="data.personalBests || []"
          :pending-backfill="Boolean(data.personalBestsPending)"
        />

        <div v-else class="text-center py-24">
          <p class="text-muted">{{ t('bests_load_failed') }}</p>
          <UButton color="neutral" variant="outline" class="mt-4" @click="() => retry()">{{
            t('bests_retry')
          }}</UButton>
        </div>
      </div>
    </template>
  </UDashboardPanel>
</template>

<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'

  const { t } = useTranslate('performance')

  definePageMeta({
    middleware: 'auth'
  })

  useHead({
    title: () => t.value('bests_meta_title'),
    meta: [
      {
        name: 'description',
        content: () => t.value('bests_meta_description')
      }
    ]
  })

  // Fetch athlete profile data which includes personalBests
  // Forwards the visitor's cookies during server rendering; plain $fetch does not (401 on reload).
  const requestFetch = useRequestFetch() as any
  const { data, pending, refresh } = (await useAsyncData<any>('athlete-profile-bests', () =>
    requestFetch('/api/scores/athlete-profile')
  )) as any

  const { onTaskCompleted, onTaskFailed } = useUserRunsState()
  const rebuildFailed = ref(false)
  // Without any record to show, a failed rebuild leaves nothing to wait for.
  const backfillFailed = computed(
    () =>
      !data.value?.personalBests?.length &&
      (rebuildFailed.value || Boolean(data.value?.personalBestsFailed))
  )
  function retry() {
    rebuildFailed.value = false
    return refresh()
  }
  onTaskCompleted('rebuild-personal-bests', () => retry())
  onTaskFailed('rebuild-personal-bests', () => {
    rebuildFailed.value = true
  })
</script>
