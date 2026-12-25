<template>
  <div
    ref="dayCell"
    data-testid="calendar-day-cell"
    role="group"
    :aria-label="dayLabel"
    :data-date="dayDateKey"
    :data-fuel-state="fuelState ?? ''"
    class="min-h-[150px] p-2 transition-colors flex flex-col relative"
    :class="{
      'bg-muted': isOtherMonth && !isDayDragOver,
      'bg-default': !isOtherMonth && !isDayDragOver,
      'z-10 ring-2 ring-primary ring-inset': isToday,
      'today-cell': isToday,
      'bg-elevated ring-2 ring-primary ring-inset': isDayDragOver
    }"
    @dragover.prevent="onDayDragOver"
    @dragenter.prevent="onDayDragEnter"
    @dragleave="onDayDragLeave"
    @drop="onDayDrop"
  >
    <!-- Date Number & Wellness Metrics -->
    <div class="flex items-center justify-between mb-2">
      <div class="flex items-center gap-2">
        <div class="relative">
          <span
            class="text-xs font-semibold flex items-center justify-center w-6 h-6"
            :class="{
              'bg-primary text-inverted rounded-full': isToday,
              'text-muted': isOtherMonth,
              'text-highlighted': !isOtherMonth && !isToday
            }"
          >
            {{ dayNumber }}
          </span>

          <!-- Fuel State Dot -->
          <div
            v-if="fuelState && settings?.showFuelState !== false"
            class="absolute -top-1 -right-1 w-2.5 h-2.5 rounded-full border-2 border-(--ui-bg)"
            :class="{
              'bg-data-blue': fuelState === 1,
              'bg-data-orange': fuelState === 2,
              'bg-data-red': fuelState === 3
            }"
            role="img"
            :title="t('calendar_cell_fuel_state', { state: fuelState })"
            :aria-label="t('calendar_cell_fuel_state', { state: fuelState })"
          />
        </div>

        <!-- Wellness Metrics -->
        <button
          v-if="dayWellness && settings?.showWellness !== false"
          class="flex items-center gap-2 whitespace-nowrap text-2xs tabular-nums text-muted hover:text-default transition-colors cursor-pointer"
          :title="t('calendar_cell_view_wellness')"
          :aria-label="wellnessLabel"
          @click="
            () => {
              void $emit('wellness-click', date)
            }
          "
        >
          <span v-if="dayWellness.hrv != null" class="flex items-center gap-0.5">
            <UIcon name="i-ph-heart-bold" class="w-2.5 h-2.5" />
            <span class="font-medium">{{ Math.round(dayWellness.hrv) }}</span>
          </span>
          <span v-if="dayWellness.hoursSlept != null" class="flex items-center gap-0.5">
            <UIcon name="i-ph-moon-bold" class="w-2.5 h-2.5" />
            <span class="font-medium">{{ formatNumber(dayWellness.hoursSlept, 1) }}</span>
          </span>
        </button>
      </div>
    </div>

    <!-- Activities (flex-1 to push nutrition to bottom) -->
    <div class="flex-1 flex flex-col min-h-0">
      <template v-for="(group, gIdx) in layoutGroups" :key="gIdx">
        <div v-if="group.type === 'spacer'" :class="group.class" aria-hidden="true" />

        <div v-else class="flex flex-col gap-1 shrink-0">
          <div
            v-for="activity in group.activities"
            :key="activity.id"
            class="group relative shrink-0"
            @dragover.prevent="onDragOver"
            @dragleave="onDragLeave"
            @drop.stop="(e) => onDrop(e, activity)"
          >
            <button
              type="button"
              class="w-full shrink-0 text-left px-2 py-1.5 rounded-lg text-xs hover:bg-elevated transition-colors cursor-pointer"
              :class="{
                'bg-muted':
                  activity.source === 'completed' ||
                  (activity.source === 'planned' && activity.status === 'completed_plan'),
                'bg-default ring-1 ring-inset ring-accented':
                  activity.source === 'planned' &&
                  (activity.status === 'planned' || activity.status === 'skipped'),
                'bg-default ring-1 ring-inset ring-error/50': activity.status === 'missed',
                'border border-dashed border-accented': activity.source === 'note',
                'ring-2 ring-primary ring-offset-1': isDragOver === activity.id
              }"
              @click="
                () => {
                  void $emit('activity-click', activity)
                }
              "
            >
              <div>
                <div class="min-w-0">
                  <!-- Title -->
                  <div class="flex min-w-0 items-start gap-1.5 font-medium" :title="activity.title">
                    <UiSportIcon
                      v-if="activity.source !== 'note'"
                      :type="activity.type"
                      size="xs"
                      class="shrink-0"
                    />
                    <span class="line-clamp-3 min-w-0 break-words leading-4 text-highlighted">{{
                      activity.title
                    }}</span>
                    <UIcon
                      v-if="activity.isWeeklyNote"
                      name="i-ph-calendar-dots-bold"
                      class="w-3 h-3 shrink-0 text-muted"
                      :title="t('calendar_cell_weekly_note')"
                    />
                  </div>

                  <span v-if="statusKey(activity)" class="sr-only">
                    {{ $t({ key: statusKey(activity)!, ns: 'a11y' }) }}
                  </span>

                  <!-- Note Category -->
                  <div
                    v-if="activity.source === 'note' && activity.category"
                    class="text-xs capitalize text-muted font-medium"
                  >
                    {{ enumLabel(activity.category) }}
                  </div>

                  <!-- Metrics -->
                  <div
                    v-if="activity.source !== 'note' && activityMetrics(activity).length"
                    class="mt-1 flex flex-wrap items-center gap-x-1.5 text-2xs tabular-nums text-muted"
                  >
                    <span
                      class="size-1.5 shrink-0 rounded-full"
                      :class="{
                        'bg-success': activity.source === 'completed' && !activity.plannedWorkoutId,
                        'bg-info':
                          (activity.source === 'completed' && activity.plannedWorkoutId) ||
                          (activity.source === 'planned' && activity.status === 'completed_plan'),
                        'bg-warning':
                          activity.source === 'planned' && activity.status === 'planned',
                        'bg-error': activity.status === 'missed',
                        'bg-accented': activity.status === 'skipped'
                      }"
                    />
                    <span v-for="metric in activityMetrics(activity)" :key="metric">{{
                      metric
                    }}</span>
                  </div>

                  <!-- Training Stress Metrics (CTL/ATL/TSB) for completed workouts -->
                  <div
                    v-if="
                      activity.source === 'completed' &&
                      (activity.ctl || activity.atl) &&
                      settings?.showTrainingStress
                    "
                    class="flex flex-wrap items-center gap-x-1.5 text-2xs text-muted mt-0.5"
                  >
                    <UTooltip v-if="activity.ctl" :text="t('calendar_cell_ctl')">
                      <span class="flex items-center gap-0.5">
                        <span class="text-muted font-semibold">CTL</span>
                        <span>{{ formatNumber(activity.ctl) }}</span>
                      </span>
                    </UTooltip>
                    <UTooltip v-if="activity.atl" :text="t('calendar_cell_atl')">
                      <span class="flex items-center gap-0.5">
                        <span class="text-muted font-semibold">ATL</span>
                        <span>{{ formatNumber(activity.atl) }}</span>
                      </span>
                    </UTooltip>
                    <UTooltip
                      v-if="activity.ctl && activity.atl"
                      :text="
                        t('calendar_cell_tsb', {
                          status: getTSBTooltip(activity.ctl - activity.atl)
                        })
                      "
                    >
                      <span class="flex items-center gap-0.5">
                        <span class="font-semibold">TSB</span>
                        <span :class="getTSBColor(activity.ctl - activity.atl)">
                          {{ activity.ctl - activity.atl > 0 ? '+' : ''
                          }}{{ formatNumber(activity.ctl - activity.atl) }}
                        </span>
                      </span>
                    </UTooltip>
                  </div>

                  <!-- Mini Workout Chart (Structured Planned) -->
                  <div
                    v-if="activity.source === 'planned' && hasActivityChartPreview(activity)"
                    class="mt-1.5"
                  >
                    <MiniWorkoutChart
                      :workout="activity"
                      :sport-settings="getActivityZones(activity)"
                      :preference="getActivityChartPreference(activity)"
                      class="w-full h-6"
                    />
                  </div>

                  <!-- Mini Zone Chart (Completed Streams) -->
                  <div v-if="activity.source === 'completed' && activity.hasStreams" class="mt-1.5">
                    <MiniZoneChart
                      :workout-id="activity.id"
                      :auto-load="false"
                      :stream-data="streams?.[activity.id]"
                      :user-zones="getActivityZones(activity)"
                    />
                  </div>
                </div>
              </div>
            </button>
            <div
              data-mouse-extra
              class="absolute top-0 right-0 z-10 flex items-center gap-0.5 p-1 opacity-0 transition-opacity group-hover:opacity-100 focus-within:opacity-100"
            >
              <UButton
                v-if="activity.source === 'planned' || activity.source === 'completed'"
                size="xs"
                color="neutral"
                variant="ghost"
                icon="i-ph-file-plus-bold"
                :loading="savingActivityId === activity.id"
                :disabled="savingActivityId === activity.id"
                :title="
                  activity.source === 'planned'
                    ? t('calendar_cell_save_planned')
                    : t('calendar_cell_save_workout')
                "
                class="h-6 w-6 p-0"
                @click.stop="$emit('save-to-library', activity)"
              />
              <UDropdownMenu
                v-if="mergeItems(activity).length"
                :items="mergeItems(activity)"
                :content="{ align: 'end' }"
              >
                <UButton
                  size="xs"
                  color="neutral"
                  variant="ghost"
                  icon="i-ph-git-merge-bold"
                  :aria-label="`${t('calendar_cell_merge')}: ${activity.title}`"
                  :title="t('calendar_cell_merge')"
                  class="h-6 w-6 p-0"
                  @click.stop
                />
              </UDropdownMenu>
              <div
                v-if="
                  activity.source === 'completed' ||
                  (activity.source === 'planned' && activity.status !== 'completed')
                "
                class="cursor-grab rounded-lg p-1 hover:bg-black/5 active:cursor-grabbing"
                :draggable="true"
                @dragstart.stop="(e) => onDragStart(e, activity)"
                @click.stop
              >
                <UIcon name="i-ph-dots-six-bold" class="w-3 h-3 text-dimmed" />
              </div>
            </div>
          </div>
        </div>
      </template>

      <!-- Milestones Section (Goals, Thresholds, PBs) - Shown under workouts -->
      <div v-if="milestones.length > 0" class="mt-1 space-y-0.5">
        <button
          v-for="m in milestones.slice(0, 2)"
          :key="m.id"
          class="w-full flex items-center gap-1.5 px-1.5 py-0.5 rounded transition-colors text-left mb-0.5 last:mb-0"
          :class="{
            'bg-warning/10 hover:bg-warning/20': m.source === 'goal',
            'bg-elevated hover:bg-accented': m.source === 'threshold',
            'bg-success/10 hover:bg-success/20': m.source === 'pb'
          }"
          @click.stop="$emit('activity-click', m)"
        >
          <UIcon
            v-if="m.source === 'goal'"
            :name="m.priority === 'HIGH' ? 'i-ph-star-bold' : 'i-ph-flag-bold'"
            class="w-3 h-3 text-warning shrink-0"
          />
          <UIcon
            v-if="m.source === 'threshold'"
            name="i-ph-trend-up-bold"
            class="w-3 h-3 text-muted shrink-0"
          />
          <UIcon
            v-if="m.source === 'pb'"
            name="i-ph-trophy-bold"
            class="w-3 h-3 text-success shrink-0"
          />
          <span
            class="line-clamp-2 text-2xs font-semibold leading-tight"
            :class="{
              'text-warning': m.source === 'goal',
              'text-muted': m.source === 'threshold',
              'text-success': m.source === 'pb'
            }"
          >
            {{ milestoneTitle(m) }}
          </span>
        </button>

        <!-- More Milestones Indicator -->
        <button
          v-if="milestones.length > 2"
          class="w-full px-1.5 py-0.5 text-xs font-medium text-muted hover:text-toned transition-colors text-left"
          @click.stop="$emit('activity-click', milestones[2]!)"
        >
          {{ t('calendar_cell_more_milestones', { count: milestones.length - 2 }) }}
        </button>
      </div>
    </div>

    <!-- Nutrition Summary (subtle, at bottom) - mt-auto pushes to bottom -->
    <div
      v-if="dayNutrition && settings?.showNutrition !== false"
      v-press
      class="mt-auto pt-2 border-t border-default text-2xs text-muted cursor-pointer hover:bg-muted transition-colors rounded-b"
      :title="
        dayNutrition.isEstimate
          ? t('calendar_cell_view_estimate')
          : t('calendar_cell_view_nutrition')
      "
      @click.stop="$emit('nutrition-click', date)"
    >
      <div v-if="dayNutrition.caloriesGoal != null" class="space-y-1 tabular-nums">
        <div class="flex items-center justify-between gap-1">
          <UIcon name="i-ph-fork-knife-bold" class="size-3 shrink-0" />
          <span class="truncate">
            {{
              dayNutrition.isEstimate
                ? dayNutrition.caloriesGoal
                : `${dayNutrition.calories ?? 0} / ${dayNutrition.caloriesGoal}`
            }}
            kcal
          </span>
        </div>
        <div v-if="!dayNutrition.isEstimate" class="h-1 overflow-hidden rounded-full bg-elevated">
          <div
            class="h-full rounded-full"
            :class="caloriesBarClass"
            :style="{ width: `${caloriesPercent}%` }"
          />
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
  import { useEnumLabel } from '~/composables/useEnumLabel'
  import { useTranslate } from '@tolgee/vue'
  import { isSameMonth } from 'date-fns'
  import type { CalendarActivity } from '~/types/calendar'
  import { getStressScore, getStressScoreUnit } from '~~/shared/training-load'
  import MiniWorkoutChart from '~/components/workouts/MiniWorkoutChart.vue'
  import MiniZoneChart from '~/components/MiniZoneChart.vue'
  import { getSportSettingsForActivity } from '~/utils/sportSettings'
  import { getWorkoutChartPreference } from '~/utils/workoutChartContext'
  import {
    getStructuredWorkoutObject,
    hasStructuredWorkoutPreviewData
  } from '~/utils/structuredWorkout'
  import { formatDistance as formatDist } from '~/utils/metrics'

  const { enumLabel } = useEnumLabel()
  const { milestoneTitle } = useMilestoneText()

  const { t } = useTranslate('activities')

  const { formatDate, formatDateUTC, formatTime, getUserLocalDate, formatWeight } = useFormat()
  const userStore = useUserStore()

  const props = defineProps<{
    date: Date
    activities: CalendarActivity[]
    isOtherMonth: boolean
    streams?: Record<string, any>
    userZones?: any
    allSportSettings?: any[]
    settings?: any
    savingActivityId?: string | null
  }>()

  const emit = defineEmits<{
    'activity-click': [activity: CalendarActivity]
    'wellness-click': [date: Date]
    'nutrition-click': [date: Date]
    'merge-activity': [data: { source: CalendarActivity; target: CalendarActivity }]
    'link-activity': [data: { planned: CalendarActivity; completed: CalendarActivity }]
    'reschedule-activity': [data: { activity: { id: string; source: string }; date: Date }]
    'schedule-template': [data: { template: any; date: Date }]
    'save-to-library': [activity: CalendarActivity]
  }>()

  function getActivityZones(activity: CalendarActivity) {
    if (!props.allSportSettings) return props.userZones

    const settings = getSportSettingsForActivity(props.allSportSettings, activity.type || '')
    if (!settings) return props.userZones

    return {
      ...settings,
      hrZones: settings.hrZones,
      powerZones: settings.powerZones,
      paceZones: settings.paceZones,
      ftp: settings.ftp,
      lthr: settings.lthr,
      maxHr: settings.maxHr,
      thresholdPace: settings.thresholdPace,
      targetPolicy: settings.targetPolicy,
      loadPreference: settings.loadPreference
    }
  }

  function hasActivityChartPreview(activity: CalendarActivity) {
    return hasStructuredWorkoutPreviewData(activity)
  }

  function collectStructuredMetricAvailability(activity: CalendarActivity) {
    const structuredWorkout = getStructuredWorkoutObject(activity)
    const steps = Array.isArray(structuredWorkout?.steps) ? structuredWorkout.steps : []

    const visit = (nodes: any[]): { hasHr: boolean; hasPower: boolean; hasPace: boolean } => {
      let hasHr = false
      let hasPower = false
      let hasPace = false

      nodes.forEach((step: any) => {
        if (step?.heartRate) hasHr = true
        if (step?.power) hasPower = true
        if (step?.pace) hasPace = true

        if (Array.isArray(step?.steps) && step.steps.length > 0) {
          const nested = visit(step.steps)
          hasHr = hasHr || nested.hasHr
          hasPower = hasPower || nested.hasPower
          hasPace = hasPace || nested.hasPace
        }
      })

      return { hasHr, hasPower, hasPace }
    }

    return visit(steps)
  }

  function getActivityChartPreference(activity: CalendarActivity): 'hr' | 'power' | 'pace' {
    return getWorkoutChartPreference(
      activity,
      getActivityZones(activity),
      collectStructuredMetricAvailability(activity)
    )
  }

  const dayNumber = computed(() => formatDateUTC(props.date, 'd'))
  const dayLabel = computed(() => formatDateUTC(props.date, 'PPPP'))

  const wellnessLabel = computed(() =>
    [
      t.value('calendar_cell_view_wellness'),
      dayWellness.value?.hrv != null ? `HRV ${Math.round(dayWellness.value.hrv)}` : null,
      dayWellness.value?.hoursSlept != null
        ? `${formatNumber(dayWellness.value.hoursSlept, 1)} h`
        : null
    ]
      .filter(Boolean)
      .join(', ')
  )

  // Said to screen readers, because the dot and the frame only show it by color.
  function statusKey(activity: CalendarActivity) {
    if (activity.status === 'missed') return 'status_missed'
    if (activity.status === 'skipped') return 'status_skipped'
    if (activity.source === 'completed' || activity.status === 'completed_plan')
      return 'status_completed'
    if (activity.source === 'planned') return 'status_planned'
    return null
  }
  const isDragOver = ref<string | null>(null)
  const isDayDragOver = ref(false)

  function onDragStart(event: DragEvent, activity: CalendarActivity) {
    if (event.dataTransfer) {
      event.dataTransfer.setData(
        'application/json',
        JSON.stringify({
          id: activity.id,
          title: activity.title,
          source: activity.source,
          date: activity.date // Include date to check if it's a reschedule
        })
      )
      event.dataTransfer.effectAllowed = 'move' // Use move since we can also reschedule
    }
  }

  // Dropping one completed workout on another, without dragging.
  function mergeItems(activity: CalendarActivity) {
    if (activity.source !== 'completed') return []
    return props.activities
      .filter((other) => other.source === 'completed' && other.id !== activity.id)
      .map((target) => ({
        label: t.value('calendar_cell_merge_into', { title: target.title }),
        icon: 'i-ph-git-merge-bold',
        onSelect: () => emit('merge-activity', { source: activity, target })
      }))
  }

  function onDragOver(event: DragEvent) {
    // Logic could be improved to check if valid target, but for now allow visual feedback
  }

  function onDragLeave(event: DragEvent) {
    // Reset specific drag over state if implemented per-card
  }

  function onDrop(event: DragEvent, targetActivity: CalendarActivity) {
    if (event.dataTransfer) {
      const data = event.dataTransfer.getData('application/json')
      if (data) {
        try {
          const sourceActivity = JSON.parse(data)

          if (sourceActivity.source === 'library-template' && sourceActivity.template) {
            emit('schedule-template', {
              template: sourceActivity.template,
              date: props.date
            })
            return
          }

          if (sourceActivity.id === targetActivity.id) return

          // Case 1: Linking a planned workout to a completed workout
          if (sourceActivity.source === 'planned' && targetActivity.source === 'completed') {
            emit('link-activity', {
              planned: sourceActivity,
              completed: targetActivity
            })
            return
          }

          // Case 2: Merging two completed workouts
          if (sourceActivity.source === 'completed' && targetActivity.source === 'completed') {
            emit('merge-activity', {
              source: sourceActivity,
              target: targetActivity
            })
          }
        } catch (e) {
          console.error('Error parsing drop data', e)
        }
      }
    }
  }

  // Day cell drag handlers for rescheduling
  function onDayDragOver(event: DragEvent) {
    // Check if dragging a planned workout (optional: inspect DataTransfer items if needed)
    // For now, just allow dropping
    // isDayDragOver.value = true // Handled in DragEnter to avoid flickering?
    // dragover fires continuously
  }

  function onDayDragEnter(event: DragEvent) {
    isDayDragOver.value = true
  }

  function onDayDragLeave(event: DragEvent) {
    // Check if we are really leaving the element and not entering a child
    if (
      event.relatedTarget &&
      (event.currentTarget as HTMLElement).contains(event.relatedTarget as Node)
    ) {
      return
    }
    isDayDragOver.value = false
  }

  function onDayDrop(event: DragEvent) {
    isDayDragOver.value = false
    if (event.dataTransfer) {
      const data = event.dataTransfer.getData('application/json')
      if (data) {
        try {
          const sourceActivity = JSON.parse(data)

          if (sourceActivity.source === 'library-template' && sourceActivity.template) {
            emit('schedule-template', {
              template: sourceActivity.template,
              date: props.date
            })
            return
          }

          // Only allow rescheduling planned workouts
          if (sourceActivity.source === 'planned') {
            const targetDateStr = formatDateUTC(props.date, 'yyyy-MM-dd')
            const sourceDateStr = sourceActivity.date
              ? formatDateUTC(new Date(sourceActivity.date), 'yyyy-MM-dd')
              : ''

            // Only emit if the date has changed
            if (sourceDateStr !== targetDateStr) {
              emit('reschedule-activity', {
                activity: sourceActivity,
                date: props.date
              })
            }
          }
        } catch (e) {
          console.error('Error parsing drop data', e)
        }
      }
    }
  }

  const isToday = computed(() => {
    return (
      formatDateUTC(props.date, 'yyyy-MM-dd') === formatDateUTC(getUserLocalDate(), 'yyyy-MM-dd')
    )
  })

  // Filter out wellness dummy activities and milestones for display in the main activity list
  const displayActivities = computed(() => {
    return props.activities
      .filter((a) => a.type !== 'wellness' && !['goal', 'threshold', 'pb'].includes(a.source))
      .sort((a, b) => {
        return getActivityStartTimeSortKey(a).localeCompare(getActivityStartTimeSortKey(b))
      })
  })

  // Milestones (Goals, Thresholds, PBs) shown below workouts
  const milestones = computed(() => {
    return props.activities
      .filter((a) => ['goal', 'threshold', 'pb'].includes(a.source))
      .sort((a, b) => {
        // Prioritize FTP changes at the top
        const isAFtp = a.source === 'threshold' && a.metric === 'FTP'
        const isBFtp = b.source === 'threshold' && b.metric === 'FTP'
        if (isAFtp && !isBFtp) return -1
        if (!isAFtp && isBFtp) return 1

        // Then Goals (Events)
        if (a.source === 'goal' && b.source !== 'goal') return -1
        if (a.source !== 'goal' && b.source === 'goal') return 1

        // Then by importance (Priority)
        if (a.priority === 'HIGH' && b.priority !== 'HIGH') return -1
        if (a.priority !== 'HIGH' && b.priority === 'HIGH') return 1

        return 0
      })
  })

  const timeBuckets = computed(() => {
    const buckets = {
      morning: [] as CalendarActivity[],
      midday: [] as CalendarActivity[],
      evening: [] as CalendarActivity[]
    }

    displayActivities.value.forEach((activity) => {
      // Parse time
      let hour = 12 // Default to midday if unknown

      const sortKey = getActivityStartTimeSortKey(activity)
      if (sortKey.includes(':')) {
        hour = parseInt(sortKey.split(':')[0] || '12')
      }

      if (hour < 11) {
        buckets.morning.push(activity)
      } else if (hour < 16) {
        buckets.midday.push(activity)
      } else {
        buckets.evening.push(activity)
      }
    })

    return buckets
  })

  const layoutGroups = computed(() => {
    if (props.settings?.alignActivitiesByTime) {
      return [
        { type: 'bucket' as const, activities: timeBuckets.value.morning },
        { type: 'spacer' as const, class: 'flex-1 min-h-1' },
        { type: 'bucket' as const, activities: timeBuckets.value.midday },
        { type: 'spacer' as const, class: 'flex-1 min-h-1' },
        { type: 'bucket' as const, activities: timeBuckets.value.evening }
      ]
    }

    return [{ type: 'bucket' as const, activities: displayActivities.value }]
  })

  // Get nutrition data from any activity on this day (they all have same nutrition data)
  const dayNutrition = computed(() => {
    const activityWithNutrition = props.activities.find((a) => a.nutrition)
    return activityWithNutrition?.nutrition || null
  })

  // Get wellness data from any activity on this day (they all have same wellness data)
  const dayWellness = computed(() => {
    const activityWithWellness = props.activities.find((a) => a.wellness)
    return activityWithWellness?.wellness || null
  })

  const dayDateKey = computed(() => {
    const d = props.date
    if (!(d instanceof Date) || Number.isNaN(d.getTime())) return ''
    const month = String(d.getMonth() + 1).padStart(2, '0')
    const day = String(d.getDate()).padStart(2, '0')
    return `${d.getFullYear()}-${month}-${day}`
  })

  const fuelState = computed(() => {
    const nutrition = dayNutrition.value as any
    const plan = nutrition?.fuelingPlan
    if (!plan) return null

    // The plan states the day's fuel state outright.
    const fromPlan = Number(plan.dailyTotals?.fuelState)
    if (Number.isFinite(fromPlan) && fromPlan >= 1) return fromPlan

    // Older plans only carried it inside the intra-workout window's description. Sessions that
    // need no in-session carbohydrate produce no such window, so this is a fallback, not the rule.
    const intraWindow = plan.windows?.find((w: any) => w.type === 'INTRA_WORKOUT')
    if (intraWindow?.description?.includes('Fuel State 3')) return 3
    if (intraWindow?.description?.includes('Fuel State 2')) return 2
    if (intraWindow?.description?.includes('Fuel State 1')) return 1

    return null
  })
  function formatDuration(seconds: number | undefined | null): string {
    if (typeof seconds !== 'number' || isNaN(seconds)) return ''

    const h = Math.floor(seconds / 3600)
    const m = Math.floor((seconds % 3600) / 60)

    if (h > 0) {
      return `${h}h${m > 0 ? `${m}m` : ''}`
    }
    return `${m}m`
  }

  function formatDistance(meters: number): string {
    return formatDist(meters, userStore.profile?.distanceUnits || 'Kilometers')
  }

  function activityMetrics(activity: CalendarActivity): string[] {
    const duration = activity.duration || activity.plannedDuration
    const distance = activity.distance || activity.plannedDistance
    const counted = getStressScore(activity)
    const stress = counted || activity.plannedTss
    // A load that comes from TRIMP alone keeps its own unit.
    const isTrimp = getStressScoreUnit(activity) === 'TRIMP'
    const load = stress ? `${Math.round(stress)} ${isTrimp ? 'TRIMP' : 'TSS'}` : ''
    return [
      activity.source === 'planned' && activity.startTime ? formatTime(activity.startTime) : '',
      duration ? formatDuration(duration) : '',
      distance ? formatDistance(distance) : '',
      load
    ].filter(Boolean)
  }

  function getActivityStartTimeSortKey(activity: CalendarActivity): string {
    if (activity.startTime && activity.startTime.includes(':')) {
      return activity.startTime.length >= 5 ? activity.startTime.slice(0, 5) : activity.startTime
    }

    return formatDate(activity.date, 'HH:mm') || '12:00'
  }

  function getTSBColor(tsb: number | null): string {
    if (tsb === null) return 'text-muted'
    if (tsb >= 5) return 'text-success'
    if (tsb >= -10) return 'text-warning'
    if (tsb >= -25) return 'text-info'
    return 'text-error'
  }

  function getTSBTooltip(tsb: number): string {
    if (tsb > 25) return t.value('calendar_cell_tsb_resting')
    if (tsb > 5) return t.value('calendar_cell_tsb_fresh')
    if (tsb > -10) return t.value('calendar_cell_tsb_maintaining')
    if (tsb > -25) return t.value('calendar_cell_tsb_building')
    if (tsb > -40) return t.value('calendar_cell_tsb_high')
    return t.value('calendar_cell_tsb_severe')
  }

  const caloriesPercent = computed(() => {
    const nutrition = dayNutrition.value as any
    if (!nutrition?.caloriesGoal) return 0
    return Math.min(100, Math.round(((nutrition.calories ?? 0) / nutrition.caloriesGoal) * 100))
  })

  const caloriesBarClass = computed(() => {
    const nutrition = dayNutrition.value as any
    // A day that isn't over yet has no verdict.
    const todayStr = formatDateUTC(getUserLocalDate(), 'yyyy-MM-dd')
    if (formatDateUTC(props.date, 'yyyy-MM-dd') >= todayStr) return 'bg-data-gray'

    const ratio = (nutrition?.calories ?? 0) / (nutrition?.caloriesGoal || 1)
    if (ratio >= 0.9 && ratio <= 1.1) return 'bg-data-green'
    if (ratio >= 0.8 && ratio <= 1.2) return 'bg-data-amber'
    return 'bg-data-red'
  })
</script>
