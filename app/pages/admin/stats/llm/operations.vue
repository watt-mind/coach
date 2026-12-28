<script setup lang="ts">
  import {
    Chart as ChartJS,
    CategoryScale,
    LinearScale,
    PointElement,
    LineElement,
    BarElement,
    ArcElement,
    Tooltip,
    Legend,
    Filler
  } from 'chart.js'
  import { Line, Bar, Pie } from 'vue-chartjs'

  ChartJS.register(
    CategoryScale,
    LinearScale,
    PointElement,
    LineElement,
    BarElement,
    ArcElement,
    Tooltip,
    Legend,
    Filler
  )

  definePageMeta({
    layout: 'admin',
    middleware: ['auth', 'admin']
  })

  useHead({
    title: 'LLM Operations'
  })

  const period = ref('yesterday')
  const periods = [
    { label: 'Today', value: 'today' },
    { label: 'Yesterday', value: 'yesterday' },
    { label: 'This Week', value: 'this_week' },
    { label: 'Past Week', value: 'past_week' },
    { label: 'This Month', value: 'this_month' },
    { label: 'All Time', value: 'all_time' }
  ]

  const { data: stats, pending } = await useFetch('/api/admin/stats/llm/operations', {
    query: { period }
  })

  const getOperationColor = createSeriesColors()

  // Reasoning Tokens - Now a Pie Chart showing distribution by operation
  const reasoningChartData = computed(() => {
    if (!stats.value?.operations) return { labels: [], datasets: [] }

    // Aggregate reasoning tokens from the operations table data which respects the period
    const opsWithReasoning = stats.value.operations.filter((op) => op.avgReasoningTokens > 0)

    return {
      labels: opsWithReasoning.map((op) => op.name.replace(/_/g, ' ')),
      datasets: [
        {
          backgroundColor: opsWithReasoning.map((op) => getOperationColor(op.name)),
          data: opsWithReasoning.map((op) => op.avgReasoningTokens * op.requests) // Approximate total reasoning tokens
        }
      ]
    }
  })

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

  const stackedCostOptions = {
    responsive: true,
    maintainAspectRatio: false,
    plugins: {
      legend: {
        display: false,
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
        ticks: { display: false },
        grid: { display: false }
      },
      y: {
        stacked: true,
        beginAtZero: true
      }
    }
  }

  const dailyCostsChartData = computed(() => {
    if (!stats.value?.dailyCosts) return { labels: [], datasets: [] }

    const data = stats.value.dailyCosts
    const costs = new Map(data.map((row) => [`${row.date}:${row.operation}`, row.cost]))
    const dates = [...new Set(data.map((d) => d.date))].sort()
    const operations = [...new Set(data.map((d) => d.operation))]

    return {
      labels: dates.map((d) =>
        d
          ? new Date(d).toLocaleDateString(undefined, {
              month: 'short',
              day: 'numeric',
              timeZone: 'UTC'
            })
          : ''
      ),
      datasets: operations.map((op) => ({
        label: op.replace(/_/g, ' '),
        backgroundColor: getOperationColor(op),
        data: dates.map((date) => costs.get(`${date}:${op}`) ?? 0)
      }))
    }
  })
</script>

<template>
  <UDashboardPanel>
    <template #header>
      <UDashboardNavbar title="LLM Operations">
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
        <div class="flex justify-end">
          <USelectMenu
            v-model="period"
            :items="periods"
            value-key="value"
            label-key="label"
            class="w-40"
          >
            <template #leading>
              <UIcon name="i-ph-calendar-blank-bold" class="w-4 h-4 text-muted" />
            </template>
          </USelectMenu>
        </div>

        <div v-if="pending" class="flex items-center justify-center p-12">
          <UIcon name="i-ph-circle-notch-bold" class="animate-spin h-8 w-8 text-muted" />
        </div>

        <template v-else>
          <!-- Charts Row -->
          <div class="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <UCard>
              <template #header>
                <h3 class="font-semibold">
                  Cost by Operation ({{ periods.find((p) => p.value === period)?.label }})
                </h3>
              </template>
              <div class="h-64 relative">
                <Bar :key="period" :data="dailyCostsChartData" :options="stackedCostOptions" />
              </div>
            </UCard>

            <UCard>
              <template #header>
                <h3 class="font-semibold">Reasoning Token Distribution</h3>
              </template>
              <div class="h-64 relative">
                <Pie :key="period" :data="reasoningChartData" :options="pieOptions" />
              </div>
            </UCard>
          </div>

          <!-- Operations Table -->
          <UCard>
            <template #header>
              <h3 class="font-semibold">Unit Economics by Operation</h3>
            </template>
            <div class="overflow-x-auto">
              <table class="min-w-full divide-y divide-default text-sm">
                <thead>
                  <tr class="text-left text-xs text-muted bg-muted">
                    <th class="py-3 px-4">Operation</th>
                    <th class="py-3 px-4 text-right">Total Cost</th>
                    <th class="py-3 px-4 text-right">Requests</th>
                    <th class="py-3 px-4 text-right">Avg Cost/Run</th>
                    <th class="py-3 px-4 text-right">Avg Cost/User</th>
                    <th class="py-3 px-4 text-right">Avg Tokens</th>
                    <th class="py-3 px-4 text-right">Reasoning</th>
                    <th class="py-3 px-4 text-right">Fail Rate</th>
                  </tr>
                </thead>
                <tbody class="divide-y divide-default">
                  <tr v-for="op in stats?.operations" :key="op.name" class="hover:bg-muted">
                    <td class="py-2 px-4 font-medium capitalize">
                      {{ op.name.replace(/_/g, ' ') }}
                    </td>
                    <td class="py-2 px-4 text-right font-mono text-highlighted font-semibold">
                      ${{ op.totalCost.toFixed(2) }}
                    </td>
                    <td class="py-2 px-4 text-right">{{ op.requests.toLocaleString() }}</td>
                    <td class="py-2 px-4 text-right font-mono text-xs">
                      ${{ op.avgCostPerRequest.toFixed(4) }}
                    </td>
                    <td class="py-2 px-4 text-right font-mono text-xs">
                      ${{ op.avgCostPerUser.toFixed(4) }}
                    </td>
                    <td class="py-2 px-4 text-right font-mono text-xs">
                      {{ op.avgTokens.toLocaleString() }}
                    </td>
                    <td class="py-2 px-4 text-right font-mono text-xs text-toned">
                      {{ op.avgReasoningTokens.toLocaleString() }}
                    </td>
                    <td class="py-2 px-4 text-right">
                      <span :class="op.failureRate > 5 ? 'text-error font-semibold' : 'text-muted'">
                        {{ op.failureRate.toFixed(1) }}%
                      </span>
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
