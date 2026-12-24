<script setup lang="ts">
  const { tr } = useAdminStatsI18n()

  definePageMeta({
    layout: 'admin',
    middleware: ['auth', 'admin']
  })

  interface StatItem {
    date: string
    count: number
    cost?: number
  }

  interface SystemStats {
    totalUsers: number
    totalWorkouts: number
    totalAiCost: number
    totalAiCalls: number
    aiSuccessRate: number
    avgAiCostPerCall: number
    workoutsByDay: StatItem[]
    avgWorkoutsPerDay: number
    aiCostHistory: (StatItem & { cost: number })[]
    usersByDay: StatItem[]
    activeUsersByDay: StatItem[]
    totalUsersLast30Days: number
  }

  // Forwards the visitor's cookies during server rendering; plain $fetch does not (401 on reload).
  const requestFetch = useRequestFetch() as any
  const { data: stats, pending } = (await useAsyncData<SystemStats>('admin-stats', () =>
    requestFetch('/api/admin/stats')
  )) as any

  const chartOptions = {
    responsive: true,
    maintainAspectRatio: false,
    plugins: {
      legend: {
        display: false
      }
    }
  }

  const workoutChartData = computed(() => {
    if (!stats.value?.workoutsByDay) return { labels: [], datasets: [] }

    return {
      labels: stats.value.workoutsByDay.map((d: any) => d.date),
      datasets: [
        {
          label: 'Workouts',
          data: stats.value.workoutsByDay.map((d: any) => d.count),
          backgroundColor: '#3b82f6',
          borderRadius: 4
        }
      ]
    }
  })

  const aiCostChartData = computed(() => {
    if (!stats.value?.aiCostHistory) return { labels: [], datasets: [] }

    return {
      labels: stats.value.aiCostHistory.map((d: any) => d.date),
      datasets: [
        {
          label: 'Cost ($)',
          data: stats.value.aiCostHistory.map((d: any) => d.cost),
          borderColor: '#10b981',
          backgroundColor: '#10b98133',
          fill: true,
          tension: 0.4
        }
      ]
    }
  })

  useHead({
    title: () => tr('meta_title', 'System Statistics'),
    meta: [
      {
        name: 'description',
        content: () =>
          tr('meta_description', 'Coach Watts system-wide statistics and AI cost analysis.')
      }
    ]
  })
</script>

