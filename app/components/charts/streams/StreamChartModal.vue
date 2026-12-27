<template>
  <UModal
    v-model:open="isOpen"
    :title="title"
    :ui="{ content: 'max-w-4xl' }"
    :description="modalDescription"
  >
    <template #body>
      <div v-if="loading" class="flex justify-center items-center h-64">
        <UIcon name="i-ph-circle-notch-bold" class="w-8 h-8 animate-spin text-dimmed" />
      </div>
      <div v-else-if="error" class="text-center text-error py-8">
        {{ error }}
      </div>
      <div v-else-if="isGpsStream && gpsCoordinates.length > 1" class="space-y-4">
        <UiWorkoutMap
          :coordinates="routeSamples"
          :streams="workoutStreams || undefined"
          :workout-id="workoutId"
          map-height="h-[22rem] sm:h-[28rem]"
        />
        <div class="grid gap-4 sm:grid-cols-3 text-center text-sm">
          <div class="bg-muted p-3 rounded">
            <div class="text-muted">{{ t('stream_modal_track_points') }}</div>
            <div class="font-semibold">{{ gpsCoordinates.length }}</div>
          </div>
          <div class="bg-muted p-3 rounded">
            <div class="text-muted">{{ t('stream_modal_start') }}</div>
            <div class="font-semibold">{{ startCoordinateLabel }}</div>
          </div>
          <div class="bg-muted p-3 rounded">
            <div class="text-muted">{{ t('stream_modal_end') }}</div>
            <div class="font-semibold">{{ endCoordinateLabel }}</div>
          </div>
        </div>
        <div class="flex flex-wrap justify-end gap-2">
          <UButton
            v-if="workoutId"
            color="neutral"
            variant="outline"
            icon="i-ph-file-arrow-down-bold"
            :loading="isExporting"
            @click="
              () => {
                void downloadGPX()
              }
            "
            >{{ t('stream_modal_download_gpx') }}</UButton
          >
          <UButton
            v-if="workoutId"
            color="neutral"
            variant="outline"
            icon="i-ph-map-trifold-bold"
            :to="`/workouts/${workoutId}/map`"
            >{{ t('stream_modal_open_map') }}</UButton
          >
        </div>
      </div>
      <div v-else-if="readings.length > 0">
        <BaseStreamChart
          :label="title"
          :data-points="displayStreamData"
          :labels="timeData"
          :color="chartColor"
          :y-axis-label="yAxisLabel"
        />
        <div class="mt-4 grid grid-cols-3 gap-4 text-center text-sm">
          <div class="bg-muted p-2 rounded">
            <div class="text-muted">{{ t('stream_modal_average') }}</div>
            <div class="font-semibold">{{ average }}</div>
          </div>
          <div class="bg-muted p-2 rounded">
            <div class="text-muted">{{ t('stream_modal_max') }}</div>
            <div class="font-semibold">{{ max }}</div>
          </div>
          <div class="bg-muted p-2 rounded">
            <div class="text-muted">{{ t('stream_modal_min') }}</div>
            <div class="font-semibold">{{ min }}</div>
          </div>
        </div>
      </div>
      <div v-else-if="isGpsStream" class="text-center text-muted py-8">
        {{ t('stream_modal_no_route_points') }}
      </div>
      <div v-else class="text-center text-muted py-8">{{ t('stream_modal_no_data') }}</div>
    </template>
    <template #footer>
      <div class="flex justify-end">
        <UButton
          color="neutral"
          variant="outline"
          :label="t('stream_modal_close')"
          @click="
            () => {
              isOpen = false
            }
          "
        />
      </div>
    </template>
  </UModal>
</template>

