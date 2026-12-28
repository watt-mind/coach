<script setup lang="ts">
  import { Chart as ChartJS, ArcElement, Tooltip, Legend } from 'chart.js'
  import { Pie } from 'vue-chartjs'

  ChartJS.register(ArcElement, Tooltip, Legend)

  const { tr } = useAdminStatsI18n()

  definePageMeta({
    layout: 'admin',
    middleware: ['auth', 'admin']
  })

  const { data: stats, pending } = await useFetch('/api/admin/stats/users')

  useHead({
    title: () => tr('users_meta_title', 'User Statistics')
  })

  const countryChartLabel = computed(() =>
    tr('users_country_chart', 'Pie chart of users by country')
  )
  const checkinsChartLabel = computed(() =>
    tr('users_checkins_chart', 'Bar chart of daily check-ins over the last 30 days')
  )

  const pieOptions = {
    responsive: true,
    maintainAspectRatio: false,
    plugins: {
      legend: {
        position: 'right' as const,
        labels: {
          boxWidth: 12
        }
      }
    }
  }

  const getCountryColor = createSeriesColors()

  const countryChartData = computed(() => {
    if (!stats.value?.usersByCountry) return { labels: [], datasets: [] }
    // Sorted by count: the largest nine get a slice each, the rest share one.
    const countries = stats.value.usersByCountry.map((c: any) => ({
      name: String(c.country),
      count: Number(c.count)
    }))
    const slices = countries.slice(0, 9)
    const rest = countries.slice(9)
    if (rest.length) {
      slices.push({ name: 'Other', count: rest.reduce((sum, c) => sum + c.count, 0) })
    }
    return {
      labels: slices.map((c) => c.name),
      datasets: [
        {
          backgroundColor: slices.map((c) => getCountryColor(c.name)),
          data: slices.map((c) => c.count)
        }
      ]
    }
  })
</script>

