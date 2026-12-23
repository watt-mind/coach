<template>
  <UModal v-model:open="isOpen" :dismissible="!loading" :close="loading ? false : undefined">
    <template #title>
      <h3
        class="text-base font-black text-gray-900 dark:text-white uppercase tracking-tight truncate"
      >
        Planned Workout
      </h3>
    </template>

    <template #description>
      <p class="text-[11px] text-gray-500 dark:text-gray-400 font-medium line-clamp-1">
        View and manage details for your scheduled training sessions.
      </p>
    </template>

    <!-- Hidden trigger - modal is controlled programmatically -->
    <span class="hidden" />

    <template #body>
      <div v-if="plannedWorkout" class="space-y-4">
        <!-- Workout Details -->
        <div class="space-y-4">
          <h4 class="text-[10px] font-black uppercase tracking-[0.2em] text-gray-400">
            Workout Details
          </h4>
          <div
            class="bg-white dark:bg-gray-900 rounded-xl border border-gray-100 dark:border-gray-800 overflow-hidden"
          >
            <div class="divide-y divide-gray-50 dark:divide-gray-800">
              <div class="px-5 py-3.5 flex justify-between items-center group">
                <span class="text-[10px] font-black uppercase tracking-widest text-gray-500"
                  >Title</span
                >
                <div class="flex items-center gap-2">
                  <span
                    class="text-sm font-black text-gray-900 dark:text-white uppercase tracking-tight"
                    >{{ plannedWorkout.title }}</span
                  >
                  <UButton
                    v-if="showViewDetails"
                    :aria-label="$t({ key: 'a11y_open', ns: 'common' })"
                    icon="i-heroicons-arrow-top-right-on-square"
                    size="xs"
                    color="neutral"
                    variant="ghost"
                    class="opacity-0 group-hover:opacity-100 transition-opacity p-1"
                    @click="
                      () => {
                        void viewFullPlannedWorkout()
                      }
                    "
                  />
                </div>
              </div>

              <div class="px-5 py-3.5 flex justify-between items-center group">
                <span class="text-[10px] font-black uppercase tracking-widest text-gray-500"
                  >Type</span
                >
                <div class="flex items-center gap-2">
                  <UIcon
                    :name="getActivityIcon(plannedWorkout.type)"
                    class="w-4 h-4 text-primary-500"
                  />
                  <span
                    class="text-sm font-black text-gray-900 dark:text-white uppercase tracking-tight"
                    >{{ plannedWorkout.type || 'Activity' }}</span
                  >
                </div>
              </div>

              <div
                class="px-5 py-3.5 flex justify-between items-center cursor-pointer hover:bg-gray-50 dark:hover:bg-gray-800/50 transition-all group"
                @click="
                  () => {
                    void openTimeModal()
                  }
                "
              >
                <span class="text-[10px] font-black uppercase tracking-widest text-gray-500"
                  >Scheduled Date</span
                >
                <div class="flex items-center gap-2">
                  <UIcon
                    name="i-heroicons-pencil"
                    class="w-3.5 h-3.5 text-primary-500 opacity-0 group-hover:opacity-100 transition-opacity"
                  />
                  <span
                    class="text-sm font-black text-gray-900 dark:text-white uppercase tracking-tight"
                    >{{ formatDateUTC(plannedWorkout.date, 'EEEE, MMMM d, yyyy') }}</span
                  >
                </div>
              </div>

              <div
                class="px-5 py-3.5 flex justify-between items-center cursor-pointer hover:bg-gray-50 dark:hover:bg-gray-800/50 transition-all group"
                @click="
                  () => {
                    void openTimeModal()
                  }
                "
              >
                <span class="text-[10px] font-black uppercase tracking-widest text-gray-500"
                  >Start Time</span
                >
                <div class="flex items-center gap-2">
                  <UIcon
                    name="i-heroicons-pencil"
                    class="w-3.5 h-3.5 text-primary-500 opacity-0 group-hover:opacity-100 transition-opacity"
                  />
                  <span class="text-sm font-black text-gray-900 dark:text-white tabular-nums">{{
                    plannedWorkout.startTime || 'SET TIME'
                  }}</span>
                </div>
              </div>

              <div
                v-if="plannedWorkout.durationSec"
                class="px-5 py-3.5 flex justify-between items-center group"
              >
                <span class="text-[10px] font-black uppercase tracking-widest text-gray-500"
                  >Duration</span
                >
                <span
                  class="text-sm font-black text-gray-900 dark:text-white tabular-nums tracking-tight"
                  >{{ formatDuration(plannedWorkout.durationSec) }}</span
                >
              </div>

              <div
                v-if="plannedWorkout.distanceMeters"
                class="px-5 py-3.5 flex justify-between items-center group"
              >
                <span class="text-[10px] font-black uppercase tracking-widest text-gray-500"
                  >Distance</span
                >
                <span
                  class="text-sm font-black text-gray-900 dark:text-white tabular-nums tracking-tight"
                  >{{ distanceValue(plannedWorkout.distanceMeters, 2)
                  }}<span class="text-[10px] ml-0.5 text-gray-400 font-bold uppercase">{{
                    distanceUnit
                  }}</span></span
                >
              </div>

              <div
                v-if="plannedWorkout.tss"
                class="px-5 py-3.5 flex justify-between items-center group"
              >
                <span class="text-[10px] font-black uppercase tracking-widest text-gray-500"
                  >Intensity (TSS)</span
                >
                <span class="text-sm font-black text-green-600 dark:text-green-400 tabular-nums">{{
                  Math.round(plannedWorkout.tss)
                }}</span>
              </div>

              <div class="px-5 py-3 flex justify-between items-center group">
                <span class="text-[10px] font-black uppercase tracking-widest text-gray-500"
                  >Fueling Strategy</span
                >
                <USelectMenu
                  v-model="fuelingStrategy"
                  :items="fuelingStrategies"
                  value-key="value"
                  size="xs"
                  variant="none"
                  class="min-w-[120px] text-right"
                  :ui="{
                    base: 'text-primary-600 dark:text-primary-400 font-black uppercase tracking-widest text-[10px] hover:bg-gray-100 dark:hover:bg-gray-700 rounded-md px-2 py-1.5 transition-colors'
                  }"
                  :loading="updatingStrategy"
                />
              </div>
            </div>
          </div>
        </div>

        <!-- Description -->

        <div v-if="plannedWorkout.description" class="space-y-4">
          <h4 class="text-[10px] font-black uppercase tracking-[0.2em] text-gray-400">
            Workout Description
          </h4>
          <div
            class="bg-gray-50 dark:bg-gray-950 rounded-xl p-5 border border-gray-100 dark:border-gray-800"
          >
            <p
              class="text-sm text-gray-700 dark:text-gray-300 whitespace-pre-wrap leading-relaxed font-medium"
            >
              {{ plannedWorkout.description }}
            </p>
          </div>
        </div>

        <!-- Coach Instructions -->
        <div
          v-if="plannedWorkout.structuredWorkout?.coachInstructions"
          class="bg-blue-50 dark:bg-blue-900/10 rounded-xl p-5 border border-blue-100 dark:border-blue-900/30"
        >
          <div class="flex items-start gap-4">
            <div class="p-3 bg-white/50 dark:bg-black/20 rounded-xl">
              <UIcon
                name="i-heroicons-chat-bubble-bottom-center-text"
                class="w-6 h-6 text-blue-600 dark:text-blue-400"
              />
            </div>
            <div>
              <h4
                class="text-[10px] font-black uppercase tracking-widest text-blue-900 dark:text-blue-300 mb-1"
              >
                Coach's Notes
              </h4>
              <p
                class="text-sm text-blue-800 dark:text-blue-200 font-medium leading-relaxed italic"
              >
                "{{ plannedWorkout.structuredWorkout.coachInstructions }}"
              </p>
            </div>
          </div>
        </div>

        <!-- Workout Visualization -->
        <div
          v-if="plannedWorkout.structuredWorkout"
          class="mt-4 pt-4 border-t border-gray-100 dark:border-gray-800"
        >
          <div class="flex justify-between items-center mb-6">
            <h4 class="text-[10px] font-black uppercase tracking-[0.2em] text-gray-400">
              Workout Structure
            </h4>
            <UButton
              v-if="showStructureActions"
              size="xs"
              color="neutral"
              variant="ghost"
              icon="i-heroicons-arrow-path"
              class="font-black uppercase tracking-widest text-[9px]"
              :loading="generating"
              @click="
                () => {
                  void generateStructure()
                }
              "
            >
              Regenerate
            </UButton>
          </div>
          <div v-if="isStrengthWorkout && strengthBlocks.length" class="space-y-4">
            <div class="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <div
                class="rounded-xl border border-gray-100 bg-gray-50 p-3 dark:border-gray-800 dark:bg-gray-950"
              >
                <div class="text-[10px] font-black uppercase tracking-widest text-gray-400">
                  Blocks
                </div>
                <div class="mt-1 text-lg font-black text-gray-900 dark:text-white">
                  {{ strengthSummary.blockCount }}
                </div>
              </div>
              <div
                class="rounded-xl border border-gray-100 bg-gray-50 p-3 dark:border-gray-800 dark:bg-gray-950"
              >
                <div class="text-[10px] font-black uppercase tracking-widest text-gray-400">
                  Exercises
                </div>
                <div class="mt-1 text-lg font-black text-gray-900 dark:text-white">
                  {{ strengthSummary.exerciseCount }}
                </div>
              </div>
              <div
                class="rounded-xl border border-gray-100 bg-gray-50 p-3 dark:border-gray-800 dark:bg-gray-950"
              >
                <div class="text-[10px] font-black uppercase tracking-widest text-gray-400">
                  Sets
                </div>
                <div class="mt-1 text-lg font-black text-gray-900 dark:text-white">
                  {{ strengthSummary.totalSets }}
                </div>
              </div>
              <div
                class="rounded-xl border border-gray-100 bg-gray-50 p-3 dark:border-gray-800 dark:bg-gray-950"
              >
                <div class="text-[10px] font-black uppercase tracking-widest text-gray-400">
                  Duration
                </div>
                <div class="mt-1 text-lg font-black text-gray-900 dark:text-white">
                  {{ formatDuration(plannedWorkout.durationSec || strengthSummary.durationSec) }}
                </div>
              </div>
            </div>

            <div class="space-y-3">
              <div
                v-for="(block, blockIndex) in strengthBlocks"
                :key="block.id"
                class="overflow-hidden rounded-xl border border-gray-100 bg-white dark:border-gray-800 dark:bg-gray-900"
              >
                <div
                  class="border-b border-gray-100 bg-gray-50 px-4 py-3 dark:border-gray-800 dark:bg-gray-950"
                >
                  <div class="flex items-center justify-between gap-3">
                    <div>
                      <div
                        class="text-[10px] font-black uppercase tracking-widest text-primary-500"
                      >
                        {{ strengthBlockTypeLabel(block.type) }}
                      </div>
                      <div class="text-sm font-black text-gray-900 dark:text-white">
                        {{ block.title || `Block ${blockIndex + 1}` }}
                      </div>
                      <div v-if="block.notes" class="mt-1 text-xs text-gray-500 dark:text-gray-400">
                        {{ block.notes }}
                      </div>
                    </div>
                    <div
                      v-if="block.durationSec"
                      class="text-xs font-bold uppercase tracking-wide text-gray-500 dark:text-gray-400"
                    >
                      {{ formatDuration(block.durationSec) }}
                    </div>
                  </div>
                </div>

                <div class="divide-y divide-gray-100 dark:divide-gray-800">
                  <div v-for="(step, stepIndex) in block.steps" :key="step.id" class="px-4 py-3">
                    <div class="min-w-0">
                      <div class="text-sm font-bold text-gray-900 dark:text-white">
                        {{ blockIndex + 1 }}{{ alphabet(stepIndex) }}. {{ step.name }}
                      </div>
                      <div class="mt-1 text-xs font-medium text-gray-500 dark:text-gray-400">
                        {{ step.setRows.length }} sets
                        <span v-if="step.defaultRest"> • Rest {{ step.defaultRest }}</span>
                      </div>
                      <div
                        v-if="step.notes"
                        class="mt-1 text-xs italic text-gray-500 dark:text-gray-400"
                      >
                        {{ step.notes }}
                      </div>
                    </div>

                    <div class="mt-3 flex flex-wrap gap-2">
                      <div
                        v-for="setRow in step.setRows"
                        :key="setRow.id"
                        class="rounded-lg border border-gray-100 bg-gray-50 px-2.5 py-1.5 text-xs dark:border-gray-800 dark:bg-gray-950"
                      >
                        {{ formatStrengthSet(step, setRow) }}
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
          <WorkoutRunChart
            v-else-if="isRunWorkout"
            :workout="plannedWorkout"
            :preference="preference"
            :sport-settings="effectiveSportSettings"
          />
          <WorkoutChart
            v-else
            :workout="plannedWorkout"
            :user-ftp="effectiveSportSettings?.ftp || userFtp"
            :sport-settings="effectiveSportSettings"
          />
        </div>

        <!-- Coaching Messages Timeline -->
        <div
          v-if="plannedWorkout.structuredWorkout?.messages?.length"
          class="mt-4 pt-4 border-t border-gray-100 dark:border-gray-800"
        >
          <WorkoutMessagesTimeline :workout="plannedWorkout.structuredWorkout" />
        </div>

        <!-- Status Badge -->
        <div v-if="plannedWorkout.completed" class="flex items-center gap-2 pt-4">
          <UBadge
            color="success"
            variant="soft"
            size="md"
            class="font-black uppercase tracking-widest text-[10px] px-3"
          >
            <UIcon name="i-heroicons-check-circle" class="w-4 h-4 mr-1.5" />
            Workout Completed
          </UBadge>
        </div>

        <!-- Mark Complete Section -->
        <div
          v-if="showCompletionActions && !plannedWorkout.completed && !showWorkoutSelector"
          class="flex flex-col gap-3 pt-4"
        >
          <UButton
            color="success"
            block
            class="font-black uppercase tracking-widest text-[11px] py-2.5"
            :loading="loading"
            @click="
              () => {
                void confirmMarkCompleteWithoutActivity()
              }
            "
          >
            <UIcon name="i-heroicons-check" class="w-4 h-4 mr-2" />
            Mark as Done (No Activity)
          </UButton>

          <UButton
            color="primary"
            variant="soft"
            block
            class="font-black uppercase tracking-widest text-[11px] py-2.5"
            :loading="loading"
            @click="
              () => {
                showWorkoutSelector = true
              }
            "
          >
            <UIcon name="i-heroicons-link" class="w-4 h-4 mr-2" />
            Link to Activity
          </UButton>
        </div>

        <!-- Workout Selector -->
        <div
          v-if="showCompletionActions && showWorkoutSelector && !plannedWorkout.completed"
          class="space-y-3"
        >
          <div>
            <h4 class="font-semibold text-sm text-gray-500 dark:text-gray-400 mb-2">
              Select Completed Workout
            </h4>
            <p class="text-xs text-gray-500 dark:text-gray-400 mb-3">
              Choose which workout on
              {{ formatDateUTC(plannedWorkout.date, 'EEEE, MMMM d, yyyy') }} completed this plan
            </p>
          </div>

          <!-- Loading State -->
          <div v-if="loadingWorkouts" class="flex items-center justify-center py-4">
            <UIcon name="i-heroicons-arrow-path" class="w-5 h-5 animate-spin" />
            <span class="ml-2 text-sm text-gray-500">Loading workouts...</span>
          </div>

          <!-- No Workouts -->
          <div v-else-if="availableWorkouts.length === 0" class="text-center py-4">
            <p class="text-sm text-gray-500 dark:text-gray-400 mb-3">
              No workouts found for this date.
            </p>
            <div class="flex gap-2 justify-center">
              <UButton
                color="primary"
                size="sm"
                @click="
                  () => {
                    showManualEntry = true
                  }
                "
              >
                Create Manual Entry
              </UButton>
              <UButton
                color="neutral"
                variant="ghost"
                size="sm"
                @click="
                  () => {
                    showWorkoutSelector = false
                  }
                "
              >
                Cancel
              </UButton>
            </div>
          </div>

          <!-- Workout List -->
          <div v-else class="space-y-2 max-h-64 overflow-y-auto">
            <button
              v-for="workout in availableWorkouts"
              :key="workout.id"
              :disabled="loading"
              class="w-full text-left p-3 rounded-lg border-2 transition-colors"
              :class="[
                selectedWorkoutId === workout.id
                  ? 'border-green-500 bg-green-50 dark:bg-green-900/20'
                  : 'border-gray-200 dark:border-gray-700 hover:border-gray-300 dark:hover:border-gray-600',
                loading ? 'opacity-50 cursor-not-allowed' : 'cursor-pointer'
              ]"
              @click="
                () => {
                  void selectWorkout(workout.id)
                }
              "
            >
              <div class="flex items-start justify-between">
                <div class="flex-1 min-w-0">
                  <div class="flex items-center gap-2 mb-1">
                    <UIcon :name="getActivityIcon(workout.type)" class="w-4 h-4 flex-shrink-0" />
                    <span class="text-sm font-medium truncate">{{ workout.title }}</span>
                    <UBadge
                      v-if="workout.plannedWorkoutId"
                      color="primary"
                      variant="subtle"
                      size="xs"
                    >
                      Already linked
                    </UBadge>
                  </div>
                  <div class="flex items-center gap-3 text-xs text-gray-500 dark:text-gray-400">
                    <span v-if="workout.durationSec">{{
                      formatDuration(workout.durationSec)
                    }}</span>
                    <span v-if="workout.distanceMeters">{{
                      distanceText(workout.distanceMeters)
                    }}</span>
                    <span v-if="workout.tss">{{ Math.round(workout.tss) }} TSS</span>
                  </div>
                </div>
                <div v-if="selectedWorkoutId === workout.id" class="ml-2">
                  <UIcon name="i-heroicons-check-circle" class="w-5 h-5 text-green-500" />
                </div>
              </div>
            </button>
          </div>

          <!-- Action Buttons -->
          <div v-if="availableWorkouts.length > 0" class="flex gap-2 pt-2">
            <UButton
              color="success"
              :disabled="!selectedWorkoutId"
              :loading="loading"
              class="flex-1"
              @click="
                () => {
                  void markComplete()
                }
              "
            >
              Confirm Complete
            </UButton>
            <UButton
              color="neutral"
              variant="ghost"
              :disabled="loading"
              @click="
                () => {
                  showWorkoutSelector = false
                }
              "
            >
              Cancel
            </UButton>
          </div>

          <!-- Or Create Manual Entry -->
          <div v-if="availableWorkouts.length > 0" class="relative">
            <div class="absolute inset-0 flex items-center">
              <div class="w-full border-t border-gray-200 dark:border-gray-700" />
            </div>
            <div class="relative flex justify-center text-xs">
              <span class="bg-white dark:bg-gray-900 px-2 text-gray-500">or</span>
            </div>
          </div>

          <UButton
            v-if="availableWorkouts.length > 0"
            color="neutral"
            variant="outline"
            size="sm"
            block
            :disabled="loading"
            @click="
              () => {
                showManualEntry = true
              }
            "
          >
            Create Manual Entry Instead
          </UButton>
        </div>

        <!-- Manual Workout Entry Form -->
        <div v-if="showManualEntry" class="space-y-3">
          <div class="flex items-center justify-between mb-2">
            <h4 class="font-semibold text-sm text-gray-500 dark:text-gray-400">
              Create Manual Workout
            </h4>
            <UButton
              color="neutral"
              variant="ghost"
              size="xs"
              @click="
                () => {
                  showManualEntry = false
                }
              "
            >
              Back
            </UButton>
          </div>

          <div class="space-y-2">
            <label class="block text-sm font-medium text-gray-700 dark:text-gray-300">
              Title <span class="text-red-500">*</span>
            </label>
            <UInput v-model="manualWorkout.title" placeholder="e.g., Morning Run" />
          </div>

          <div class="space-y-2">
            <label class="block text-sm font-medium text-gray-700 dark:text-gray-300">
              Duration (minutes) <span class="text-red-500">*</span>
            </label>
            <UInput v-model="manualWorkout.durationMinutes" type="number" placeholder="60" />
          </div>

          <div class="space-y-2">
            <label class="block text-sm font-medium text-gray-700 dark:text-gray-300">
              Distance ({{ distanceUnit }})
            </label>
            <UInput
              v-model="manualWorkout.distanceKm"
              type="number"
              step="0.1"
              placeholder="10.5"
            />
          </div>

          <div class="space-y-2">
            <label class="block text-sm font-medium text-gray-700 dark:text-gray-300">
              TSS / Load
            </label>
            <UInput v-model="manualWorkout.tss" type="number" placeholder="85" />
          </div>

          <div class="space-y-2">
            <label class="block text-sm font-medium text-gray-700 dark:text-gray-300">
              RPE (1-10)
            </label>
            <UInput v-model="manualWorkout.rpe" type="number" min="1" max="10" placeholder="7" />
          </div>

          <div class="space-y-2">
            <label class="block text-sm font-medium text-gray-700 dark:text-gray-300">
              Notes
            </label>
            <UTextarea
              v-model="manualWorkout.description"
              placeholder="How did it feel?"
              :rows="3"
            />
          </div>

          <div class="flex gap-2 pt-2">
            <UButton
              color="success"
              :disabled="!isManualWorkoutValid"
              :loading="loading"
              class="flex-1"
              @click="
                () => {
                  void createManualWorkout()
                }
              "
            >
              Create & Mark Complete
            </UButton>
            <UButton
              color="neutral"
              variant="ghost"
              :disabled="loading"
              @click="
                () => {
                  void cancelManualEntry()
                }
              "
            >
              Cancel
            </UButton>
          </div>
        </div>
      </div>
    </template>

    <template #footer>
      <div class="flex justify-between gap-2 w-full">
        <UButton
          v-if="!plannedWorkout?.completed"
          color="error"
          variant="ghost"
          :loading="loading"
          @click="
            () => {
              void confirmDelete()
            }
          "
        >
          <UIcon name="i-heroicons-trash" class="w-4 h-4" />
          Delete
        </UButton>
        <div class="flex-1" />
        <div class="flex gap-2">
          <UButton
            v-if="showSaveToLibrary && plannedWorkout"
            color="neutral"
            variant="soft"
            :loading="savingToLibrary"
            @click="
              () => {
                void emit('save-to-library', plannedWorkout)
              }
            "
          >
            Save to Library
          </UButton>
          <UButton
            v-if="showViewDetails && plannedWorkout"
            color="primary"
            @click="
              () => {
                void viewFullPlannedWorkout()
              }
            "
          >
            View Details
          </UButton>
          <UButton
            color="neutral"
            variant="ghost"
            :disabled="loading"
            @click="
              () => {
                void closeModal()
              }
            "
          >
            Close
          </UButton>
        </div>
      </div>
    </template>
  </UModal>

  <!-- Confirm Mark Complete Modal -->
  <UModal
    v-model:open="showMarkCompleteConfirm"
    title="Mark as Done"
    description="Confirm that you have completed this workout, even without a linked activity file."
  >
    <template #footer>
      <div class="flex justify-end gap-2">
        <UButton
          color="neutral"
          variant="ghost"
          @click="
            () => {
              showMarkCompleteConfirm = false
            }
          "
        >
          Cancel
        </UButton>
        <UButton
          color="success"
          :loading="loading"
          @click="
            () => {
              void executeMarkCompleteWithoutActivity()
            }
          "
        >
          Confirm
        </UButton>
      </div>
    </template>
  </UModal>

  <!-- Delete Confirmation Modal -->
  <UModal
    v-model:open="showDeleteConfirm"
    title="Delete Planned Workout"
    description="Confirm if you want to permanently remove this planned workout from your training schedule."
  >
    <template #footer>
      <div class="flex justify-end gap-2">
        <UButton
          color="neutral"
          variant="ghost"
          @click="
            () => {
              showDeleteConfirm = false
            }
          "
        >
          Cancel
        </UButton>
        <UButton
          color="error"
          :loading="loading"
          @click="
            () => {
              void executeDelete()
            }
          "
        >
          Delete
        </UButton>
      </div>
    </template>
  </UModal>

  <!-- Schedule Modal -->
  <UModal
    v-if="showTimeModal"
    v-model:open="showTimeModal"
    title="Set Schedule"
    description="Adjust the scheduled date and start time for this planned workout."
  >
    <template #body>
      <div class="p-6 flex flex-col gap-5">
        <div class="w-full">
          <label class="block text-sm font-medium mb-1.5 text-gray-700 dark:text-gray-200"
            >Scheduled Date</label
          >
          <UInput v-model="timeForm.date" type="date" class="w-full" />
        </div>

        <div class="w-full">
          <label class="block text-sm font-medium mb-1.5 text-gray-700 dark:text-gray-200"
            >Start Time</label
          >
          <UInput v-model="timeForm.startTime" type="time" class="w-full" />
        </div>

        <div class="flex justify-end pt-2 gap-2">
          <UButton
            variant="ghost"
            @click="
              () => {
                showTimeModal = false
              }
            "
            >Cancel</UButton
          >
          <UButton
            color="primary"
            :loading="updatingTime"
            @click="
              () => {
                void submitTime()
              }
            "
            >Update Schedule</UButton
          >
        </div>
      </div>
    </template>
  </UModal>
