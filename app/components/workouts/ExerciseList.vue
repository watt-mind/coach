<template>
  <div
    class="bg-default rounded-none sm:rounded-xl shadow-none sm:shadow border-x-0 sm:border-x border-y border-default overflow-hidden"
  >
    <div
      v-for="(workoutExercise, eIndex) in exercises"
      :key="workoutExercise.id"
      :class="['transition-all', eIndex !== exercises.length - 1 ? 'border-b border-default' : '']"
    >
      <!-- Exercise Header -->
      <div class="px-5 py-4 flex justify-between items-center group cursor-default">
        <div class="flex items-center gap-4">
          <div class="relative">
            <UAvatar
              v-if="workoutExercise.exercise.imageUrl"
              :src="workoutExercise.exercise.imageUrl"
              :alt="workoutExercise.exercise.title"
              size="md"
              class="ring-2 ring-default"
            />
            <div
              v-else
              class="w-10 h-10 rounded-full bg-elevated flex items-center justify-center text-muted font-medium text-xs"
            >
              {{ workoutExercise.exercise.title.substring(0, 2).toUpperCase() }}
            </div>
          </div>

          <div>
            <h3 class="text-base font-semibold text-highlighted">
              {{ workoutExercise.exercise.title }}
            </h3>
            <div class="flex items-center gap-2 mt-0.5">
              <span
                v-if="workoutExercise.exercise.primaryMuscle"
                class="text-xs font-semibold capitalize text-primary-500"
              >
                {{ workoutExercise.exercise.primaryMuscle }}
              </span>
              <span v-if="workoutExercise.notes" class="text-xs text-muted font-medium">
                • {{ workoutExercise.notes }}
              </span>
            </div>
          </div>
        </div>
      </div>

      <!-- Sets Table -->
      <div class="overflow-x-auto">
        <table class="w-full text-sm text-left">
          <thead class="text-xs font-medium text-muted bg-muted/50">
            <tr>
              <th scope="col" class="px-6 py-3 w-16">{{ t('exercise_set') }}</th>
              <th scope="col" class="px-6 py-3">{{ t('exercise_protocol') }}</th>
              <th scope="col" class="px-6 py-3 text-right">{{ t('detail_load') }}</th>
              <th scope="col" class="px-6 py-3 text-right">{{ t('index_volume') }}</th>
              <th v-if="hasDistance(workoutExercise)" scope="col" class="px-6 py-3 text-right">
                {{ t('map_dist') }}
              </th>
              <th v-if="hasDuration(workoutExercise)" scope="col" class="px-6 py-3 text-right">
                {{ t('detail_time') }}
              </th>
              <th scope="col" class="px-6 py-3 text-right">{{ t('exercise_intensity') }}</th>
            </tr>
          </thead>
          <tbody class="divide-y divide-default">
            <tr
              v-for="(set, index) in workoutExercise.sets"
              :key="set.id"
              class="hover:bg-muted/30 transition-colors"
            >
              <td class="px-6 py-3.5 font-semibold text-highlighted tabular-nums text-xs">
                {{ Number(index) + 1 }}
              </td>
              <td class="px-6 py-3.5">
                <span
                  v-if="set.type !== 'NORMAL'"
                  class="text-xs font-semibold px-2 py-0.5 rounded capitalize"
                  :class="getSetTypeClass(set.type)"
                >
                  {{ set.type }}
                </span>
                <span v-else class="text-xs font-medium text-muted">{{
                  t('share_variant_standard')
                }}</span>
              </td>
              <td
                class="px-6 py-3.5 text-right font-semibold text-highlighted tabular-nums text-xs"
              >
                <span v-if="set.weight"
                  >{{ set.weight
                  }}<span class="text-xs ml-0.5 text-muted font-medium">{{
                    set.weightUnit || 'kg'
                  }}</span></span
                >
                <span v-else class="text-gray-300 dark:text-gray-700">—</span>
              </td>
              <td
                class="px-6 py-3.5 text-right font-semibold text-highlighted tabular-nums text-xs"
              >
                <span v-if="set.reps"
                  >{{ set.reps
                  }}<span class="text-xs ml-0.5 text-muted font-medium">{{
                    t('exercise_reps')
                  }}</span></span
                >
                <span v-else class="text-gray-300 dark:text-gray-700">—</span>
              </td>
              <td
                v-if="hasDistance(workoutExercise)"
                class="px-6 py-3.5 text-right font-semibold text-highlighted tabular-nums text-xs"
              >
                <span v-if="set.distanceMeters"
                  >{{ set.distanceMeters
                  }}<span class="text-xs ml-0.5 text-muted font-medium">m</span></span
                >
              </td>
              <td
                v-if="hasDuration(workoutExercise)"
                class="px-6 py-3.5 text-right font-semibold text-highlighted tabular-nums text-xs"
              >
                <span v-if="set.durationSec">{{ formatDuration(set.durationSec) }}</span>
              </td>
              <td class="px-6 py-3.5 text-right">
                <span
                  v-if="set.rpe"
                  class="inline-flex items-center justify-center px-2 py-0.5 rounded text-2xs font-semibold tabular-nums"
                  :class="getRpeClass(set.rpe)"
                >
                  RPE {{ set.rpe }}
                </span>
                <span v-else class="text-gray-300 dark:text-gray-700">—</span>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'

  const { t } = useTranslate('workout')
  const props = defineProps<{
    exercises: any[]
  }>()

  function hasDistance(workoutExercise: any) {
    return workoutExercise.sets?.some((s: any) => s.distanceMeters)
  }

  function hasDuration(workoutExercise: any) {
    return workoutExercise.sets?.some((s: any) => s.durationSec)
  }

  function getSetTypeClass(type: string) {
    switch (type) {
      case 'WARMUP':
        return 'bg-orange-100 text-orange-800 dark:bg-orange-950 dark:text-orange-300'
      case 'DROPSET':
        return 'bg-purple-100 text-purple-800 dark:bg-purple-950 dark:text-purple-300'
      case 'FAILURE':
        return 'bg-red-100 text-red-800 dark:bg-red-950 dark:text-red-300'
      default:
        return 'bg-elevated text-highlighted'
    }
  }

  function getRpeClass(rpe: number) {
    if (rpe >= 9) return 'bg-red-50 text-red-700 dark:bg-red-900/20 dark:text-red-400'
    if (rpe >= 7) return 'bg-orange-50 text-orange-700 dark:bg-orange-900/20 dark:text-orange-400'
    if (rpe >= 5) return 'bg-yellow-50 text-yellow-700 dark:bg-yellow-900/20 dark:text-yellow-400'
    return 'bg-green-50 text-green-700 dark:bg-green-900/20 dark:text-green-400'
  }

  function formatDuration(seconds: number) {
    const m = Math.floor(seconds / 60)
    const s = seconds % 60
    return `${m}:${s.toString().padStart(2, '0')}`
  }
</script>
