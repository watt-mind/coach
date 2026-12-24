<template>
  <UDashboardPanel id="feed" class="overflow-x-hidden">
    <template #header>
      <UDashboardNavbar :title="t('feed_title')" :ui="{ title: 'hidden!' }">
        <template #leading>
          <UDashboardSidebarCollapse />
        </template>
        <template #right>
          <div class="flex items-center gap-1 sm:gap-3">
            <ClientOnly>
              <DashboardTriggerMonitorButton />
              <NotificationDropdown />
            </ClientOnly>
            <DashboardReleaseNotification />
            <UButton
              icon="i-ph-funnel-bold"
              color="neutral"
              variant="outline"
              size="sm"
              class="max-md:size-11 max-md:justify-center font-semibold text-xs"
              :aria-label="t('feed_filters')"
              @click="
                () => {
                  showFilters = !showFilters
                }
              "
            >
              <span class="hidden md:inline">{{ t('feed_filters') }}</span>
            </UButton>
            <UButton
              to="/chat"
              icon="i-ph-chat-circle-dots-bold"
              color="primary"
              variant="solid"
              size="sm"
              class="max-sm:hidden font-semibold text-xs"
              :aria-label="t('header_chat')"
            >
              <span class="hidden sm:inline">{{ t('header_chat') }}</span>
            </UButton>
          </div>
        </template>
      </UDashboardNavbar>
    </template>

    <template #body>
      <div class="mx-auto w-full max-w-3xl space-y-4">
        <h1 class="text-2xl font-semibold tracking-tight text-highlighted">
          {{ t('feed_title') }}
        </h1>

        <!-- Optional Filters Row -->
        <div v-if="showFilters">
          <UCard :ui="{ body: 'p-4' }">
            <div class="flex flex-wrap items-center gap-4">
              <USelectMenu
                v-model="selectedSport"
                :items="sportOptions"
                :placeholder="t('feed_all_sports')"
                :aria-label="t('feed_all_sports')"
                class="w-40"
                size="sm"
                value-key="value"
                :search-input="false"
              />
              <USelectMenu
                v-model="selectedIntensity"
                :items="intensityOptions"
                :placeholder="t('feed_all_intensity')"
                :aria-label="t('feed_all_intensity')"
                class="w-56"
                size="sm"
                value-key="value"
                :search-input="false"
              />
              <USelectMenu
                v-model="limit"
                :items="[10, 20, 50, 100]"
                :placeholder="t('feed_limit')"
                :aria-label="t('feed_limit')"
                class="w-24"
                size="sm"
              />
              <div class="flex-1" />
              <UButton
                color="neutral"
                variant="ghost"
                size="sm"
                icon="i-ph-x-bold"
                @click="
                  () => {
                    void resetFilters()
                  }
                "
              >
                {{ t('feed_reset') }}
              </UButton>
            </div>
          </UCard>
        </div>

        <!-- Feed List -->
        <div v-if="status === 'pending' && workouts.length === 0" class="space-y-3">
          <div v-for="i in 3" :key="i">
            <USkeleton class="h-80 w-full rounded-xl" />
          </div>
        </div>

        <div v-else-if="status === 'error'" class="text-center py-24 px-4">
          <UIcon name="i-ph-warning-bold" class="w-16 h-16 text-error mx-auto mb-4" />
          <h2 class="text-base font-semibold text-highlighted">
            {{ t('feed_error_title') }}
          </h2>
          <p class="text-sm text-muted mt-2">
            {{ fetchErrorMessage }}
          </p>
          <UButton
            color="neutral"
            variant="outline"
            class="mt-4"
            @click="
              () => {
                void retryFeed()
              }
            "
          >
            {{ t('feed_retry') }}
          </UButton>
        </div>

        <UiEmptyState
          v-else-if="filteredWorkouts.length === 0"
          icon="i-ph-archive-bold"
          :title="t('feed_empty_title')"
          :description="t('feed_empty_description')"
        >
          <UButton to="/dashboard">
            {{ t('feed_back_to_dashboard') }}
          </UButton>
        </UiEmptyState>

        <div v-else class="space-y-4">
          <ActivityFeedCard
            v-for="workout in filteredWorkouts"
            :key="workout.id"
            :workout="workout"
            @click="
              () => {
                void navigateTo(`/workouts/${workout.id}`)
              }
            "
          />

          <!-- Load More -->
          <div v-if="hasMore" class="flex justify-center pt-4">
            <UButton
              :loading="status === 'pending'"
              color="neutral"
              variant="outline"
              icon="i-ph-arrows-clockwise-bold"
              class="font-semibold text-xs px-8 py-3"
              @click="
                () => {
                  void loadMore()
                }
              "
            >
              {{ t('feed_load_older') }}
            </UButton>
          </div>
        </div>
      </div>
    </template>
  </UDashboardPanel>
