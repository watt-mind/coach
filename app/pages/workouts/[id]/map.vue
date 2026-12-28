<template>
  <UDashboardPanel id="workout-map-detail" :ui="{ body: 'p-0 sm:p-0 lg:p-0' }">
    <template #header>
      <UDashboardNavbar :title="pageTitle">
        <template #leading>
          <UiBackButton :to="`/workouts/${workoutId}`" :label="t('intervals_back')" icon-only />
        </template>
        <template #right>
          <div v-if="workout && hasRecordedRoute" class="flex items-center gap-2 sm:gap-4">
            <UButton
              icon="i-ph-file-arrow-down-bold"
              color="neutral"
              variant="outline"
              size="xs"
              :loading="isExporting"
              :aria-label="t('map_download_gpx')"
              @click="
                () => {
                  void downloadGPX()
                }
              "
            >
              <span class="hidden sm:inline">{{ t('map_download_gpx') }}</span>
            </UButton>
          </div>
        </template>
      </UDashboardNavbar>
    </template>

    <template #body>
      <div v-if="loading" class="flex items-center justify-center h-full">
        <UIcon name="i-ph-circle-notch-bold" class="w-8 h-8 animate-spin text-muted" />
      </div>

      <div v-else-if="error" class="p-8">
        <UAlert icon="i-ph-warning-bold" color="error" variant="soft" :title="error" />
      </div>

      <div
        v-else-if="workout"
        class="flex h-full min-h-0 flex-col gap-3 overflow-y-auto overscroll-y-contain pb-3 sm:gap-4 sm:p-4"
      >
        <div class="flex flex-wrap items-center justify-between gap-3 px-3 pt-3 sm:px-0 sm:pt-0">
          <div class="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-1 text-sm text-muted">
            <span>{{ formatDatePrimary(workout.date) }}</span>
            <UiDataAttribution :provider="workout.source" :device-name="workout.deviceName" />
          </div>
          <UTabs
            v-model="layoutMode"
            :items="[
              {
                label: hasRoute ? t('map_layout_map_first') : t('map_layout_one_chart'),
                value: 'default'
              },
              {
                label: hasRoute ? t('map_layout_chart_focus') : t('map_layout_separate_charts'),
                value: 'chart-focus'
              }
            ]"
            :content="false"
            size="sm"
            class="hidden w-fit lg:flex"
          />
        </div>

        <div :class="contentGridClass">
          <div v-if="hasRoute" :class="mapCardClass">
            <UiWorkoutMap
              ref="workoutMap"
              :coordinates="hasRecordedRoute ? workout.streams.latlng : summaryPolylineCoordinates"
              :streams="hasRecordedRoute ? workout.streams : undefined"
              :loading="loading"
              :workout-id="hasRecordedRoute ? workout.id : undefined"
              :highlight-index="hasRecordedRoute ? hoverIndex : null"
              :highlight-range="hasRecordedRoute ? activeHighlightRange : null"
              :highlight-ranges="zoneHoverRangesForDisplay"
              :interactive="true"
              class="!h-full !rounded-none !border-0"
            />
          </div>

          <div :class="splitsCardClass">
            <div class="border-b border-default bg-muted">
              <div class="px-3 pt-3 flex items-center justify-between">
                <h2 class="text-base font-semibold text-highlighted">
                  {{ t('map_segment_analysis') }}
                </h2>
              </div>
              <div class="overflow-x-auto px-2 pb-1">
                <UTabs
                  v-model="segmentTab"
                  :items="[
                    { label: t('map_laps'), value: 'laps', icon: 'i-ph-flag-bold' },
                    { label: t('map_intervals'), value: 'intervals', icon: 'i-ph-timer-bold' },
                    { label: t('map_peaks'), value: 'peaks', icon: 'i-ph-chart-bar-bold' },
                    {
                      label: t('map_climbs'),
                      value: 'climbs',
                      icon: 'i-ph-trend-up-bold'
                    },
                    { label: t('map_zones'), value: 'zones', icon: 'i-ph-heart-bold' }
                  ]"
                  variant="link"
                  class="min-w-max"
                />
              </div>
            </div>

            <div class="flex-1 overflow-y-auto">
              <!-- LAPS TABLE -->
              <table v-if="segmentTab === 'laps'" class="min-w-full divide-y divide-default">
                <thead class="bg-muted sticky top-0 z-10 backdrop-blur-sm">
                  <tr>
                    <th class="px-4 py-2 text-left text-xs font-medium text-muted">
                      {{ t('map_lap') }}
                    </th>
                    <th class="px-4 py-2 text-left text-xs font-medium text-muted">
                      {{ isRide ? t('pacing_speed') : t('map_pace') }}
                    </th>
                    <th class="px-4 py-2 text-left text-xs font-medium text-muted">
                      {{ t('map_dist') }}
                    </th>
                  </tr>
                </thead>
                <tbody class="divide-y divide-default">
                  <tr
                    v-for="split in lapSplits"
                    :key="split.lap"
                    data-mouse-shortcut
                    :class="[
                      'hover:bg-muted transition-colors cursor-pointer',
                      isSelectedSplit(split) ? 'bg-primary/10' : ''
                    ]"
                    @mouseenter="onSplitHover(split)"
                    @mouseleave="onSplitLeave"
                    @click="selectSplit(split)"
                  >
                    <td class="px-4 py-2.5 text-xs font-semibold text-highlighted">
                      <button
                        type="button"
                        class="text-left font-semibold hover:underline"
                        :aria-pressed="isSelectedSplit(split)"
                      >
                        {{ split.lap }}
                      </button>
                    </td>
                    <td class="px-4 py-2.5 text-xs font-medium text-toned tabular-nums">
                      {{
                        isRide && split.time
                          ? formatVelocity(split.distance / split.time, distanceUnits)
                          : split.pace
                      }}
                    </td>
                    <td class="px-4 py-2.5 text-xs font-medium text-toned tabular-nums">
                      {{ formatDistance(split.distance) }}
                    </td>
                  </tr>
                  <tr v-if="lapSplits.length === 0">
                    <td colspan="3" class="px-4 py-8 text-center text-sm text-muted">
                      {{ t('map_no_laps') }}
                    </td>
                  </tr>
                </tbody>
              </table>

              <!-- INTERVALS TABLE -->
              <table
                v-else-if="segmentTab === 'intervals'"
                class="min-w-full divide-y divide-default"
              >
                <thead class="bg-muted sticky top-0 z-10 backdrop-blur-sm">
                  <tr>
                    <th class="px-4 py-2 text-left text-xs font-medium text-muted">
                      {{ t('map_type') }}
                    </th>
                    <th class="px-4 py-2 text-left text-xs font-medium text-muted">
                      {{ t('map_avg') }}
                    </th>
                    <th class="px-4 py-2 text-left text-xs font-medium text-muted">
                      {{ t('detail_time') }}
                    </th>
                  </tr>
                </thead>
                <tbody class="divide-y divide-default">
                  <tr
                    v-for="(interval, idx) in detectedIntervals"
                    :key="idx"
                    data-mouse-shortcut
                    :class="[
                      'hover:bg-muted transition-colors cursor-pointer',
                      isSelectedSplit(interval) ? 'bg-primary/10' : ''
                    ]"
                    @mouseenter="onSplitHover(interval)"
                    @mouseleave="onSplitLeave"
                    @click="selectSplit(interval)"
                  >
                    <td class="px-4 py-2.5 text-xs font-semibold text-highlighted">
                      <button
                        type="button"
                        class="text-left font-semibold hover:underline"
                        :aria-pressed="isSelectedSplit(interval)"
                      >
                        {{ enumLabel(interval.type) }}
                      </button>
                    </td>
                    <td class="px-4 py-2.5 text-xs font-medium text-toned tabular-nums">
                      {{
                        interval.avg_power
                          ? Math.round(interval.avg_power) + ' W'
                          : interval.avg_pace
                            ? formatMovement(interval.avg_pace)
                            : '-'
                      }}
                    </td>
                    <td class="px-4 py-2.5 text-xs font-medium text-toned tabular-nums">
                      {{ formatTime(interval.duration) }}
                    </td>
                  </tr>
                  <tr v-if="detectedIntervals.length === 0">
                    <td colspan="3" class="px-4 py-8 text-center text-xs text-muted font-medium">
                      {{ t('map_no_intervals') }}
                    </td>
                  </tr>
                </tbody>
              </table>

              <!-- PEAKS TABLE -->
              <table v-else-if="segmentTab === 'peaks'" class="min-w-full divide-y divide-default">
                <thead class="bg-muted sticky top-0 z-10 backdrop-blur-sm">
                  <tr>
                    <th class="px-4 py-2 text-left text-xs font-medium text-muted">
                      {{ t('map_window') }}
                    </th>
                    <th class="px-4 py-2 text-left text-xs font-medium text-muted">
                      {{ t('detail_power') }}
                    </th>
                    <th class="px-4 py-2 text-left text-xs font-medium text-muted">
                      {{ t('detail_time') }}
                    </th>
                  </tr>
                </thead>
                <tbody class="divide-y divide-default">
                  <tr
                    v-for="peak in peakPowerWindows"
                    :key="peak.duration"
                    data-mouse-shortcut
                    :class="[
                      'hover:bg-muted transition-colors cursor-pointer',
                      selectedSegmentSource?.type === 'peak' &&
                      selectedSegmentSource.duration === peak.duration
                        ? 'bg-primary/10'
                        : ''
                    ]"
                    @click="
                      () => {
                        void selectPeakWindow(peak)
                      }
                    "
                  >
                    <td class="px-4 py-2.5 text-xs font-semibold text-highlighted">
                      <button
                        type="button"
                        class="text-left font-semibold hover:underline"
                        :aria-pressed="
                          selectedSegmentSource?.type === 'peak' &&
                          selectedSegmentSource.duration === peak.duration
                        "
                      >
                        {{ peak.durationLabel }}
                      </button>
                    </td>
                    <td class="px-4 py-2.5 text-xs font-medium text-toned tabular-nums">
                      {{ peak.power }} W
                    </td>
                    <td class="px-4 py-2.5 text-xs font-medium text-toned tabular-nums">
                      {{ formatTime(peak.startTime) }}–{{ formatTime(peak.endTime) }}
                    </td>
                  </tr>
                  <tr v-if="peakPowerError">
                    <td colspan="3" class="px-4 py-8 text-center text-xs text-muted font-medium">
                      <p class="mb-2">{{ peakPowerError }}</p>
                      <UButton
                        color="neutral"
                        variant="outline"
                        size="xs"
                        icon="i-ph-arrows-clockwise-bold"
                        @click="fetchPeakPowerWindows"
                      >
                        {{ $t({ key: 'retry', ns: 'common' }) }}
                      </UButton>
                    </td>
                  </tr>
                  <tr v-else-if="!peakPowerLoading && peakPowerWindows.length === 0">
                    <td colspan="3" class="px-4 py-8 text-center text-xs text-muted font-medium">
                      {{ t('map_no_peaks') }}
                    </td>
                  </tr>
                  <tr v-if="peakPowerLoading">
                    <td colspan="3" class="px-4 py-8 text-center text-xs text-muted font-medium">
                      {{ t('map_loading_peaks') }}
                    </td>
                  </tr>
                </tbody>
              </table>

              <!-- CLIMBS TABLE -->
              <table v-else-if="segmentTab === 'climbs'" class="min-w-full divide-y divide-default">
                <thead class="bg-muted sticky top-0 z-10 backdrop-blur-sm">
                  <tr>
                    <th class="px-4 py-2 text-left text-xs font-medium text-muted">
                      {{ t('detail_gain') }}
                    </th>
                    <th class="px-4 py-2 text-left text-xs font-medium text-muted">
                      {{ t('detail_grade') }}
                    </th>
                    <th class="px-4 py-2 text-left text-xs font-medium text-muted">
                      {{ t('map_dist') }}
                    </th>
                  </tr>
                </thead>
                <tbody class="divide-y divide-default">
                  <tr
                    v-for="(climb, idx) in detectedClimbs"
                    :key="idx"
                    data-mouse-shortcut
                    :class="[
                      'hover:bg-muted transition-colors cursor-pointer',
                      isSelectedSplit(climb) ? 'bg-primary/10' : ''
                    ]"
                    @mouseenter="onSplitHover(climb)"
                    @mouseleave="onSplitLeave"
                    @click="selectSplit(climb)"
                  >
                    <td class="px-4 py-2.5 text-xs font-semibold text-highlighted">
                      <button
                        type="button"
                        class="text-left font-semibold hover:underline"
                        :aria-pressed="isSelectedSplit(climb)"
                      >
                        +{{ formatElevation(climb.ascent) }}
                      </button>
                    </td>
                    <td class="px-4 py-2.5 text-xs font-medium text-toned tabular-nums">
                      {{ climb.avg_grade }}%
                    </td>
                    <td class="px-4 py-2.5 text-xs font-medium text-toned tabular-nums">
                      {{ formatDistance(climb.distance) }}
                    </td>
                  </tr>
                  <tr v-if="detectedClimbs.length === 0">
                    <td colspan="3" class="px-4 py-8 text-center text-xs text-muted font-medium">
                      {{ t('map_no_climbs') }}
                    </td>
                  </tr>
                </tbody>
              </table>

              <!-- ZONES TABLE -->
              <table v-else-if="segmentTab === 'zones'" class="min-w-full divide-y divide-default">
                <thead class="bg-muted sticky top-0 z-10 backdrop-blur-sm">
                  <tr>
                    <th class="px-4 py-2 text-left text-xs font-medium text-muted">
                      {{ t('map_zone') }}
                    </th>
                    <th class="px-4 py-2 text-left text-xs font-medium text-muted">bpm</th>
                    <th class="px-4 py-2 text-left text-xs font-medium text-muted">
                      {{ t('detail_time') }}
                    </th>
                    <th class="px-4 py-2 text-left text-xs font-medium text-muted">%</th>
                  </tr>
                </thead>
                <tbody class="divide-y divide-default">
                  <tr v-for="zone in hrZones" :key="zone.index" class="transition-colors">
                    <td class="px-4 py-2.5 text-xs font-semibold text-highlighted">
                      {{ zoneLabel(zone.name) }}
                    </td>
                    <td class="px-4 py-2.5 text-xs font-medium text-toned tabular-nums">
                      {{ formatZoneRange(zone) }}
                    </td>
                    <td class="px-4 py-2.5 text-xs font-medium text-toned tabular-nums">
                      {{ formatTime(zone.time) }}
                    </td>
                    <td class="px-4 py-2.5 text-xs font-medium text-toned tabular-nums">
                      {{
                        Math.round(
                          (zone.time /
                            (hrZones.reduce((a, b) => a + b.time, 0) || workout.duration || 1)) *
                            100
                        )
                      }}%
                    </td>
                  </tr>
                  <tr v-if="hrZones.length === 0">
                    <td colspan="4" class="px-4 py-8 text-center text-xs text-muted font-medium">
                      {{ t('map_no_zones') }}
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
          </div>

          <div :class="chartsCardClass">
            <div
              class="flex flex-col gap-3 border-b border-default bg-muted p-3 lg:flex-row lg:items-center lg:justify-between"
            >
              <div class="flex min-w-0 flex-col gap-2 sm:flex-row sm:items-center sm:gap-4">
                <h2 class="text-base font-semibold text-highlighted">
                  {{ t('map_stream_analysis') }}
                </h2>
                <div class="flex min-w-0 flex-wrap items-center gap-2">
                  <UButton
                    v-if="zoomRange"
                    icon="i-ph-magnifying-glass-minus-bold"
                    size="xs"
                    color="neutral"
                    variant="outline"
                    @click="
                      () => {
                        void resetZoom()
                      }
                    "
                  >
                    {{ t('map_reset_zoom') }}
                  </UButton>
                  <UButton
                    v-if="selectedSegmentRange"
                    icon="i-ph-x-bold"
                    size="xs"
                    color="neutral"
                    variant="outline"
                    @click="
                      () => {
                        void clearSelectedSegment()
                      }
                    "
                  >
                    {{ t('map_clear_selection') }}
                  </UButton>
                  <client-only>
                    <USelectMenu
                      v-model="selectedStreamValues"
                      :aria-label="t('map_add_streams')"
                      multiple
                      :placeholder="t('map_add_streams')"
                      :items="availableStreamOptions"
                      value-key="value"
                      label-key="label"
                      size="xs"
                      class="min-w-0 flex-1 sm:w-48 sm:flex-none"
                    >
                      <template #leading>
                        <UIcon name="i-ph-plus-circle-bold" class="w-3.5 h-3.5" />
                      </template>
                    </USelectMenu>
                  </client-only>
                </div>
              </div>
              <div
                v-if="hoverIndex !== null && workout?.streams?.time"
                class="max-w-full text-sm tabular-nums text-muted"
              >
                {{ hoverText }}
              </div>
            </div>

            <div
              v-if="selectedSegmentRange"
              ref="selectedSegmentPanel"
              class="border-b border-default bg-default px-3 py-3"
            >
              <div class="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
                <div class="min-w-0">
                  <p class="text-xs font-medium text-muted">
                    {{ t('map_selected_segment') }}
                  </p>
                  <p class="truncate text-sm font-semibold text-highlighted">
                    {{ selectedSegmentLabel }}
                  </p>
                </div>
                <div
                  class="grid grid-cols-3 gap-2 text-xs sm:grid-cols-4 lg:flex lg:flex-wrap lg:justify-end"
                >
                  <div
                    v-for="metric in selectedSegmentMetricItems"
                    :key="metric.label"
                    class="min-w-0 rounded-lg border border-default bg-muted px-3 py-2"
                  >
                    <p class="text-xs font-medium text-muted">
                      {{ metric.label }}
                    </p>
                    <p class="text-sm font-semibold tabular-nums text-highlighted">
                      {{ metric.value }}
                    </p>
                  </div>
                </div>
              </div>
              <p v-if="selectedSegmentLoading" class="mt-2 text-xs font-semibold text-primary">
                {{ t('map_calculating') }}
              </p>
              <p v-else-if="selectedSegmentError" class="mt-2 text-xs font-semibold text-error">
                {{ selectedSegmentError }}
              </p>
            </div>

            <div
              :class="[
                'flex-1 p-4',
                layoutMode === 'chart-focus'
                  ? 'overflow-y-auto space-y-0'
                  : 'overflow-hidden flex flex-col'
              ]"
            >
              <div
                v-if="selectedStreamObjects.length === 0 && zoomedStreams?.time?.length"
                class="flex flex-col items-center justify-center h-full text-muted space-y-2 py-12"
              >
                <UIcon name="i-ph-chart-bar-bold" class="w-12 h-12 opacity-20" />
                <p class="text-xs font-semibold">
                  {{ t('map_select_streams') }}
                </p>
              </div>

              <div
                v-else-if="!zoomedStreams?.time?.length"
                class="flex flex-col items-center justify-center min-h-[280px] flex-1 text-muted space-y-2 py-12"
              >
                <UIcon name="i-ph-chart-bar-bold" class="w-12 h-12 opacity-20" />
                <p class="text-xs font-semibold">
                  {{ t('map_no_timing') }}
                </p>
              </div>

              <!-- Default Layout: Single Unified Chart -->
              <div v-else-if="layoutMode === 'default'" class="min-h-[280px] flex-1 sm:min-h-0">
                <client-only>
                  <StreamChart
                    :datasets="unifiedChartDatasets"
                    :labels="zoomedStreams.time"
                    :height-class="'h-full'"
                    :highlight-index="zoomedHoverIndex"
                    :highlight-range="zoomedActiveHighlightRange"
                    :highlight-ranges="zoomedZoneHoverRangesForDisplay"
                    drag-mode="select"
                    @chart-hover="onChartHover"
                    @chart-leave="onChartLeave"
                    @chart-zoom="onChartZoom"
                    @chart-select="onChartSelect"
                  />
                </client-only>
              </div>

              <!-- Focus Layout: Stacked Draggable Charts -->
              <draggable
                v-else
                v-model="selectedStreamObjects"
                item-key="value"
                handle=".drag-handle"
                ghost-class="opacity-50"
                class="space-y-0"
                data-reorder-list
              >
                <template #item="{ element: streamObject, index: idx }">
                  <div
                    class="relative group border-b border-default last:border-0 pb-1 pt-1 first:pt-0"
                  >
                    <div
                      class="absolute top-1 right-2 z-10 opacity-0 group-hover:opacity-100 focus-within:opacity-100 transition-opacity flex items-center gap-1"
                    >
                      <div
                        class="drag-handle cursor-grab active:cursor-grabbing p-1 text-muted hover:text-toned"
                      >
                        <UIcon name="i-ph-dots-six-bold" class="w-4 h-4" />
                      </div>
                      <UiReorderButtons
                        :index="idx"
                        :length="selectedStreamObjects.length"
                        :label="getStreamMetadata(streamObject.value).label"
                        @move="selectedStreamObjects = moveItem(selectedStreamObjects, idx, $event)"
                      />
                      <UButton
                        :aria-label="$t({ key: 'a11y_close', ns: 'common' })"
                        icon="i-ph-x-bold"
                        size="xs"
                        color="neutral"
                        variant="ghost"
                        @click="
                          () => {
                            selectedStreamObjects = selectedStreamObjects.filter(
                              (s) => s.value !== streamObject.value
                            )
                          }
                        "
                      />
                    </div>
                    <div class="mb-0 flex items-center gap-2 px-2">
                      <div
                        class="w-2 h-2 rounded-full"
                        :style="{ backgroundColor: getStreamMetadata(streamObject.value).color }"
                      />
                      <span class="text-xs font-medium text-muted">
                        {{ getStreamMetadata(streamObject.value).label }}
                      </span>
                    </div>
                    <div v-if="zoomedStreams?.time?.length" class="h-40">
                      <client-only>
                        <StreamChart
                          :label="getStreamMetadata(streamObject.value).label"
                          :data-points="displayStreams[streamObject.value]"
                          :labels="zoomedStreams.time"
                          :color="getStreamMetadata(streamObject.value).color"
                          :y-axis-label="getStreamMetadata(streamObject.value).unit"
                          :format-value="getStreamMetadata(streamObject.value).format"
                          :height-class="'h-40'"
                          :highlight-index="zoomedHoverIndex"
                          :highlight-range="zoomedActiveHighlightRange"
                          :highlight-ranges="zoomedZoneHoverRangesForDisplay"
                          :show-x-axis="idx === selectedStreamObjects.length - 1"
                          :fixed-y-axis-width="80"
                          drag-mode="select"
                          @chart-hover="onChartHover"
                          @chart-leave="onChartLeave"
                          @chart-zoom="onChartZoom"
                          @chart-select="onChartSelect"
                        />
                      </client-only>
                    </div>
                  </div>
                </template>
              </draggable>
            </div>
          </div>
        </div>
      </div>
    </template>
  </UDashboardPanel>
