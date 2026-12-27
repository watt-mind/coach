<template>
  <div
    class="relative h-full w-full overflow-hidden rounded-none border-0 sm:rounded-xl sm:border sm:border-default bg-muted group"
  >
    <client-only>
      <div v-if="hasData" class="relative h-full w-full">
        <LMap
          ref="map"
          :zoom="zoom"
          :center="center"
          :options="mapOptions"
          class="h-full w-full z-0"
          @ready="onMapReady"
        >
          <LTileLayer :url="tileUrl" :attribution="attribution" layer-type="base" name="Base" />

          <!-- Main Route (possibly colored) -->
          <template v-if="coloredSegments.length > 0">
            <LPolyline
              v-for="(segment, index) in coloredSegments"
              :key="`segment-${index}`"
              :lat-lngs="segment.points"
              :color="segment.color"
              :weight="5"
              :opacity="0.9"
            />
          </template>
          <LPolyline
            v-else
            :lat-lngs="baseRoutePoints"
            :color="primaryColor"
            :weight="4"
            :opacity="0.8"
          />

          <!-- Scrub Marker -->
          <LCircleMarker
            v-if="scrubPoint"
            :lat-lng="scrubPoint"
            :radius="8"
            :color="'white'"
            :fill-color="chartColors.green"
            :fill-opacity="1"
            :weight="3"
            class="z-[2000]"
          />

          <!-- Start/End Markers -->
          <LCircleMarker
            v-if="startPoint"
            :lat-lng="startPoint"
            :radius="5"
            :color="'white'"
            :fill-color="chartColors.green"
            :fill-opacity="1"
            :weight="2"
          />
          <LCircleMarker
            v-if="endPoint"
            :lat-lng="endPoint"
            :radius="5"
            :color="'white'"
            :fill-color="chartColors.red"
            :fill-opacity="1"
            :weight="2"
          />
        </LMap>

        <!-- Overlay Info -->
        <div class="absolute top-3 left-3 z-[1000] pointer-events-none">
          <div>
            <div class="text-xs font-medium text-muted">
              {{ presetText(config.name) || t('map_view') }}
            </div>
          </div>
        </div>
      </div>

      <div v-else class="flex h-full flex-col items-center justify-center gap-3 text-muted">
        <UIcon name="i-ph-map-pin-bold" class="h-8 w-8" />
        <span class="text-xs font-semibold">{{ t('map_no_gps') }}</span>
      </div>
    </client-only>
  </div>
</template>

<script setup lang="ts">
  import { chartColors } from '~/utils/chart-colors'
  import { LCircleMarker, LMap, LPolyline, LTileLayer } from '~/utils/leaflet-components'
  import { mergeColoredSegments } from '~/utils/map-segments'
  import { useTranslate } from '@tolgee/vue'
  import { shallowRef } from 'vue'
  import { useAnalyticsBus } from '~/composables/useAnalyticsBus'

  const props = defineProps<{
    data: any
    config: any
  }>()

  const { t } = useTranslate('analytics')
  const { presetText } = usePresetText()
  const { onScrub } = useAnalyticsBus()
  const theme = useTheme()

  const mapObject = shallowRef<any>(null)
  const zoom = ref(13)
  const center = ref<[number, number]>([0, 0])
  const scrubIndex = ref<number | null>(null)

  const hasData = computed(() => {
    const dataset = props.data?.datasets?.[0]
    return dataset?.data?.some((p: any) => p.lat && p.lng)
  })

  const baseRoutePoints = computed(() => {
    const dataset = props.data?.datasets?.[0]
    if (!dataset?.data) return []
    return dataset.data
      .filter((p: any) => p.lat && p.lng)
      .map((p: any) => [p.lat, p.lng] as [number, number])
  })

  const startPoint = computed(() => baseRoutePoints.value[0] || null)
  const endPoint = computed(() => baseRoutePoints.value[baseRoutePoints.value.length - 1] || null)

  const scrubPoint = computed(() => {
    if (scrubIndex.value === null) return null
    const dataset = props.data?.datasets?.[0]
    const p = dataset?.data?.[scrubIndex.value]
    if (p?.lat && p.lng) return [p.lat, p.lng] as [number, number]
    return null
  })

  // Optional: Color the route based on the stream value
  const coloredSegments = computed(() => {
    const dataset = props.data?.datasets?.[0]
    if (!dataset?.data || baseRoutePoints.value.length < 2) return []

    // For now only color if explicitly requested or if it's a heatmap visualType
    if (props.config.visualType !== 'map-heatmap' && !props.config.settings?.showHeatmap) return []

    const segments: { points: [number, number][]; color: string }[] = []
    const data = dataset.data

    // Find range for coloring
    const values = data.map((p: any) => p.y).filter((v: any) => typeof v === 'number')
    const min = Math.min(...values)
    const max = Math.max(...values)
    const range = max - min || 1

    for (let i = 0; i < data.length - 1; i++) {
      const p1 = data[i]
      const p2 = data[i + 1]
      if (!p1.lat || !p1.lng || !p2.lat || !p2.lng) continue

      // Without a reading the segment takes the color of its other end, or the lowest
      const val = ((p1.y ?? p2.y ?? min) + (p2.y ?? p1.y ?? min)) / 2
      const normalized = Math.max(0, Math.min(1, (val - min) / range))

      // Low to high
      const color =
        normalized < 0.34
          ? chartColors.green
          : normalized < 0.67
            ? chartColors.amber
            : chartColors.red

      const pt1: [number, number] = [p1.lat, p1.lng]
      const pt2: [number, number] = [p2.lat, p2.lng]

      segments.push({
        points: [pt1, pt2],
        color
      })
    }

    return mergeColoredSegments(segments)
  })

  const { tileUrl } = useMapTiles()

  const attribution = '&copy; OpenStreetMap contributors &copy; CARTO'
  const primaryColor = computed(() => chartColors.green)

  const mapOptions = computed(() => ({
    scrollWheelZoom: false,
    dragging: true,
    zoomControl: true,
    doubleClickZoom: true
  }))

  function onMapReady(map: any) {
    mapObject.value = map
    fitBounds()
  }

  function fitBounds() {
    if (mapObject.value && baseRoutePoints.value.length > 0) {
      mapObject.value.fitBounds(baseRoutePoints.value, { padding: [20, 20] })
    }
  }

  // Listen for global scrub events
  const stopScrub = onScrub((event) => {
    // Only respond if workoutId matches or if it's a generic scrub
    if (event.workoutId && props.config.analysis?.workoutId !== event.workoutId) return

    // Find the closest point in our downsampled data
    // Since our data is already downsampled via LTTB, we can't just use the raw index.
    // We need to find the point with the closest X value (time/distance).
    const dataset = props.data?.datasets?.[0]
    if (!dataset?.data) return

    let bestIndex = 0
    let minDiff = Infinity
    for (let i = 0; i < dataset.data.length; i++) {
      const diff = Math.abs(dataset.data[i].x - event.x)
      if (diff < minDiff) {
        minDiff = diff
        bestIndex = i
      }
    }
    scrubIndex.value = bestIndex
  })

  onUnmounted(() => {
    stopScrub.off()
  })

  watch(baseRoutePoints, fitBounds)
</script>

<style scoped>
  :deep(.leaflet-control-attribution) {
    display: none !important;
  }
</style>