</template>

<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'

  const { t } = useTranslate('dashboard')
  const { errorText } = useServerMessage()

  definePageMeta({
    middleware: 'auth'
  })

  useHead(
    computed(() => ({
      title: t.value('feed_title'),
      meta: [{ name: 'description', content: t.value('feed_meta_description') }]
    }))
  )

  const showFilters = ref(false)
  const selectedSport = ref('all')
  const limit = ref(20)
  const offset = ref(0)
  const workouts = ref<any[]>([])
  const hasMore = ref(true)

  const sportOptions = computed(() => [
    { label: t.value('feed_all_sports'), value: 'all' },
    { label: t.value('navigation_cycling'), value: 'Ride' },
    { label: t.value('navigation_running'), value: 'Run' },
    { label: t.value('navigation_swimming'), value: 'Swim' },
    { label: t.value('navigation_strength'), value: 'WeightTraining' }
  ])

  const intensityOptions = computed(() => [
    { label: t.value('feed_all_intensity'), value: 'all' },
    { label: t.value('feed_intensity_recovery'), value: 'recovery' },
    { label: t.value('feed_intensity_endurance'), value: 'endurance' },
    { label: t.value('feed_intensity_tempo'), value: 'tempo' },
    { label: t.value('feed_intensity_threshold'), value: 'threshold' },
    { label: t.value('feed_intensity_high'), value: 'high' }
  ])

  const selectedIntensity = ref('all')

  const { data, status, error, refresh } = (await (useFetch as any)('/api/workouts', {
    query: computed(() => ({
      limit: limit.value,
      offset: offset.value,
      type: selectedSport.value === 'all' ? undefined : selectedSport.value
    })),
    watch: [selectedSport, limit, offset]
  })) as any

  const fetchErrorMessage = computed(() => errorText(error.value) || t.value('feed_error_generic'))

  function retryFeed() {
    offset.value = 0
    refresh()
  }

  const filteredWorkouts = computed(() => {
    if (!workouts.value) return []
    if (selectedIntensity.value === 'all') return workouts.value

    return workouts.value.filter((w) => {
      const ifVal = w.intensity || 0
      if (selectedIntensity.value === 'recovery') return ifVal < 0.6
      if (selectedIntensity.value === 'endurance') return ifVal >= 0.6 && ifVal < 0.75
      if (selectedIntensity.value === 'tempo') return ifVal >= 0.75 && ifVal < 0.85
      if (selectedIntensity.value === 'threshold') return ifVal >= 0.85 && ifVal < 0.95
      if (selectedIntensity.value === 'high') return ifVal >= 0.95
      return true
    })
  })

  // Append data on load
  watch(
    data,
    (newData) => {
      if (newData) {
        if (offset.value === 0) {
          workouts.value = newData
        } else {
          workouts.value = [...workouts.value, ...newData]
        }
        hasMore.value = newData.length === limit.value
      }
    },
    { immediate: true }
  )

  // Reset offset when filters change
  watch([selectedSport, limit], () => {
    offset.value = 0
  })

  function loadMore() {
    offset.value += limit.value
  }

  function resetFilters() {
    selectedSport.value = 'all'
    selectedIntensity.value = 'all'
    limit.value = 20
    offset.value = 0
  }

  useActivityRealtime(async () => {
    offset.value = 0
    await refresh()
  })
</script>
