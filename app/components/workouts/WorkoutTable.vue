<template>
  <div class="bg-default rounded-lg overflow-hidden">
    <!-- Phones: one row says it all -->
    <div class="sm:hidden">
      <div v-if="loading" class="space-y-4 p-4">
        <USkeleton v-for="i in 6" :key="i" class="h-12 w-full" />
      </div>
      <div v-else-if="workouts.length === 0" class="space-y-3 p-8 text-center text-toned">
        <p>{{ t('table_empty') }}</p>
        <slot name="empty-action" />
      </div>
      <ul v-else class="divide-y divide-default">
        <li v-for="workout in workouts" :key="workout.id">
          <NuxtLink
            :to="`/workouts/${workout.id}`"
            class="flex min-h-16 items-center gap-3 px-4 py-3 active:bg-muted"
          >
            <UiSportIcon :type="workout.type" />
            <span class="min-w-0 flex-1">
              <span class="line-clamp-2 text-base font-medium leading-snug text-highlighted">
                {{ workout.title }}
              </span>
              <span class="block truncate text-sm tabular-nums text-muted">
                {{ rowSummary(workout) }}
              </span>
            </span>
            <span v-if="workout.overallScore" :class="getScoreBadgeClass(workout.overallScore)">
              {{ workout.overallScore }}/10
            </span>
          </NuxtLink>
        </li>
      </ul>
    </div>

    <div class="overflow-x-auto max-sm:hidden">
      <table class="min-w-full divide-y divide-default">
        <thead class="bg-muted border-b border-default">
          <tr>
            <th class="px-3 sm:px-4 py-3 text-left text-xs font-medium text-muted">
              {{ t('table_date') }}
            </th>
            <th class="px-3 sm:px-4 py-3 text-left text-xs font-medium text-muted">
              {{ t('table_activity') }}
            </th>
            <th class="hidden lg:table-cell px-4 py-3 text-left text-xs font-medium text-muted">
              {{ t('table_type') }}
            </th>
            <th class="px-3 sm:px-4 py-3 text-left text-xs font-medium text-muted">
              {{ t('table_duration') }}
            </th>
            <th class="hidden md:table-cell px-4 py-3 text-left text-xs font-medium text-muted">
              {{ t('table_load') }}
            </th>
            <th class="px-3 sm:px-4 py-3 text-left text-xs font-medium text-muted">
              {{ t('table_score') }}
            </th>
            <th class="hidden lg:table-cell px-4 py-3 text-left text-xs font-medium text-muted">
              {{ t('table_ai_analysis') }}
            </th>
            <th class="hidden lg:table-cell px-4 py-3 text-left text-xs font-medium text-muted">
              {{ t('table_source') }}
            </th>
            <th class="px-3 sm:px-4 py-3 text-right text-xs font-medium text-muted">
              {{ t('table_actions') }}
            </th>
          </tr>
        </thead>
        <tbody v-if="loading" class="bg-default divide-y divide-default">
          <tr v-for="i in 10" :key="i">
            <td class="px-3 sm:px-4 py-4 whitespace-nowrap"><USkeleton class="h-4 w-24" /></td>
            <td class="px-3 sm:px-4 py-4"><USkeleton class="h-4 w-full max-w-[200px]" /></td>
            <td class="hidden lg:table-cell px-4 py-4 whitespace-nowrap">
              <USkeleton class="h-4 w-16" />
            </td>
            <td class="px-3 sm:px-4 py-4 whitespace-nowrap"><USkeleton class="h-4 w-16" /></td>
            <td class="hidden md:table-cell px-4 py-4 whitespace-nowrap">
              <USkeleton class="h-4 w-12" />
            </td>
            <td class="px-3 sm:px-4 py-4 whitespace-nowrap">
              <USkeleton class="h-5 w-16 rounded" />
            </td>
            <td class="hidden lg:table-cell px-4 py-4 whitespace-nowrap">
              <USkeleton class="h-5 w-20 rounded" />
            </td>
            <td class="hidden lg:table-cell px-4 py-4 whitespace-nowrap">
              <USkeleton class="h-5 w-20 rounded" />
            </td>
          </tr>
        </tbody>
        <tbody v-else-if="workouts.length === 0" class="bg-default">
          <tr>
            <td colspan="9" class="space-y-3 p-8 text-center text-toned">
              <p>{{ t('table_empty') }}</p>
              <slot name="empty-action" />
            </td>
          </tr>
        </tbody>
        <tbody v-else class="bg-default divide-y divide-default">
          <tr
            v-for="workout in workouts"
            :key="workout.id"
            data-mouse-shortcut
            class="cursor-pointer hover:bg-muted transition-colors"
            @click="
              () => {
                void $emit('navigate', workout.id)
              }
            "
          >
            <td class="px-3 sm:px-4 py-4 whitespace-nowrap text-sm text-highlighted">
              <div class="flex flex-col">
                <span class="sm:hidden">{{
                  formatLocalizedDate(workout.date, {
                    month: 'short',
                    day: 'numeric',
                    timeZone: timezone
                  })
                }}</span>
                <span class="hidden sm:inline">{{ formatDate(workout.date) }}</span>
                <span class="text-xs text-muted">
                  {{ formatTime(workout.date) }}
                </span>
              </div>
            </td>
            <td class="w-full max-w-0 min-w-40 px-3 sm:px-4 py-4 text-sm text-highlighted truncate">
              <button type="button" class="max-w-full truncate text-left hover:underline">
                {{ workout.title }}
              </button>
            </td>
            <td class="hidden lg:table-cell px-4 py-4 whitespace-nowrap text-sm text-toned">
              {{ activityTypeLabel(workout.type) }}
            </td>
            <td class="px-3 sm:px-4 py-4 whitespace-nowrap text-sm text-toned">
              {{ formatDuration(workout.durationSec) }}
            </td>
            <td class="hidden md:table-cell px-4 py-4 whitespace-nowrap text-sm text-toned">
              {{ loadCell(workout) }}
            </td>
            <td class="px-3 sm:px-4 py-4 whitespace-nowrap text-sm">
              <span v-if="workout.overallScore" :class="getScoreBadgeClass(workout.overallScore)">
                {{ workout.overallScore }}<span class="hidden sm:inline">/10</span>
              </span>
              <span v-else class="text-muted">-</span>
            </td>
            <td class="hidden lg:table-cell px-4 py-4 whitespace-nowrap text-sm">
              <span :class="getAnalysisStatusBadgeClass(workout.aiAnalysisStatus)">
                {{ getAnalysisStatusLabel(workout.aiAnalysisStatus) }}
              </span>
            </td>
            <td class="hidden lg:table-cell px-4 py-4 whitespace-nowrap text-sm">
              <span :class="getSourceBadgeClass()">
                {{ getWorkoutCredit(workout, t) }}
              </span>
            </td>
            <td class="px-3 sm:px-4 py-4 whitespace-nowrap text-right text-sm">
              <UButton
                :aria-label="$t({ key: 'a11y_compare', ns: 'common' })"
                icon="i-ph-git-diff-bold"
                color="neutral"
                :variant="isWorkoutInComparison(workout.id) ? 'soft' : 'ghost'"
                size="xs"
                class="mr-1"
                @click.stop="toggleWorkoutComparison(workout)"
              />
              <UButton
                v-if="workout.source !== 'coach_watts'"
                :aria-label="$t({ key: 'a11y_save_library', ns: 'common' })"
                icon="i-ph-bookmark-simple-bold"
                color="neutral"
                variant="ghost"
                size="xs"
                :loading="savingId === workout.id"
                @click.stop="saveToLibrary(workout)"
              />
            </td>
          </tr>
        </tbody>
      </table>
    </div>

    <!-- Pagination -->
    <div v-if="totalWorkouts > itemsPerPage" class="px-4 py-4 border-t border-default bg-muted">
      <div class="flex flex-col-reverse sm:flex-row items-center justify-between gap-4">
        <div class="text-xs font-medium text-muted text-center sm:text-left">
          {{
            t('table_showing', {
              from: (currentPage - 1) * itemsPerPage + 1,
              to: Math.min(currentPage * itemsPerPage, totalWorkouts),
              total: totalWorkouts
            })
          }}
        </div>
        <UPagination
          :page="currentPage"
          :total="totalWorkouts"
          :items-per-page="itemsPerPage"
          @update:page="(p) => $emit('update:currentPage', p)"
        />
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
  import { createWorkoutLibrarySaver } from '~/utils/workout-library-copy'
  import { formatStressScore, getStressScore, getStressScoreUnit } from '~~/shared/training-load'
  import { useEnumLabel } from '~/composables/useEnumLabel'
  import { useTranslate } from '@tolgee/vue'
  import { getWorkoutCredit } from '~/utils/workout-source'

  const { activityTypeLabel } = useEnumLabel()

  const { serverError } = useServerMessage()

  const { t } = useTranslate('workout')

  const props = defineProps<{
    workouts: any[]
    loading: boolean
    currentPage: number
    totalWorkouts: number
  }>()

  defineEmits(['update:currentPage', 'navigate'])

  const { formatDate, formatTime, formatDuration, timezone } = useFormat()
  const { formatLocalizedDate } = useLocalizedDate()
  const toast = useToast()
  const comparisonStore = useWorkoutComparisonStore()
  const savingId = ref<string | null>(null)

  // Constant for items per page (used in pagination display)
  const itemsPerPage = 20

  const saveLibraryCopy = createWorkoutLibrarySaver()

  async function saveToLibrary(workout: any) {
    savingId.value = workout.id
    try {
      await saveLibraryCopy({
        workoutId: workout.id,
        title: workout.title
      })
      toast.add({
        title: t.value('table_saved'),
        description: t.value('table_saved_desc'),
        color: 'success'
      })
    } catch (error: any) {
      toast.add({
        title: t.value('table_save_failed'),
        description: serverError(error) || t.value('table_save_failed_desc'),
        color: 'error'
      })
    } finally {
      savingId.value = null
    }
  }

  function isWorkoutInComparison(workoutId: string) {
    return comparisonStore.isSelected(workoutId)
  }

  function toggleWorkoutComparison(workout: any) {
    comparisonStore.toggleWorkout({
      id: workout.id,
      title: workout.title || t.value('table_fallback_title'),
      type: workout.type || null,
      date: workout.date || null,
      athleteName: workout.user?.name || workout.user?.email || t.value('table_fallback_athlete')
    })
  }

  function loadCell(workout: any): string {
    if (!formatStressScore(workout)) return '-'
    const value = String(Math.round(getStressScore(workout)))
    return getStressScoreUnit(workout) === 'TRIMP' ? `${value} TRIMP` : value
  }

  function rowSummary(workout: any): string {
    return [
      formatLocalizedDate(workout.date, {
        weekday: 'short',
        month: 'short',
        day: 'numeric',
        timeZone: timezone.value
      }),
      workout.durationSec && formatDuration(workout.durationSec),
      formatStressScore(workout)
    ]
      .filter(Boolean)
      .join(' · ')
  }

  function getScoreBadgeClass(score: number) {
    const baseClass = 'px-2 py-1 rounded text-xs font-semibold'
    if (score >= 8) return `${baseClass} bg-success/10 text-success`
    if (score >= 6) return `${baseClass} bg-info/10 text-info`
    if (score >= 4) return `${baseClass} bg-warning/10 text-warning`
    return `${baseClass} bg-error/10 text-error`
  }

  function getAnalysisStatusBadgeClass(status: string | null | undefined) {
    const baseClass = 'px-2 py-1 rounded text-xs font-medium'
    if (status === 'COMPLETED') return `${baseClass} bg-success/10 text-success`
    if (status === 'PROCESSING') return `${baseClass} bg-info/10 text-info`
    if (status === 'PENDING') return `${baseClass} bg-warning/10 text-warning`
    if (status === 'FAILED') return `${baseClass} bg-error/10 text-error`
    if (status === 'SKIPPED_EMPTY') return `${baseClass} bg-muted text-muted`
    if (status === 'OUTDATED' || status === 'QUOTA_EXCEEDED') {
      return `${baseClass} bg-warning/10 text-warning`
    }
    return `${baseClass} bg-muted text-muted`
  }

  function getAnalysisStatusLabel(status: string | null | undefined) {
    if (status === 'COMPLETED') return t.value('table_status_completed')
    if (status === 'PROCESSING') return t.value('table_status_processing')
    if (status === 'PENDING') return t.value('table_status_pending')
    if (status === 'FAILED') return t.value('table_status_failed')
    if (status === 'SKIPPED_EMPTY') return t.value('table_status_empty')
    if (status === 'OUTDATED') return t.value('table_status_outdated')
    if (status === 'QUOTA_EXCEEDED') return t.value('table_status_quota')
    return t.value('table_status_not_started')
  }

  function getSourceBadgeClass() {
    return 'px-2 py-1 rounded text-xs font-medium whitespace-nowrap bg-muted text-muted'
  }
</script>
