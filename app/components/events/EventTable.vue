<template>
  <div class="bg-default rounded-xl overflow-hidden border border-default">
    <div v-if="loading" class="p-8 text-center text-toned">
      <UIcon name="i-ph-circle-notch-bold" class="size-8 animate-spin mx-auto mb-2" />
      {{ t('table_loading') }}
    </div>

    <UiEmptyState
      v-else-if="events.length === 0"
      icon="i-ph-flag-bold"
      :title="t('table_empty')"
      flat
    >
      <UButton
        icon="i-ph-plus-bold"
        @click="
          () => {
            void $emit('create')
          }
        "
      >
        {{ t('table_add') }}
      </UButton>
    </UiEmptyState>

    <ul v-else class="divide-y divide-default">
      <li
        v-for="event in events"
        :key="event.id"
        class="relative flex items-start gap-3 px-4 py-3 hover:bg-muted sm:gap-5 sm:px-5"
      >
        <div class="w-16 shrink-0 leading-tight sm:w-24">
          <div class="text-base font-semibold text-highlighted">{{ formatMonthDay(event) }}</div>
          <div class="text-xs text-muted">{{ formatDayName(event.date) }}</div>
          <div
            v-if="isAhead(event)"
            class="mt-1 text-sm font-semibold tabular-nums text-highlighted sm:hidden"
          >
            {{ t('table_days_left', { count: daysUntil(event.date) }) }}
          </div>
          <div v-else class="mt-1 text-sm text-muted sm:hidden">
            {{
              isRunning(event)
                ? t('table_running')
                : isToday(event)
                  ? tDashboard('athlete_profile_date_today_title')
                  : t('table_done')
            }}
          </div>
        </div>

        <div class="min-w-0 flex-1">
          <button
            type="button"
            class="line-clamp-2 text-left font-semibold text-highlighted after:absolute after:inset-0"
            @click="emit('navigate', event.id)"
          >
            {{ event.title }}
          </button>
          <div class="text-sm text-muted">{{ details(event) }}</div>
          <div v-if="event.goals?.length" class="text-sm">
            {{ event.goals.map((goal: any) => goal.title).join(' · ') }}
          </div>
          <a
            v-if="event.websiteUrl"
            :href="event.websiteUrl"
            target="_blank"
            class="relative hidden max-w-80 truncate text-sm text-primary hover:underline sm:block"
          >
            {{ event.websiteUrl }}
          </a>
        </div>

        <span
          v-if="event.priority"
          :class="getPriorityBadgeClass(event.priority)"
          :title="t('table_priority')"
        >
          {{ event.priority }}
        </span>
        <div class="hidden w-24 shrink-0 text-right text-sm sm:block">
          <span v-if="isAhead(event)" class="font-semibold tabular-nums text-highlighted">
            {{ t('table_days_left', { count: daysUntil(event.date) }) }}
          </span>
          <span v-else-if="isRunning(event)" class="font-semibold">{{ t('table_running') }}</span>
          <span v-else-if="isToday(event)" class="font-semibold">
            {{ tDashboard('athlete_profile_date_today_title') }}
          </span>
          <span v-else class="text-muted">{{ t('table_done') }}</span>
        </div>

        <UDropdownMenu :items="actions(event)" :content="{ align: 'end' }">
          <UButton
            icon="i-ph-dots-three-bold"
            color="neutral"
            variant="ghost"
            class="relative shrink-0"
            :aria-label="`${t('table_actions')}: ${event.title}`"
          />
        </UDropdownMenu>
      </li>
    </ul>

    <!-- Pagination -->
    <div
      v-if="totalEvents > itemsPerPage"
      class="px-4 sm:px-6 py-4 border-t border-default bg-muted"
    >
      <div class="flex flex-col-reverse sm:flex-row items-center justify-between gap-4">
        <div class="text-xs font-medium text-muted text-center sm:text-left">
          {{
            t('table_showing', {
              from: (currentPage - 1) * itemsPerPage + 1,
              to: Math.min(currentPage * itemsPerPage, totalEvents),
              total: totalEvents
            })
          }}
        </div>
        <UPagination
          :page="currentPage"
          :total="totalEvents"
          :items-per-page="itemsPerPage"
          @update:page="(p) => $emit('update:currentPage', p)"
        />
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'
  import { eventTypeLabel } from '~/utils/event-labels'
  import { calendarDaysBetween, isMultiDayEventRunning } from '#shared/event-dates'

  const { distanceUnit, elevationUnit, eventDistanceValue, elevationValue } = useDistanceUnits()
  const props = defineProps<{
    events: any[]
    loading: boolean
    currentPage: number
    totalEvents: number
  }>()

  const emit = defineEmits(['update:currentPage', 'navigate', 'create', 'edit', 'delete'])

  const { today } = useLocalDay()
  const { t } = useTranslate('events')
  const { t: tDashboard } = useTranslate('dashboard')
  const { formatLocalizedDate, formatLocalizedDateRange } = useLocalizedDate()

  // Event dates are calendar days at UTC midnight.
  const formatDate = (date: string, options: Intl.DateTimeFormatOptions) =>
    formatLocalizedDate(date, { ...options, timeZone: 'UTC' })

  const itemsPerPage = 20

  // The weekday alone: the year stands with the date, in the order of the language.
  function formatDayName(date: string) {
    return formatDate(date, { weekday: 'short' })
  }

  function formatMonthDay(event: any) {
    return formatLocalizedDateRange(event.date, event.endDate, {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
      timeZone: 'UTC'
    })
  }

  function daysUntil(date: string) {
    return date ? calendarDaysBetween(today.value, date) : 0
  }

  function isRunning(event: any) {
    return isMultiDayEventRunning(event, today.value)
  }

  const isAhead = (event: any) => daysUntil(event.date) > 0 && !isRunning(event)
  const isToday = (event: any) => daysUntil(event.date) === 0

  function getPriorityBadgeClass(priority: string) {
    const baseClass = 'px-3 py-1 rounded-full text-xs font-semibold'
    switch (priority) {
      case 'A':
        return `${baseClass} bg-warning/10 text-warning`
      case 'B':
        return `${baseClass} bg-info/10 text-info`
      default:
        return `${baseClass} bg-elevated text-default`
    }
  }

  function formatLocation(event: any) {
    const parts = []
    if (event.city) parts.push(event.city)
    if (event.country) parts.push(event.country)
    if (parts.length === 0 && event.location) return event.location
    return parts.join(',\u00A0')
  }

  function details(event: any) {
    return [
      eventTypeLabel(t.value, event.type),
      event.subType ? eventTypeLabel(t.value, event.subType) : null,
      event.isVirtual ? t.value('table_virtual') : null,
      event.distance
        ? `${formatNumber(eventDistanceValue(event.distance), 1, { trimZeros: true })} ${distanceUnit.value}`
        : null,
      event.elevation != null
        ? t.value('table_elevation', {
            value: formatNumber(elevationValue(event.elevation)),
            unit: elevationUnit.value
          })
        : null,
      event.expectedDuration
        ? `${formatNumber(event.expectedDuration, 2, { trimZeros: true })} h`
        : null,
      formatLocation(event)
    ]
      .filter(Boolean)
      .join(' · ')
  }

  const actions = (event: any) => [
    [
      {
        label: t.value('table_edit_aria'),
        icon: 'i-ph-note-pencil-bold',
        onSelect: () => emit('edit', event)
      },
      {
        label: t.value('table_delete_aria'),
        icon: 'i-ph-trash-bold',
        color: 'error' as const,
        onSelect: () => emit('delete', event)
      }
    ]
  ]
</script>
