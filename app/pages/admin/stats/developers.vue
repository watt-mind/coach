<script setup lang="ts">
  import {
    Chart as ChartJS,
    Tooltip,
    Legend,
    BarElement,
    CategoryScale,
    LinearScale
  } from 'chart.js'
  import { Bar } from 'vue-chartjs'

  ChartJS.register(Tooltip, Legend, BarElement, CategoryScale, LinearScale)

  definePageMeta({
    layout: 'admin',
    middleware: ['auth', 'admin']
  })

  const { data: stats, pending } = await useFetch('/api/admin/stats/developers')

  useHead({
    title: 'Developer Stats'
  })

  const stackedBarOptions = {
    responsive: true,
    maintainAspectRatio: false,
    plugins: {
      legend: {
        display: true,
        position: 'bottom' as const,
        labels: {
          boxWidth: 12,
          padding: 15
        }
      }
    },
    scales: {
      x: {
        stacked: true,
        grid: {
          display: false
        }
      },
      y: {
        stacked: true,
        beginAtZero: true,
        ticks: {
          precision: 0
        }
      }
    }
  }

  const getAppColor = (appId: string) => {
    let hash = 0
    for (let i = 0; i < appId.length; i++) {
      hash = appId.charCodeAt(i) + ((hash << 5) - hash)
    }
    const c = (hash & 0x00ffffff).toString(16).toUpperCase()
    return '#' + '00000'.substring(0, 6 - c.length) + c
  }

  const dailyAuthorizationsChartData = computed(() => {
    if (!stats.value?.dailyAuthorizations) return { labels: [], datasets: [] }

    const data = stats.value.dailyAuthorizations
    const dates = [...new Set(data.map((d: any) => d.date))].sort()
    const apps = [...new Set(data.map((d: any) => d.appId))]

    return {
      labels: dates.map((d: any) =>
        new Date(d!).toLocaleDateString(undefined, {
          month: 'short',
          day: 'numeric',
          timeZone: 'UTC'
        })
      ),
      datasets: apps.map((appId: any) => {
        const appName = data.find((d: any) => d.appId === appId)?.appName || appId
        return {
          label: appName,
          backgroundColor: getAppColor(appId),
          data: dates.map((date: any) => {
            const entry = data.find((d: any) => d.date === date && d.appId === appId)
            return entry ? entry.count : 0
          })
        }
      })
    }
  })
</script>

