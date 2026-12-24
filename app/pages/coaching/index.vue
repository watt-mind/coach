<template>
  <UDashboardPanel id="coaching-dashboard">
    <template #header>
      <UDashboardNavbar>
        <template #leading>
          <UDashboardSidebarCollapse />
        </template>
        <template #right>
          <div class="flex items-center gap-2">
            <ClientOnly>
              <DashboardTriggerMonitorButton />
            </ClientOnly>
          </div>
        </template>
      </UDashboardNavbar>
    </template>

    <template #body>
      <div class="space-y-8">
        <!-- 1. Header & Utility Bar -->
        <div class="flex flex-col md:flex-row md:items-end justify-between gap-6 px-1 sm:px-0">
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
              class="font-semibold whitespace-nowrap"
              to="/coaching/athletes"
            />
            <UButton
              color="neutral"
              variant="outline"
              icon="i-ph-books-bold"
              :label="tr('index_workouts', 'Workouts')"
              size="sm"
              class="font-semibold whitespace-nowrap"
              to="/library/workouts"
            />
            <UButton
              color="neutral"
              variant="outline"
              icon="i-ph-barbell-bold"
              :label="tr('index_exercises', 'Exercises')"
              size="sm"
              class="font-semibold whitespace-nowrap"
              to="/library/exercises"
            />
            <UButton
              color="neutral"
              variant="outline"
              icon="i-ph-scroll-bold"
              :label="tr('index_plans', 'Plans')"
              size="sm"
              class="font-semibold whitespace-nowrap"
              to="/library/plans"
            />
          </div>
        </div>

        <!-- CoachingBanner is mounted once in app/app.vue (CW-541) -->

        <!-- Loading State -->
        <div v-if="loading" class="grid grid-cols-1 lg:grid-cols-3 gap-3 lg:gap-8 px-0">
          <USkeleton class="lg:col-span-2 h-[400px] rounded-xl" />
          <USkeleton class="h-[400px] rounded-xl" />
        </div>

        <!-- Empty State -->
        <div
          v-else-if="overviewData.athletes.length === 0"
          class="py-24 text-center border border-dashed border-default rounded-xl px-4"
        >
          <div class="bg-elevated p-6 rounded-full inline-block mb-4">
            <UIcon name="i-ph-users-bold" class="w-12 h-12 text-dimmed" />
          </div>
          <template v-if="pendingRequestCount > 0">
            <h2 class="text-base font-semibold text-highlighted">
              {{ tr('index_empty_pending_title', 'Pending coaching requests') }}
            </h2>
            <p class="text-muted max-w-sm mx-auto mb-6">
              {{
                tr(
                  'index_empty_pending_desc',
                  'You have athletes waiting for approval. Review them to start coaching.'
                )
              }}
            </p>
            <UButton
              color="primary"
              size="lg"
              to="/coaching/athletes"
              :label="tr('index_empty_pending_cta', 'Review pending requests')"
            />
          </template>
          <template v-else>
            <h2 class="text-base font-semibold text-highlighted">
              {{ tr('index_empty_title', 'Connect Your First Athlete') }}
            </h2>
            <p class="text-muted max-w-sm mx-auto mb-6">
              {{
                tr(
                  'index_empty_desc',
                  'Connecting athletes allows you to track their weekly compliance and live activity feed.'
                )
              }}
            </p>
            <UButton
              color="primary"
              size="lg"
              to="/coaching/athletes"
              :label="tr('index_empty_cta', 'Go to Athletes')"
            />
          </template>
        </div>

        <!-- 2. Main Strategic Grid -->
        <div v-else class="space-y-8">
          <div class="grid grid-cols-1 lg:grid-cols-3 gap-3 lg:gap-8 items-start">
            <!-- Weekly Compliance (2/3) -->
            <div class="lg:col-span-2">
              <CoachingWeeklyCompliance
                :athletes="overviewData.athletes"
                :week-days="overviewData.weekDays"
              />
            </div>

            <!-- Recent Activity (1/3) -->
            <div class="h-full">
              <CoachingActivityFeed :feed="overviewData.feed" />
            </div>
          </div>

          <!-- 3. Full Roster Grid (Original Element) -->
          <div class="space-y-4">
            <div class="flex items-center justify-between px-1 sm:px-0">
              <h2 class="text-lg font-semibold text-highlighted">
                {{ tr('index_roster_title', 'Your Roster') }}
              </h2>
              <UButton
                variant="link"
                color="primary"
                to="/coaching/athletes"
                :label="tr('index_manage_roster', 'Manage Roster')"
                icon="i-ph-arrow-right-bold"
                trailing
              />
            </div>

            <div
              class="grid grid-cols-1 gap-3 sm:grid-cols-2 sm:gap-4 xl:grid-cols-3 2xl:grid-cols-4"
            >
              <UCard
                v-for="athlete in overviewData.athletes.slice(0, 8)"
                :key="athlete.id"
                v-press
                class="hover:ring-2 hover:ring-primary transition-all cursor-pointer group"
                :ui="mobileStatCardUi"
                @click="
                  () => {
                    void router.push(`/coaching/athletes/${athlete.id}`)
                  }
                "
              >
                <div class="flex items-center gap-3">
                  <UAvatar :src="athlete.image" :alt="athlete.name" size="md" />
                  <div class="flex-1 min-w-0">
                    <p
                      class="line-clamp-2 break-words text-sm font-semibold transition-colors group-hover:text-primary"
                    >
                      {{ athlete.name }}
                    </p>
                    <div
                      class="flex gap-1 mt-1"
                      role="img"
                      :aria-label="athlete.compliance.slice(-5).map(getStatusText).join(', ')"
                    >
                      <div
                        v-for="(day, idx) in athlete.compliance.slice(-5)"
                        :key="idx"
                        class="w-1.5 h-1.5 rounded-full"
                        :class="getMiniStatusClass(day.status)"
                      />
                    </div>
                  </div>
                  <UIcon name="i-ph-caret-right-bold" class="w-4 h-4 text-dimmed" />
                </div>
              </UCard>
            </div>
          </div>
        </div>
      </div>
    </template>
  </UDashboardPanel>