<script setup lang="ts">
  import { toCanonicalCadenceStream } from '#shared/cadence'
  import { chartColors } from '~/utils/chart-colors'
  import { useTranslate } from '@tolgee/vue'
  import {
    convertTemperature,
    convertElevation,
    convertVelocity,
    isRideWorkoutType,
    usesImperialDistance
  } from '~/utils/metrics'
  import { averageByTime, sampleCoverageSeconds } from '#shared/sample-clock'
  import { toStreamReadings } from '#shared/stream-readings'
  import BaseStreamChart from './BaseStreamChart.vue'
  import UiWorkoutMap from '~/components/ui/WorkoutMap.vue'

  const { t } = useTranslate('workout')

  const userStore = useUserStore()

  const props = defineProps<{
    workoutId: string
    streamKey: string
    title: string
    color?: string
    unit?: string
    activityType?: string | null
  }>()

  const isOpen = defineModel<boolean>('open')

  const loading = ref(false)
  // Only the answer for the stream chosen last may be shown
  let latestRequest = 0
  const isExporting = ref(false)
  const error = ref<string | null>(null)
  const streamData = ref<unknown[]>([])
  const workoutStreams = ref<Record<string, any> | null>(null)
  const timeData = ref<number[]>([])

  const chartColor = computed(() => props.color || chartColors.blue)
  const yAxisLabel = computed(() => props.unit || '')
  const workoutId = computed(() => props.workoutId)
  const isGpsStream = computed(() => props.streamKey === 'latlng')
  const modalDescription = computed(() =>
    isGpsStream.value ? t.value('stream_modal_route_desc') : t.value('stream_modal_data_desc')
  )
  const distanceUnits = computed(() => userStore.profile?.distanceUnits || 'Kilometers')
  const showVelocityAsSpeed = computed(
    () => props.streamKey === 'velocity' && isRideWorkoutType(props.activityType)
  )
  const isDistanceStream = computed(() => props.streamKey === 'distance')
  // A missing value stays in its place as a gap, because the times beside it are not filtered
  const alignedStreamData = computed(() => {
    const values = toStreamReadings(streamData.value, props.streamKey ?? '')
    return props.streamKey === 'cadence'
      ? toCanonicalCadenceStream(values, props.activityType)
      : values
  })
  function convertDistance(value: number) {
    return usesImperialDistance(distanceUnits.value) ? value / 1609.344 : value / 1000
  }

  function convertValue(value: number) {
    if (showVelocityAsSpeed.value) return convertVelocity(value, distanceUnits.value)
    if (isDistanceStream.value) return convertDistance(value)
    if (props.streamKey === 'altitude') return convertElevation(value, distanceUnits.value)
    if (props.streamKey === 'temp')
      return convertTemperature(value, userStore.profile?.temperatureUnits)
    return value
  }

  const displayStreamData = computed(() =>
    alignedStreamData.value.map((value) => (value === null ? null : convertValue(value)))
  )
  const readings = computed(() =>
    displayStreamData.value.filter((value): value is number => value !== null)
  )
  // One entry per sample, null without a position, because laps and colors go by sample
  const routeSamples = computed<([number, number] | null)[]>(() =>
    streamData.value.map((point) => {
      if (
        Array.isArray(point) &&
        point.length >= 2 &&
        typeof point[0] === 'number' &&
        Number.isFinite(point[0]) &&
        typeof point[1] === 'number' &&
        Number.isFinite(point[1])
      ) {
        return [point[0], point[1]]
      }

      if (
        point &&
        typeof point === 'object' &&
        'lat' in point &&
        'lng' in point &&
        typeof point.lat === 'number' &&
        Number.isFinite(point.lat) &&
        typeof point.lng === 'number' &&
        Number.isFinite(point.lng)
      ) {
        return [point.lat, point.lng]
      }

      return null
    })
  )
  const gpsCoordinates = computed(() =>
    routeSamples.value.filter((point): point is [number, number] => point !== null)
  )

  function formatCoordinate(value?: [number, number]) {
    if (!value) return '-'
    return `${value[0].toFixed(5)}, ${value[1].toFixed(5)}`
  }

  const startCoordinateLabel = computed(() => formatCoordinate(gpsCoordinates.value[0]))
  const endCoordinateLabel = computed(() =>
    formatCoordinate(gpsCoordinates.value[gpsCoordinates.value.length - 1])
  )

  function formatStat(value: number) {
    if (isDistanceStream.value) return formatNumber(value, 2)
    if (showVelocityAsSpeed.value) return formatNumber(value, 1)
    return formatNumber(value, Number.isInteger(value) ? 0 : 1)
  }

  const average = computed(() => {
    if (!readings.value.length) return '-'
    const values = displayStreamData.value.map((value) => value ?? NaN)
    const isTimed = timeData.value.length === values.length
    const seconds = isTimed ? sampleCoverageSeconds(timeData.value) : values.map(() => 1)
    return formatStat(averageByTime(values, seconds) ?? 0)
  })

  const max = computed(() => {
    if (!readings.value.length) return '-'
    return formatStat(readings.value.reduce((a, b) => Math.max(a, b)))
  })

  const min = computed(() => {
    if (!readings.value.length) return '-'
    return formatStat(readings.value.reduce((a, b) => Math.min(a, b)))
  })

  // The page mounts this dialog already open, and changes the stream before it opens it again
  watch(
    [isOpen, () => props.workoutId, () => props.streamKey],
    ([open]) => {
      if (open && props.workoutId && props.streamKey) void fetchStreamData()
    },
    { immediate: true }
  )

  async function fetchStreamData() {
    const request = ++latestRequest
    loading.value = true
    error.value = null
    streamData.value = []
    try {
      // We reuse the existing workout detail endpoint which includes streams
      // Ideally we might want a specific endpoint for just streams if payload is large,
      // but for now we extract from the full workout object or we can add a specific API.
      // Let's check if we can fetch just the streams or if we already have them in the parent.
      // Assuming we fetch fresh to ensure we get the full array data if it was truncated/optimized elsewhere.

      // Actually, looking at the previous step, the workout detail endpoint returns `streams: true`.
      // So the data might be huge.
      // Let's define a new lightweight endpoint for specific stream data if we want to be efficient,
      // OR just use the /api/workouts/:id response if we assume client has it.
      // BUT the 'streamKey' passed here (e.g. 'torque') matches the DB column name.

      const response: any = await ($fetch as any)(`/api/workouts/${props.workoutId}`)
      if (request !== latestRequest) return

      if (response && response.streams) {
        workoutStreams.value = response.streams
        // Map the prop streamKey (e.g., 'torque') to the response stream data
        // The API returns streams object with keys like 'torque', 'watts', etc.
        // And they are JSON arrays.

        // Handle case mapping if needed, but we standardized on camelCase/db names
        const key = props.streamKey

        if (response.streams[key] && Array.isArray(response.streams[key])) {
          streamData.value = response.streams[key]
          timeData.value = response.streams.time || []
        } else {
          error.value = t.value('stream_modal_not_found', { title: props.title })
        }
      } else {
        error.value = t.value('stream_modal_unavailable')
      }
    } catch (e: any) {
      if (request !== latestRequest) return
      error.value = e.message || t.value('stream_modal_load_failed')
    } finally {
      if (request === latestRequest) loading.value = false
    }
  }

  async function downloadGPX() {
    if (!props.workoutId || !import.meta.client) return

    try {
      isExporting.value = true
      const url = `/api/workouts/${props.workoutId}/export/gpx`
      const link = document.createElement('a')
      link.href = url
      link.setAttribute('download', '')
      document.body.appendChild(link)
      link.click()
      document.body.removeChild(link)
    } catch (e) {
      console.error('Failed to download GPX:', e)
    } finally {
      isExporting.value = false
    }
  }
</script>
