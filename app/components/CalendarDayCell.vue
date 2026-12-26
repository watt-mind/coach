<template>
  <div
    ref="dayCell"
    data-testid="calendar-day-cell"
    data-mouse-shortcut
    role="group"
    :aria-label="dayLabel"
    :data-date="dayDateKey"
    :data-fuel-state="fuelState ?? ''"
    class="group/day relative flex min-h-32 cursor-pointer flex-col p-1 xl:p-1.5 transition-colors"
    :class="{
      'bg-muted': isOtherMonth && !isDayDragOver,
      'bg-default': !isOtherMonth && !isDayDragOver,
      'today-cell z-10 ring-2 ring-primary ring-inset': isToday,
      'bg-elevated ring-2 ring-primary ring-inset': isDayDragOver
    }"
    @click="$emit('day-click', date)"
    @dragover.prevent
    @dragenter.prevent="onDayDragEnter"
    @dragleave="onDayDragLeave"
    @drop="onDayDrop"
  >
    <!-- The date opens the day. The marks next to it say that there is more to read. -->
    <button
      type="button"
      class="mb-1 flex min-h-6 w-full items-center gap-1.5 rounded-md text-left focus-visible:outline-2 focus-visible:outline-primary"
      @click.stop="$emit('day-click', date)"
    >
      <span
        class="flex h-6 min-w-6 items-center justify-center rounded-full px-1 text-xs font-semibold tabular-nums"
        :class="{
          'bg-primary text-inverted': isToday,
          'text-muted group-hover/day:bg-accented': isOtherMonth && !isToday,
          'text-highlighted group-hover/day:bg-elevated': !isOtherMonth && !isToday
        }"
      >
        {{ dayNumber }}
      </span>
      <span class="sr-only">{{ t('day_open') }}</span>

      <span
        v-if="fuelState && settings?.showFuelState"
        class="size-2 shrink-0 rounded-full"
        :class="{
          'bg-data-blue': fuelState === 1,
          'bg-data-orange': fuelState === 2,
          'bg-data-red': fuelState === 3
        }"
        role="img"
        :title="t('calendar_cell_fuel_state', { state: fuelState })"
        :aria-label="t('calendar_cell_fuel_state', { state: fuelState })"
      />

      <span class="ml-auto flex items-center gap-1 pr-0.5 text-2xs tabular-nums text-muted">
        <span v-if="thresholds.length" :title="thresholds.map(milestoneTitle).join(', ')">
          <UIcon name="i-ph-trend-up-bold" class="block size-3.5" />
          <span class="sr-only">{{ thresholds.map(milestoneTitle).join(', ') }}</span>
        </span>
        <span
          v-if="bests.length"
          class="flex items-center gap-0.5"
          :title="t('page_personal_bests', { count: bests.length })"
        >
          <UIcon name="i-ph-trophy-bold" class="size-3.5" />
          <span v-if="bests.length > 1" aria-hidden="true">{{ bests.length }}</span>
          <span class="sr-only">{{ t('page_personal_bests', { count: bests.length }) }}</span>
        </span>
      </span>
    </button>

    <!-- Races and goals: what the weeks before lead to. -->
    <button
      v-for="goal in goals"
      :key="goal.id"
      type="button"
      class="mb-1 flex w-full items-start gap-1.5 rounded-lg bg-warning/10 px-1.5 py-1 text-left hover:bg-warning/20"
      @click.stop="$emit('activity-click', goal)"
    >
      <UIcon
        :name="isTopPriority(goal) ? 'i-ph-star-bold' : 'i-ph-flag-bold'"
        class="mt-px size-3.5 shrink-0 text-warning"
      />
      <span
        class="line-clamp-2 min-w-0 break-words text-xs font-semibold leading-4 text-highlighted"
        >{{ milestoneTitle(goal) }}</span
      >
    </button>

    <div class="flex min-h-0 flex-1 flex-col">
      <template v-for="(group, gIdx) in layoutGroups" :key="gIdx">
        <div v-if="group.type === 'spacer'" :class="group.class" aria-hidden="true" />

        <div v-else class="flex shrink-0 flex-col gap-1">
          <div
            v-for="activity in group.activities"
            :key="activity.id"
            class="group relative shrink-0"
            :draggable="isDraggable(activity)"
            @dragstart.stop="(e) => onDragStart(e, activity)"
            @dragover.prevent
            @drop.stop="(e) => onDrop(e, activity)"
          >
            <button
              v-if="activity.source === 'note' || activity.status === 'note'"
              type="button"
              class="flex w-full items-start gap-1.5 rounded-lg px-1.5 py-1 text-left hover:bg-elevated"
              @click.stop="$emit('activity-click', activity)"
            >
              <UIcon
                :name="activity.isWeeklyNote ? 'i-ph-calendar-dots-bold' : 'i-ph-file-text-bold'"
                class="mt-px size-3.5 shrink-0 text-muted"
              />
              <span class="line-clamp-2 min-w-0 break-words text-2xs leading-4 text-toned">{{
                activity.title
              }}</span>
            </button>

            <button
              v-else
              type="button"
              class="w-full rounded-lg px-1 py-1.5 text-left xl:px-1.5 transition-colors hover:bg-elevated"
              :class="isDone(activity) ? 'bg-muted' : 'bg-default ring-1 ring-inset ring-accented'"
              :title="activity.title"
              @click.stop="$emit('activity-click', activity)"
            >
              <span class="flex items-center gap-1 xl:gap-1.5">
                <UiSportIcon :type="activity.type" size="sm" :planned="!isDone(activity)" />
                <span
                  class="whitespace-nowrap text-xs font-semibold tabular-nums text-highlighted"
                  >{{ durationText(activity) }}</span
                >
                <UIcon
                  v-if="isDone(activity)"
                  name="i-ph-check-bold"
                  class="ml-auto hidden size-3.5 shrink-0 text-success xl:block"
                />
              </span>
              <span
                class="mt-1 line-clamp-2 break-words text-xs font-medium leading-4 text-highlighted"
                >{{ activity.title }}</span
              >
              <span
                v-if="activity.status === 'missed'"
                class="block text-2xs font-medium text-error"
              >
                {{ $t({ key: 'status_missed', ns: 'a11y' }) }}
              </span>
              <span
                v-else-if="activity.status === 'skipped'"
                class="block text-2xs font-medium text-muted"
              >
                {{ $t({ key: 'status_skipped', ns: 'a11y' }) }}
              </span>
              <template v-else>
                <span class="sr-only">{{ $t({ key: statusKey(activity)!, ns: 'a11y' }) }}</span>
                <span
                  v-if="startText(activity) || loadText(activity)"
                  class="block text-2xs tabular-nums text-muted"
                  >{{ [startText(activity), loadText(activity)].filter(Boolean).join(' · ') }}</span
                >
              </template>
              <span
                v-if="
                  settings?.showTrainingStress &&
                  activity.source === 'completed' &&
                  activity.ctl &&
                  activity.atl
                "
                class="block text-2xs tabular-nums text-muted"
                :title="t('calendar_cell_tsb', { status: tsbText(activity.ctl, activity.atl) })"
              >
                TSB {{ activity.ctl - activity.atl > 0 ? '+' : ''
                }}{{ formatNumber(activity.ctl - activity.atl) }}
              </span>
            </button>

            <!-- Shows that the workout can be dragged. The opened day has the same as a menu. -->
            <div
              v-if="isDraggable(activity)"
              data-mouse-extra
              class="absolute right-0.5 top-0.5 cursor-grab rounded-md bg-elevated p-1.5 opacity-0 transition-opacity group-hover:opacity-100 active:cursor-grabbing"
              @click.stop
            >
              <UIcon name="i-ph-dots-six-bold" class="block size-3 text-muted" />
            </div>
          </div>
        </div>
      </template>

      <p v-if="hiddenCount" class="px-1.5 pt-1 text-2xs font-medium text-muted">
        {{ t('day_more', { count: hiddenCount }) }}
      </p>
    </div>

    <!-- Off unless the athlete turns it on in the calendar settings. -->
    <div
      v-if="extras.length"
      class="mt-1.5 flex flex-wrap gap-x-2 px-1.5 text-2xs tabular-nums text-muted"
    >
      <span v-for="extra in extras" :key="extra">{{ extra }}</span>
    </div>
  </div>
