<template>
  <div
    class="bg-default rounded-none sm:rounded-lg shadow-none sm:shadow overflow-hidden ring-0 sm:ring-1 ring-default border-y sm:border border-default"
  >
    <div v-if="loading" class="p-8 text-center text-toned">
      <UIcon name="i-lucide-loader-2" class="size-8 animate-spin mx-auto mb-2" />
      {{ t('table_loading') }}
    </div>

    <div v-else-if="events.length === 0" class="p-8 text-center text-toned">
      <UIcon name="i-lucide-flag" class="size-12 mx-auto mb-4 opacity-20" />
      <p>{{ t('table_empty') }}</p>
      <UButton
        class="mt-4 font-semibold"
        color="primary"
        variant="outline"
        size="sm"
        icon="i-heroicons-plus"
        @click="
          () => {
            void $emit('create')
          }
        "
      >
        {{ t('table_add') }}
      </UButton>
    </div>

    <div v-else>
      <div class="hidden md:block overflow-x-auto">
        <table class="min-w-full divide-y divide-default">
          <thead class="bg-muted">
            <tr>
              <th class="px-6 py-3 text-left text-xs font-medium text-muted">
                {{ t('table_date') }}
              </th>
              <th class="px-6 py-3 text-left text-xs font-medium text-muted">
                {{ t('table_event') }}
              </th>
              <th class="px-6 py-3 text-left text-xs font-medium text-muted">
                {{ t('table_days') }}
              </th>
              <th class="px-6 py-3 text-left text-xs font-medium text-muted">
                {{ t('table_type') }}
              </th>
              <th class="px-6 py-3 text-center text-xs font-medium text-muted">
                {{ t('table_priority') }}
              </th>
              <th class="hidden md:table-cell px-6 py-3 text-left text-xs font-medium text-muted">
                {{ t('table_profile') }}
              </th>
              <th class="hidden lg:table-cell px-6 py-3 text-left text-xs font-medium text-muted">
                {{ t('table_location') }}
              </th>
              <th class="hidden xl:table-cell px-6 py-3 text-left text-xs font-medium text-muted">
                {{ t('table_goals') }}
              </th>
              <th class="px-6 py-3 text-right text-xs font-medium text-muted">
                {{ t('table_actions') }}
              </th>
            </tr>
          </thead>
          <tbody class="bg-default divide-y divide-default">
            <tr
              v-for="event in events"
              :key="event.id"
              class="cursor-pointer hover:bg-muted transition-colors"
              @click="
                () => {
                  void $emit('navigate', event.id)
                }
              "
            >
              <td class="px-6 py-4 whitespace-nowrap text-sm text-toned">
                <div class="flex flex-col leading-tight">
                  <span class="text-xs font-medium text-muted">{{
                    formatDayName(event.date)
                  }}</span>
                  <span class="text-sm font-semibold text-highlighted">{{
                    formatMonthDay(event)
                  }}</span>
                  <span class="text-2xs text-muted">{{ formatYear(event.date) }}</span>
                </div>
              </td>
              <td class="px-6 py-4 whitespace-nowrap">
                <div class="flex flex-col">
                  <span class="text-sm font-semibold text-highlighted">{{ event.title }}</span>
                  <span
                    v-if="event.websiteUrl"
                    class="text-xs text-blue-500 hover:underline"
                    @click.stop
                  >
                    <a :href="event.websiteUrl" target="_blank">{{ event.websiteUrl }}</a>
                  </span>
                </div>
              </td>
              <td class="px-6 py-4 whitespace-nowrap text-sm">
                <span
                  v-if="daysUntil(event.date) > 0 && !isRunning(event)"
                  class="tabular-nums font-semibold text-amber-600 dark:text-amber-400"
                >
                  {{ t('table_days_left', { count: daysUntil(event.date) }) }}
                </span>
                <span
                  v-else-if="isRunning(event)"
                  class="font-semibold text-amber-600 dark:text-amber-400"
                >
                  {{ t('table_running') }}
                </span>
                <span
                  v-else
                  class="text-green-600 dark:text-green-400 flex items-center gap-1 text-xs"
                >
                  <UIcon name="i-heroicons-check-circle" class="w-4 h-4" />
                  {{ t('table_done') }}
                </span>
              </td>
              <td class="px-6 py-4 whitespace-nowrap text-sm text-toned">
                <div class="flex flex-col">
                  <span>{{ eventTypeLabel(t, event.type) }}</span>
                  <span v-if="event.subType" class="text-xs text-muted">{{
                    eventTypeLabel(t, event.subType)
                  }}</span>
                </div>
                <span
                  v-if="event.isVirtual"
                  class="mt-1 inline-block text-xs bg-blue-100 text-blue-800 dark:bg-blue-900 dark:text-blue-200 px-1 rounded font-semibold w-fit"
                  >{{ t('table_virtual') }}</span
                >
              </td>
              <td class="px-6 py-4 whitespace-nowrap text-center">
                <span :class="getPriorityBadgeClass(event.priority)">
                  {{ event.priority }}
                </span>
              </td>
              <td class="hidden md:table-cell px-6 py-4 whitespace-nowrap text-sm text-toned">
                <div class="flex flex-col gap-0.5">
                  <span v-if="event.distance" class="font-medium text-highlighted"
                    >{{ eventDistanceValue(event.distance) }} {{ distanceUnit }}</span
                  >
                  <span v-if="event.elevation" class="text-xs">{{
                    t('table_elevation', {
                      value: elevationValue(event.elevation),
                      unit: elevationUnit
                    })
                  }}</span>
                  <span v-if="event.expectedDuration" class="text-xs"
                    >{{ event.expectedDuration }} h</span
                  >
                </div>
              </td>
              <td class="hidden lg:table-cell px-6 py-4 whitespace-nowrap text-sm text-toned">
                {{ formatLocation(event) }}
              </td>
              <td class="hidden xl:table-cell px-6 py-4 whitespace-nowrap">
                <div class="flex flex-wrap gap-1">
                  <span
                    v-for="goal in event.goals"
                    :key="goal.id"
                    class="px-2 py-0.5 rounded-full text-2xs bg-indigo-100 text-indigo-800 dark:bg-indigo-900/50 dark:text-indigo-200 font-medium"
                  >
                    {{ goal.title }}
                  </span>
                  <span
                    v-if="!event.goals || event.goals.length === 0"
                    class="text-xs text-muted"
                    >{{ t('table_no_goals') }}</span
                  >
                </div>
              </td>
              <td class="px-6 py-4 whitespace-nowrap text-right text-sm font-medium">
                <div class="flex items-center justify-end gap-2" @click.stop>
                  <UButton
                    icon="i-heroicons-pencil-square"
                    color="neutral"
                    variant="ghost"
                    size="sm"
                    class="size-11 min-h-11 min-w-11"
                    :aria-label="t('table_edit_aria')"
                    @click="
                      () => {
                        void $emit('edit', event)
                      }
                    "
                  />
                  <UButton
                    icon="i-heroicons-trash"
                    color="error"
                    variant="ghost"
                    size="sm"
                    class="size-11 min-h-11 min-w-11"
                    :aria-label="t('table_delete_aria')"
                    @click="
                      () => {
                        void $emit('delete', event)
                      }
                    "
                  />
                </div>
              </td>
            </tr>
          </tbody>
        </table>
      </div>

      <div class="divide-y divide-default md:hidden">
        <UCard
          v-for="event in events"
          :key="`event-mobile-${event.id}`"
          class="cursor-pointer"
          :ui="{
            root: 'rounded-none shadow-none ring-0 border-0',
            body: 'p-4 space-y-3'
          }"
          @click="
            () => {
              void $emit('navigate', event.id)
            }
          "
        >
          <div class="flex items-start justify-between gap-3">
            <div class="min-w-0">
              <p class="text-xs font-medium text-muted">
                {{ formatDayName(event.date) }} · {{ formatMonthDay(event) }}
                {{ formatYear(event.date) }}
              </p>
              <h3 class="text-base font-semibold text-highlighted mt-1">{{ event.title }}</h3>
              <p class="mt-1 text-sm text-toned">
                {{ eventTypeLabel(t, event.type)
                }}<span v-if="event.subType"> · {{ eventTypeLabel(t, event.subType) }}</span>
              </p>
            </div>
            <span :class="getPriorityBadgeClass(event.priority)">{{ event.priority }}</span>
          </div>
          <div class="flex flex-wrap items-center gap-2 text-xs text-muted">
            <span
              v-if="daysUntil(event.date) > 0 && !isRunning(event)"
              class="tabular-nums font-semibold text-amber-600"
            >
              {{ t('table_days_left', { count: daysUntil(event.date) }) }}
            </span>
            <span v-else-if="isRunning(event)" class="font-semibold text-amber-600">{{
              t('table_running')
            }}</span>
            <span v-else class="text-green-600">{{ t('table_done') }}</span>
            <span v-if="event.distance"
              >{{ eventDistanceValue(event.distance) }} {{ distanceUnit }}</span
            >
            <span v-if="formatLocation(event)">{{ formatLocation(event) }}</span>
          </div>
          <div class="flex items-center justify-end gap-2" @click.stop>
            <UButton
              icon="i-heroicons-pencil-square"
              color="neutral"
              variant="outline"
              size="sm"
              class="min-h-11"
              :aria-label="t('table_edit_aria')"
              @click="
                () => {
                  void $emit('edit', event)
                }
              "
            >
              {{ $t({ key: 'a11y_edit', ns: 'common' }) }}
            </UButton>
            <UButton
              icon="i-heroicons-trash"
              color="error"
              variant="outline"
              size="sm"
              class="min-h-11"
              :aria-label="t('table_delete_aria')"
              @click="
                () => {
                  void $emit('delete', event)
                }
              "
            >
              {{ $t({ key: 'a11y_delete', ns: 'common' }) }}
            </UButton>
          </div>
        </UCard>
      </div>
    </div>

    <!-- Pagination -->
    <div
      v-if="totalEvents > itemsPerPage"
      class="px-4 sm:px-6 py-4 border-t border-default bg-muted/30"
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
  import { isMultiDayEventRunning } from '#shared/event-dates'

  const { distanceUnit, elevationUnit, eventDistanceValue, elevationValue } = useDistanceUnits()
  const props = defineProps<{
    events: any[]
    loading: boolean
    currentPage: number
    totalEvents: number
  }>()

  defineEmits(['update:currentPage', 'navigate', 'create', 'edit', 'delete'])

  const { getUserLocalDate } = useFormat()
  const { t } = useTranslate('events')
  const { formatLocalizedDate, formatLocalizedDateRange } = useLocalizedDate()

  // Event dates are calendar days at UTC midnight.
  const formatDate = (date: string, options: Intl.DateTimeFormatOptions) =>
    formatLocalizedDate(date, { ...options, timeZone: 'UTC' })

  const itemsPerPage = 20

  function formatDayName(date: string) {
    return formatDate(date, { weekday: 'long' })
  }

  function formatMonthDay(event: any) {
    return formatLocalizedDateRange(event.date, event.endDate, {
      month: 'short',
      day: 'numeric',
      timeZone: 'UTC'
    })
  }

  function formatYear(date: string) {
    return formatDate(date, { year: 'numeric' })
  }

  function daysUntil(dateString: string) {
    if (!dateString) return 0
    const today = getUserLocalDate()
    const target = new Date(dateString)
    // Both are UTC midnight or relative.
    const diffTime = target.getTime() - today.getTime()
    return Math.ceil(diffTime / (1000 * 60 * 60 * 24))
  }

  function isRunning(event: any) {
    return isMultiDayEventRunning(event, getUserLocalDate().toISOString().slice(0, 10))
  }

  function getPriorityBadgeClass(priority: string) {
    const baseClass = 'px-3 py-1 rounded-full text-xs font-semibold'
    switch (priority) {
      case 'A':
        return `${baseClass} bg-amber-100 text-amber-800 dark:bg-amber-900 dark:text-amber-200 ring-1 ring-amber-500/20`
      case 'B':
        return `${baseClass} bg-blue-100 text-blue-800 dark:bg-blue-900 dark:text-blue-200 ring-1 ring-blue-500/20`
      case 'C':
        return `${baseClass} bg-gray-100 text-gray-800 dark:bg-gray-700 dark:text-gray-300 ring-1 ring-gray-500/20`
      default:
        return `${baseClass} bg-gray-100 text-gray-800 dark:bg-gray-700 dark:text-gray-300`
    }
  }

  function formatLocation(event: any) {
    const parts = []
    if (event.city) parts.push(event.city)
    if (event.country) parts.push(event.country)
    if (parts.length === 0 && event.location) return event.location
    return parts.join(', ')
  }
</script>
