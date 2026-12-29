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

  const { data: stats, pending } = await useFetch('/api/admin/stats/llm/caching')

  useHead({
    title: 'LLM Caching Stats'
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
        beginAtZero: true
      }
    }
  }

  const getModelColor = createSeriesColors()

  const dailyCachedTokensChartData = computed(() => {
    if (!stats.value?.dailyCachedTokensByModel) return { labels: [], datasets: [] }

    const data = stats.value.dailyCachedTokensByModel
    const dates = [...new Set(data.map((d) => d.date))].sort()
    const models = [...new Set(data.map((d) => d.model))]

    return {
      labels: dates.map((d) =>
        new Date(d!).toLocaleDateString(undefined, {
          month: 'short',
          day: 'numeric',
          timeZone: 'UTC'
        })
      ),
      datasets: models.map((model) => {
        return {
          label: model,
          backgroundColor: getModelColor(model),
          data: dates.map((date) => {
            const entry = data.find((d) => d.date === date && d.model === model)
            return entry ? entry.count : 0
          })
        }
      })
    }
  })

  const dailyTokenBreakdownChartData = computed(() => {
    if (!stats.value?.dailyTokenBreakdown) return { labels: [], datasets: [] }

    const data = stats.value.dailyTokenBreakdown
    const dates = data.map((d) => d.date).sort()

    return {
      labels: dates.map((d) =>
        new Date(d!).toLocaleDateString(undefined, {
          month: 'short',
          day: 'numeric',
          timeZone: 'UTC'
        })
      ),
      datasets: [
        {
          label: 'Cached Tokens',
          backgroundColor: chartColors.green,
          data: dates.map((date) => {
            const entry = data.find((d) => d.date === date)
            return entry ? entry.cached : 0
          })
        },
        {
          label: 'Uncached Input',
          backgroundColor: chartColors.blue,
          data: dates.map((date) => {
            const entry = data.find((d) => d.date === date)
            return entry ? entry.uncached : 0
          })
        }
      ]
    }
  })

  // Hourly Chart Data (Last 48 Hours)
  const hourlyChartLabels = computed(() => {
    if (!stats.value?.hourlyStats) return []
    const hours = [...new Set(stats.value.hourlyStats.map((h) => h.hour))].sort()
    return hours.map((h) => {
      const d = new Date(h)
      return d.toLocaleString(undefined, {
        month: 'short',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
        hour12: false
      })
    })
  })

  const hourlyEfficiencyChartData = computed(() => {
    if (!stats.value?.hourlyStats) return { labels: [], datasets: [] }

    const data = stats.value.hourlyStats
    const hours = [...new Set(data.map((h) => h.hour))].sort()

    return {
      labels: hourlyChartLabels.value,
      datasets: [
        {
          label: 'Cached Tokens',
          backgroundColor: chartColors.green,
          data: hours.map((hour) => {
            const entries = data.filter((d) => d.hour === hour)
            return entries.reduce((sum, e) => sum + e.cached, 0)
          })
        },
        {
          label: 'Uncached Input',
          backgroundColor: chartColors.blue,
          data: hours.map((hour) => {
            const entries = data.filter((d) => d.hour === hour)
            return entries.reduce((sum, e) => sum + e.uncached, 0)
          })
        }
      ]
    }
  })

  const hourlyCachedByModelChartData = computed(() => {
    if (!stats.value?.hourlyStats) return { labels: [], datasets: [] }

    const data = stats.value.hourlyStats
    const hours = [...new Set(data.map((h) => h.hour))].sort()
    const models = [...new Set(data.map((h) => h.model))]

    return {
      labels: hourlyChartLabels.value,
      datasets: models.map((model) => ({
        label: model,
        backgroundColor: getModelColor(model),
        data: hours.map((hour) => {
          const entry = data.find((d) => d.hour === hour && d.model === model)
          return entry ? entry.cached : 0
        })
      }))
    }
  })
</script>

<template>
  <UDashboardPanel>
    <template #header>
      <UDashboardNavbar title="LLM Caching Performance">
        <template #leading>
          <UButton
            aria-label="Back"
            to="/admin/stats/llm"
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
          <!-- Caching Overview Cards -->
          <div class="grid grid-cols-1 md:grid-cols-3 gap-6">
            <UCard>
              <div class="text-center">
                <div class="text-xs font-medium text-muted mb-1">Total Input Tokens</div>
                <div class="text-2xl font-semibold font-mono">
                  {{ stats?.totals?.tokens?.prompt?.toLocaleString() ?? '0' }}
                </div>
              </div>
            </UCard>
            <UCard>
              <div class="text-center">
                <div class="text-xs font-medium text-muted mb-1">Cached Tokens</div>
                <div class="text-2xl font-semibold font-mono">
                  {{ stats?.totals?.tokens?.cached?.toLocaleString() || '0' }}
                </div>
                <div class="text-xs text-muted mt-1">
                  {{
                    (
                      ((stats?.totals?.tokens?.cached || 0) /
                        (stats?.totals?.tokens?.prompt || 1)) *
                      100
                    ).toFixed(1)
                  }}% Overall Savings
                </div>
              </div>
            </UCard>
            <UCard>
              <div class="text-center">
                <div class="text-xs font-medium text-muted mb-1">Uncached Input</div>
                <div class="text-2xl font-semibold font-mono">
                  {{
                    Math.max(
                      0,
                      (stats?.totals?.tokens?.prompt || 0) - (stats?.totals?.tokens?.cached || 0)
                    ).toLocaleString()
                  }}
                </div>
              </div>
            </UCard>
          </div>

          <!-- Daily Efficiency -->
          <div class="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <UCard>
              <template #header>
                <h3 class="font-semibold">Daily Input Caching Efficiency</h3>
              </template>
              <div class="h-64 relative">
                <Bar :data="dailyTokenBreakdownChartData" :options="stackedBarOptions" />
              </div>
            </UCard>

            <UCard>
              <template #header>
                <h3 class="font-semibold">Daily Cached Tokens by Model</h3>
              </template>
              <div class="h-64 relative">
                <Bar :data="dailyCachedTokensChartData" :options="stackedBarOptions" />
              </div>
            </UCard>
          </div>

          <!-- Hourly Trends -->
          <div class="space-y-6">
            <div class="flex items-center gap-2 mt-4">
              <UIcon name="i-ph-clock-bold" class="w-5 h-5 text-muted" />
              <h2 class="text-lg font-semibold">Hourly Caching Trends (Past 48 Hours)</h2>
            </div>

            <div class="grid grid-cols-1 lg:grid-cols-2 gap-6">
              <UCard>
                <template #header>
                  <h3 class="font-semibold">Hourly Caching Efficiency</h3>
                </template>
                <div class="h-64 relative">
                  <Bar :data="hourlyEfficiencyChartData" :options="stackedBarOptions" />
                </div>
              </UCard>

              <UCard>
                <template #header>
                  <h3 class="font-semibold">Hourly Cached Tokens by Model</h3>
                </template>
                <div class="h-64 relative">
                  <Bar :data="hourlyCachedByModelChartData" :options="stackedBarOptions" />
                </div>
              </UCard>
            </div>
          </div>
        </template>
      </div>
    </template>
  </UDashboardPanel>
</template>
