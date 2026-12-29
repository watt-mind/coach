<script setup lang="ts">
  import {
    Chart as ChartJS,
    ArcElement,
    Tooltip,
    Legend,
    BarElement,
    CategoryScale,
    LinearScale,
    LineElement,
    PointElement
  } from 'chart.js'
  import { Bar } from 'vue-chartjs'

  ChartJS.register(
    ArcElement,
    Tooltip,
    Legend,
    BarElement,
    CategoryScale,
    LinearScale,
    LineElement,
    PointElement
  )

  definePageMeta({
    layout: 'admin',
    middleware: ['auth', 'admin']
  })

  const { data: stats, pending } = await useFetch('/api/admin/stats/messaging')

  useHead({
    title: 'Messaging Intelligence Stats'
  })

  const barOptions = {
    responsive: true,
    maintainAspectRatio: false,
    plugins: {
      legend: {
        display: false
      }
    },
    scales: {
      y: {
        beginAtZero: true,
        ticks: {
          precision: 0
        }
      }
    }
  }

  const dailyVolumeChartData = computed(() => {
    if (!stats.value?.dailyVolume) return { labels: [], datasets: [] }
    return {
      labels: stats.value.dailyVolume.map((d) =>
        new Date(d.date as string).toLocaleDateString(undefined, {
          month: 'short',
          day: 'numeric',
          timeZone: 'UTC'
        })
      ),
      datasets: [
        {
          label: 'Messages',
          backgroundColor: chartColors.blue,
          data: stats.value.dailyVolume.map((d) => d.count),
          borderRadius: 4
        }
      ]
    }
  })
</script>

<template>
  <UDashboardPanel>
    <template #header>
      <UDashboardNavbar title="Messaging Integration Stats">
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
              <div class="text-center">
                <div class="text-xs font-medium text-muted mb-1">Connected Users</div>
                <div class="text-2xl font-semibold font-mono">
                  {{ stats?.telegram.users.toLocaleString() }}
                </div>
                <div class="text-xs text-muted mt-1">Telegram</div>
              </div>
            </UCard>
            <UCard>
              <div class="text-center">
                <div class="text-xs font-medium text-muted mb-1">Total Messages</div>
                <div class="text-2xl font-semibold font-mono">
                  {{ stats?.telegram.totalMessages.toLocaleString() }}
                </div>
              </div>
            </UCard>
            <UCard>
              <div class="text-center">
                <div class="text-xs font-medium text-muted mb-1">Active (24h)</div>
                <div class="text-2xl font-semibold font-mono">
                  {{ stats?.telegram.dailyActive.toLocaleString() }}
                </div>
                <div class="text-xs text-muted mt-1">Messages processed</div>
              </div>
            </UCard>
          </div>

          <!-- Volume Chart -->
          <UCard>
            <template #header>
              <h3 class="font-semibold">Message Volume (Last 7 Days)</h3>
            </template>
            <div class="h-64 relative">
              <Bar :data="dailyVolumeChartData" :options="barOptions" />
            </div>
          </UCard>

          <!-- Logs Table -->
          <UCard>
            <template #header>
              <h3 class="font-semibold">Recent Webhook Logs</h3>
            </template>
            <div class="overflow-x-auto">
              <table class="min-w-full divide-y divide-default text-sm">
                <thead>
                  <tr class="text-left text-xs text-muted bg-muted">
                    <th class="py-3 px-4">Time</th>
                    <th class="py-3 px-4">Provider</th>
                    <th class="py-3 px-4">Event</th>
                    <th class="py-3 px-4 text-center">Status</th>
                    <th class="py-3 px-4">Error</th>
                  </tr>
                </thead>
                <tbody class="divide-y divide-default">
                  <tr
                    v-for="log in stats?.logs"
                    :key="log.id"
                    class="hover:bg-muted transition-colors"
                  >
                    <td class="py-2 px-4 whitespace-nowrap text-muted">
                      {{ new Date(log.createdAt).toLocaleString() }}
                    </td>
                    <td class="py-2 px-4 capitalize">
                      {{ log.provider }}
                    </td>
                    <td class="py-2 px-4">
                      <UBadge color="neutral" variant="soft" size="xs">
                        {{ log.eventType }}
                      </UBadge>
                    </td>
                    <td class="py-2 px-4 text-center">
                      <UBadge
                        :color="log.status === 'PROCESSED' ? 'success' : 'error'"
                        variant="subtle"
                        size="xs"
                      >
                        {{ log.status }}
                      </UBadge>
                    </td>
                    <td class="py-2 px-4 text-xs text-error font-mono">
                      {{ log.error }}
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
