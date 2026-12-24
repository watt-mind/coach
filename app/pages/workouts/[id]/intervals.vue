<template>
  <UDashboardPanel id="workout-intervals-debug">
    <template #header>
      <UDashboardNavbar
        :title="
          t('intervals_title', { title: data?.audit?.plannedTitle || t('intervals_workout') })
        "
      >
        <template #leading>
          <UButton
            icon="i-ph-arrow-left-bold"
            :aria-label="t('intervals_back')"
            color="neutral"
            variant="ghost"
            :to="`/workouts/${route.params.id}`"
          >
            <span class="hidden sm:inline">{{ t('intervals_back') }}</span>
          </UButton>
        </template>
      </UDashboardNavbar>
    </template>

    <template #body>
      <div class="space-y-4 sm:space-y-6">
        <div v-if="loading" class="flex flex-col items-center justify-center py-20">
          <UIcon name="i-ph-circle-notch-bold" class="w-10 h-10 animate-spin text-muted mb-4" />
          <p class="text-sm font-semibold text-muted">
            {{ t('intervals_executing') }}
          </p>
        </div>

        <div
          v-else-if="error"
          class="bg-error/10 border border-error/25 p-6 rounded-xl text-center"
        >
          <UIcon name="i-ph-warning-bold" class="w-12 h-12 text-error mx-auto mb-4" />
          <p class="text-error font-semibold">{{ error }}</p>
          <UButton
            color="error"
            variant="outline"
            class="mt-4"
            @click="
              () => {
                void fetchData()
              }
            "
            >{{ t('intervals_retry') }}</UButton
          >
        </div>

        <div v-else-if="data" class="space-y-4 sm:space-y-6">
          <!-- Summary Info -->
          <div class="grid grid-cols-2 md:grid-cols-4 gap-3 sm:gap-4">
            <UCard :ui="{ body: 'p-4' }">
              <template #default>
                <div class="text-xs font-medium text-muted mb-1">
                  {{ t('intervals_active_detection') }}
                </div>
                <div class="text-2xl font-semibold capitalize text-highlighted">
                  {{ data.detectionMetric }}
                </div>
              </template>
            </UCard>
            <UCard :ui="{ body: 'p-4' }">
              <template #default>
                <div class="text-xs font-medium text-muted mb-1">
                  {{ t('intervals_engine_metric') }}
                </div>
                <div class="text-2xl font-semibold capitalize text-highlighted">
                  {{ data.audit?.autoDetectionMetric || t('detail_none') }}
                </div>
              </template>
            </UCard>
            <UCard :ui="{ body: 'p-4' }">
              <template #default>
                <div class="text-xs font-medium text-muted mb-1">
                  {{ t('intervals_calculation_ftp') }}
                </div>
                <div class="text-2xl font-semibold">
                  {{ data.audit?.calculationFtp ? `${data.audit.calculationFtp}W` : '-' }}
                </div>
              </template>
            </UCard>
            <UCard :ui="{ body: 'p-4' }">
              <template #default>
                <div class="text-xs font-medium text-muted mb-1">
                  {{ t('intervals_counts') }}
                </div>
                <div class="text-2xl font-semibold flex gap-2">
                  <span class="text-highlighted" :title="t('intervals_active')">{{
                    data.intervals.length
                  }}</span>
                  <span class="text-muted">/</span>
                  <span class="text-highlighted" :title="t('intervals_engine')">{{
                    data.audit?.detected.length
                  }}</span>
                </div>
              </template>
            </UCard>
          </div>

          <!-- Stream Chart -->
          <UCard
            v-if="data.chartData && data.chartData.time.length > 0"
            :ui="{ body: 'p-2 sm:p-4 overflow-hidden' }"
          >
            <template #header>
              <h2 class="text-base font-semibold text-highlighted">
                {{ t('intervals_telemetry') }}
              </h2>
            </template>

            <div class="h-64 sm:h-80 w-full relative">
              <ClientOnly>
                <ChartsStreamsBaseStreamChart
                  :labels="data.chartData.time"
                  :datasets="chartDatasets"
                  :highlight-range="chartHighlightRange"
                  height-class="h-full"
                  @chart-hover="onChartHover"
                  @chart-leave="onChartLeave"
                />
              </ClientOnly>
            </div>
          </UCard>

          <!-- Audit Tabs -->
          <UTabs :items="tabs" class="w-full" :ui="{ leadingIcon: 'hidden sm:block' }">
            <!-- Active Intervals -->
            <template #active>
              <IntervalTable
                :show-speed="isRideWorkoutType(data.workoutType)"
                :intervals="data.intervals"
                :title="t('intervals_active_title')"
                @interval-hover="onIntervalHover"
                @interval-leave="onIntervalLeave"
              />
            </template>

            <!-- Engine Intervals -->
            <template #engine>
              <IntervalTable
                :show-speed="isRideWorkoutType(data.workoutType)"
                :intervals="data.audit?.detected || []"
                :title="t('intervals_engine_title')"
                color="amber"
                @interval-hover="onIntervalHover"
                @interval-leave="onIntervalLeave"
              />
            </template>

            <!-- Synced Intervals -->
            <template #synced>
              <IntervalTable
                :show-speed="isRideWorkoutType(data.workoutType)"
                :intervals="data.audit?.synced || []"
                :title="t('intervals_raw_title')"
                color="blue"
                @interval-hover="onIntervalHover"
                @interval-leave="onIntervalLeave"
              />
            </template>

            <!-- Planned Intervals -->
            <template #planned>
              <div class="space-y-8">
                <IntervalTable
                  v-if="data.audit?.planned?.length > 0"
                  :show-speed="isRideWorkoutType(data.workoutType)"
                  :intervals="data.audit.planned"
                  :title="t('intervals_planned_title')"
                  color="zinc"
                  @interval-hover="onIntervalHover"
                  @interval-leave="onIntervalLeave"
                />
                <div v-else class="py-12 text-center text-muted">
                  {{ t('intervals_no_plan') }}
                </div>

                <div v-if="data.audit?.plannedRaw" class="pt-4">
                  <UAccordion
                    :items="[
                      {
                        label: t('intervals_raw_manifest'),
                        slot: 'raw',
                        icon: 'i-ph-code-bold'
                      }
                    ]"
                    :ui="{
                      trigger: 'text-xs font-medium text-muted',
                      root: 'border border-default rounded-xl overflow-hidden'
                    }"
                  >
                    <template #raw>
                      <div class="bg-default p-4 border-t border-default">
                        <pre class="p-2 font-mono text-xs overflow-auto max-h-[500px]">{{
                          JSON.stringify(data.audit.plannedRaw, null, 2)
                        }}</pre>
                      </div>
                    </template>
                  </UAccordion>
                </div>
              </div>
            </template>
          </UTabs>
        </div>
      </div>
    </template>
  </UDashboardPanel>