<template>
  <UDashboardPanel>
    <template #header>
      <UDashboardNavbar title="Developer Platform Stats">
        <template #leading>
          <UButton
            aria-label="Back"
            to="/admin/stats"
            icon="i-ph-arrow-left-bold"
            color="neutral"
            variant="ghost"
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
          <!-- KPI Cards -->
          <div class="grid grid-cols-1 md:grid-cols-3 gap-6">
            <UCard>
              <template #header>
                <div class="flex items-center gap-2">
                  <UIcon name="i-ph-key-bold" class="w-5 h-5" />
                  <h3 class="font-semibold">API Keys</h3>
                </div>
              </template>
              <div class="flex justify-between items-end">
                <div>
                  <div class="text-3xl font-semibold">{{ stats?.apiKeys.total }}</div>
                  <div class="text-sm text-muted">Total Issued</div>
                  <div class="text-xs text-toned mt-1">
                    {{ stats?.apiKeys.uniqueUsers }} unique users
                  </div>
                </div>
                <div class="text-right">
                  <div class="text-xl font-semibold text-highlighted">
                    {{ stats?.apiKeys.activeLast30Days }}
                  </div>
                  <div class="text-xs text-muted">Active (30d)</div>
                </div>
              </div>
            </UCard>

            <!-- OAuth Apps -->
            <UCard>
              <template #header>
                <div class="flex items-center gap-2">
                  <UIcon name="i-ph-package-bold" class="w-5 h-5" />
                  <h3 class="font-semibold">OAuth Apps</h3>
                </div>
              </template>
              <div class="flex justify-between items-end">
                <div>
                  <div class="text-3xl font-semibold">{{ stats?.oauthApps.total }}</div>
                  <div class="text-sm text-muted">Registered Apps</div>
                  <div class="text-xs text-info mt-1">
                    {{ stats?.oauthApps.uniqueDevelopers }} developers
                  </div>
                </div>
                <div class="text-right">
                  <div class="text-xl font-semibold text-highlighted">
                    {{ stats?.oauthApps.public }}
                  </div>
                  <div class="text-xs text-muted">Public Listings</div>
                </div>
              </div>
            </UCard>

            <!-- OAuth Tokens -->
            <UCard>
              <template #header>
                <div class="flex items-center gap-2">
                  <UIcon name="i-ph-shield-check-bold" class="w-5 h-5" />
                  <h3 class="font-semibold">User Authorizations</h3>
                </div>
              </template>
              <div class="flex justify-between items-end">
                <div>
                  <div class="text-3xl font-semibold">{{ stats?.oauthTokens.total }}</div>
                  <div class="text-sm text-muted">Total Grants</div>
                </div>
                <div class="text-right">
                  <div class="text-xl font-semibold text-highlighted">
                    {{ stats?.oauthTokens.activeLast30Days }}
                  </div>
                  <div class="text-xs text-muted">Active Sessions (30d)</div>
                </div>
              </div>
            </UCard>
          </div>

          <!-- Daily Authorizations Chart -->
          <UCard>
            <template #header>
              <div class="flex items-center justify-between">
                <h3 class="font-semibold">Daily User Authorizations per App</h3>
                <div class="text-xs text-muted">Last 30 days</div>
              </div>
            </template>
            <div v-if="stats?.dailyAuthorizations?.length" class="h-80 relative">
              <Bar :data="dailyAuthorizationsChartData" :options="stackedBarOptions" />
            </div>
            <div v-else class="h-80 flex items-center justify-center text-muted text-sm">
              No authorizations recorded in the last 30 days.
            </div>
          </UCard>

          <!-- OAuth Applications Table -->
          <UCard>
            <template #header>
              <div class="flex items-center justify-between">
                <h3 class="font-semibold">Registered OAuth Applications</h3>
                <UBadge color="neutral" variant="soft"
                  >{{ stats?.oauthApps.list.length }} apps</UBadge
                >
              </div>
            </template>

            <div class="overflow-x-auto">
              <table class="min-w-full divide-y divide-default">
                <thead>
                  <tr class="text-left text-xs text-muted bg-muted">
                    <th class="py-3 px-4">Application</th>
                    <th class="py-3 px-4">Owner</th>
                    <th class="py-3 px-4">Created</th>
                    <th class="py-3 px-4 text-center">Status</th>
                    <th class="py-3 px-4 text-right">Users</th>
                    <th class="py-3 px-4 text-right">Tokens</th>
                  </tr>
                </thead>
                <tbody class="divide-y divide-default">
                  <tr
                    v-for="app in stats?.oauthApps.list"
                    :key="app.id"
                    class="hover:bg-muted transition-colors"
                  >
                    <td class="py-3 px-4">
                      <NuxtLink
                        :to="`/admin/oauth/apps/${app.id}`"
                        class="flex items-center gap-3 group"
                      >
                        <UAvatar
                          :src="app.logoUrl ?? undefined"
                          :alt="app.name"
                          size="sm"
                          :icon="!app.logoUrl ? 'i-ph-package-bold' : undefined"
                        />
                        <div>
                          <div
                            class="font-medium text-highlighted group-hover:text-primary transition-colors"
                          >
                            {{ app.name }}
                          </div>
                          <div class="text-xs text-muted truncate max-w-[200px]">
                            {{ app.description || 'No description' }}
                          </div>
                        </div>
                      </NuxtLink>
                    </td>
                    <td class="py-3 px-4 text-sm">
                      <NuxtLink
                        :to="`/admin/users/${app.ownerId}`"
                        class="text-highlighted hover:text-primary transition-colors"
                        >{{ app.owner.name }}</NuxtLink
                      >
                      <div class="text-xs text-muted">{{ app.owner.email }}</div>
                    </td>
                    <td class="py-3 px-4 text-sm text-muted whitespace-nowrap">
                      {{ new Date(app.createdAt).toLocaleDateString() }}
                    </td>
                    <td class="py-3 px-4 text-center">
                      <div class="flex items-center justify-center gap-2">
                        <UTooltip text="Public Listing">
                          <UIcon
                            :name="app.isPublic ? 'i-ph-globe-bold' : 'i-ph-lock-simple-bold'"
                            :class="app.isPublic ? 'text-info' : 'text-muted'"
                            class="w-4 h-4"
                          />
                        </UTooltip>
                        <UTooltip text="Trusted App">
                          <UIcon
                            v-if="app.isTrusted"
                            name="i-ph-shield-check-bold"
                            class="text-success w-4 h-4"
                          />
                        </UTooltip>
                      </div>
                    </td>
                    <td class="py-3 px-4 text-right text-sm font-semibold text-highlighted">
                      {{ app._count.consents }}
                    </td>
                    <td class="py-3 px-4 text-right text-sm text-muted">
                      <div class="flex items-center justify-end gap-3">
                        <span>{{ app._count.tokens }}</span>
                        <UButton
                          aria-label="View"
                          :to="`/admin/oauth/apps/${app.id}`"
                          color="neutral"
                          variant="ghost"
                          icon="i-ph-eye-bold"
                          size="xs"
                        />
                      </div>
                    </td>
                  </tr>
                  <tr v-if="!stats?.oauthApps.list.length">
                    <td colspan="6" class="py-12 text-center text-muted text-sm">
                      No OAuth applications registered yet.
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
          </UCard>
        </template>
      </div>
    </template>
  </UDashboardPanel>
</template>
