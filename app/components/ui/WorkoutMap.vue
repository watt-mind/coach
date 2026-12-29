<template>
  <div
    :class="[
      mapHeight,
      'w-full rounded-xl overflow-hidden border border-default z-0 bg-elevated flex items-center justify-center  group'
    ]"
  >
    <client-only>
      <div v-if="latLngs.length > 0" class="relative h-full w-full">
        <!-- Metric Selector Overlay -->
        <div
          class="absolute bottom-4 right-4 z-[1000] flex flex-col gap-2 opacity-100 transition-opacity sm:bottom-auto sm:top-4 sm:opacity-0 sm:group-hover:opacity-100"
        >
          <div class="rounded-xl border border-default bg-default p-1.5">
            <UFieldGroup size="xs" variant="solid">
              <UButton
                v-for="mode in availableModes"
                :key="mode.id"
                :aria-label="mode.label"
                :color="selectedMode === mode.id ? 'primary' : 'neutral'"
                :variant="selectedMode === mode.id ? 'soft' : 'ghost'"
                :aria-pressed="selectedMode === mode.id"
                :icon="mode.icon"
                @click="
                  () => {
                    selectedMode = mode.id
                  }
                "
              >
                <span class="hidden sm:inline">{{ mode.label }}</span>
              </UButton>
            </UFieldGroup>

            <UButton
              v-if="lapSplits.length > 0"
              :aria-label="t('map_splits')"
              size="xs"
              :color="showSplits ? 'primary' : 'neutral'"
              :variant="showSplits ? 'soft' : 'ghost'"
              :aria-pressed="showSplits"
              :icon="showSplits ? 'i-ph-eye-bold' : 'i-ph-eye-slash-bold'"
              class="mt-2 w-full justify-center"
              @click="
                () => {
                  showSplits = !showSplits
                }
              "
            >
              <span class="hidden sm:inline">{{ t('map_splits') }}</span>
            </UButton>
          </div>
        </div>

        <LMap
          ref="map"
          :zoom="zoom"
          :center="center"
          :options="mapOptions"
          class="h-full w-full z-0"
          @ready="onMapReady"
        >
          <LTileLayer :url="tileUrl" :attribution="attribution" layer-type="base" name="Base" />

          <!-- Normal Route -->
          <template v-if="selectedMode === 'route' || coloredSegments.length === 0">
            <LPolyline
              v-for="(segment, index) in routeSegments"
              :key="`route-${index}`"
              :lat-lngs="segment"
              :color="primaryColor"
              :weight="4"
              :opacity="0.8"
            />
          </template>

          <!-- Colored Route Segments -->
          <template v-else>
            <LPolyline
              v-for="(segment, index) in coloredSegments"
              :key="`segment-${index}`"
              :lat-lngs="segment.points"
              :color="segment.color"
              :weight="5"
              :opacity="0.9"
            />
          </template>

          <!-- Highlight Segment (Lap) -->
          <template v-if="highlightSegmentParts">
            <LPolyline
              v-for="(segment, idx) in highlightSegmentParts"
              :key="`highlight-segment-${idx}`"
              :lat-lngs="segment"
              :color="chartColors.blue"
              :weight="8"
              :opacity="1"
              class="z-[1500]"
            />
          </template>

          <!-- Highlight Multiple Segments (Zones) -->
          <template v-if="highlightSegments">
            <LPolyline
              v-for="(seg, idx) in highlightSegments"
              :key="idx"
              :lat-lngs="seg"
              :color="chartColors.red"
              :weight="8"
              :opacity="1"
              class="z-[1400]"
            />
          </template>

          <!-- Split Markers -->
          <template v-if="showSplits">
            <LMarker
              v-for="(split, index) in splitMarkers"
              :key="`split-${index}`"
              :lat-lng="split.position"
              :icon="splitIcon(split.rotation)"
            >
              <LTooltip>
                <div class="p-2 space-y-1 min-w-[120px]">
                  <div class="flex items-center justify-between border-b border-default pb-1 mb-1">
                    <span class="text-xs font-medium text-muted">{{
                      t('map_split', { label: split.label })
                    }}</span>
                  </div>
                  <div class="flex items-center justify-between gap-4">
                    <span class="text-xs font-medium text-muted">{{ t('map_pace') }}</span>
                    <span class="text-sm font-semibold text-highlighted">{{ split.pace }}</span>
                  </div>
                  <div class="flex items-center justify-between gap-4">
                    <span class="text-xs font-medium text-muted">{{ t('map_time') }}</span>
                    <span class="text-xs font-semibold text-default">{{
                      formatTime(split.time)
                    }}</span>
                  </div>
                </div>
              </LTooltip>
            </LMarker>
          </template>

          <!-- Start Marker -->
          <LCircleMarker
            v-if="startPoint"
            :lat-lng="startPoint"
            :radius="6"
            :color="'white'"
            :fill-color="primaryColor"
            :fill-opacity="1"
            :weight="2"
          />

          <!-- End Marker -->
          <LCircleMarker
            v-if="endPoint"
            :lat-lng="endPoint"
            :radius="6"
            :color="'white'"
            :fill-color="'red'"
            :fill-opacity="1"
            :weight="2"
          />

          <!-- Highlight Marker -->
          <LCircleMarker
            v-if="highlightPoint"
            :lat-lng="highlightPoint"
            :radius="8"
            :color="'white'"
            :fill-color="chartColors.blue"
            :fill-opacity="1"
            :weight="3"
            class="z-[2000]"
          />
        </LMap>

        <!-- Attribution Overlay -->
        <div
          v-if="provider || providerLabel"
          class="absolute bottom-1 left-1 z-[1000] pointer-events-none"
        >
          <UiDataAttribution
            :provider="provider || ''"
            :device-name="deviceName"
            :fallback-label="providerLabel"
            mode="overlay"
          />
        </div>
      </div>
      <div v-else-if="loading" class="flex flex-col items-center gap-2 text-muted">
        <UIcon name="i-ph-circle-notch-bold" class="w-8 h-8 animate-spin" />
        <span class="text-sm">{{ t('map_loading') }}</span>
      </div>
      <div v-else class="flex flex-col items-center gap-2 px-4 text-center text-muted">
        <UIcon name="i-ph-map-trifold-bold" class="h-8 w-8" />
        <span class="text-sm">{{ t('map_no_route') }}</span>
      </div>
    </client-only>
  </div>