<template>
  <UDashboardPanel>
    <template #header>
      <UDashboardNavbar :title="tr('nav_title', 'Application Statistics')">
        <template #leading>
          <UDashboardSidebarCollapse />
        </template>
      </UDashboardNavbar>
    </template>

    <template #body>
      <div class="p-6 space-y-8">
        <!-- Navigation Cards -->
        <div class="grid grid-cols-2 md:grid-cols-5 gap-4">
          <NuxtLink to="/admin/stats/users" class="block">
            <UCard
              class="h-full hover:bg-gray-50 dark:hover:bg-gray-800/50 transition-colors cursor-pointer"
            >
              <div class="flex flex-col items-center justify-center py-2 gap-2">
                <UIcon name="i-ph-users-bold" class="w-8 h-8 text-purple-500" />
                <span class="font-semibold text-sm">{{ tr('nav_users', 'Users') }}</span>
              </div>
            </UCard>
          </NuxtLink>
          <NuxtLink to="/admin/stats/llm" class="block">
            <UCard
              class="h-full hover:bg-gray-50 dark:hover:bg-gray-800/50 transition-colors cursor-pointer"
            >
              <div class="flex flex-col items-center justify-center py-2 gap-2">
                <UIcon name="i-ph-brain-bold" class="w-8 h-8 text-emerald-500" />
                <span class="font-semibold text-sm">{{ tr('nav_llm', 'LLM Intelligence') }}</span>
              </div>
            </UCard>
          </NuxtLink>
          <NuxtLink to="/admin/stats/webhooks" class="block">
            <UCard
              class="h-full hover:bg-gray-50 dark:hover:bg-gray-800/50 transition-colors cursor-pointer"
            >
              <div class="flex flex-col items-center justify-center py-2 gap-2">
                <UIcon name="i-ph-webhooks-logo-bold" class="w-8 h-8 text-amber-500" />
                <span class="font-semibold text-sm">{{ tr('nav_webhooks', 'Webhooks') }}</span>
              </div>
            </UCard>
          </NuxtLink>
          <NuxtLink to="/admin/stats/workouts" class="block">
            <UCard
              class="h-full hover:bg-gray-50 dark:hover:bg-gray-800/50 transition-colors cursor-pointer"
            >
              <div class="flex flex-col items-center justify-center py-2 gap-2">
                <UIcon name="i-ph-pulse-bold" class="w-8 h-8 text-blue-500" />
                <span class="font-semibold text-sm">{{ tr('nav_workouts', 'Workouts') }}</span>
              </div>
            </UCard>
          </NuxtLink>
          <NuxtLink to="/admin/stats/tickets" class="block">
            <UCard
              class="h-full hover:bg-gray-50 dark:hover:bg-gray-800/50 transition-colors cursor-pointer"
            >
              <div class="flex flex-col items-center justify-center py-2 gap-2">
                <UIcon name="i-ph-ticket-bold" class="w-8 h-8 text-rose-500" />
                <span class="font-semibold text-sm">{{ tr('nav_tickets', 'Tickets') }}</span>
              </div>
            </UCard>
          </NuxtLink>
          <NuxtLink to="/admin/stats/developers" class="block">
            <UCard
              class="h-full hover:bg-gray-50 dark:hover:bg-gray-800/50 transition-colors cursor-pointer"
            >
              <div class="flex flex-col items-center justify-center py-2 gap-2">
                <UIcon name="i-ph-code-bold" class="w-8 h-8 text-gray-500" />
                <span class="font-semibold text-sm">{{ tr('nav_developers', 'Developers') }}</span>
              </div>
            </UCard>
          </NuxtLink>
        </div>

        <div v-if="pending" class="flex items-center justify-center p-12">
          <UIcon name="i-ph-circle-notch-bold" class="animate-spin h-8 w-8 text-gray-400" />
        </div>

        <template v-else>
          <!-- KPI Summary Cards -->
          <div class="grid grid-cols-1 md:grid-cols-4 lg:grid-cols-5 gap-6">
            <UCard class="bg-blue-50/50 dark:bg-blue-900/10">
              <div class="text-center">
                <div class="text-xs font-bold text-blue-500 uppercase tracking-widest mb-1">
                  {{ tr('kpi_avg_workouts_day', 'Avg Workouts/Day') }}
                </div>
                <div class="text-2xl font-bold">
                  {{ stats?.avgWorkoutsPerDay?.toFixed(1) || 0 }}
                </div>
              </div>
            </UCard>
            <UCard class="bg-purple-50/50 dark:bg-purple-900/10">
              <div class="text-center">
                <div class="text-xs font-bold text-purple-500 uppercase tracking-widest mb-1">
                  {{ tr('kpi_users_joined_30d', 'Users Joined (30d)') }}
                </div>
                <div class="text-2xl font-bold">{{ stats?.totalUsersLast30Days || 0 }}</div>
              </div>
            </UCard>
            <UCard class="bg-emerald-50/50 dark:bg-emerald-900/10">
              <div class="text-center">
                <div class="text-xs font-bold text-emerald-500 uppercase tracking-widest mb-1">
                  {{ tr('kpi_avg_ai_cost', 'Avg AI Cost/Call') }}
                </div>
                <div class="text-2xl font-bold">
                  ${{ stats?.avgAiCostPerCall?.toFixed(4) || 0 }}
                </div>
              </div>
            </UCard>
            <UCard class="bg-amber-50/50 dark:bg-amber-900/10">
              <div class="text-center">
                <div class="text-xs font-bold text-amber-500 uppercase tracking-widest mb-1">
                  {{ tr('kpi_success_rate', 'Success Rate') }}
                </div>
                <div class="text-2xl font-bold">{{ stats?.aiSuccessRate?.toFixed(1) || 0 }}%</div>
              </div>
            </UCard>
            <UCard class="bg-purple-50/50 dark:bg-purple-900/10">
              <div class="text-center">
                <div class="text-xs font-bold text-purple-500 uppercase tracking-widest mb-1">
                  {{ tr('kpi_total_ai_calls', 'Total AI Calls') }}
                </div>
                <div class="text-2xl font-bold">{{ stats?.totalAiCalls || 0 }}</div>
              </div>
            </UCard>
          </div>

          <!-- Charts -->
          <div class="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <UCard>
              <template #header>
                <div class="flex justify-between items-center">
                  <h2 class="text-lg font-bold uppercase tracking-tight">
                    {{ tr('chart_workouts_per_day', 'Workouts Per Day') }}
                  </h2>
                  <span class="text-xs text-gray-500">{{
                    tr('chart_last_30_days', 'Last 30 Days')
                  }}</span>
                </div>
              </template>
              <div class="h-64">
                <!-- Bar chart component placeholder - assuming Bar is available or used like in other pages -->
                <div v-if="stats" class="flex items-end justify-between h-full pt-4 gap-1">
                  <div
                    v-for="day in stats.workoutsByDay"
                    :key="day.date"
                    class="group relative flex-1 bg-blue-500 rounded-t transition-all hover:bg-blue-600"
                    :style="{
                      height: `${(day.count / (Math.max(...stats.workoutsByDay.map((d: any) => d.count)) || 1)) * 100}%`
                    }"
                  >
                    <div
                      class="absolute bottom-full left-1/2 -translate-x-1/2 mb-2 hidden group-hover:block bg-gray-900 text-white text-xs rounded px-2 py-1 whitespace-nowrap z-10"
                    >
                      {{
                        tr('chart_workouts_tooltip', '{date}: {count} workouts', {
                          date: day.date,
                          count: day.count
                        })
                      }}
                    </div>
                  </div>
                </div>
              </div>
            </UCard>

            <UCard>
              <template #header>
                <div class="flex justify-between items-center">
                  <h2 class="text-lg font-bold uppercase tracking-tight">
                    {{ tr('chart_ai_cost_trends', 'AI Cost Trends') }}
                  </h2>
                  <span class="text-xs text-gray-500">{{
                    tr('chart_last_30_days', 'Last 30 Days')
                  }}</span>
                </div>
              </template>
              <div class="h-64">
                <div v-if="stats" class="flex items-end justify-between h-full pt-4 gap-1">
                  <div
                    v-for="day in stats.aiCostHistory"
                    :key="day.date"
                    class="group relative flex-1 bg-emerald-500 rounded-t transition-all hover:bg-emerald-600"
                    :style="{
                      height: `${(day.cost / (Math.max(...stats.aiCostHistory.map((d: any) => d.cost)) || 0.01)) * 100}%`
                    }"
                  >
                    <div
                      class="absolute bottom-full left-1/2 -translate-x-1/2 mb-2 hidden group-hover:block bg-gray-900 text-white text-xs rounded px-2 py-1 whitespace-nowrap z-10"
                    >
                      {{ day.date }}: ${{ day.cost.toFixed(4) }}
                    </div>
                  </div>
                </div>
              </div>
            </UCard>
          </div>

          <div class="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <UCard>
              <template #header>
                <div class="flex justify-between items-center">
                  <h2 class="text-lg font-bold uppercase tracking-tight">
                    {{ tr('chart_new_users_per_day', 'New Users Per Day') }}
                  </h2>
                  <span class="text-xs text-gray-500">{{
                    tr('chart_last_30_days', 'Last 30 Days')
                  }}</span>
                </div>
              </template>
              <div class="h-64">
                <div v-if="stats" class="flex items-end justify-between h-full pt-4 gap-1">
                  <div
                    v-for="day in stats.usersByDay"
                    :key="day.date"
                    class="group relative flex-1 bg-purple-500 rounded-t transition-all hover:bg-purple-600"
                    :style="{
                      height: `${(day.count / (Math.max(...stats.usersByDay.map((d: any) => d.count)) || 1)) * 100}%`
                    }"
                  >
                    <div
                      class="absolute bottom-full left-1/2 -translate-x-1/2 mb-2 hidden group-hover:block bg-gray-900 text-white text-xs rounded px-2 py-1 whitespace-nowrap z-10"
                    >
                      {{
                        tr('chart_users_tooltip', '{date}: {count} users', {
                          date: day.date,
                          count: day.count
                        })
                      }}
                    </div>
                  </div>
                </div>
              </div>
            </UCard>

            <UCard>
              <template #header>
                <div class="flex justify-between items-center">
                  <h2 class="text-lg font-bold uppercase tracking-tight">
                    {{ tr('chart_active_users_per_day', 'Active Users Per Day') }}
                  </h2>
                  <span class="text-xs text-gray-500">{{
                    tr('chart_last_30_days', 'Last 30 Days')
                  }}</span>
                </div>
              </template>
              <div class="h-64">
                <div v-if="stats" class="flex items-end justify-between h-full pt-4 gap-1">
                  <div
                    v-for="day in stats.activeUsersByDay"
                    :key="day.date"
                    class="group relative flex-1 bg-amber-500 rounded-t transition-all hover:bg-amber-600"
                    :style="{
                      height: `${(day.count / (Math.max(...stats.activeUsersByDay.map((d: any) => d.count)) || 1)) * 100}%`
                    }"
                  >
                    <div
                      class="absolute bottom-full left-1/2 -translate-x-1/2 mb-2 hidden group-hover:block bg-gray-900 text-white text-xs rounded px-2 py-1 whitespace-nowrap z-10"
                    >
                      {{
                        tr('chart_active_tooltip', '{date}: {count} active', {
                          date: day.date,
                          count: day.count
                        })
                      }}
                    </div>
                  </div>
                </div>
              </div>
            </UCard>
          </div>
        </template>
      </div>
    </template>
  </UDashboardPanel>
</template>
