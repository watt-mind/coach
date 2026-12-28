<script setup lang="ts">
  definePageMeta({
    layout: 'admin',
    middleware: ['auth', 'admin']
  })

  const { data: stats } = await useFetch('/api/admin/stats')

  useHead({
    title: 'Admin Dashboard',
    meta: [{ name: 'description', content: 'Coach Watts system administration and overview.' }]
  })

  // Helper to normalize bar heights
  function getBarHeight(val: number, max: number) {
    if (!max || max === 0) return '2px'
    const pct = (val / max) * 100
    // Ensure at least a visible pixel
    return Math.max(pct, 2) + '%'
  }

  // Computed max values for scaling
  const maxUsers = computed(() => {
    if (!stats.value?.usersByDay) return 0
    return Math.max(...stats.value.usersByDay.map((d: any) => d.count))
  })

  const maxWorkouts = computed(() => {
    if (!stats.value?.workoutsByDay) return 0
    return Math.max(...stats.value.workoutsByDay.map((d: any) => d.count))
  })

  const maxAiCost = computed(() => {
    if (!stats.value?.aiCostHistory) return 0
    return Math.max(...stats.value.aiCostHistory.map((d: any) => d.cost))
  })
</script>

<template>
  <UDashboardPanel>
    <template #header>
      <UDashboardNavbar title="Admin Dashboard">
        <template #leading>
          <UDashboardSidebarCollapse />
        </template>
        <template #right>
          <ClientOnly>
            <DashboardTriggerMonitorButton />
            <NotificationDropdown />
          </ClientOnly>
        </template>
      </UDashboardNavbar>
    </template>

    <template #body>
      <div class="space-y-8">
        <div class="grid grid-cols-1 md:grid-cols-3 gap-6">
          <NuxtLink to="/admin/stats/users" class="block">
            <UCard class="hover:bg-muted transition-colors cursor-pointer">
              <template #header>
                <h3 class="text-sm font-medium text-muted">Total Users</h3>
              </template>
              <p class="text-3xl font-semibold text-highlighted">
                {{ stats?.totalUsers || 0 }}
              </p>
              <!-- Chart -->
              <div
                v-if="stats?.usersByDay"
                class="mt-4 flex h-12 items-end justify-between gap-0.5"
              >
                <div
                  v-for="(day, idx) in stats.usersByDay"
                  :key="idx"
                  class="flex-1 bg-data-blue rounded-t-sm transition-all duration-300"
                  :style="{ height: getBarHeight(day.count ?? 0, maxUsers) }"
                  :title="`${day.date}: ${day.count} users`"
                />
              </div>
            </UCard>
          </NuxtLink>

          <NuxtLink to="/admin/stats/workouts" class="block">
            <UCard class="hover:bg-muted transition-colors cursor-pointer">
              <template #header>
                <h3 class="text-sm font-medium text-muted">Total Workouts</h3>
              </template>
              <p class="text-3xl font-semibold text-highlighted">
                {{ stats?.totalWorkouts || 0 }}
              </p>
              <!-- Chart -->
              <div
                v-if="stats?.workoutsByDay"
                class="mt-4 flex h-12 items-end justify-between gap-0.5"
              >
                <div
                  v-for="(day, idx) in stats.workoutsByDay"
                  :key="idx"
                  class="flex-1 bg-data-green rounded-t-sm transition-all duration-300"
                  :style="{ height: getBarHeight(day.count ?? 0, maxWorkouts) }"
                  :title="`${day.date}: ${day.count} workouts`"
                />
              </div>
            </UCard>
          </NuxtLink>

          <NuxtLink to="/admin/stats/llm" class="block">
            <UCard class="hover:bg-muted transition-colors cursor-pointer">
              <template #header>
                <h3 class="text-sm font-medium text-muted">AI Cost (30d)</h3>
              </template>
              <p class="text-3xl font-semibold text-highlighted">
                ${{ stats?.totalAiCost30d?.toFixed(2) || '0.00' }}
              </p>
              <!-- Chart -->
              <div
                v-if="stats?.aiCostHistory"
                class="mt-4 flex h-12 items-end justify-between gap-0.5"
              >
                <div
                  v-for="(day, idx) in stats.aiCostHistory"
                  :key="idx"
                  class="flex-1 bg-data-purple rounded-t-sm transition-all duration-300"
                  :style="{ height: getBarHeight(day.cost ?? 0, maxAiCost) }"
                  :title="`${day.date}: $${(day.cost ?? 0).toFixed(4)}`"
                />
              </div>
            </UCard>
          </NuxtLink>
        </div>

        <div class="grid grid-cols-1 md:grid-cols-4 gap-4">
          <UCard>
            <div class="text-center">
              <div class="text-xs font-medium text-muted mb-1">AI Yesterday</div>
              <div class="text-xl font-semibold font-mono">
                ${{ stats?.aiCostYesterday?.toFixed(3) || '0.000' }}
              </div>
            </div>
          </UCard>
          <UCard>
            <div class="text-center">
              <div class="text-xs font-medium text-muted mb-1">AI Today</div>
              <div class="text-xl font-semibold font-mono">
                ${{ stats?.aiCostToday?.toFixed(3) || '0.000' }}
              </div>
            </div>
          </UCard>
          <UCard>
            <div class="text-center">
              <div class="text-xs font-medium text-muted mb-1">AI Forecast</div>
              <div class="text-xl font-semibold font-mono text-highlighted">
                ${{ stats?.aiCostForecastToday?.toFixed(3) || '0.000' }}
              </div>
            </div>
          </UCard>
          <UCard>
            <div class="text-center">
              <div class="text-xs font-medium text-muted mb-1">AI MTD</div>
              <div class="text-xl font-semibold font-mono text-highlighted">
                ${{ stats?.aiCostMTD?.toFixed(2) || '0.00' }}
              </div>
            </div>
          </UCard>
        </div>

        <div class="grid grid-cols-1 md:grid-cols-2 gap-6">
          <NuxtLink to="/admin/subscriptions" class="block">
            <UCard class="hover:bg-muted transition-colors">
              <template #header>
                <h3 class="text-sm font-medium text-muted">Est. Monthly Revenue</h3>
              </template>
              <p class="text-3xl font-semibold text-highlighted">
                ${{ stats?.estimatedMRR?.toFixed(2) || '0.00' }}
              </p>
              <p class="text-xs text-muted mt-2">
                Based on {{ stats?.activeSubscribers || 0 }} active subscribers
              </p>
            </UCard>
          </NuxtLink>

          <UCard>
            <template #header>
              <h3 class="text-sm font-medium text-muted">Active Subscribers</h3>
            </template>
            <p class="text-3xl font-semibold text-highlighted">
              {{ stats?.activeSubscribers || 0 }}
            </p>
            <div class="mt-2 flex gap-2">
              <UBadge color="neutral" variant="soft" size="xs">Supporter/Pro Only</UBadge>
            </div>
          </UCard>
        </div>

        <div class="grid grid-cols-1 md:grid-cols-2 gap-6">
          <UCard>
            <template #header>
              <h2 class="text-xl font-semibold tracking-tight">Recent Premium Users</h2>
            </template>
            <div class="space-y-3">
              <div
                v-for="user in stats?.recentPremiumUsers"
                :key="user.id"
                class="flex items-center justify-between text-sm border-b border-default pb-2 last:border-0 last:pb-0"
              >
                <div>
                  <div class="font-medium text-highlighted">
                    {{ user.name || 'Unknown' }}
                  </div>
                  <div class="text-xs text-muted">{{ user.email }}</div>
                </div>
                <div class="text-right">
                  <UBadge
                    :color="user.subscriptionTier === 'PRO' ? 'primary' : 'neutral'"
                    variant="soft"
                    size="xs"
                  >
                    {{ user.subscriptionTier }}
                  </UBadge>
                  <div class="text-2xs text-muted mt-0.5">{{ user.subscriptionStatus }}</div>
                </div>
              </div>
              <div v-if="!stats?.recentPremiumUsers?.length" class="text-center text-muted py-4">
                No premium users found
              </div>
            </div>
          </UCard>

          <UCard>
            <template #header>
              <div class="flex justify-between items-center">
                <h2 class="text-xl font-semibold tracking-tight">System Status</h2>
                <UButton
                  to="/admin/debug/env"
                  label="Debug Info"
                  variant="ghost"
                  color="neutral"
                  size="xs"
                />
              </div>
            </template>
            <div class="space-y-4">
              <NuxtLink
                to="/admin/debug/database"
                class="flex justify-between items-center hover:bg-muted -mx-2 px-2 py-1 rounded transition-colors group"
              >
                <span class="text-sm">Database</span>
                <div class="flex items-center gap-2">
                  <span
                    class="px-2 py-1 rounded text-xs font-semibold"
                    :class="
                      stats?.systemStatus?.database === 'Online'
                        ? 'bg-success/10 text-success'
                        : 'bg-error/10 text-error'
                    "
                  >
                    {{ stats?.systemStatus?.database || 'Checking...' }}
                  </span>
                  <UIcon
                    name="i-ph-caret-right-bold"
                    class="w-4 h-4 text-muted group-hover:text-toned"
                  />
                </div>
              </NuxtLink>
              <NuxtLink
                to="/admin/debug/trigger"
                class="flex justify-between items-center hover:bg-muted -mx-2 px-2 py-1 rounded transition-colors group"
              >
                <span class="text-sm">Trigger.dev</span>
                <div class="flex items-center gap-2">
                  <span
                    class="px-2 py-1 rounded text-xs font-semibold"
                    :class="
                      stats?.systemStatus?.trigger === 'Connected'
                        ? 'bg-success/10 text-success'
                        : 'bg-warning/10 text-warning'
                    "
                  >
                    {{ stats?.systemStatus?.trigger || 'Checking...' }}
                  </span>
                  <UIcon
                    name="i-ph-caret-right-bold"
                    class="w-4 h-4 text-muted group-hover:text-toned"
                  />
                </div>
              </NuxtLink>
              <NuxtLink
                to="/admin/queues"
                class="flex justify-between items-center hover:bg-muted -mx-2 px-2 py-1 rounded transition-colors group"
              >
                <span class="text-sm">BullMQ Queues</span>
                <div class="flex items-center gap-2">
                  <span
                    class="px-2 py-1 rounded text-xs font-semibold"
                    :class="
                      stats?.systemStatus?.queues === 'Running'
                        ? 'bg-success/10 text-success'
                        : 'bg-error/10 text-error'
                    "
                  >
                    {{ stats?.systemStatus?.queues || 'Checking...' }}
                  </span>
                  <UIcon
                    name="i-ph-caret-right-bold"
                    class="w-4 h-4 text-muted group-hover:text-toned"
                  />
                </div>
              </NuxtLink>
              <NuxtLink
                to="/admin/stats/llm/quotas"
                class="flex justify-between items-center hover:bg-muted -mx-2 px-2 py-1 rounded transition-colors group"
              >
                <span class="text-sm">LLM Quotas</span>
                <div class="flex items-center gap-2">
                  <span
                    class="px-2 py-1 rounded text-xs font-semibold"
                    :class="
                      (stats?.systemStatus?.nearLimitUsers ?? 0) > 0
                        ? 'bg-warning/10 text-warning'
                        : 'bg-success/10 text-success'
                    "
                  >
                    {{ stats?.systemStatus?.nearLimitUsers ?? 0 }} near limit
                  </span>
                  <UIcon
                    name="i-ph-caret-right-bold"
                    class="w-4 h-4 text-muted group-hover:text-toned"
                  />
                </div>
              </NuxtLink>
            </div>
          </UCard>
        </div>
      </div>
    </template>
  </UDashboardPanel>
</template>