</template>

<script setup lang="ts">
  import { chartColors } from '~/utils/chart-colors'
  import {
    LCircleMarker,
    LMap,
    LMarker,
    LPolyline,
    LTileLayer,
    LTooltip
  } from '~/utils/leaflet-components'
  import { mergeColoredSegments } from '~/utils/map-segments'
  import { gpsSampleSpacing } from '#shared/gps-sample-spacing'
  import { estimatePauseGapSeconds } from '#shared/sample-clock'
  import { lapEndTimes } from '#shared/lap-times'
  import { useTranslate } from '@tolgee/vue'
  import { ref, computed, onMounted, watch } from 'vue'

  const { t } = useTranslate('workout')

  const props = withDefaults(
    defineProps<{
      coordinates: any[]
      loading?: boolean
      interactive?: boolean
      scrollWheelZoom?: boolean
      provider?: string
      providerLabel?: string
      deviceName?: string
      streams?: Record<string, any>
      workoutId?: string
      highlightIndex?: number | null
      highlightRange?: [number, number] | null
      highlightRanges?: [number, number][] | null
      mapHeight?: string
    }>(),
    {
      interactive: true,
      loading: false,
      scrollWheelZoom: false,
      provider: undefined,
      providerLabel: undefined,
      deviceName: undefined,
      streams: undefined,
      workoutId: undefined,
      highlightIndex: null,
      highlightRange: null,
      highlightRanges: null,
      mapHeight: 'h-96'
    }
  )

  const L = ref<any>(null)

  onMounted(async () => {
    if (import.meta.client) {
      L.value = await import('leaflet')
    }
  })

  const zoom = ref(13)
  const center = ref<[number, number]>([51.505, -0.09])
  const mapObject = ref<any>(null)

  const selectedMode = ref<'route' | 'altitude' | 'heartrate' | 'velocity'>('route')
  const showSplits = ref(true)
  const lapSplits = ref<any[]>([])

  const availableModes = computed(() => {
    const modes = [
      { id: 'route', label: t.value('map_mode_route'), icon: 'i-ph-map-trifold-bold' }
    ] as any[]

    if (props.streams?.altitude)
      modes.push({
        id: 'altitude',
        label: t.value('map_mode_elevation'),
        icon: 'i-ph-trend-up-bold'
      })
    if (props.streams?.heartrate)
      modes.push({
        id: 'heartrate',
        label: t.value('map_mode_heart_rate'),
        icon: 'i-ph-heart-bold'
      })
    if (props.streams?.velocity || props.streams?.velocity_smooth)
      modes.push({ id: 'velocity', label: t.value('map_pace'), icon: 'i-ph-lightning-bold' })

    return modes
  })

  watch(
    () => props.streams?.lapSplits,
    (splits) => {
      if (Array.isArray(splits)) {
        lapSplits.value = splits
      }
    },
    { immediate: true }
  )

  // Fetch splits only when the parent did not already supply stream splits
  if (props.workoutId) {
    onMounted(async () => {
      if (Array.isArray(props.streams?.lapSplits)) return
      try {
        const data = await ($fetch as any)(`/api/workouts/${props.workoutId}/streams`)
        if (data?.lapSplits) {
          lapSplits.value = data.lapSplits
        }
      } catch (e) {
        console.error('Failed to fetch splits for map:', e)
      }
    })
  }

  // Calculate split positions on the map
  const splitMarkers = computed(() => {
    if (
      !showSplits.value ||
      !lapSplits.value.length ||
      !props.streams?.time ||
      !latLngs.value.length
    )
      return []

    const markers: any[] = []
    const timeStream = props.streams.time
    const endTimes = lapEndTimes(lapSplits.value)

    // Skip the last lap if it's just the end point (already has a marker)
    const lapsToProcess = lapSplits.value.slice(0, -1)

    // A later lap cannot end at an earlier sample on a sorted clock. Keep the
    // original search for recordings where the clock resets.
    let previousTime = -Infinity
    const ordered = timeStream.every((time: number) => {
      if (!Number.isFinite(time) || time < previousTime) return false
      previousTime = time
      return true
    })
    let previousIndex = 0
    lapsToProcess.forEach((split, index) => {
      const cumulativeTime = endTimes[index]!

      // Find the index in the time stream closest to this cumulative time
      let closestIdx = 0
      let minDiff = Infinity

      const start = ordered && index && cumulativeTime >= endTimes[index - 1]! ? previousIndex : 0
      for (let i = start; i < timeStream.length; i++) {
        const diff = Math.abs(timeStream[i] - cumulativeTime)
        if (diff < minDiff) {
          minDiff = diff
          closestIdx = i
        } else if (diff > minDiff) {
          break
        }
      }

      previousIndex = closestIdx

      // Use raw latLngs to maintain index alignment
      const position = latLngs.value[closestIdx]
      if (position) {
        // Calculate rotation for the arrow based on the segment direction
        let rotation = 0
        if (closestIdx < latLngs.value.length - 1) {
          const p1 = latLngs.value[closestIdx]
          const p2 = latLngs.value[closestIdx + 1]
          if (p1 && p2) {
            const lat1 = Array.isArray(p1) ? p1[0] : p1.lat
            const lng1 = Array.isArray(p1) ? p1[1] : p1.lng
            const lat2 = Array.isArray(p2) ? p2[0] : p2.lat
            const lng2 = Array.isArray(p2) ? p2[1] : p2.lng
            rotation = (Math.atan2(lng2 - lng1, lat2 - lat1) * 180) / Math.PI
          }
        }

        markers.push({
          position,
          rotation,
          label: split.lap,
          pace: split.pace,
          distance: split.distance,
          time: split.time
        })
      }
    })

    return markers
  })

  // Arrow Icon for splits
  const splitIcon = (rotation: number) => {
    if (!L.value) return null
    return L.value.divIcon({
      className: 'split-marker-icon',
      html: `<div style="transform: rotate(${rotation}deg); width: 12px; height: 12px; display: flex; items-center; justify-center;">
               <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="4" stroke-linecap="round" stroke-linejoin="round" class="text-white drop-shadow-sm">
                 <polyline points="7 11 12 6 17 11"></polyline>
                 <polyline points="7 18 12 13 17 18"></polyline>
               </svg>
             </div>`,
      iconSize: [12, 12],
      iconAnchor: [6, 6]
    })
  }

  // Map options
  const mapOptions = computed(() => ({
    scrollWheelZoom: props.scrollWheelZoom || false,
    dragging: props.interactive !== false,
    zoomControl: props.interactive !== false,
    doubleClickZoom: props.interactive !== false
  }))

  // Theme handling
  const { tileUrl } = useMapTiles()

  const attribution =
    '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors &copy; <a href="https://carto.com/attributions">CARTO</a>'
  const primaryColor = computed(() => chartColors.green)

  const latLngs = computed(() => {
    if (!props.coordinates || !Array.isArray(props.coordinates)) return []

    // Preserve original indices for highlight mapping (COACH-WATTS-13)
    return props.coordinates.map((coord) => {
      if (!coord) return null
      if (Array.isArray(coord)) {
        if (
          coord.length >= 2 &&
          typeof coord[0] === 'number' &&
          !isNaN(coord[0]) &&
          typeof coord[1] === 'number' &&
          !isNaN(coord[1])
        ) {
          return coord
        }
        return null
      }
      if (
        typeof coord.lat === 'number' &&
        !isNaN(coord.lat) &&
        typeof coord.lng === 'number' &&
        !isNaN(coord.lng)
      ) {
        return coord
      }
      return null
    })
  })

  const routeBreaks = computed(() => {
    const indices: number[] = []
    latLngs.value.forEach((point, index) => {
      if (point) indices.push(index)
    })
    // A single lost fix is no gap in the route, as in the GPX export.
    const spacing = Math.max(2, gpsSampleSpacing(indices))
    const time = props.streams?.time
    const times = Array.isArray(time) ? indices.map((i) => time[i]) : []
    const pauseAfter = estimatePauseGapSeconds(times)
    const breaks = new Set<number>()
    for (let i = 1; i < indices.length; i++) {
      if (indices[i]! - indices[i - 1]! > spacing || times[i] - times[i - 1] > pauseAfter) {
        breaks.add(indices[i]!)
      }
    }
    return breaks
  })
  const routeSegments = computed(() => toPolylineSegments(0, latLngs.value.length - 1))

  const baseRoutePoints = computed(() => latLngs.value.filter(Boolean) as [number, number][])

  const coloredSegments = computed(() => {
    if (selectedMode.value === 'route' || !props.streams || !latLngs.value.length) return []

    let streamKey: any = selectedMode.value
    if (
      selectedMode.value === 'velocity' &&
      !props.streams.velocity &&
      props.streams.velocity_smooth
    ) {
      streamKey = 'velocity_smooth'
    }

    const stream = props.streams[streamKey]
    if (!stream || !Array.isArray(stream)) return []

    // Ensure stream and coordinates have same length (they should)
    const length = Math.min(latLngs.value.length, stream.length)
    if (length < 2) return []

    // To prevent too many DOM elements, we decimate the points for colored visualization
    // 500 segments is usually enough for a good look without killing performance
    const maxSegments = 500
    const step = Math.max(1, Math.floor(length / maxSegments))

    const segments: { points: any[]; color: string }[] = []

    // Calculate min/max for normalization (excluding potential outliers)
    const validValues = stream.filter((v) => typeof v === 'number' && !isNaN(v))
    if (validValues.length === 0) return []

    // Sort to find percentiles for better contrast
    const sorted = [...validValues].sort((a, b) => a - b)
    const min = sorted[Math.floor(sorted.length * 0.05)] // 5th percentile
    const max = sorted[Math.floor(sorted.length * 0.95)] // 95th percentile
    const range = max - min || 1

    for (let i = 0; i < length - step; i += step) {
      const p1 = latLngs.value[i]
      const p2 = latLngs.value[Math.min(i + step, length - 1)]

      // Skip segment if either end is null
      if (!p1 || !p2) continue

      // Get average value for this segment
      let avgValue = 0
      let count = 0
      let crossesGap = false
      for (let j = i; j < Math.min(i + step, length); j++) {
        if (routeBreaks.value.has(j + 1)) {
          crossesGap = true
          break
        }
        if (typeof stream[j] === 'number' && !isNaN(stream[j])) {
          avgValue += stream[j]
          count++
        }
      }
      if (crossesGap) continue
      avgValue = count > 0 ? avgValue / count : min

      // Normalize 0 to 1
      const normalized = Math.max(0, Math.min(1, (avgValue - min) / range))

      // Map to color
      let color = ''
      if (selectedMode.value === 'heartrate') {
        // Red (high) to Green (low) - actually HR usually Red is high intensity
        // Let's go Green (low) -> Yellow -> Red (high)
        const hue = (1 - normalized) * 120 // 120 (green) to 0 (red)
        color = `hsl(${hue}, 80%, 50%)`
      } else if (selectedMode.value === 'altitude') {
        // Brown (low) to White/Blue (high)
        const light = 30 + normalized * 50
        color = `hsl(30, 50%, ${light}%)`
      } else if (selectedMode.value === 'velocity') {
        // Green (fast) to Red (slow)
        const hue = normalized * 120 // 0 (red) to 120 (green)
        color = `hsl(${hue}, 80%, 50%)`
      }

      segments.push({
        points: [p1, p2],
        color
      })
    }

    return mergeColoredSegments(segments as { points: [number, number][]; color: string }[])
  })

  const startPoint = computed(() => baseRoutePoints.value[0] ?? null)
  const endPoint = computed(() => baseRoutePoints.value.at(-1) ?? null)

  const highlightPoint = computed(() => {
    if (props.highlightIndex === null || props.highlightIndex === undefined) return null
    if (!latLngs.value.length) return null
    return latLngs.value[Math.min(props.highlightIndex, latLngs.value.length - 1)]
  })

  function toPolylineSegments(start: number, end: number) {
    const segments: any[][] = []
    let currentSegment: any[] = []

    for (let i = start; i <= end && i < latLngs.value.length; i++) {
      const point = latLngs.value[i]
      if (!point) continue
      if (routeBreaks.value.has(i)) {
        if (currentSegment.length > 1) segments.push(currentSegment)
        currentSegment = []
      }
      currentSegment.push(point)
    }

    if (currentSegment.length > 1) {
      segments.push(currentSegment)
    }

    return segments
  }

  const highlightSegments = computed(() => {
    if (!props.highlightRanges?.length || !latLngs.value.length) return null

    return props.highlightRanges
      .flatMap(([start, end]) => toPolylineSegments(start, end))
      .filter((segment) => segment.length > 1)
  })

  const highlightSegmentParts = computed(() => {
    if (!props.highlightRange || !latLngs.value.length) return null

    const segments = toPolylineSegments(props.highlightRange[0], props.highlightRange[1])
    return segments.length > 0 ? segments : null
  })

  const onMapReady = (map: any) => {
    mapObject.value = map
    fitBounds()
  }

  const fitBounds = () => {
    if (mapObject.value && baseRoutePoints.value.length > 0) {
      mapObject.value.fitBounds(baseRoutePoints.value, { padding: [50, 50] })
    }
  }

  defineExpose({
    fitBounds,
    mapObject
  })

  function formatTime(seconds: number): string {
    const total = Math.round(seconds)
    const hours = Math.floor(total / 3600)
    const mins = Math.floor((total % 3600) / 60)
    const secs = total % 60

    if (hours > 0) {
      return `${hours}:${mins.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}`
    }
    return `${mins}:${secs.toString().padStart(2, '0')}`
  }

  let fitBoundsTimer: ReturnType<typeof setTimeout> | null = null

  watch(
    () => props.coordinates,
    () => {
      if (fitBoundsTimer) clearTimeout(fitBoundsTimer)
      fitBoundsTimer = setTimeout(() => {
        fitBoundsTimer = null
        fitBounds()
      }, 100)
    }
  )

  onBeforeUnmount(() => {
    if (fitBoundsTimer) {
      clearTimeout(fitBoundsTimer)
      fitBoundsTimer = null
    }
  })
</script>

<style scoped>
  :deep(.leaflet-pane) {
    z-index: 10 !important;
  }
  :deep(.leaflet-bottom) {
    z-index: 11 !important;
  }
  :deep(.leaflet-control-attribution) {
    display: none !important;
  }
</style>
