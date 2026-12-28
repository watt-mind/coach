<script setup lang="ts">
  import type { ChartColor } from '~/utils/chart-colors'
  import {
    Chart as ChartJS,
    ArcElement,
    Tooltip,
    Legend,
    BarElement,
    CategoryScale,
    LinearScale,
    LineElement,
    PointElement,
    Filler
  } from 'chart.js'
  import { Pie, Bar, Line, Doughnut } from 'vue-chartjs'

  ChartJS.register(
    ArcElement,
    Tooltip,
    Legend,
    BarElement,
    CategoryScale,
    LinearScale,
    LineElement,
    PointElement,
    Filler
  )

  definePageMeta({
    layout: 'admin',
    middleware: ['auth', 'admin']
  })

  useHead({
    title: 'Email Communication Stats'
  })

  const { data: stats, pending } = await useFetch('/api/admin/stats/email')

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
        beginAtZero: true
      }
    }
  }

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
        beginAtZero: true
      }
    }
  }

  const statusColors: Record<string, ChartColor> = {
    SENDING: 'blue',
    SENT: 'cyan',
    DELIVERED: 'green',
    OPENED: 'indigo',
    CLICKED: 'purple',
    BOUNCED: 'amber',
    COMPLAINED: 'orange',
    UNSUBSCRIBED: 'gray',
    FAILED: 'red',
    SUPPRESSED: 'pink'
  }

  // Queued is a pale grey, because unsubscribed has the full one.
  const statusColor = (status: string) =>
    status === 'QUEUED' ? chartAlpha('gray', 0.45) : chartColors[statusColors[status] ?? 'gray']

  const deliverabilityTrendData = computed(() => {
    if (!stats.value?.dailyTrends) return { labels: [], datasets: [] }

    const trends = stats.value.dailyTrends
    const dates = [
      ...new Set(trends.map((t) => new Date(t.date as string).toISOString().split('T')[0]))
    ].sort()
    const statuses = [...new Set(trends.map((t) => t.status))]

    return {
      labels: dates.map((d) =>
        new Date(d as string).toLocaleDateString(undefined, {
          month: 'short',
          day: 'numeric',
          timeZone: 'UTC'
        })
      ),
      datasets: statuses.map((status) => ({
        label: status,
        backgroundColor: statusColor(status),
        data: dates.map((date) => {
          const match = trends.find(
            (t) =>
              t.date &&
              new Date(t.date as string).toISOString().split('T')[0] === date &&
              t.status === status
          )
          return match ? match.count : 0
        })
      }))
    }
  })

  const statusBreakdownData = computed(() => {
    if (!stats.value?.totals) return { labels: [], datasets: [] }

    const totals = stats.value.totals
    const labels = Object.keys(totals).filter((k) => k !== 'total')

    return {
      labels,
      datasets: [
        {
          data: labels.map((l) => (totals as any)[l] || 0) as number[],
          backgroundColor: labels.map(statusColor)
        }
      ]
    }
  })

  const templateUsageData = computed(() => {
    if (!stats.value?.templateUsage) return { labels: [], datasets: [] }

    return {
      labels: stats.value.templateUsage.map((t) => t.template.replace(/_/g, ' ')),
      datasets: [
        {
          label: 'Volume',
          data: stats.value.templateUsage.map((t) => t.count),
          backgroundColor: chartColors.blue,
          borderRadius: 4
        }
      ]
    }
  })

  const templatePerformanceData = computed(() => {
    if (!stats.value?.templatePerformance) return { labels: [], datasets: [] }

    return {
      labels: stats.value.templatePerformance.map((t) => t.template.replace(/_/g, ' ')),
      datasets: [
        {
          label: 'Open Rate (%)',
          data: stats.value.templatePerformance.map((t) => t.openRate),
          backgroundColor: chartColors.green,
          borderRadius: 4
        },
        {
          label: 'Click Rate (%)',
          data: stats.value.templatePerformance.map((t) => t.clickRate),
          backgroundColor: chartColors.purple,
          borderRadius: 4
        }
      ]
    }
  })

  const audienceData = computed(() => {
    if (!stats.value?.audienceDistribution) return { labels: [], datasets: [] }

    return {
      labels: stats.value.audienceDistribution.map((a) => a.audience),
      datasets: [
        {
          data: stats.value.audienceDistribution.map((a) => a.count),
          backgroundColor: [chartColors.blue, chartColors.green, chartColors.amber]
        }
      ]
    }
  })

  const suppressionData = computed(() => {
    if (!stats.value?.suppressions) return { labels: [], datasets: [] }

    return {
      labels: stats.value.suppressions.map((s) => s.reason),
      datasets: [
        {
          data: stats.value.suppressions.map((s) => s.count),
          backgroundColor: [chartColors.red, chartColors.orange, chartColors.gray, chartColors.pink]
        }
      ]
    }
  })

  const deliveryRate = computed(() => {
    if (!stats.value?.totals) return 0
    const t = stats.value.totals
    const total = t.total || 0
    if (total === 0) return 0
    const delivered = (t.DELIVERED || 0) + (t.OPENED || 0) + (t.CLICKED || 0)
    return (delivered / total) * 100
  })

  const openRate = computed(() => {
    if (!stats.value?.totals) return 0
    const t = stats.value.totals
    const delivered = (t.DELIVERED || 0) + (t.OPENED || 0) + (t.CLICKED || 0)
    if (delivered === 0) return 0
    const opened = (t.OPENED || 0) + (t.CLICKED || 0)
    return (opened / delivered) * 100
  })

  const clickRate = computed(() => {
    if (!stats.value?.totals) return 0
    const t = stats.value.totals
    const opened = (t.OPENED || 0) + (t.CLICKED || 0)
    if (opened === 0) return 0
    return ((t.CLICKED || 0) / opened) * 100
  })