</template>

<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'
  import { mobileStatCardUi } from '~/utils/mobile-surface-ui'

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

  const router = useRouter()
  const toast = useToast()
  const loading = ref(true)
  const pendingRequestCount = ref(0)
  const overviewData = ref<any>({
    athletes: [],
    feed: [],
    weekDays: []
  })

  async function fetchData() {
    loading.value = true
    try {
      const data = await $fetch<any, string & {}>('/api/coaching/overview')
      overviewData.value = data
      pendingRequestCount.value =
        typeof (data as any)?.pendingRequestCount === 'number'
          ? (data as any).pendingRequestCount
          : 0

      if (overviewData.value.athletes.length === 0 && pendingRequestCount.value === 0) {
        try {
          const requests = await $fetch<any, string & {}>('/api/coaching/athletes/requests')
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
      console.error(e)
      toast.add({ title: t.value('index_toast_load_failed'), color: 'error' })
    } finally {
      loading.value = false
    }
  }

  function getStatusText(day: { status: string }) {
    if (day.status === 'completed') return t.value('compliance_completed_as_planned')
    if (day.status === 'partially_completed') return t.value('compliance_partially_completed')
    if (day.status === 'unscheduled_completed') return t.value('compliance_unscheduled')
    if (day.status === 'missed') return t.value('compliance_missed_workout')
    if (day.status === 'planned') return t.value('compliance_planned_workout')
    return t.value('compliance_no_activity')
  }

  function getMiniStatusClass(status: string) {
    if (status === 'completed' || status === 'unscheduled_completed') return 'bg-success'
    if (status === 'partially_completed') return 'bg-data-amber'
    if (status === 'missed') return 'bg-data-orange'
    if (status === 'planned') return 'bg-data-blue'
    return 'bg-accented'
  }

  onMounted(fetchData)
</script>
