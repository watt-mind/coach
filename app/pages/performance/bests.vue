<template>
  <UDashboardPanel id="performance-bests">
    <template #header>
      <UDashboardNavbar :title="t('bests_page_title')">
        <template #leading>
          <UButton
            icon="i-heroicons-arrow-left"
            color="neutral"
            variant="ghost"
            to="/performance"
            :aria-label="t('bests_back')"
          >
            <span class="hidden sm:inline">{{ t('bests_back') }}</span>
          </UButton>
        </template>
        <template #right>
          <ClientOnly>
            <DashboardTriggerMonitorButton />
          </ClientOnly>
        </template>
      </UDashboardNavbar>
    </template>

    <template #body>
      <div class="p-0 sm:p-6 space-y-4 sm:space-y-6 pb-24">
        <!-- Header Branding -->
        <div class="px-4 sm:px-0">
          <h1
            class="text-4xl font-black text-gray-900 dark:text-white uppercase tracking-tight italic"
          >
            {{ t('bests_trophy_case') }}
          </h1>
          <p
            class="text-[10px] font-bold text-gray-500 dark:text-gray-400 uppercase tracking-[0.3em] mt-1"
          >
            {{ t('bests_subtitle') }}
          </p>
        </div>

        <div v-if="pending" class="flex justify-center py-24">
          <UIcon name="i-heroicons-arrow-path" class="w-10 h-10 animate-spin text-primary-500" />
        </div>

        <div v-else-if="data" class="space-y-12">
          <ProfileTrophyCase :personal-bests="data.personalBests || []" />
        </div>

        <div v-else class="text-center py-24">
          <p class="text-gray-500">{{ t('bests_load_failed') }}</p>
          <UButton color="primary" variant="subtle" class="mt-4" @click="() => refresh()">{{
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
</script>
