<template>
  <div class="bg-white dark:bg-gray-800 rounded-lg shadow overflow-hidden">
    <div class="overflow-x-auto">
      <table class="min-w-full divide-y divide-gray-200 dark:divide-gray-700">
        <thead class="bg-gray-50 dark:bg-gray-900 border-b border-gray-200 dark:border-gray-800">
          <tr>
            <th
              class="px-3 sm:px-6 py-3 text-left text-[10px] font-black text-gray-400 uppercase tracking-widest"
            >
              {{ t('table_date') }}
            </th>
            <th
              class="px-3 sm:px-6 py-3 text-left text-[10px] font-black text-gray-400 uppercase tracking-widest"
            >
              {{ t('table_activity') }}
            </th>
            <th
              class="hidden sm:table-cell px-6 py-3 text-left text-[10px] font-black text-gray-400 uppercase tracking-widest"
            >
              {{ t('table_type') }}
            </th>
            <th
              class="px-3 sm:px-6 py-3 text-left text-[10px] font-black text-gray-400 uppercase tracking-widest"
            >
              {{ t('table_duration') }}
            </th>
            <th
              class="hidden md:table-cell px-6 py-3 text-left text-[10px] font-black text-gray-400 uppercase tracking-widest"
            >
              {{ t('table_load') }}
            </th>
            <th
              class="px-3 sm:px-6 py-3 text-left text-[10px] font-black text-gray-400 uppercase tracking-widest"
            >
              {{ t('table_score') }}
            </th>
            <th
              class="hidden lg:table-cell px-6 py-3 text-left text-[10px] font-black text-gray-400 uppercase tracking-widest"
            >
              {{ t('table_ai_analysis') }}
            </th>
            <th
              class="hidden lg:table-cell px-6 py-3 text-left text-[10px] font-black text-gray-400 uppercase tracking-widest"
            >
              {{ t('table_source') }}
            </th>
            <th
              class="px-3 sm:px-6 py-3 text-right text-[10px] font-black text-gray-400 uppercase tracking-widest"
            >
              {{ t('table_actions') }}
            </th>
          </tr>
        </thead>
        <tbody
          v-if="loading"
          class="bg-white dark:bg-gray-800 divide-y divide-gray-200 dark:divide-gray-700"
        >
          <tr v-for="i in 10" :key="i">
            <td class="px-3 sm:px-6 py-4 whitespace-nowrap"><USkeleton class="h-4 w-24" /></td>
            <td class="px-3 sm:px-6 py-4"><USkeleton class="h-4 w-full max-w-[200px]" /></td>
            <td class="hidden sm:table-cell px-6 py-4 whitespace-nowrap">
              <USkeleton class="h-4 w-16" />
            </td>
            <td class="px-3 sm:px-6 py-4 whitespace-nowrap"><USkeleton class="h-4 w-16" /></td>
            <td class="hidden md:table-cell px-6 py-4 whitespace-nowrap">
              <USkeleton class="h-4 w-12" />
            </td>
            <td class="px-3 sm:px-6 py-4 whitespace-nowrap">
              <USkeleton class="h-5 w-16 rounded" />
            </td>
            <td class="hidden lg:table-cell px-6 py-4 whitespace-nowrap">
              <USkeleton class="h-5 w-20 rounded" />
            </td>
            <td class="hidden lg:table-cell px-6 py-4 whitespace-nowrap">
              <USkeleton class="h-5 w-20 rounded" />
            </td>
          </tr>
        </tbody>
        <tbody v-else-if="workouts.length === 0" class="bg-white dark:bg-gray-800">
          <tr>
            <td colspan="8" class="p-8 text-center text-gray-600 dark:text-gray-400">
              {{ t('table_empty') }}
            </td>
          </tr>
        </tbody>
        <tbody
          v-else
          class="bg-white dark:bg-gray-800 divide-y divide-gray-200 dark:divide-gray-700"
        >
          <tr
            v-for="workout in workouts"
            :key="workout.id"
            class="cursor-pointer hover:bg-gray-50 dark:hover:bg-gray-700 transition-colors"
            @click="
              () => {
                void $emit('navigate', workout.id)
              }
            "
          >
            <td class="px-3 sm:px-6 py-4 whitespace-nowrap text-sm text-gray-900 dark:text-white">
              <div class="flex flex-col">
                <span class="sm:hidden">{{
                  formatLocalizedDate(workout.date, {
                    month: 'short',
                    day: 'numeric',
                    timeZone: timezone
                  })
                }}</span>
                <span class="hidden sm:inline">{{ formatDate(workout.date) }}</span>
                <span class="text-xs text-gray-500 dark:text-gray-400">
                  {{ formatTime(workout.date) }}
                </span>
              </div>
            </td>
            <td
              class="px-3 sm:px-6 py-4 text-sm text-gray-900 dark:text-white max-w-[150px] sm:max-w-none truncate"
            >
              {{ workout.title }}
            </td>
            <td
              class="hidden sm:table-cell px-6 py-4 whitespace-nowrap text-sm text-gray-600 dark:text-gray-400"
            >
              {{ workout.type }}
            </td>
            <td
              class="px-3 sm:px-6 py-4 whitespace-nowrap text-sm text-gray-600 dark:text-gray-400"
            >
              {{ formatDuration(workout.durationSec) }}
            </td>
            <td
              class="hidden md:table-cell px-6 py-4 whitespace-nowrap text-sm text-gray-600 dark:text-gray-400"
            >
              {{ workout.trainingLoad ? Math.round(workout.trainingLoad) : '-' }}
            </td>
            <td class="px-3 sm:px-6 py-4 whitespace-nowrap text-sm">
              <span v-if="workout.overallScore" :class="getScoreBadgeClass(workout.overallScore)">
                {{ workout.overallScore }}<span class="hidden sm:inline">/10</span>
              </span>
              <span v-else class="text-gray-400">-</span>
            </td>
            <td class="hidden lg:table-cell px-6 py-4 whitespace-nowrap text-sm">
              <span :class="getAnalysisStatusBadgeClass(workout.aiAnalysisStatus)">
                {{ getAnalysisStatusLabel(workout.aiAnalysisStatus) }}
              </span>
            </td>
            <td class="hidden lg:table-cell px-6 py-4 whitespace-nowrap text-sm">
              <span :class="getSourceBadgeClass(workout.source)">
                {{ getWorkoutSourceLabel(workout) }}
              </span>
            </td>
            <td class="px-3 sm:px-6 py-4 whitespace-nowrap text-right text-sm">
              <UButton
                :aria-label="$t({ key: 'a11y_compare', ns: 'common' })"
                icon="i-lucide-git-compare-arrows"
                color="neutral"
                :variant="isWorkoutInComparison(workout.id) ? 'soft' : 'ghost'"
                size="xs"
                class="mr-1"
                @click.stop="toggleWorkoutComparison(workout)"
              />
              <UButton
                v-if="workout.source !== 'coach_watts'"
                :aria-label="$t({ key: 'a11y_save_library', ns: 'common' })"
                icon="i-heroicons-bookmark"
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
    <div
      v-if="totalWorkouts > itemsPerPage"
      class="px-6 py-4 border-t border-gray-100 dark:border-gray-800 bg-gray-50/30 dark:bg-gray-950/30"
    >
      <div class="flex flex-col-reverse sm:flex-row items-center justify-between gap-4">
        <div
          class="text-[10px] font-black uppercase tracking-widest text-gray-400 text-center sm:text-left"
        >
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
  import { useTranslate } from '@tolgee/vue'
  import { getWorkoutSourceLabel } from '~/utils/workout-source'

  const { t } = useTranslate('workout')

  const props = defineProps<{
    workouts: any[]
    loading: boolean
    currentPage: number
    totalWorkouts: number
  }>()

  defineEmits(['update:currentPage', 'navigate'])

  const { formatDate, formatTime, timezone } = useFormat()
  const { formatLocalizedDate } = useLocalizedDate()
  const toast = useToast()
  const comparisonStore = useWorkoutComparisonStore()
  const savingId = ref<string | null>(null)

  // Constant for items per page (used in pagination display)
  const itemsPerPage = 20

  async function saveToLibrary(workout: any) {
    savingId.value = workout.id
    try {
      await $fetch<any, string & {}>('/api/library/workouts/save', {
        method: 'POST',
        body: {
          workoutId: workout.id,
          title: workout.title
        }
      })
      toast.add({
        title: t.value('table_saved'),
        description: t.value('table_saved_desc'),
        color: 'success'
      })
    } catch (error: any) {
      toast.add({
        title: t.value('table_save_failed'),
        description: error.data?.message || t.value('table_save_failed_desc'),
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

  function formatDuration(seconds: number) {
    const hours = Math.floor(seconds / 3600)
    const minutes = Math.floor((seconds % 3600) / 60)
    if (hours > 0) {
      return `${hours}h ${minutes}m`
    }
    return `${minutes}m`
  }

  function getScoreBadgeClass(score: number) {
    const baseClass = 'px-2 py-1 rounded text-xs font-semibold'
    if (score >= 8)
      return `${baseClass} bg-green-100 text-green-800 dark:bg-green-900 dark:text-green-200`
    if (score >= 6)
      return `${baseClass} bg-blue-100 text-blue-800 dark:bg-blue-900 dark:text-blue-200`
    if (score >= 4)
      return `${baseClass} bg-yellow-100 text-yellow-800 dark:bg-yellow-900 dark:text-yellow-200`
    return `${baseClass} bg-red-100 text-red-800 dark:bg-red-900 dark:text-red-200`
  }

  function getAnalysisStatusBadgeClass(status: string | null | undefined) {
    const baseClass = 'px-2 py-1 rounded text-xs font-medium'
    if (status === 'COMPLETED')
      return `${baseClass} bg-green-100 text-green-800 dark:bg-green-900 dark:text-green-200`
    if (status === 'PROCESSING')
      return `${baseClass} bg-blue-100 text-blue-800 dark:bg-blue-900 dark:text-blue-200`
    if (status === 'PENDING')
      return `${baseClass} bg-yellow-100 text-yellow-800 dark:bg-yellow-900 dark:text-yellow-200`
    if (status === 'FAILED')
      return `${baseClass} bg-red-100 text-red-800 dark:bg-red-900 dark:text-red-200`
    if (status === 'SKIPPED_EMPTY')
      return `${baseClass} bg-gray-100 text-gray-600 dark:bg-gray-800 dark:text-gray-400`
    return `${baseClass} bg-gray-100 text-gray-800 dark:bg-gray-700 dark:text-gray-300`
  }

  function getAnalysisStatusLabel(status: string | null | undefined) {
    if (status === 'COMPLETED') return t.value('table_status_completed')
    if (status === 'PROCESSING') return t.value('table_status_processing')
    if (status === 'PENDING') return t.value('table_status_pending')
    if (status === 'FAILED') return t.value('table_status_failed')
    if (status === 'SKIPPED_EMPTY') return t.value('table_status_empty')
    return t.value('table_status_not_started')
  }

  function getSourceBadgeClass(source: string) {
    const baseClass = 'px-2 py-1 rounded text-xs font-medium'
    if (source === 'intervals')
      return `${baseClass} bg-blue-100 text-blue-800 dark:bg-blue-900 dark:text-blue-200`
    if (source === 'whoop')
      return `${baseClass} bg-purple-100 text-purple-800 dark:bg-purple-900 dark:text-purple-200`
    if (source === 'strava')
      return `${baseClass} bg-orange-100 text-orange-800 dark:bg-orange-900 dark:text-orange-200`
    if (source === 'garmin')
      return `${baseClass} bg-cyan-100 text-cyan-800 dark:bg-cyan-900 dark:text-cyan-200`
    if (source === 'wahoo')
      return `${baseClass} bg-zinc-100 text-zinc-800 dark:bg-zinc-900 dark:text-zinc-200`
    return `${baseClass} bg-gray-100 text-gray-800 dark:bg-gray-700 dark:text-gray-300`
  }
</script>
