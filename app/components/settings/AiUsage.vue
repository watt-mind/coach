<template>
  <UCard>
    <template #header>
      <div class="flex items-center justify-between">
        <div class="flex items-center gap-2">
          <UIcon name="i-lucide-chart-column" class="w-5 h-5 text-primary" />
          <h2 class="text-lg font-semibold text-highlighted">{{ t('usage_title') }}</h2>
        </div>
        <UButton
          v-if="!loading && data"
          :aria-label="$t({ key: 'a11y_refresh', ns: 'common' })"
          size="xs"
          variant="ghost"
          :loading="refreshing"
          @click="
            () => {
              void refresh()
            }
          "
        >
          <UIcon name="i-lucide-refresh-cw" />
        </UButton>
      </div>
    </template>

    <div class="space-y-4">
      <!-- Loading State -->
      <div v-if="loading" class="flex items-center justify-center py-12">
        <UIcon name="i-lucide-refresh-cw" class="w-8 h-8 animate-spin text-primary" />
      </div>

      <!-- Summary Cards -->
      <div v-if="!loading && data" class="space-y-3">
        <!-- Total Cost Card -->
        <div
          v-if="false"
          class="relative overflow-hidden rounded-xl border border-success/25 p-5 bg-default"
        >
          <div class="flex items-start justify-between">
            <div class="flex-1">
              <div class="flex items-center gap-2 text-success text-sm font-medium mb-2">
                <UIcon name="i-lucide-dollar-sign" class="w-4 h-4" />
                {{ t('usage_total_cost') }}
              </div>
              <div class="text-3xl font-bold text-success mb-1">
                ${{ (data?.summary?.totalCost ?? 0).toFixed(4) }}
              </div>
              <div class="text-sm text-success">
                {{ t('usage_requests_count', { count: data?.summary?.totalCalls ?? 0 }) }}
              </div>
            </div>
            <div class="bg-success/10 rounded-full p-3">
              <UIcon name="i-lucide-banknote" class="w-6 h-6 text-muted" />
            </div>
          </div>
        </div>

        <!-- Success Rate Card -->
        <div class="relative overflow-hidden rounded-xl border border-default p-5 bg-default">
          <div class="flex items-start justify-between">
            <div class="flex-1">
              <div class="flex items-center gap-2 text-default text-sm font-medium mb-2">
                <UIcon name="i-lucide-circle-check" class="w-4 h-4" />
                {{ t('usage_success_rate') }}
              </div>
              <div class="text-3xl font-bold text-highlighted mb-1">
                {{ (data.summary.successRate ?? 0).toFixed(1) }}%
              </div>
              <div class="text-sm text-info">
                {{
                  t('usage_successful_count', {
                    successful: data.summary.successfulCalls ?? 0,
                    total: data.summary.totalCalls ?? 0
                  })
                }}
              </div>
            </div>
            <div class="bg-elevated rounded-full p-3">
              <UIcon name="i-lucide-chart-column" class="w-6 h-6 text-muted" />
            </div>
          </div>
        </div>

        <!-- Response Time Card -->
        <div class="relative overflow-hidden rounded-xl border border-default p-5 bg-default">
          <div class="flex items-start justify-between">
            <div class="flex-1">
              <div class="flex items-center gap-2 text-muted text-sm font-medium mb-2">
                <UIcon name="i-lucide-clock" class="w-4 h-4" />
                {{ t('usage_avg_response') }}
              </div>
              <div class="text-3xl font-bold text-highlighted mb-1">
                {{ ((data.summary.avgDuration ?? 0) / 1000).toFixed(2) }}s
              </div>
              <div class="text-sm text-muted">
                {{ t('usage_tokens_used', { tokens: formatNumber(data.summary.totalTokens) }) }}
              </div>
            </div>
            <div class="bg-elevated rounded-full p-3">
              <UIcon name="i-lucide-zap" class="w-6 h-6 text-muted" />
            </div>
          </div>
        </div>
      </div>
    </div>
  </UCard>
</template>

<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'

  const { t } = useTranslate('settings')
  const loading = ref(true)
  const refreshing = ref(false)

  const { data, refresh: refreshData } = useFetch('/api/analytics/llm-usage', {
    query: {
      days: 30,
      groupBy: 'operation'
    },
    lazy: true,
    server: false
  })

  watchEffect(() => {
    if (data.value) {
      loading.value = false
    }
  })

  async function refresh() {
    refreshing.value = true
    await refreshData()
    refreshing.value = false
  }

  function formatNumber(num: number | null | undefined): string {
    if (!num || num === 0) return '0'
    if (num >= 1000000) {
      return (num / 1000000).toFixed(1) + 'M'
    } else if (num >= 1000) {
      return (num / 1000).toFixed(1) + 'K'
    }
    return num.toString()
  }
</script>