<template>
  <UDashboardPanel>
    <template #header>
      <UDashboardNavbar title="User Statistics">
        <template #leading>
          <UButton
            to="/admin/stats"
            icon="i-ph-arrow-left-bold"
            color="neutral"
            variant="ghost"
            aria-label="Back to admin stats"
          />
        </template>
      </UDashboardNavbar>
    </template>

    <template #body>
      <div class="space-y-6">
        <div v-if="pending" class="flex items-center justify-center p-12">
          <UIcon name="i-ph-circle-notch-bold" class="animate-spin h-8 w-8 text-muted" />
        </div>

        <template v-else>
          <!-- Top Level Cards -->
          <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
            <UCard>
              <div class="text-center">
                <div class="text-xs font-medium text-muted mb-1">Total Users</div>
                <div class="text-3xl font-semibold">{{ stats?.activity.totalUsers }}</div>
              </div>
            </UCard>
            <UCard>
              <div class="text-center">
                <div
                  class="flex items-center justify-center gap-1 text-xs font-medium text-muted mb-1"
                >
                  Active (30d)
                  <UTooltip text="Users who logged at least one workout in the last 30 days">
                    <UIcon name="i-ph-info-bold" class="w-3.5 h-3.5 text-muted" />
                  </UTooltip>
                </div>
                <div class="text-3xl font-semibold">{{ stats?.activity.activeLast30Days }}</div>
              </div>
            </UCard>
            <UCard>
              <div class="text-center">
                <div
                  class="flex items-center justify-center gap-1 text-xs font-medium text-muted mb-1"
                >
                  Recurring
                  <UTooltip text="Users with LLM activity on 3+ distinct days in the last 7 days">
                    <UIcon name="i-ph-info-bold" class="w-3.5 h-3.5 text-muted" />
                  </UTooltip>
                </div>
                <div class="text-3xl font-semibold">{{ stats?.activity.recurringUsers }}</div>
              </div>
            </UCard>
            <UCard>
              <div class="text-center">
                <div
                  class="flex items-center justify-center gap-1 text-xs font-medium text-muted mb-1"
                >
                  Inactive
                  <UTooltip text="Users who have not logged a workout in the last 30 days">
                    <UIcon name="i-ph-info-bold" class="w-3.5 h-3.5 text-muted" />
                  </UTooltip>
                </div>
                <div class="text-3xl font-semibold">{{ stats?.activity.inactiveUsers }}</div>
              </div>
            </UCard>
            <UCard>
              <div class="text-center">
                <div
                  class="flex items-center justify-center gap-1 text-xs font-medium text-muted mb-1"
                >
                  Retention
                  <UTooltip
                    text="Percentage of total users who are active (logged a workout in the last 30 days)"
                  >
                    <UIcon name="i-ph-info-bold" class="w-3.5 h-3.5 text-muted" />
                  </UTooltip>
                </div>
                <div class="text-3xl font-semibold">
                  {{ stats?.activity.retentionRate.toFixed(1) }}%
                </div>
              </div>
            </UCard>
          </div>

          <!-- Daily Charts -->
          <div class="grid grid-cols-1 lg:grid-cols-3 gap-6">
            <UCard>
              <template #header>
                <div class="flex justify-between items-center">
                  <h2 class="text-lg font-semibold tracking-tight text-highlighted">New Users</h2>
                  <span class="text-xs text-muted">Last 30 Days</span>
                </div>
              </template>
              <div class="h-48">
                <div v-if="stats" class="flex items-end justify-between h-full pt-4 gap-1">
                  <div
                    v-for="day in stats.activity.usersByDay"
                    :key="day.date"
                    class="group relative flex-1 bg-data-purple rounded-t transition-all hover:opacity-80"
                    :style="{
                      height: `${(day.count / (Math.max(...stats.activity.usersByDay.map((d: any) => d.count)) || 1)) * 100}%`
                    }"
                  >
                    <div
                      class="absolute bottom-full left-1/2 -translate-x-1/2 mb-2 hidden group-hover:block bg-inverted text-inverted text-xs rounded px-2 py-1 whitespace-nowrap z-10"
                    >
                      {{ day.date }}: {{ day.count }} users
                    </div>
                  </div>
                </div>
              </div>
            </UCard>

            <UCard>
              <template #header>
                <div class="flex justify-between items-center">
                  <h2 class="text-lg font-semibold tracking-tight text-highlighted">
                    Active Users
                  </h2>
                  <span class="text-xs text-muted">Last 30 Days</span>
                </div>
              </template>
              <div class="h-48">
                <div v-if="stats" class="flex items-end justify-between h-full pt-4 gap-1">
                  <div
                    v-for="day in stats.activity.activeUsersByDay"
                    :key="day.date"
                    class="group relative flex-1 bg-data-amber rounded-t transition-all hover:opacity-80"
                    :style="{
                      height: `${(day.count / (Math.max(...stats.activity.activeUsersByDay.map((d: any) => d.count)) || 1)) * 100}%`
                    }"
                  >
                    <div
                      class="absolute bottom-full left-1/2 -translate-x-1/2 mb-2 hidden group-hover:block bg-inverted text-inverted text-xs rounded px-2 py-1 whitespace-nowrap z-10"
                    >
                      {{ day.date }}: {{ day.count }} active
                    </div>
                  </div>
                </div>
              </div>
            </UCard>

            <UCard>
              <template #header>
                <div class="flex justify-between items-center">
                  <h2 class="text-lg font-semibold tracking-tight text-highlighted">
                    Daily Check-ins
                  </h2>
                  <span class="text-xs text-muted">Last 30 Days</span>
                </div>
              </template>
              <div class="h-48" role="img" :aria-label="checkinsChartLabel">
                <div v-if="stats" class="flex items-end justify-between h-full pt-4 gap-1">
                  <div
                    v-for="day in stats.activity.dailyCheckinsByDay"
                    :key="day.date"
                    class="group relative flex-1 bg-data-green rounded-t transition-all hover:opacity-80"
                    :style="{
                      height: `${(day.count / (Math.max(...stats.activity.dailyCheckinsByDay.map((d: any) => d.count)) || 1)) * 100}%`
                    }"
                  >
                    <div
                      class="absolute bottom-full left-1/2 -translate-x-1/2 mb-2 hidden group-hover:block bg-inverted text-inverted text-xs rounded px-2 py-1 whitespace-nowrap z-10"
                    >
                      {{ day.date }}: {{ day.count }} check-ins
                    </div>
                  </div>
                </div>
              </div>
            </UCard>
          </div>

          <div class="grid grid-cols-1 md:grid-cols-2 gap-6">
            <!-- Integrations -->
            <UCard>
              <template #header>
                <h3 class="font-semibold">Integrations</h3>
              </template>
              <div class="space-y-4">
                <div v-for="item in stats?.integrations" :key="item.provider" class="space-y-1">
                  <div class="flex justify-between text-sm">
                    <span class="capitalize">{{ item.provider }}</span>
                    <span class="font-semibold">{{ item.count }}</span>
                  </div>
                  <UProgress
                    :model-value="Number(item.count)"
                    :max="Math.max(Number(stats?.activity.totalUsers || 0), 1)"
                    color="primary"
                  />
                </div>
                <div v-if="!stats?.integrations.length" class="text-center text-muted py-4">
                  No integrations data
                </div>
              </div>
            </UCard>

            <!-- Sharing -->
            <UCard>
              <template #header>
                <h3 class="font-semibold">Sharing Activity</h3>
              </template>
              <div class="space-y-4">
                <div class="flex items-center justify-between p-4 bg-muted rounded-lg">
                  <span class="font-medium">Total Shared Items</span>
                  <span class="text-2xl font-semibold">{{ stats?.sharing.total }}</span>
                </div>
                <div class="space-y-2">
                  <div
                    v-for="item in stats?.sharing.byType"
                    :key="item.type"
                    class="flex justify-between text-sm border-b border-default py-2 last:border-0"
                  >
                    <span class="capitalize">{{ item.type.toLowerCase().replace('_', ' ') }}</span>
                    <span class="font-mono">{{ item.count }}</span>
                  </div>
                </div>
              </div>
            </UCard>
          </div>

          <!-- Demographics & Auth -->
          <div class="grid grid-cols-1 md:grid-cols-2 gap-6">
            <!-- Auth Providers -->
            <UCard>
              <template #header>
                <h3 class="font-semibold">Authentication Methods</h3>
              </template>
              <div class="flex gap-4 flex-wrap">
                <div
                  v-for="item in stats?.authProviders"
                  :key="item.provider"
                  class="px-4 py-2 bg-elevated rounded-lg flex flex-col items-center min-w-[100px]"
                >
                  <span class="font-semibold text-lg">{{ item.count }}</span>
                  <span class="text-xs text-muted">{{ item.provider }}</span>
                </div>
              </div>
            </UCard>

            <!-- Users by Country -->
            <UCard>
              <template #header>
                <h3 class="font-semibold">Users by Country</h3>
              </template>
              <div class="h-64 relative" role="img" :aria-label="countryChartLabel">
                <Pie :data="countryChartData" :options="pieOptions" />
              </div>
              <div class="mt-4 space-y-2 border-t border-default pt-4">
                <div
                  v-for="item in stats?.usersByCountry.slice(0, 3)"
                  :key="item.country"
                  class="flex justify-between text-xs"
                >
                  <span class="font-medium truncate">{{ item.country }}</span>
                  <span class="text-muted font-mono">{{ item.count }} users</span>
                </div>
              </div>
            </UCard>
          </div>
        </template>
      </div>
    </template>
  </UDashboardPanel>
</template>
