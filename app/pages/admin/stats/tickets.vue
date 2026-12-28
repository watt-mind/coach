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
    PointElement,
    LineElement,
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
    PointElement,
    LineElement,
    Filler
  )

  definePageMeta({
    layout: 'admin',
    middleware: ['auth', 'admin']
  })

  useHead({
    title: 'Ticket Statistics'
  })

  const { data: stats, pending } = await useFetch('/api/admin/stats/tickets')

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

  const statusColors: Record<string, ChartColor> = {
    OPEN: 'red',
    IN_PROGRESS: 'blue',
    NEED_MORE_INFO: 'amber',
    RESOLVED: 'green',
    CLOSED: 'gray'
  }

  const priorityColors: Record<string, ChartColor> = {
    URGENT: 'red',
    HIGH: 'orange',
    MEDIUM: 'amber',
    LOW: 'green'
  }

  const statusBreakdownData = computed(() => {
    if (!stats.value || !stats.value.totals) return { labels: [], datasets: [] }
    const labels = Object.keys(stats.value.totals)
    return {
      labels,
      datasets: [
        {
          data: labels.map((l) => (stats.value!.totals as any)[l]),
          backgroundColor: labels.map((l) => chartColors[statusColors[l] ?? 'gray'])
        }
      ]
    }
  })

  const priorityBreakdownData = computed(() => {
    if (!stats.value || !stats.value.priorities) return { labels: [], datasets: [] }
    const labels = Object.keys(stats.value.priorities)
    return {
      labels,
      datasets: [
        {
          data: labels.map((l) => (stats.value!.priorities as any)[l]),
          backgroundColor: labels.map((l) => chartColors[priorityColors[l] ?? 'gray'])
        }
      ]
    }
  })

  const volumeTrendData = computed(() => {
    if (!stats.value?.dailyTrends) return { labels: [], datasets: [] }
    const trends = stats.value.dailyTrends
    return {
      labels: trends.map((t: any) =>
        new Date(t.date).toLocaleDateString(undefined, {
          month: 'short',
          day: 'numeric',
          timeZone: 'UTC'
        })
      ),
      datasets: [
        {
          label: 'New Tickets',
          data: trends.map((t: any) => t.count),
          borderColor: chartColors.blue,
          backgroundColor: chartAlpha('blue', 0.2),
          fill: true,
          tension: 0.3
        }
      ]
    }
  })
</script>

<template>
  <UDashboardPanel>
    <template #header>
      <UDashboardNavbar title="Ticket Statistics">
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
            to="/admin/issues"
            label="Manage Tickets"
            icon="i-ph-ticket-bold"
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
                <div class="text-xs font-medium text-muted mb-1">Total Tickets</div>
                <div class="text-2xl font-semibold font-mono">
                  {{ stats?.summary.total.toLocaleString() || '0' }}
                </div>
              </div>
            </UCard>
            <UCard>
              <div class="text-center">
                <div class="text-xs font-medium text-muted mb-1">Resolved (30d)</div>
                <div class="text-2xl font-semibold font-mono">
                  {{ stats?.summary.resolved30d.toLocaleString() || '0' }}
                </div>
              </div>
            </UCard>
            <UCard>
              <div class="text-center">
                <div class="text-xs font-medium text-muted mb-1">Avg Resolution</div>
                <div class="text-2xl font-semibold font-mono">
                  {{ stats?.summary.avgResolutionDays }} <span class="text-xs">days</span>
                </div>
              </div>
            </UCard>
            <UCard>
              <div class="text-center">
                <div class="text-xs font-medium text-muted mb-1">Open Tickets</div>
                <div class="text-2xl font-semibold font-mono">
                  {{ stats?.totals.OPEN || 0 }}
                </div>
              </div>
            </UCard>
          </div>

          <!-- Volume Trend -->
          <UCard>
            <template #header>
              <h3 class="font-semibold">New Tickets Volume (Last 30 Days)</h3>
            </template>
            <div class="h-64 relative">
              <Line :data="volumeTrendData" :options="barOptions" />
            </div>
          </UCard>

          <div class="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <!-- Status Breakdown -->
            <UCard>
              <template #header>
                <h3 class="font-semibold">Status Breakdown</h3>
              </template>
              <div class="h-64 relative">
                <Doughnut :data="statusBreakdownData" :options="pieOptions" />
              </div>
            </UCard>

            <!-- Priority Breakdown -->
            <UCard>
              <template #header>
                <h3 class="font-semibold">Priority Breakdown</h3>
              </template>
              <div class="h-64 relative">
                <Pie :data="priorityBreakdownData" :options="pieOptions" />
              </div>
            </UCard>
          </div>
        </template>
      </div>
    </template>
  </UDashboardPanel>
</template>