</template>

<script setup lang="ts">
  import { chartAlpha, chartColors } from '~/utils/chart-colors'
  import { useTranslate } from '@tolgee/vue'
  import { isRideWorkoutType } from '~/utils/metrics'

  const { serverError } = useServerMessage()
  const { t } = useTranslate('workout')
  const route = useRoute()
  const data = ref<any>(null)

  useHead(computed(() => ({ title: t.value('intervals_head_title') })))
  const { isDark } = useTheme()
  const loading = ref(true)
  const error = ref<string | null>(null)

  const chartHighlightRange = ref<[number, number] | null>(null)

  const tabs = computed(() => [
    { label: t.value('intervals_active'), slot: 'active', icon: 'i-ph-check-circle-bold' },
    { label: t.value('intervals_engine'), slot: 'engine', icon: 'i-ph-calculator-bold' },
    { label: t.value('intervals_synced'), slot: 'synced', icon: 'i-ph-arrows-clockwise-bold' },
    { label: t.value('intervals_planned'), slot: 'planned', icon: 'i-ph-calendar-blank-bold' }
  ])

  const chartDatasets = computed(() => {
    if (!data.value?.chartData) return []
    const datasets = []

    if (data.value.chartData.power?.length > 0) {
      datasets.push({
        label: t.value('detail_power'),
        data: data.value.chartData.power,
        color: chartAlpha('amber', 0.4), // amber-500 with low opacity
        unit: 'W'
      })
    }

    if (data.value.chartData.plannedPower?.length > 0) {
      datasets.push({
        label: t.value('intervals_planned_power'),
        data: data.value.chartData.plannedPower,
        color: chartColors.gray,
        unit: 'W'
      })
    }

    if (data.value.chartData.smoothedPower?.length > 0) {
      datasets.push({
        label: t.value('intervals_smoothed_power'),
        data: data.value.chartData.smoothedPower,
        color: chartColors.orange,
        unit: 'W'
      })
    }

    if (data.value.chartData.heartrate?.length > 0) {
      datasets.push({
        label: t.value('detail_heart_rate'),
        data: data.value.chartData.heartrate,
        color: chartColors.red, // red-500
        unit: 'bpm'
      })
    }

    return datasets
  })

  async function fetchData() {
    loading.value = true
    error.value = null
    try {
      data.value = await $fetch<any, string & {}>(
        `/api/workouts/${route.params.id}/intervals?debug=true`
      )
    } catch (e: any) {
      error.value = serverError(e) || t.value('intervals_fetch_failed')
    } finally {
      loading.value = false
    }
  }

  function onIntervalHover(interval: any) {
    if (!data.value?.chartData?.time || !data.value?.sampleRate) return

    // Convert stream indices to chart indices
    const sampleRate = data.value.sampleRate

    const startIdx = Math.floor(interval.start_index / sampleRate)
    const endIdx = Math.floor(interval.end_index / sampleRate)

    chartHighlightRange.value = [startIdx, endIdx]
  }

  function onIntervalLeave() {
    chartHighlightRange.value = null
  }

  function onChartHover(index: number) {
    // Optional: Highlight table rows based on chart position
  }

  function onChartLeave() {
    // Optional: Reset table highlighting
  }

  function formatDuration(seconds: number) {
    const mins = Math.floor(seconds / 60)
    const secs = Math.round(seconds % 60)
    return `${mins}:${secs.toString().padStart(2, '0')}`
  }

  function formatTime(seconds: number) {
    const mins = Math.floor(seconds / 60)
    const secs = Math.round(seconds % 60)
    return `${mins}:${secs.toString().padStart(2, '0')}`
  }

  onMounted(() => {
    fetchData()
  })
</script>

<style scoped>
  pre {
    scrollbar-width: thin;
    scrollbar-color: var(--ui-border-accented) transparent;
  }
</style>
