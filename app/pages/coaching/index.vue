<template>
  <UDashboardPanel id="coaching-dashboard">
    <template #header>
      <UDashboardNavbar>
        <template #leading>
          <UDashboardSidebarCollapse />
        </template>
        <template #right>
          <div class="flex items-center gap-2">
            <DashboardTriggerMonitorButton />
          </div>
        </template>
      </UDashboardNavbar>
    </template>

    <template #body>
      <div class="space-y-4 sm:space-y-6">
        <!-- 1. Header & Utility Bar -->
        <div class="flex flex-col md:flex-row md:items-end justify-between gap-6">
          <div>
            <h1 class="text-2xl font-semibold tracking-tight text-highlighted">
              {{ $t({ key: 'navigation_coaching', ns: 'common' }) }}
            </h1>
          </div>

          <!-- Quick Actions Utility Bar -->
          <div class="flex flex-wrap items-center gap-2">
            <UButton
              color="primary"
              variant="solid"
              icon="i-ph-user-plus-bold"
              :label="tr('index_add_athlete', 'Add Athlete')"
              size="sm"
              class="whitespace-nowrap"
              to="/coaching/athletes"
            />
            <UButton
              color="neutral"
              variant="outline"
              icon="i-ph-books-bold"
              :label="tr('index_workouts', 'Workouts')"
              size="sm"
              class="whitespace-nowrap"
              to="/library/workouts"
            />
            <UButton
              color="neutral"
              variant="outline"
              icon="i-ph-barbell-bold"
              :label="tr('index_exercises', 'Exercises')"
              size="sm"
              class="whitespace-nowrap"
              to="/library/exercises"
            />
            <UButton
              color="neutral"
              variant="outline"
              icon="i-ph-scroll-bold"
              :label="tr('index_plans', 'Plans')"
              size="sm"
              class="whitespace-nowrap"
              to="/library/plans"
            />
          </div>
        </div>

        <!-- CoachingBanner is mounted once in app/app.vue (CW-541) -->

        <!-- Loading State -->
        <div v-if="loading" class="grid grid-cols-1 gap-4 sm:gap-6 lg:grid-cols-3">
          <USkeleton class="lg:col-span-2 h-[400px] rounded-xl" />
          <USkeleton class="h-[400px] rounded-xl" />
        </div>

        <!-- Empty State -->
        <UiEmptyState
          v-else-if="overviewData.athletes.length === 0"
          icon="i-ph-users-bold"
          :title="
            pendingRequestCount > 0
              ? tr('index_empty_pending_title', 'Pending coaching requests')
              : tr('index_empty_title', 'Connect your first athlete')
          "
          :description="
            pendingRequestCount > 0
              ? tr(
                  'index_empty_pending_desc',
                  'You have athletes waiting for approval. Review them to start coaching.'
                )
              : tr(
                  'index_empty_desc',
                  'Connecting athletes allows you to track their weekly compliance and live activity feed.'
                )
          "
        >
          <UButton
            to="/coaching/athletes"
            :label="
              pendingRequestCount > 0
                ? tr('index_empty_pending_cta', 'Review pending requests')
                : tr('index_empty_cta', 'Go to athletes')
            "
          />
        </UiEmptyState>

        <!-- 2. Main Strategic Grid -->
        <div v-else class="grid grid-cols-1 items-start gap-4 sm:gap-6 lg:grid-cols-3">
          <!-- Weekly Compliance (2/3) -->
          <div class="lg:col-span-2">
            <CoachingWeeklyCompliance :athletes="roster" :week-days="overviewData.weekDays" />
          </div>

          <!-- Recent Activity (1/3) -->
          <div class="h-full">
            <CoachingActivityFeed :feed="feed" />
          </div>
        </div>
      </div>
    </template>
  </UDashboardPanel>
</template>

<script setup lang="ts">
  import { athleteLabels } from '~/utils/athlete-labels'
  import { useTranslate } from '@tolgee/vue'
  import { dashboardDay } from '~/utils/dashboard-render'

  const { tr } = useCoachingI18n()
  const { t } = useTranslate('coaching')

  definePageMeta({
    middleware: 'auth'
  })

  useHead({
    title: computed(() => tr('index_meta_title', 'Coach Dashboard | Coaching')),
    meta: [
      {
        name: 'description',
        content: computed(() =>
          tr(
            'index_meta_description',
            'Strategic overview of your athletes performance and compliance.'
          )
        )
      }
    ]
  })

  const toast = useToast()
  const loading = usePageLoading('coaching')
  const fetchPage = usePageFetch()
  const pendingRequestCount = usePageState('coaching:pendingRequestCount', () => 0)
  const overviewData = usePageState<any>('coaching:overviewData', () => ({
    athletes: [],
    feed: [],
    weekDays: []
  }))

  const labels = computed(() =>
    athleteLabels(
      overviewData.value.athletes.map((entry: any) => entry.fullData),
      t.value('team_role_athlete')
    )
  )
  const roster = computed(() =>
    overviewData.value.athletes.map((entry: any) => ({
      ...entry,
      name: labels.value.get(entry.id)
    }))
  )

  const feed = computed(() => {
    const zones = new Map<string, string>(
      overviewData.value.athletes.map((athlete: any) => [athlete.id, athlete.fullData?.timezone])
    )
    return overviewData.value.feed.map((item: any) => {
      if (item.type !== 'workout') return item
      const day = dashboardDay(zones.get(item.athlete.id), Date.parse(item.date))
      return {
        ...item,
        athlete: { ...item.athlete, name: labels.value.get(item.athlete.id) || item.athlete.name },
        link: `${item.link}&completed=${encodeURIComponent(item.id)}${day ? `&date=${day}` : ''}`
      }
    })
  })

  async function fetchData() {
    loading.value = true
    try {
      const data = await fetchPage('/api/coaching/overview')
      overviewData.value = data
      pendingRequestCount.value =
        typeof (data as any)?.pendingRequestCount === 'number'
          ? (data as any).pendingRequestCount
          : 0

      if (overviewData.value.athletes.length === 0 && pendingRequestCount.value === 0) {
        try {
          const requests = await fetchPage('/api/coaching/athletes/requests')
          pendingRequestCount.value = Array.isArray(requests) ? requests.length : 0
        } catch {
          // Requests endpoint may be unavailable for some roles; keep overview CTA as-is.
        }
      }

      // CW-103: this "Overview" page is a coach dashboard. A user with no
      // coaching-as-coach relationships (no active athletes, no pending
      // requests to become someone's coach) who IS connected to at least one
      // coach of their own is a pure athlete — send them to their active
      // coaching connections instead of the coach-only "Connect Your First
      // Athlete" empty state. Brand-new users with no coaching relationships
      // at all (neither role) keep seeing the coach empty state so the
      // "Add Athlete" onboarding path stays reachable.
      if (overviewData.value.athletes.length === 0 && pendingRequestCount.value === 0) {
        // May lead to another page, which is for the browser to open
        if (import.meta.server) return false
        try {
          const coaches = await $fetch<any, string & {}>('/api/coaching/coaches')
          const isPureAthlete = Array.isArray(coaches) && coaches.length > 0
          if (isPureAthlete) {
            await navigateTo('/coaching/team', { replace: true })
            return
          }
        } catch {
          // If we can't determine athlete-role, fall back to the existing
          // coach empty state rather than redirecting incorrectly.
        }
      }
    } catch (e) {
      if (import.meta.server) throw e
      console.error(e)
      toast.add({ title: t.value('index_toast_load_failed'), color: 'error' })
    } finally {
      loading.value = false
    }
  }

  await usePageLoad('coaching', fetchData)
</script>