</template>

<script setup lang="ts">
  import WorkoutChart from '~/components/workouts/WorkoutChart.vue'
  import WorkoutRunChart from '~/components/workouts/WorkoutRunChart.vue'
  import { distanceInputToKm } from '~/utils/display-units'
  import WorkoutMessagesTimeline from '~/components/workouts/WorkoutMessagesTimeline.vue'
  import {
    normalizeStrengthBlocks,
    summarizeStrengthBlocks,
    type StrengthBlock,
    type StrengthBlockStep,
    type StrengthBlockType,
    type StrengthSetRow
  } from '~/utils/strengthWorkout'
  import { getSportSettingsForActivity } from '~/utils/sportSettings'
  import {
    getStructuredWorkoutPayload,
    getWorkoutChartPreference,
    resolveWorkoutChartSportSettings
  } from '~/utils/workoutChartContext'

  const { units, distanceText, distanceValue, distanceUnit } = useDistanceUnits()

  const { formatDate, formatDateUTC } = useFormat()
  const toast = useToast()

  const props = withDefaults(
    defineProps<{
      plannedWorkout: any | null
      modelValue: boolean
      userFtp?: number
      allSportSettings?: any[]
      savingToLibrary?: boolean
      endpointBase?: string
      viewPathBase?: string
      showCompletionActions?: boolean
      showStructureActions?: boolean
      showViewDetails?: boolean
      showSaveToLibrary?: boolean
    }>(),
    {
      userFtp: undefined,
      allSportSettings: undefined,
      endpointBase: undefined,
      viewPathBase: undefined,
      showCompletionActions: true,
      showStructureActions: true,
      showViewDetails: true,
      showSaveToLibrary: true
    }
  )

  const emit = defineEmits<{
    'update:modelValue': [value: boolean]
    completed: []
    deleted: []
    'save-to-library': [plannedWorkout: any]
  }>()

  const isOpen = computed({
    get: () => props.modelValue,
    set: (value) => emit('update:modelValue', value)
  })
  const plannedWorkoutEndpointBase = computed(() => props.endpointBase || '/api/planned-workouts')
  const plannedWorkoutViewBase = computed(() => props.viewPathBase || '/workouts/planned')
  const showCompletionActions = computed(() => props.showCompletionActions)
  const showStructureActions = computed(() => props.showStructureActions)
  const showViewDetails = computed(() => props.showViewDetails)
  const showSaveToLibrary = computed(() => props.showSaveToLibrary)

  const loading = ref(false)
  const showWorkoutSelector = ref(false)
  const selectedWorkoutId = ref<string | null>(null)
  const availableWorkouts = ref<any[]>([])
  const loadingWorkouts = ref(false)
  const generating = ref(false)
  const updatingStrategy = ref(false)
  const showManualEntry = ref(false)
  const showTimeModal = ref(false)
  const updatingTime = ref(false)
  const timeForm = reactive({
    date: '',
    startTime: ''
  })

  const fuelingStrategies = [
    { label: 'Standard', value: 'STANDARD' },
    { label: 'Train Low', value: 'TRAIN_LOW' },
    { label: 'High Carb', value: 'HIGH_CARB' }
  ]

  const fuelingStrategy = computed({
    get: () => props.plannedWorkout?.fuelingStrategy || 'STANDARD',
    set: async (val) => {
      if (!props.plannedWorkout || val === props.plannedWorkout.fuelingStrategy) return

      updatingStrategy.value = true
      try {
        await $fetch<any, string & {}>(
          `${plannedWorkoutEndpointBase.value}/${props.plannedWorkout.id}`,
          {
            method: 'PATCH',
            body: { fuelingStrategy: val }
          }
        )

        toast.add({
          title: 'Strategy Updated',
          description: `Fueling set to ${val.replace('_', ' ')}. AI will regenerate your plan.`,
          color: 'success'
        })

        emit('completed') // Trigger refresh
      } catch (error: any) {
        toast.add({
          title: 'Update Failed',
          description: error?.data?.message || 'Failed to update strategy',
          color: 'error'
        })
      } finally {
        updatingStrategy.value = false
      }
    }
  })

  const showDeleteConfirm = ref(false)
  const showMarkCompleteConfirm = ref(false)

  const isRunWorkout = computed(() => props.plannedWorkout?.type?.toLowerCase().includes('run'))
  const isRideWorkout = computed(
    () =>
      props.plannedWorkout?.type?.toLowerCase().includes('ride') ||
      props.plannedWorkout?.type?.toLowerCase().includes('cycle')
  )
  const isStrengthWorkout = computed(() => {
    const type = String(props.plannedWorkout?.type || '').toLowerCase()
    const structure = props.plannedWorkout?.structuredWorkout || {}

    return (
      type.includes('gym') ||
      type.includes('weighttraining') ||
      type.includes('strength') ||
      (Array.isArray(structure?.blocks) && structure.blocks.length > 0) ||
      (Array.isArray(structure?.exercises) && structure.exercises.length > 0)
    )
  })
  const strengthBlocks = computed<StrengthBlock[]>(() =>
    normalizeStrengthBlocks(props.plannedWorkout?.structuredWorkout || {})
  )
  const strengthSummary = computed(() => summarizeStrengthBlocks(strengthBlocks.value))

  const applicableSettings = computed(() => {
    if (!props.allSportSettings || !props.plannedWorkout) return null
    return getSportSettingsForActivity(props.allSportSettings, props.plannedWorkout.type)
  })

  const effectiveSportSettings = computed(() => {
    if (!props.plannedWorkout) return applicableSettings.value
    return resolveWorkoutChartSportSettings(props.plannedWorkout, applicableSettings.value)
  })

  const preference = computed(() => {
    const workoutData = getStructuredWorkoutPayload(props.plannedWorkout)
    if (!workoutData?.steps?.length) return 'power'

    const hasHr = workoutData.steps.some((s: any) => s.heartRate)
    const hasPower = workoutData.steps.some((s: any) => s.power)
    const hasPace = workoutData.steps.some((s: any) => s.pace)

    return getWorkoutChartPreference(props.plannedWorkout, applicableSettings.value, {
      hasHr,
      hasPower,
      hasPace
    })
  })

  async function generateStructure() {
    if (!props.plannedWorkout) return

    generating.value = true
    try {
      await $fetch<any, string & {}>(
        `/api/workouts/planned/${props.plannedWorkout.id}/generate-structure`,
        {
          method: 'POST'
        }
      )

      // Refresh planned workout data
      const updated = await $fetch<any, string & {}>(
        `/api/planned-workouts/${props.plannedWorkout.id}`
      )
      if (updated) {
        // We can't directly mutate props, so we might need a local copy or emit an event
        // For now, let's just refresh the parent
        emit('completed') // Using this to trigger refresh in parent
      }
    } catch (error: any) {
      console.error('Error generating workout structure:', error)
      toast.add({
        title: 'Generation Failed',
        description: error?.data?.message || 'Failed to generate structure',
        color: 'error',
        duration: 6000
      })
    } finally {
      generating.value = false
    }
  }

  const manualWorkout = ref({
    title: '',
    durationMinutes: '',
    distanceKm: '',
    tss: '',
    rpe: '',
    description: ''
  })

  const isManualWorkoutValid = computed(() => {
    return (
      manualWorkout.value.title.trim() !== '' &&
      manualWorkout.value.durationMinutes !== '' &&
      parseInt(manualWorkout.value.durationMinutes) > 0
    )
  })

  // Watch for workout selector opening
  watch(showWorkoutSelector, async (show) => {
    if (show && props.plannedWorkout) {
      await fetchAvailableWorkouts()
    }
  })

  // Reset state when modal closes
  watch(isOpen, (open) => {
    if (!open) {
      showWorkoutSelector.value = false
      selectedWorkoutId.value = null
      availableWorkouts.value = []
      showManualEntry.value = false
      showDeleteConfirm.value = false
      showMarkCompleteConfirm.value = false
      showTimeModal.value = false
      resetManualWorkout()
    }
  })

  function resetManualWorkout() {
    manualWorkout.value = {
      title: '',
      durationMinutes: '',
      distanceKm: '',
      tss: '',
      rpe: '',
      description: ''
    }
  }

  function cancelManualEntry() {
    showManualEntry.value = false
    showWorkoutSelector.value = true
    resetManualWorkout()
  }

  async function fetchAvailableWorkouts() {
    if (!props.plannedWorkout) return

    loadingWorkouts.value = true
    try {
      const date = new Date(props.plannedWorkout.date).toISOString().split('T')[0]
      const response = await $fetch<any[], string & {}>(`/api/workouts/by-date?date=${date}`)
      availableWorkouts.value = response
    } catch (error) {
      console.error('Error fetching workouts:', error)
    } finally {
      loadingWorkouts.value = false
    }
  }

  function selectWorkout(workoutId: string) {
    selectedWorkoutId.value = workoutId
  }

  async function markComplete() {
    if (!selectedWorkoutId.value || !props.plannedWorkout) return

    loading.value = true
    try {
      await $fetch<any, string & {}>(`/api/planned-workouts/${props.plannedWorkout.id}/complete`, {
        method: 'POST',
        body: {
          workoutId: selectedWorkoutId.value
        }
      })

      emit('completed')
      closeModal()
    } catch (error: any) {
      console.error('Error marking complete:', error)
      toast.add({
        title: 'Error',
        description: error?.data?.message || 'Failed to mark workout complete',
        color: 'error'
      })
    } finally {
      loading.value = false
    }
  }

  function confirmMarkCompleteWithoutActivity() {
    if (!props.plannedWorkout) return
    showMarkCompleteConfirm.value = true
  }

  async function executeMarkCompleteWithoutActivity() {
    if (!props.plannedWorkout) return

    loading.value = true
    try {
      await $fetch<any, string & {}>(`/api/planned-workouts/${props.plannedWorkout.id}/complete`, {
        method: 'POST',
        body: {} // No workoutId
      })

      emit('completed')
      closeModal()
    } catch (error: any) {
      console.error('Error marking complete:', error)
      toast.add({
        title: 'Error',
        description: error?.data?.message || 'Failed to mark workout complete',
        color: 'error'
      })
    } finally {
      loading.value = false
      showMarkCompleteConfirm.value = false
    }
  }

  async function createManualWorkout() {
    if (!isManualWorkoutValid.value || !props.plannedWorkout) return

    loading.value = true
    try {
      const durationSec = parseInt(manualWorkout.value.durationMinutes) * 60
      const distanceMeters = manualWorkout.value.distanceKm
        ? distanceInputToKm(parseFloat(manualWorkout.value.distanceKm), units.value)! * 1000
        : null

      await $fetch<any, string & {}>('/api/workouts/manual', {
        method: 'POST',
        body: {
          title: manualWorkout.value.title,
          type: props.plannedWorkout.type || 'Activity',
          // Planned dates are calendar days; send the day so the server applies the user's timezone.
          date: formatDateUTC(props.plannedWorkout.date, 'yyyy-MM-dd'),
          durationSec,
          distanceMeters,
          tss: manualWorkout.value.tss ? parseFloat(manualWorkout.value.tss) : null,
          rpe: manualWorkout.value.rpe ? parseInt(manualWorkout.value.rpe) : null,
          description: manualWorkout.value.description || null,
          plannedWorkoutId: props.plannedWorkout.id
        }
      })

      emit('completed')
      closeModal()
    } catch (error: any) {
      console.error('Error creating manual workout:', error)
      toast.add({
        title: 'Error',
        description: error?.data?.message || 'Failed to create manual workout',
        color: 'error'
      })
    } finally {
      loading.value = false
    }
  }

  function confirmDelete() {
    if (!props.plannedWorkout) return
    showDeleteConfirm.value = true
  }

  async function executeDelete() {
    if (!props.plannedWorkout) return

    loading.value = true
    try {
      await $fetch<any, string & {}>(
        `${plannedWorkoutEndpointBase.value}/${props.plannedWorkout.id}`,
        {
          method: 'DELETE'
        }
      )

      emit('deleted')
      closeModal()
    } catch (error: any) {
      console.error('Error deleting planned workout:', error)
      toast.add({
        title: 'Error',
        description: error?.data?.message || 'Failed to delete planned workout',
        color: 'error'
      })
    } finally {
      loading.value = false
      showDeleteConfirm.value = false
    }
  }

  function closeModal() {
    isOpen.value = false
  }

  function openTimeModal() {
    timeForm.date = props.plannedWorkout?.date
      ? formatDateUTC(props.plannedWorkout.date, 'yyyy-MM-dd')
      : ''
    timeForm.startTime = props.plannedWorkout?.startTime || ''
    showTimeModal.value = true
  }

  async function submitTime() {
    if (!props.plannedWorkout?.id) return
    updatingTime.value = true
    try {
      await $fetch<any, string & {}>(
        `${plannedWorkoutEndpointBase.value}/${props.plannedWorkout.id}`,
        {
          method: 'PATCH',
          body: { date: timeForm.date, startTime: timeForm.startTime }
        }
      )

      // Update local state (since plannedWorkout is a prop, we need to notify parent or have a local copy)
      // The parent activities.vue refreshes on 'completed' emit, but that's a bit heavy.
      // However, PlannedWorkoutModal uses the prop directly.
      // Many other actions here call emit('completed') to trigger a parent refresh.
      toast.add({
        title: 'Schedule Updated',
        description: 'The workout schedule has been updated.',
        color: 'success'
      })
      showTimeModal.value = false
      emit('completed') // Refresh parent data
    } catch (error: any) {
      toast.add({
        title: 'Update Failed',
        description: error.data?.message || 'Failed to update schedule',
        color: 'error'
      })
    } finally {
      updatingTime.value = false
    }
  }

  function viewFullPlannedWorkout() {
    if (props.plannedWorkout?.id) {
      navigateTo(`${plannedWorkoutViewBase.value}/${props.plannedWorkout.id}`)
    }
  }

  function formatDuration(seconds: number): string {
    const h = Math.floor(seconds / 3600)
    const m = Math.floor((seconds % 3600) / 60)

    if (h > 0) {
      return `${h}h ${m}m`
    }
    return `${m}m`
  }

  function strengthBlockTypeLabel(value: StrengthBlockType) {
    if (value === 'warmup') return 'Warm Up'
    if (value === 'cooldown') return 'Cooldown'
    if (value === 'superset') return 'Superset'
    if (value === 'circuit') return 'Circuit'
    return 'Single Exercise'
  }

  function alphabet(index: number) {
    return String.fromCharCode(97 + (index % 26))
  }

  function formatStrengthSet(step: StrengthBlockStep, setRow: StrengthSetRow) {
    const parts = [`Set ${setRow.index + 1}`]

    if (setRow.value) {
      if (step.prescriptionMode === 'duration') parts.push(`${setRow.value}s`)
      else if (step.prescriptionMode === 'reps_per_side') parts.push(`${setRow.value}/side`)
      else parts.push(setRow.value)
    }

    if (setRow.loadValue) parts.push(`@ ${setRow.loadValue}`)
    if (setRow.restOverride) parts.push(`Rest ${setRow.restOverride}`)

    return parts.join(' • ')
  }

  function getActivityIcon(type: string) {
    const t = (type || '').toLowerCase()
    if (t.includes('ride') || t.includes('cycle')) return 'i-heroicons-bolt'
    if (t.includes('run')) return 'i-heroicons-fire'
    if (t.includes('swim')) return 'i-heroicons-beaker'
    if (t.includes('weight') || t.includes('strength')) return 'i-heroicons-trophy'
    return 'i-heroicons-check-circle'
  }
</script>