</template>

<script setup lang="ts">
  import { lapEndTimes } from '#shared/lap-times'
  import { getCadenceStreamScale, resolveCadenceUnit } from '#shared/cadence'
  import { chartColors, chartLineColor } from '~/utils/chart-colors'
  import { useTranslate } from '@tolgee/vue'
  import { decode } from '@googlemaps/polyline-codec'
  import { getWorkoutSourceLabel } from '~/utils/workout-source'
  import {
    formatDistance as formatDist,
    formatElevation as formatElev,
    convertVelocity,
    formatActivityPace,
    formatVelocity,
    getPaceUnitLabel,
    getVelocityUnitLabel,
    isPaceSport,
    isRideWorkoutType
  } from '~/utils/metrics'
  import { localizeStream } from '~/utils/display-units'

  import { ref, computed, watch, toRaw, nextTick, markRaw } from 'vue'
  import draggable from 'vuedraggable'
  import UiReorderButtons from '~/components/ui/ReorderButtons.vue'
  import { moveItem } from '~/utils/reorder'
  import { toStreamReadings } from '#shared/stream-readings'
  import StreamChart from '~/components/charts/streams/BaseStreamChart.vue'

  definePageMeta({
    middleware: 'auth'
  })

  const { errorText } = useServerMessage()

  const { t } = useTranslate('workout')
  const zoneLabel = useZoneLabel()
  const { enumLabel } = useEnumLabel()
  const { formatLocalizedDate } = useLocalizedDate()
  const { timezone } = useFormat()

  const route = useRoute()
  const userStore = useUserStore()
  const workoutId = computed(() => String(route.params.id || ''))

  const loading = ref(true)
  const error = ref<string | null>(null)
  const workout = ref<any>(null)

  useHead({
    title: () =>
      workout.value
        ? t.value('map_head_title', { title: workout.value.title })
        : t.value('map_head_fallback')
  })

  const lapSplits = ref<any[]>([])
  const detectedIntervals = ref<any[]>([])
  const detectedClimbs = ref<any[]>([])
  const peakPowerWindows = ref<any[]>([])
  const hrZones = ref<any[]>([])
  const userHrZones = ref<any[]>([])
  const SEGMENT_TABS = ['laps', 'intervals', 'peaks', 'climbs', 'zones']
  const requestedTab = String(route.query.tab)
  const segmentTab = ref(SEGMENT_TABS.includes(requestedTab) ? requestedTab : 'laps')
  const hoverIndex = ref<number | null>(null)
  const hoverSplit = ref<any | null>(null)
  const hoverZone = ref<any | null>(null)
  const isZoneHoverTemporarilyDisabled = true
  const zoomRange = ref<[number, number] | null>(null)
  const isExporting = ref(false)
  const peakPowerLoading = ref(false)
  const peakPowerError = ref<string | null>(null)
  const selectedSegmentRange = ref<[number, number] | null>(null)
  const selectedSegmentSource = ref<
    | { type: 'peak'; duration: number; label: string }
    | { type: 'split'; split: any; label: string }
    | { type: 'custom'; label: string }
    | null
  >(null)
  const selectedSegmentSummary = ref<any | null>(null)
  const selectedSegmentLoading = ref(false)
  const selectedSegmentError = ref<string | null>(null)
  const selectedSegmentPanel = ref<HTMLElement | null>(null)
  /** Percent from which the climbing speed says something */
  const CLIMB_GRADIENT = 3
  const selectedStreamObjects = ref<{ label: string; value: string }[]>([])
  const selectedStreamValues = ref<string[]>([])
  const selectedStreams = computed(() => selectedStreamObjects.value.map((s) => s.value))
  const unifiedChartDatasets = computed(() =>
    selectedStreams.value.map((key) => {
      const meta = getStreamMetadata(key)
      return {
        label: meta.label,
        data: displayStreams.value[key],
        color: meta.color,
        unit: meta.unit,
        format: meta.format
      }
    })
  )
  /** The points of the summary line match no sample of the streams, those of the recording do. */
  const hasRecordedRoute = computed(() => hasStream('latlng'))
  const summaryPolylineCoordinates = computed<[number, number][]>(() => {
    const polyline = workout.value?.summaryPolyline
    if (!polyline) return []

    try {
      return decode(polyline) as [number, number][]
    } catch (error) {
      console.error('Failed to decode workout summary polyline:', error)
      return []
    }
  })

  const hasRoute = computed(
    () => hasRecordedRoute.value || summaryPolylineCoordinates.value.length > 0
  )
  const pageTitle = computed(() => {
    if (!workout.value) return t.value('map_analysis')
    return hasRoute.value
      ? t.value('map_title', { title: workout.value.title })
      : workout.value.title
  })

  const zoomedStreams = computed(() => {
    if (!workout.value?.streams) return null
    if (!zoomRange.value) return workout.value.streams

    const [start, end] = zoomRange.value
    const filtered: Record<string, any> = {}

    Object.keys(workout.value.streams).forEach((key) => {
      const data = workout.value.streams[key]
      if (Array.isArray(data)) {
        filtered[key] = data.slice(start, end + 1)
      } else {
        filtered[key] = data
      }
    })

    return filtered
  })

  // From the whole workout, so zooming into a walk does not change the factor
  const cadenceScale = computed(() =>
    getCadenceStreamScale(workout.value?.streams?.cadence, workout.value?.type)
  )

  /** The plotted streams, with heights and distances in the athlete's units. */
  const displayStreams = computed<Record<string, any>>(() =>
    Object.fromEntries(
      Object.entries(zoomedStreams.value || {}).map(([key, data]) => [
        key,
        key === 'cadence' && cadenceScale.value !== 1
          ? (data as number[]).map((value) => value * cadenceScale.value)
          : localizeMapStream(key, data).data
      ])
    )
  )

  const activeHighlightRange = computed(() => hoverSplitRange.value || selectedSegmentRange.value)

  const selectedSegmentLabel = computed(() => {
    const summary = selectedSegmentSummary.value
    const sourceLabel = selectedSegmentSource.value?.label || t.value('map_custom_selection')
    if (!summary) return sourceLabel
    return `${sourceLabel} | ${formatTime(Math.max(0, summary.startTime || 0))}-${formatTime(summary.endTime || 0)}`
  })

  /** What was measured in the segment, so that a run without power shows no empty power. */
  const selectedSegmentMetricItems = computed(() => {
    const summary = selectedSegmentSummary.value
    if (!summary) return []
    const { distanceMeters, averageSpeed, averageHr, maxHr, averageCadence } = summary
    const { gradientPercent, vam } = summary
    const isPace = isPaceSport(workout.value?.type)
    const cadenceUnit = resolveCadenceUnit(workout.value?.type)
    const items: [string, string | false | null | undefined | 0][] = [
      [t.value('map_duration'), formatTime(summary.durationSec || 0)],
      [t.value('map_dist'), distanceMeters > 0 && formatDistance(distanceMeters)],
      [
        isPace ? t.value('map_pace') : t.value('detail_speed'),
        averageSpeed &&
          (isPace ? formatPace(averageSpeed) : formatVelocity(averageSpeed, distanceUnits.value))
      ],
      [t.value('map_avg_power'), formatMeasured(summary.averageWatts, 'W')],
      ['NP', formatMeasured(summary.normalizedPower, 'W')],
      [t.value('metrics_avg_hr'), averageHr && formatMeasured(averageHr, 'bpm')],
      [t.value('metrics_max_hr'), maxHr && formatMeasured(maxHr, 'bpm')],
      [t.value('detail_cadence'), averageCadence && formatMeasured(averageCadence, cadenceUnit)],
      [
        t.value('map_gradient'),
        typeof gradientPercent === 'number' && `${formatNumber(gradientPercent, 1)}%`
      ],
      [
        t.value('map_elev_gain'),
        hasStream('altitude') && formatElevation(summary.elevationGain || 0)
      ],
      ['VAM', gradientPercent >= CLIMB_GRADIENT && vam && `${vam} m/h`]
    ]
    return items.flatMap(([label, value]) => (value ? [{ label, value }] : []))
  })

  let isHydratingStreamSelection = false

  // Save selection and order when changed
  watch(
    selectedStreamObjects,
    (newObjs) => {
      const newValues = newObjs.map((o) => o.value)

      // Sync values ref for dropdown checkmarks
      if (
        JSON.stringify(newValues.slice().sort()) !==
        JSON.stringify(selectedStreamValues.value.slice().sort())
      ) {
        selectedStreamValues.value = newValues
      }

      if (isHydratingStreamSelection) return

      // Save preference including ORDER
      if (newValues.length > 0) {
        const saved = userStore.user?.dashboardSettings?.mapSelectedStreams
        // What this workout has no recording of stays chosen for the others.
        const absent = Array.isArray(saved) ? saved.filter((key) => !hasStream(key)) : []
        const selection = [...newValues, ...absent.filter((key) => !newValues.includes(key))]
        if (JSON.stringify(saved) !== JSON.stringify(selection)) {
          userStore.updateDashboardSettings({ mapSelectedStreams: selection })
        }
      }
    },
    { deep: true }
  )

  // Sync string values from dropdown back to objects (for adding new ones)
  watch(
    selectedStreamValues,
    (newValues) => {
      if (newValues.length !== selectedStreamObjects.value.length) {
        // Rebuild objects maintaining order of existing ones where possible
        const currentMap = new Map(selectedStreamObjects.value.map((o) => [o.value, o]))
        const newObjs = newValues
          .map((v) => currentMap.get(v) || availableStreamOptions.value.find((o) => o.value === v))
          .filter(Boolean) as { label: string; value: string }[]

        const currentKeys = selectedStreamObjects.value.map((o) => o.value)
        const newKeys = newObjs.map((o) => o.value)

        if (JSON.stringify(currentKeys) !== JSON.stringify(newKeys)) {
          selectedStreamObjects.value = newObjs
        }
      }
    },
    { deep: true }
  )

  const layoutMode = ref<'default' | 'chart-focus'>(
    userStore.user?.dashboardSettings?.mapLayoutMode || 'default'
  )

  // Sync layout mode from user settings when they load
  watch(
    () => userStore.user?.dashboardSettings?.mapLayoutMode,
    (newVal) => {
      if (newVal && newVal !== layoutMode.value) {
        layoutMode.value = newVal
      }
    }
  )

  const workoutMap = ref<any>(null)

  // Save layout preference when changed
  watch(layoutMode, (newMode) => {
    userStore.updateDashboardSettings({ mapLayoutMode: newMode })

    // Recenter map after layout change (DOM needs a tick to update size)
    nextTick(() => {
      const map = workoutMap.value?.mapObject?.leafletObject
      if (map) {
        map.invalidateSize()
      }

      if (workoutMap.value?.fitBounds) {
        workoutMap.value.fitBounds()
      }
    })
  })
  const contentGridClass = computed(() => {
    // On small screens the page scrolls, and the cards are as high as what they show
    const base = 'grid min-h-0 shrink-0 grid-cols-1 gap-3 sm:gap-4 lg:flex-1 lg:shrink'
    if (!hasRoute.value) return `${base} lg:grid-cols-3`
    if (layoutMode.value === 'chart-focus') {
      return `${base} lg:grid-cols-3 lg:grid-rows-[minmax(220px,0.42fr)_minmax(320px,0.58fr)]`
    }
    return `${base} lg:grid-cols-3 lg:grid-rows-[380px_minmax(0,1fr)]`
  })

  const mapCardClass = computed(() => {
    const base =
      'relative h-[34svh] min-h-[240px] max-h-[320px] overflow-hidden rounded-none border border-default bg-muted sm:h-[320px] sm:max-h-none sm:rounded-xl '
    if (layoutMode.value === 'chart-focus') {
      return `${base} lg:col-start-3 lg:col-span-1 lg:row-start-2 lg:h-auto lg:min-h-0`
    }
    return `${base} lg:col-span-2 lg:row-start-1 lg:h-auto lg:min-h-0`
  })

  const splitsCardClass = computed(() => {
    const base =
      'flex max-h-[420px] min-h-[240px] flex-col overflow-hidden rounded-none border border-default bg-default sm:min-h-[220px] sm:rounded-xl lg:max-h-none '
    if (!hasRoute.value) return `${base} lg:col-start-3 lg:row-start-1 lg:min-h-0`
    if (layoutMode.value === 'chart-focus') {
      return `${base} lg:col-start-3 lg:col-span-1 lg:row-start-1 lg:min-h-0`
    }
    return `${base} lg:col-span-1 lg:row-start-1 lg:min-h-0`
  })

  const chartsCardClass = computed(() => {
    const base =
      'flex min-h-[320px] flex-col overflow-hidden rounded-none border border-default bg-default sm:min-h-[380px] sm:rounded-xl '
    if (!hasRoute.value) {
      return `${base} lg:col-start-1 lg:col-span-2 lg:row-start-1 lg:min-h-0`
    }
    if (layoutMode.value === 'chart-focus') {
      return `${base} lg:col-start-1 lg:col-span-2 lg:row-span-2 lg:min-h-0`
    }
    return `${base} lg:col-span-3 lg:row-start-2 lg:min-h-0`
  })

  function getStreamMetadataMap() {
    return {
      heartrate: { label: t.value('detail_heart_rate'), color: chartColors.red, unit: ' bpm' },
      altitude: { label: t.value('detail_altitude'), color: chartColors.green, unit: 'm' },
      watts: { label: t.value('detail_power'), color: chartColors.purple, unit: 'W' },
      velocity: isPaceSport(workout.value?.type)
        ? {
            label: t.value('map_pace'),
            color: chartColors.blue,
            // Plotted as speed, so that faster is higher, and read as pace
            unit: getPaceUnitLabel(userStore.profile?.distanceUnits, workout.value?.type),
            format: formatPaceOfSpeed
          }
        : {
            label: t.value('detail_speed'),
            color: chartColors.blue,
            unit: ` ${getVelocityUnitLabel(userStore.profile?.distanceUnits)}`
          },
      cadence: {
        label: t.value('detail_cadence'),
        color: chartLineColor('amber'),
        unit: ` ${resolveCadenceUnit(workout.value?.type)}`
      },
      temp: { label: t.value('map_temperature'), color: chartColors.cyan, unit: '°C' },
      grade: { label: t.value('detail_grade'), color: chartColors.cyan, unit: '%' },
      distance: { label: t.value('metrics_distance'), color: chartColors.indigo, unit: 'm' }
    } as Record<
      string,
      { label: string; color: string; unit: string; format?: (value: number) => string }
    >
  }

  function getStreamMetadata(key: string) {
    const metadata = getStreamMetadataMap()[key] || {
      label: key,
      color: chartColors.gray,
      unit: ''
    }
    const { unit } = localizeMapStream(key, null, metadata.unit)
    return { ...metadata, unit }
  }

  function formatPaceOfSpeed(speed: number) {
    const units = userStore.profile?.distanceUnits
    return speed > 0 ? formatActivityPace(1000 / speed, units, workout.value?.type) : '–'
  }

  function localizeMapStream(key: string, data: any, unit = '') {
    const units = userStore.profile?.distanceUnits
    if (key === 'velocity' && !isPaceSport(workout.value?.type)) {
      const speed = (value: unknown) =>
        typeof value === 'number' ? Number(convertVelocity(value, units).toFixed(1)) : value
      return { data: Array.isArray(data) ? data.map(speed) : data, unit }
    }
    return localizeStream(key, data, unit, units, userStore.profile?.temperatureUnits)
  }

  /** Whether the workout has a recording under this name: a missing sensor leaves an empty one. */
  function hasStream(key: string) {
    const values = workout.value?.streams?.[key]
    return Array.isArray(values) && values.some((value) => value != null)
  }

  const availableStreamOptions = computed(() => {
    if (!workout.value?.streams) return []
    const metadata = getStreamMetadataMap()
    // Convert to plain object keys to avoid proxy issues during enumeration
    const streams = toRaw(workout.value.streams)
    const availableKeys = new Set(Object.keys(streams))

    // Always include currently selected streams in options to avoid selection disappearance
    selectedStreamValues.value.forEach((key) => availableKeys.add(key))

    return Array.from(availableKeys)
      .filter((key) => {
        const data = streams[key]
        const isArray = Array.isArray(data)
        const isSelected = selectedStreamValues.value.includes(key)

        // Strictly only allow array streams that are not internal metadata
        const metadataBlacklist = [
          'time',
          'latlng',
          'hrZones',
          'powerZones',
          'hrZoneTimes',
          'powerZoneTimes',
          'pacingStrategy',
          'lapSplits',
          'surges',
          'detectedIntervals',
          'detectedClimbs',
          'icu_intervals',
          'icu_groups',
          'id',
          'workoutId',
          'createdAt',
          'updatedAt'
        ]

        return (isArray && metadata[key] && !metadataBlacklist.includes(key)) || isSelected
      })
      .map((key) => ({
        label: metadata[key]?.label || key,
        value: key
      }))
  })

  // useFetch forwards the SSR request cookies; raw $fetch inside useAsyncData does not.
  const workoutEndpoint = computed(() => `/api/workouts/${workoutId.value}`)
  const streamsEndpoint = computed(() => `/api/workouts/${workoutId.value}/streams`)
  const [{ data: workoutData, error: workoutError }, { data: streamsData, error: streamsError }] =
    (await Promise.all([
      useFetch(workoutEndpoint as any, {
        key: () => `workout-map-${workoutId.value}`,
        query: { includeStreams: false },
        lazy: true
      }),
      useFetch(streamsEndpoint as any, {
        key: () => `workout-streams-${workoutId.value}`,
        lazy: true
      })
    ])) as any

  watch(
    [workoutData, streamsData, workoutError, streamsError],
    ([newWorkout, recordedStreams, newWorkoutError, newStreamsError]) => {
      const failed = newWorkoutError || newStreamsError
      const hasOnlySummary =
        !newWorkoutError && newStreamsError?.statusCode === 404 && newWorkout?.summaryPolyline
      if (failed && !hasOnlySummary) {
        // Without streams the workout decides, once it is there
        if (!newWorkoutError && newStreamsError.statusCode === 404 && !newWorkout) return
        error.value = errorText(failed) || t.value('map_load_failed')
        loading.value = false
        return
      }
      const newStreams = hasOnlySummary ? {} : recordedStreams
      if (newWorkout && newStreams) {
        error.value = null
        workout.value = {
          ...newWorkout,
          streams: markRaw(
            newStreams.heartrate
              ? { ...newStreams, heartrate: toStreamReadings(newStreams.heartrate, 'heartrate') }
              : newStreams
          )
        }

        if (newStreams.lapSplits) {
          lapSplits.value = newStreams.lapSplits
        }

        if (newStreams.detectedIntervals) {
          detectedIntervals.value = newStreams.detectedIntervals
        }

        if (newStreams.detectedClimbs) {
          detectedClimbs.value = newStreams.detectedClimbs
        }

        if (newStreams.hrZones) {
          userHrZones.value = newStreams.hrZones
        }

        // Calculate HR Zones data if heartrate stream exists
        if (newStreams.heartrate && Array.isArray(newStreams.heartrate)) {
          if (Array.isArray(newStreams.hrZoneTimes) && newStreams.hrZones) {
            // Counted by the server from the whole recording, without its pauses
            hrZones.value = newStreams.hrZoneTimes
              .map((time: number, idx: number) => {
                if (time === null || idx >= newStreams.hrZones.length) return null
                return {
                  name: newStreams.hrZones[idx]?.name || `Z${idx + 1}`,
                  time: time,
                  index: idx,
                  min: newStreams.hrZones[idx]?.min,
                  max: newStreams.hrZones[idx]?.max
                }
              })
              .filter(Boolean)
          }
        } // Initialize from user settings or auto-detect
        // Initialize from user settings or auto-detect
        isHydratingStreamSelection = true
        try {
          const savedSelection = userStore.user?.dashboardSettings?.mapSelectedStreams
          if (Array.isArray(savedSelection) && savedSelection.length > 0) {
            selectedStreamObjects.value = savedSelection.filter(hasStream).map((key) => ({
              label: getStreamMetadata(key).label,
              value: key
            }))
          }
          if (selectedStreamObjects.value.length === 0) {
            const initial: string[] = []
            if (hasStream('heartrate')) initial.push('heartrate')
            if (hasStream('altitude')) initial.push('altitude')
            if (hasStream('watts')) initial.push('watts')

            selectedStreamObjects.value = availableStreamOptions.value.filter((option) =>
              initial.includes(option.value)
            )
          }
        } finally {
          nextTick(() => {
            isHydratingStreamSelection = false
          })
        }

        loading.value = false
        fetchPeakPowerWindows()
      }
    },
    { immediate: true }
  )

  function onChartHover(index: number) {
    if (zoomRange.value) {
      hoverIndex.value = zoomRange.value[0] + index
    } else {
      hoverIndex.value = index
    }
  }

  function onChartLeave() {
    hoverIndex.value = null
  }

  function findDisplayIndexAtOrAfter(targetTime: number) {
    const timeStream = workout.value?.streams?.time || []
    const index = timeStream.findIndex((time: number) => time >= targetTime)
    return index === -1 ? Math.max(0, timeStream.length - 1) : index
  }

  function findDisplayIndexAtOrBefore(targetTime: number) {
    const timeStream = workout.value?.streams?.time || []
    for (let index = timeStream.length - 1; index >= 0; index--) {
      if (timeStream[index] <= targetTime) return index
    }
    return 0
  }

  async function fetchPeakPowerWindows() {
    // The signed-in cookie is not forwarded here on the server, so load in the browser.
    if (import.meta.server) return
    if (peakPowerLoading.value || peakPowerWindows.value.length > 0) return

    const streams = workout.value?.streams
    if (
      !Array.isArray(streams?.watts) ||
      streams.watts.length === 0 ||
      !Array.isArray(streams?.time) ||
      streams.time.length === 0
    ) {
      return
    }

    try {
      peakPowerLoading.value = true
      peakPowerError.value = null
      const data = await ($fetch as any)(`/api/workouts/${workoutId.value}/power-curve`)
      peakPowerWindows.value = Array.isArray(data?.powerCurve) ? data.powerCurve : []
    } catch (e) {
      console.error('Failed to load peak power windows:', e)
      peakPowerWindows.value = []
      peakPowerError.value = errorText(e) || t.value('map_peaks_failed')
    } finally {
      peakPowerLoading.value = false
    }
  }

  let latestSegmentRequest = 0

  async function loadSelectedSegmentSummary(
    startTime: number,
    endTime: number,
    pausesAsZero = false
  ) {
    const request = ++latestSegmentRequest
    selectedSegmentSummary.value = null
    selectedSegmentLoading.value = true
    selectedSegmentError.value = null

    try {
      const summary = await ($fetch as any)(`/api/workouts/${workoutId.value}/segment-summary`, {
        method: 'POST',
        body: { startTime, endTime, pausesAsZero }
      })
      if (request === latestSegmentRequest) selectedSegmentSummary.value = summary
    } catch (e: any) {
      console.error('Failed to calculate segment metrics:', e)
      if (request !== latestSegmentRequest) return
      selectedSegmentError.value = errorText(e) || t.value('map_segment_unavailable')
    } finally {
      if (request === latestSegmentRequest) selectedSegmentLoading.value = false
    }
  }

  function selectTimeRange(startTime: number, endTime: number, pausesAsZero = false) {
    const startIndex = findDisplayIndexAtOrAfter(Math.min(startTime, endTime))
    const endIndex = findDisplayIndexAtOrBefore(Math.max(startTime, endTime))
    selectedSegmentRange.value = [Math.min(startIndex, endIndex), Math.max(startIndex, endIndex)]
    return loadSelectedSegmentSummary(
      Math.min(startTime, endTime),
      Math.max(startTime, endTime),
      pausesAsZero
    )
  }

  /** The numbers stand below the list, on a phone outside the screen. */
  async function showSelectedSegment(summary: Promise<void>) {
    await summary
    await nextTick()
    selectedSegmentPanel.value?.scrollIntoView?.({ block: 'nearest', behavior: 'smooth' })
  }

  function isSelectedSplit(split: any) {
    const source = selectedSegmentSource.value
    return source?.type === 'split' && toRaw(source.split) === toRaw(split)
  }

  /** Selects a lap, a detected interval or a climb of the open list. */
  function selectSplit(split: any) {
    const time = workout.value?.streams?.time || []
    if (!time.length) return
    // The indices are those of the thinned out recording, the times are exact
    const times =
      segmentTab.value === 'laps'
        ? lapTimes(split)
        : [split.start_time ?? time[split.start_index], split.end_time ?? time[split.end_index]]
    if (!times?.every(Number.isFinite)) return

    let label = `${t.value('map_lap')} ${split.lap}`
    if (segmentTab.value === 'intervals') label = enumLabel(split.type)
    if (segmentTab.value === 'climbs') {
      label = `${t.value('map_climbs')} +${formatElevation(split.ascent)}`
    }
    selectedSegmentSource.value = { type: 'split', split, label }
    void showSelectedSegment(selectTimeRange(times[0]!, times[1]!))
  }

  function selectPeakWindow(peak: any) {
    selectedSegmentSource.value = {
      type: 'peak',
      duration: peak.duration,
      label: t.value('map_peak_label', { duration: peak.durationLabel, power: peak.power })
    }
    // Not `startTime`, which the list cuts off at the first sample
    void showSelectedSegment(selectTimeRange(peak.endTime - peak.duration, peak.endTime, true))
  }

  function onChartSelect(range: [number, number]) {
    const [relativeStart, relativeEnd] = range
    const startIndex = zoomRange.value ? zoomRange.value[0] + relativeStart : relativeStart
    const endIndex = zoomRange.value ? zoomRange.value[0] + relativeEnd : relativeEnd
    const timeStream = workout.value?.streams?.time || []
    const startTime = timeStream[Math.min(startIndex, endIndex)]
    const endTime = timeStream[Math.max(startIndex, endIndex)]

    if (typeof startTime !== 'number' || typeof endTime !== 'number') return

    // After a touch on the chart, no row hears that the finger has left it
    hoverSplit.value = null
    selectedSegmentSource.value = { type: 'custom', label: t.value('map_custom_selection') }
    selectedSegmentRange.value = [Math.min(startIndex, endIndex), Math.max(startIndex, endIndex)]
    loadSelectedSegmentSummary(startTime, endTime)
  }

  function clearSelectedSegment() {
    latestSegmentRequest++
    selectedSegmentLoading.value = false
    selectedSegmentRange.value = null
    selectedSegmentSource.value = null
    selectedSegmentSummary.value = null
    selectedSegmentError.value = null
  }

  function onSplitHover(split: any) {
    hoverSplit.value = split
  }

  function onSplitLeave() {
    hoverSplit.value = null
  }

  function onZoneHover(zone: any) {
    if (isZoneHoverTemporarilyDisabled) return
    hoverZone.value = zone
    console.log('[Map] Zone hover start:', {
      zone: zone.name,
      zoneIndex: zone.index,
      bpmRange: formatZoneRange(zone)
    })
  }

  function onZoneLeave() {
    hoverZone.value = null
  }

  function isValidHeartRateSample(value: unknown): value is number {
    return typeof value === 'number' && Number.isFinite(value) && value > 0
  }

  function getZoneIndex(value: number, zones: any[]): number {
    if (!isValidHeartRateSample(value) || !zones || zones.length === 0) return -1
    for (let i = 0; i < zones.length; i++) {
      if (value >= zones[i].min && value <= zones[i].max) {
        return i
      }
    }
    // If value is above all zones, put it in the highest zone
    if (value > zones[zones.length - 1].max) {
      return zones.length - 1
    }
    return -1
  }

  const hoverZoneRanges = computed(() => {
    if (isZoneHoverTemporarilyDisabled) return null
    if (!hoverZone.value || !workout.value?.streams?.heartrate || userHrZones.value.length === 0)
      return null

    const hrStream = workout.value.streams.heartrate
    const targetIdx = hoverZone.value.index
    const ranges: [number, number][] = []

    let currentStart: number | null = null

    for (let i = 0; i < hrStream.length; i++) {
      const hr = hrStream[i]
      if (!isValidHeartRateSample(hr)) {
        if (currentStart !== null) {
          ranges.push([currentStart, i - 1])
          currentStart = null
        }
        continue
      }

      const zoneIdx = getZoneIndex(hr, userHrZones.value)

      if (zoneIdx === targetIdx) {
        if (currentStart === null) currentStart = i
      } else {
        if (currentStart !== null) {
          ranges.push([currentStart, i - 1])
          currentStart = null
        }
      }
    }

    if (currentStart !== null) {
      ranges.push([currentStart, hrStream.length - 1])
    }

    return ranges
  })

  watch(
    () => hoverZone.value,
    (zone) => {
      if (!zone) {
        console.log('[Map] Zone hover cleared')
      }
    }
  )

  watch(
    () => hoverZoneRanges.value,
    (ranges) => {
      if (!hoverZone.value || !ranges || !workout.value?.streams) return

      const timeStream = workout.value.streams.time || []
      const hrStream = workout.value.streams.heartrate || []
      const latLngStream = workout.value.streams.latlng || []

      console.log('[Map] Hover zone range analysis:', {
        zone: hoverZone.value.name,
        zoneIndex: hoverZone.value.index,
        bpmRange: formatZoneRange(hoverZone.value),
        segmentCount: ranges.length,
        segments: ranges.map(([start, end], segmentIndex) => ({
          segmentIndex,
          start,
          end,
          bpmStart: hrStream[start],
          bpmEnd: hrStream[end],
          timeStart: timeStream[start],
          timeEnd: timeStream[end],
          latLngStart: latLngStream[start],
          latLngEnd: latLngStream[end]
        }))
      })
    }
  )

  const zoomedHoverIndex = computed(() => {
    if (hoverIndex.value === null || hoverIndex.value === undefined) return null
    if (!zoomRange.value) return hoverIndex.value

    const [zoomStart, zoomEnd] = zoomRange.value
    if (hoverIndex.value < zoomStart || hoverIndex.value > zoomEnd) return null

    return hoverIndex.value - zoomStart
  })

  const zoomedActiveHighlightRange = computed(() => {
    if (!activeHighlightRange.value) return null
    if (!zoomRange.value || !zoomedStreams.value?.time?.length) return activeHighlightRange.value

    const [zoomStart, zoomEnd] = zoomRange.value
    const [rangeStart, rangeEnd] = activeHighlightRange.value
    const clippedStart = Math.max(rangeStart, zoomStart)
    const clippedEnd = Math.min(rangeEnd, zoomEnd)

    if (clippedStart > clippedEnd) return null

    return [clippedStart - zoomStart, clippedEnd - zoomStart] as [number, number]
  })

  const zoomedHoverZoneRanges = computed(() => {
    if (!hoverZoneRanges.value) return null
    if (!zoomRange.value) return hoverZoneRanges.value

    const [zoomStart, zoomEnd] = zoomRange.value

    return hoverZoneRanges.value
      .map(([rangeStart, rangeEnd]) => {
        const clippedStart = Math.max(rangeStart, zoomStart)
        const clippedEnd = Math.min(rangeEnd, zoomEnd)

        if (clippedStart > clippedEnd) return null

        return [clippedStart - zoomStart, clippedEnd - zoomStart] as [number, number]
      })
      .filter(Boolean) as [number, number][]
  })

  const zoneHoverRangesForDisplay = computed(() =>
    isZoneHoverTemporarilyDisabled ? null : hoverZoneRanges.value
  )

  const zoomedZoneHoverRangesForDisplay = computed(() =>
    isZoneHoverTemporarilyDisabled ? null : zoomedHoverZoneRanges.value
  )

  watch(
    () => zoomedHoverZoneRanges.value,
    (ranges) => {
      if (!hoverZone.value) return

      console.log('[Map] Zoomed hover zone ranges:', {
        zone: hoverZone.value.name,
        zoomRange: zoomRange.value,
        ranges
      })
    }
  )

  function lapTimes(lap: any): [number, number] | null {
    const index = lapSplits.value.findIndex((split) => split.lap === lap.lap)
    if (index === -1) return null
    const ends = lapEndTimes(lapSplits.value)
    return [ends[index - 1] ?? 0, ends[index]!]
  }

  const hoverSplitRange = computed(() => {
    if (!hoverSplit.value || !workout.value?.streams?.time) return null

    // For Laps, we calculate cumulative time from durations
    if (segmentTab.value === 'laps') {
      const times = lapTimes(hoverSplit.value)
      if (!times) return null
      const [startTime, endTime] = times
      const timeStream = workout.value.streams.time
      let startIdx = timeStream.findIndex((t: number) => t >= startTime)
      if (startIdx === -1) startIdx = 0
      let endIdx = timeStream.findIndex((t: number) => t >= endTime)
      if (endIdx === -1) endIdx = timeStream.length - 1
      return [startIdx, endIdx] as [number, number]
    }

    // For Intervals and Climbs, we use stored indices
    if (hoverSplit.value.start_index !== undefined && hoverSplit.value.end_index !== undefined) {
      return [hoverSplit.value.start_index, hoverSplit.value.end_index] as [number, number]
    }

    return null
  })
  function onChartZoom(range: [number, number]) {
    const [start, end] = range
    // If we're already zoomed, the range is relative to the CURRENT zoomed view
    if (zoomRange.value) {
      const currentStart = zoomRange.value[0]
      zoomRange.value = [currentStart + start, currentStart + end]
    } else {
      zoomRange.value = [start, end]
    }
  }

  function resetZoom() {
    zoomRange.value = null
  }

  async function downloadGPX() {
    const toast = useToast()
    try {
      isExporting.value = true
      const response = await fetch(`/api/workouts/${workoutId.value}/export/gpx`, {
        credentials: 'include'
      })
      if (!response.ok) {
        throw new Error(`Export failed (${response.status})`)
      }

      const blob = await response.blob()
      const disposition = response.headers.get('content-disposition')
      const filenameMatch = disposition?.match(/filename="([^"]+)"/)
      const filename = filenameMatch?.[1] || `workout-${workoutId.value}.gpx`
      const url = URL.createObjectURL(blob)
      const link = document.createElement('a')
      link.href = url
      link.download = filename
      link.click()
      URL.revokeObjectURL(url)
    } catch (e) {
      console.error('Failed to download GPX:', e)
      toast.add({
        title: t.value('map_gpx_failed'),
        description: t.value('map_try_again'),
        color: 'error'
      })
    } finally {
      isExporting.value = false
    }
  }

  // Formatters
  function formatDatePrimary(date: string) {
    return formatLocalizedDate(date, {
      weekday: 'long',
      month: 'long',
      day: 'numeric',
      year: 'numeric',
      timeZone: timezone.value
    })
  }

  function formatDistance(meters: number) {
    return formatDist(meters, userStore.profile?.distanceUnits || 'Kilometers')
  }

  function formatElevation(meters: number) {
    return formatElev(meters, userStore.profile?.distanceUnits || 'Kilometers')
  }

  function formatMeasured(value: unknown, unit: string) {
    return typeof value === 'number' && Number.isFinite(value)
      ? `${Math.round(value)} ${unit}`
      : null
  }

  function formatPace(metersPerSecond: number) {
    if (!metersPerSecond || metersPerSecond <= 0) return '-'
    const paceSeconds = 1000 / metersPerSecond
    return formatActivityPace(
      paceSeconds,
      userStore.profile?.distanceUnits || 'Kilometers',
      workout.value?.type
    )
  }

  const isRide = computed(() => isRideWorkoutType(workout.value?.type))
  const distanceUnits = computed(() => userStore.profile?.distanceUnits || 'Kilometers')

  const formatMovement = (metersPerSecond: number) =>
    isRide.value
      ? formatVelocity(metersPerSecond, distanceUnits.value)
      : formatPace(metersPerSecond)

  const hoverText = computed(() => {
    const index = hoverIndex.value
    const streams = workout.value?.streams
    if (index === null || !streams?.time) return ''
    return [
      formatTime(streams.time[index]),
      streams.heartrate?.[index] != null && `${streams.heartrate[index]} bpm`,
      streams.altitude?.[index] != null && formatElevation(streams.altitude[index])
    ]
      .filter(Boolean)
      .join(' · ')
  })

  function formatTime(seconds: number) {
    const h = Math.floor(seconds / 3600)
    const mins = Math.floor((seconds % 3600) / 60)
    const secs = Math.floor(seconds % 60)
    if (h > 0) {
      return `${h}:${mins.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}`
    }
    return `${mins}:${secs.toString().padStart(2, '0')}`
  }

  function formatZoneRange(zone: { min?: number; max?: number }) {
    if (typeof zone?.min !== 'number' || typeof zone?.max !== 'number') return '-'
    return `${zone.min}-${zone.max} bpm`
  }
</script>