</script>

<template>
  <UDashboardPanel>
    <template #header>
      <UDashboardNavbar title="Email Communication Stats">
        <template #leading>
          <UButton
            aria-label="Back"
            to="/admin/stats"
            icon="i-ph-arrow-left-bold"
            color="neutral"
            variant="ghost"
          />
        </template>
        <template #trailing>
          <UButton
            to="/admin/emails"
            label="Manage Emails"
            icon="i-ph-envelope-simple-bold"
            variant="ghost"
            color="neutral"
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
          <!-- Summary Cards -->
          <div class="grid grid-cols-1 md:grid-cols-4 gap-6">
            <UCard>
              <div class="text-center">
                <div class="text-xs font-medium text-muted mb-1">Total Emails</div>
                <div class="text-2xl font-semibold font-mono">
                  {{ stats?.totals?.total?.toLocaleString() ?? '0' }}
                </div>
              </div>
            </UCard>
            <UCard>
              <div class="text-center">
                <div class="text-xs font-medium text-muted mb-1">Delivery Rate</div>
                <div class="text-2xl font-semibold font-mono">{{ deliveryRate.toFixed(1) }}%</div>
              </div>
            </UCard>
            <UCard>
              <div class="text-center">
                <div class="text-xs font-medium text-muted mb-1">Open Rate</div>
                <div class="text-2xl font-semibold font-mono">{{ openRate.toFixed(1) }}%</div>
              </div>
            </UCard>
            <UCard>
              <div class="text-center">
                <div class="text-xs font-medium text-muted mb-1">Click Rate</div>
                <div class="text-2xl font-semibold font-mono">{{ clickRate.toFixed(1) }}%</div>
              </div>
            </UCard>
          </div>

          <!-- Actionable Queue Stats -->
          <div class="grid grid-cols-1 md:grid-cols-3 gap-6">
            <UCard
              class="hover:border-primary-500 transition-colors cursor-pointer"
              @click="
                () => {
                  void navigateTo('/admin/emails')
                }
              "
            >
              <div class="flex items-center gap-4">
                <div class="p-3 bg-warning/10 rounded-full">
                  <UIcon name="i-ph-clock-bold" class="w-6 h-6 text-warning" />
                </div>
                <div>
                  <div class="text-sm font-medium text-muted">Currently Queued</div>
                  <div class="text-2xl font-semibold">{{ stats?.queueTotal || 0 }}</div>
                </div>
              </div>
            </UCard>

            <UCard
              class="hover:border-primary-500 transition-colors cursor-pointer"
              @click="
                () => {
                  void navigateTo('/admin/emails')
                }
              "
            >
              <div class="flex items-center gap-4">
                <div class="p-3 bg-error/10 rounded-full">
                  <UIcon name="i-ph-warning-bold" class="w-6 h-6 text-error" />
                </div>
                <div>
                  <div class="text-sm font-medium text-muted">Stale (>24h)</div>
                  <div class="text-2xl font-semibold text-error">{{ stats?.staleQueue || 0 }}</div>
                </div>
              </div>
            </UCard>

            <UCard
              class="hover:border-primary-500 transition-colors cursor-pointer"
              @click="
                () => {
                  void navigateTo('/admin/emails')
                }
              "
            >
              <div class="flex items-center gap-4">
                <div class="p-3 bg-error/10 rounded-full">
                  <UIcon name="i-ph-x-circle-bold" class="w-6 h-6 text-error" />
                </div>
                <div>
                  <div class="text-sm font-medium text-muted">Recent Failures (24h)</div>
                  <div class="text-2xl font-semibold text-error">
                    {{ stats?.recentFailures || 0 }}
                  </div>
                </div>
              </div>
            </UCard>
          </div>

          <!-- Deliverability Trends -->
          <UCard>
            <template #header>
              <h3 class="font-semibold">Deliverability Trends (Last 30 Days)</h3>
            </template>
            <div class="h-80 relative">
              <Bar :data="deliverabilityTrendData" :options="stackedBarOptions" />
            </div>
          </UCard>

          <div class="grid grid-cols-1 lg:grid-cols-3 gap-6">
            <!-- Status Breakdown -->
            <UCard>
              <template #header>
                <h3 class="font-semibold">Delivery Status Breakdown</h3>
              </template>
              <div class="h-64 relative">
                <Doughnut :data="statusBreakdownData" :options="pieOptions" />
              </div>
            </UCard>

            <!-- Audience Distribution -->
            <UCard>
              <template #header>
                <h3 class="font-semibold">Audience Distribution</h3>
              </template>
              <div class="h-64 relative">
                <Pie :data="audienceData" :options="pieOptions" />
              </div>
            </UCard>

            <!-- Suppression Reasons -->
            <UCard>
              <template #header>
                <h3 class="font-semibold">Active Suppressions</h3>
              </template>
              <div class="h-64 relative">
                <Bar :data="suppressionData" :options="barOptions" />
              </div>
            </UCard>
          </div>

          <div class="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <!-- Top Templates by Volume -->
            <UCard>
              <template #header>
                <h3 class="font-semibold">Top Templates by Volume</h3>
              </template>
              <div class="h-80 relative">
                <Bar
                  :data="templateUsageData"
                  :options="{ ...barOptions, indexAxis: 'y' as const }"
                />
              </div>
            </UCard>

            <!-- Template Performance -->
            <UCard>
              <template #header>
                <h3 class="font-semibold">Template Performance (Open & Click Rates)</h3>
              </template>
              <div class="h-80 relative">
                <Bar
                  :data="templatePerformanceData"
                  :options="{
                    ...barOptions,
                    indexAxis: 'y' as const,
                    plugins: { legend: { display: true, position: 'bottom' as const } }
                  }"
                />
              </div>
            </UCard>
          </div>

          <!-- Detailed Status Table -->
          <UCard>
            <template #header>
              <h3 class="font-semibold">Template Statistics Summary</h3>
            </template>
            <div class="overflow-x-auto">
              <table class="min-w-full divide-y divide-default text-sm">
                <thead>
                  <tr class="text-left text-xs text-muted bg-muted">
                    <th class="py-3 px-4">Template</th>
                    <th class="py-3 px-4 text-right">Delivered</th>
                    <th class="py-3 px-4 text-right">Opened</th>
                    <th class="py-3 px-4 text-right">Clicked</th>
                    <th class="py-3 px-4 text-right">Open Rate</th>
                    <th class="py-3 px-4 text-right">Click Rate</th>
                  </tr>
                </thead>
                <tbody class="divide-y divide-default">
                  <tr
                    v-for="t in stats?.templatePerformance"
                    :key="t.template"
                    class="hover:bg-muted transition-colors"
                  >
                    <td class="py-2 px-4 font-medium">{{ t.template.replace(/_/g, ' ') }}</td>
                    <td class="py-2 px-4 text-right font-mono">
                      {{ t.delivered.toLocaleString() }}
                    </td>
                    <td class="py-2 px-4 text-right font-mono">{{ t.opened.toLocaleString() }}</td>
                    <td class="py-2 px-4 text-right font-mono">{{ t.clicked.toLocaleString() }}</td>
                    <td class="py-2 px-4 text-right font-mono text-highlighted">
                      {{ t.openRate.toFixed(1) }}%
                    </td>
                    <td class="py-2 px-4 text-right font-mono text-toned">
                      {{ t.clickRate.toFixed(1) }}%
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