</template>

<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'
  import type { CalendarActivity } from '~/types/calendar'
  import type { CalendarSettings } from '~/utils/calendar-settings'
  import { isOutOfTraining } from '~~/shared/training-load'
  import {
    getDayFuelState,
    getDayNutrition,
    getDayWellness,
    isCalendarMilestone
  } from '~/composables/useCalendarActivity'

  /** One day of the month: its workouts. Everything else is in the opened day. */
  const props = defineProps<{
    date: Date
    activities: CalendarActivity[]
    isOtherMonth: boolean
    isToday?: boolean
    settings?: CalendarSettings
  }>()

  const emit = defineEmits<{
    'day-click': [date: Date]
    'activity-click': [activity: CalendarActivity]
    'merge-activity': [data: { source: CalendarActivity; target: CalendarActivity }]
    'link-activity': [data: { planned: CalendarActivity; completed: CalendarActivity }]
    'reschedule-activity': [data: { activity: { id: string; source: string }; date: Date }]
    'schedule-template': [data: { template: any; date: Date }]
  }>()

  const MAX_ENTRIES = 3

  const { t } = useTranslate('activities')
  const { milestoneTitle } = useMilestoneText()
  const { formatDateUTC } = useFormat()
  const { durationText, loadText, startText, startSortKey, isDone, statusKey } =
    useCalendarActivity()

  const dayNumber = computed(() => formatDateUTC(props.date, 'd'))
  const dayLabel = computed(() => formatDateUTC(props.date, 'PPPP'))
  const dayDateKey = computed(() => formatDateUTC(props.date, 'yyyy-MM-dd'))
  function isTopPriority(activity: CalendarActivity) {
    return activity.source === 'event' ? activity.priority === 'A' : activity.priority === 'HIGH'
  }

  const goals = computed(() =>
    props.activities
      .filter((a) => a.source === 'goal' || a.source === 'event')
      .sort((a, b) => Number(isTopPriority(b)) - Number(isTopPriority(a)))
  )
  const thresholds = computed(() => props.activities.filter((a) => a.source === 'threshold'))
  const bests = computed(() => props.activities.filter((a) => a.source === 'pb'))

  const entries = computed(() =>
    props.activities
      .filter((a) => a.type !== 'wellness' && !isCalendarMilestone(a))
      .sort((a, b) => startSortKey(a).localeCompare(startSortKey(b)))
  )

  // A line that says "1 more" takes the room of the entry it hides.
  const hiddenCount = computed(() =>
    props.settings?.alignActivitiesByTime || entries.value.length <= MAX_ENTRIES + 1
      ? 0
      : entries.value.length - MAX_ENTRIES
  )

  const layoutGroups = computed(() => {
    if (!props.settings?.alignActivitiesByTime) {
      const shown = hiddenCount.value ? entries.value.slice(0, MAX_ENTRIES) : entries.value
      return [{ type: 'bucket' as const, activities: shown }]
    }

    const hour = (activity: CalendarActivity) => parseInt(startSortKey(activity)) || 0
    const between = (from: number, to: number) => ({
      type: 'bucket' as const,
      activities: entries.value.filter((a) => hour(a) >= from && hour(a) < to)
    })
    const spacer = { type: 'spacer' as const, class: 'flex-1 min-h-1' }
    return [between(0, 11), spacer, between(11, 16), spacer, between(16, 24)]
  })

  const dayNutrition = computed(() => getDayNutrition(props.activities))
  const dayWellness = computed(() => getDayWellness(props.activities))
  const fuelState = computed(() => getDayFuelState(dayNutrition.value))

  const extras = computed(() => {
    const items: string[] = []
    const wellness = dayWellness.value
    if (props.settings?.showWellness && wellness) {
      if (wellness.hrv != null) items.push(`HRV ${Math.round(wellness.hrv)}`)
      if (wellness.hoursSlept != null)
        items.push(`${t.value('day_sleep')} ${formatNumber(wellness.hoursSlept, 1)} h`)
    }
    const nutrition = dayNutrition.value
    if (props.settings?.showNutrition && nutrition?.caloriesGoal != null) {
      const goal = formatNumber(nutrition.caloriesGoal)
      items.push(
        nutrition.isEstimate
          ? `${goal} kcal`
          : `${formatNumber(nutrition.calories ?? 0)} / ${goal} kcal`
      )
    }
    return items
  })

  function tsbText(ctl: number, atl: number): string {
    const tsb = ctl - atl
    if (tsb > 25 || isOutOfTraining(ctl, atl)) return t.value('calendar_cell_tsb_resting')
    if (tsb > 5) return t.value('calendar_cell_tsb_fresh')
    if (tsb > -10) return t.value('calendar_cell_tsb_maintaining')
    if (tsb > -25) return t.value('calendar_cell_tsb_building')
    if (tsb > -40) return t.value('calendar_cell_tsb_high')
    return t.value('calendar_cell_tsb_severe')
  }

  const isDayDragOver = ref(false)

  /** Planned sessions move to another day, recorded ones can be merged. */
  function isDraggable(activity: CalendarActivity) {
    return (
      activity.source === 'completed' ||
      (activity.source === 'planned' && activity.status !== 'completed_plan')
    )
  }

  function onDragStart(event: DragEvent, activity: CalendarActivity) {
    if (event.dataTransfer) {
      event.dataTransfer.setData(
        'application/json',
        JSON.stringify({
          id: activity.id,
          title: activity.title,
          source: activity.source,
          status: activity.status,
          date: activity.date // Include date to check if it's a reschedule
        })
      )
      event.dataTransfer.effectAllowed = 'move' // Use move since we can also reschedule
    }
  }

  function onDrop(event: DragEvent, targetActivity: CalendarActivity) {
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

          if (sourceActivity.id === targetActivity.id) return

          // Dropped on a card that it can't be linked to: it means the day. A note links to nothing,
          // and a plan only to a workout of its own day.
          if (
            sourceActivity.source === 'planned' &&
            (targetActivity.source !== 'completed' ||
              sourceActivity.status === 'note' ||
              formatDateUTC(new Date(sourceActivity.date), 'yyyy-MM-dd') !==
                formatDateUTC(props.date, 'yyyy-MM-dd'))
          ) {
            onDayDrop(event)
            return
          }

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
</script>
