<template>
  <UDashboardPanel id="workout-intervals-debug">
    <template #header>
      <UDashboardNavbar :title="t('intervals_head_title')" :ui="{ title: 'hidden!' }">
        <template #leading>
          <UiBackButton :to="`/workouts/${route.params.id}`" :label="t('intervals_back')" />
        </template>
      </UDashboardNavbar>
    </template>

    <template #body>
      <div class="space-y-4 sm:space-y-6">
        <div>
          <h1 class="text-2xl font-semibold tracking-tight text-highlighted">
            {{ t('intervals_head_title') }}
          </h1>
          <p v-if="data?.audit?.plannedTitle" class="mt-1 text-sm text-muted">
            {{ data.audit.plannedTitle }}
          </p>
        </div>

        <UiPageSkeleton v-if="loading" />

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
          <UCard :ui="{ body: 'p-4 sm:p-5' }">
            <div class="grid grid-cols-2 gap-4 md:grid-cols-4">
              <UiStatCard
                flat
                :label="t('intervals_active_detection')"
                :value="metricName(data.detectionMetric)"
              />
              <UiStatCard
                v-if="data.audit?.calculationFtp"
                flat
                :label="t('intervals_calculation_ftp')"
                :value="data.audit.calculationFtp"
                unit="W"
              />
              <UiStatCard flat :label="t('intervals_active')" :value="data.intervals.length" />
              <UiStatCard
                flat
                :label="t('intervals_engine')"
                :value="data.audit?.detected?.length ?? 0"
              />
            </div>
          </UCard>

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
                :activity-type="data.workoutType"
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
                :activity-type="data.workoutType"
                :intervals="data.audit?.detected || []"
                :title="t('intervals_engine_title')"
                @interval-hover="onIntervalHover"
                @interval-leave="onIntervalLeave"
              />
            </template>

            <!-- Synced Intervals -->
            <template #synced>
              <IntervalTable
                :show-speed="isRideWorkoutType(data.workoutType)"
                :activity-type="data.workoutType"
                :intervals="data.audit?.synced || []"
                :title="t('intervals_raw_title')"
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
                  :activity-type="data.workoutType"
                  :intervals="data.audit.planned"
                  :title="t('intervals_planned_title')"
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
  import { isRideWorkoutType, convertVelocity, getVelocityUnitLabel } from '~/utils/metrics'

  definePageMeta({
    middleware: 'auth'
  })

  const { serverError } = useServerMessage()
  const { t } = useTranslate('workout')
  const { enumLabel } = useEnumLabel()
  const { units } = useDistanceUnits()
  const route = useRoute()
  const data = ref<any>(null)

  useHead(computed(() => ({ title: t.value('intervals_head_title') })))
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
        color: chartAlpha('purple', 0.35),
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
        color: chartColors.purple,
        unit: 'W'
      })
    }

    if (data.value.chartData.heartrate?.length > 0) {
      datasets.push({
        label: t.value('detail_heart_rate'),
        data: data.value.chartData.heartrate,
        color: chartColors.red,
        unit: 'bpm'
      })
    }

    if (data.value.chartData.pace?.length > 0) {
      datasets.push({
        label: t.value('detail_velocity'),
        data: data.value.chartData.pace.map((speed: number | null) =>
          speed == null ? null : convertVelocity(speed, units.value)
        ),
        color: chartColors.blue,
        unit: getVelocityUnitLabel(units.value)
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
    if (interval.start_index == null || interval.end_index == null) return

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

  function metricName(metric?: string) {
    const names: Record<string, string> = {
      power: t.value('detail_power'),
      heartrate: t.value('detail_heart_rate'),
      hr: t.value('detail_heart_rate'),
      pace: t.value('intervals_card_pace')
    }
    return metric ? (names[metric.toLowerCase()] ?? enumLabel(metric)) : t.value('detail_none')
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
