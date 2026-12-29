<template>
  <UModal v-model:open="isOpen" :dismissible="!loading" :close="loading ? false : undefined">
    <template #title>
      <h3 class="text-base font-semibold text-highlighted truncate">
        {{ isNote ? t('modal_note_title') : t('detail_meta_title') }}
      </h3>
    </template>

    <template #description>
      <p class="text-2xs text-muted font-medium line-clamp-1">
        {{ isNote ? t('modal_note_subtitle') : t('modal_subtitle') }}
      </p>
    </template>

    <!-- Hidden trigger - modal is controlled programmatically -->
    <span class="hidden" />

    <template #body>
      <div v-if="plannedWorkout" class="space-y-4">
        <!-- Workout Details -->
        <div class="space-y-4">
          <h4 v-if="!isNote" class="text-sm font-semibold text-highlighted">
            {{ t('detail_title') }}
          </h4>
          <div class="bg-default rounded-xl border border-default overflow-hidden">
            <div class="divide-y divide-default">
              <div class="px-5 py-3.5 flex justify-between items-center group">
                <span class="text-xs font-medium text-muted">{{ t('modal_field_title') }}</span>
                <div class="flex items-center gap-2">
                  <span class="text-sm font-semibold text-highlighted">{{
                    plannedWorkout.title
                  }}</span>
                  <UButton
                    v-if="showViewDetails"
                    :aria-label="$t({ key: 'a11y_open', ns: 'common' })"
                    icon="i-ph-arrow-square-out-bold"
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

              <div v-if="!isNote" class="px-5 py-3.5 flex justify-between items-center group">
                <span class="text-xs font-medium text-muted">{{ t('modal_field_type') }}</span>
                <div class="flex items-center gap-2">
                  <UiSportIcon :type="plannedWorkout.type" size="sm" />
                  <span class="text-sm font-semibold text-highlighted">{{
                    activityTypeLabel(plannedWorkout.type) || t('modal_activity')
                  }}</span>
                </div>
              </div>

              <div
                v-press
                class="px-5 py-3.5 flex justify-between items-center cursor-pointer hover:bg-muted transition-all group"
                @click="
                  () => {
                    void openTimeModal()
                  }
                "
              >
                <span class="text-xs font-medium text-muted">{{ t('detail_scheduled_date') }}</span>
                <div class="flex items-center gap-2">
                  <UIcon
                    name="i-ph-pencil-simple-bold"
                    class="w-3.5 h-3.5 text-muted opacity-0 group-hover:opacity-100 transition-opacity"
                  />
                  <span class="text-sm font-semibold text-highlighted">{{
                    formatScheduledDate(plannedWorkout.date)
                  }}</span>
                </div>
              </div>

              <div
                v-if="!isNote"
                v-press
                class="px-5 py-3.5 flex justify-between items-center cursor-pointer hover:bg-muted transition-all group"
                @click="
                  () => {
                    void openTimeModal()
                  }
                "
              >
                <span class="text-xs font-medium text-muted">{{ t('detail_start_time') }}</span>
                <div class="flex items-center gap-2">
                  <UIcon
                    name="i-ph-pencil-simple-bold"
                    class="w-3.5 h-3.5 text-muted opacity-0 group-hover:opacity-100 transition-opacity"
                  />
                  <span class="text-sm font-semibold text-highlighted tabular-nums">{{
                    plannedWorkout.startTime || t('modal_set_time')
                  }}</span>
                </div>
              </div>

              <div
                v-if="plannedWorkout.durationSec"
                class="px-5 py-3.5 flex justify-between items-center group"
              >
                <span class="text-xs font-medium text-muted">{{ t('detail_col_duration') }}</span>
                <span class="text-sm font-semibold text-highlighted tabular-nums">{{
                  formatDuration(plannedWorkout.durationSec)
                }}</span>
              </div>

              <div
                v-if="plannedWorkout.distanceMeters"
                class="px-5 py-3.5 flex justify-between items-center group"
              >
                <span class="text-xs font-medium text-muted">{{ t('modal_distance') }}</span>
                <span class="text-sm font-semibold text-highlighted tabular-nums"
                  >{{ distanceValue(plannedWorkout.distanceMeters, 2)
                  }}<span class="text-xs ml-0.5 text-muted font-medium">{{
                    distanceUnit
                  }}</span></span
                >
              </div>

              <div
                v-if="plannedWorkout.tss != null"
                class="px-5 py-3.5 flex justify-between items-center group"
              >
                <span class="text-xs font-medium text-muted">{{ t('modal_intensity_tss') }}</span>
                <span class="text-sm font-semibold text-success tabular-nums">{{
                  Math.round(plannedWorkout.tss)
                }}</span>
              </div>

              <div v-if="!isNote" class="px-5 py-3 flex justify-between items-center group">
                <span class="text-xs font-medium text-muted">{{
                  t('modal_fueling_strategy')
                }}</span>
                <USelectMenu
                  v-model="fuelingStrategy"
                  :aria-label="t('modal_fueling_strategy')"
                  :items="fuelingStrategies"
                  value-key="value"
                  size="xs"
                  variant="none"
                  class="min-w-[120px] text-right"
                  :ui="{
                    base: 'text-primary font-semibold text-xs hover:bg-elevated rounded-md px-2 py-1.5 transition-colors'
                  }"
                  :loading="updatingStrategy"
                />
              </div>
            </div>
          </div>
        </div>

        <!-- Description -->

        <div v-if="plannedWorkout.description" class="space-y-4">
          <h4 class="text-sm font-semibold text-highlighted">
            {{ isNote ? t('modal_note_title') : t('modal_description') }}
          </h4>
          <div class="bg-muted rounded-xl p-5 border border-default">
            <p class="text-sm text-default whitespace-pre-wrap leading-relaxed font-medium">
              {{ plannedWorkout.description }}
            </p>
          </div>
        </div>

        <!-- Coach Instructions -->
        <div
          v-if="plannedWorkout.structuredWorkout?.coachInstructions"
          class="bg-elevated rounded-xl p-5 border border-default"
        >
          <div class="flex items-start gap-4">
            <div>
              <UIcon name="i-ph-chat-text-bold" class="w-6 h-6 text-muted" />
            </div>
            <div>
              <h4 class="text-sm font-semibold text-default mb-1">
                {{ t('modal_coach_notes') }}
              </h4>
              <p class="text-sm text-default font-medium leading-relaxed">
                "{{ plannedWorkout.structuredWorkout.coachInstructions }}"
              </p>
            </div>
          </div>
        </div>

        <!-- Workout Visualization -->
        <div
          v-if="plannedWorkout.structuredWorkout && !isNote"
          class="mt-4 pt-4 border-t border-default"
        >
          <div class="flex justify-between items-center mb-6">
            <h4 class="text-sm font-semibold text-highlighted">
              {{ t('modal_structure') }}
            </h4>
            <UButton
              v-if="showStructureActions"
              size="xs"
              color="neutral"
              variant="ghost"
              icon="i-ph-arrows-clockwise-bold"
              :loading="generating"
              @click="
                () => {
                  void generateStructure()
                }
              "
            >
              {{ t('detail_regenerate') }}
            </UButton>
          </div>
          <div v-if="workoutView === 'strength' && strengthBlocks.length" class="space-y-4">
            <div class="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <div class="rounded-xl border border-default bg-muted p-3">
                <div class="text-xs font-medium text-muted">
                  {{ t('strength_blocks') }}
                </div>
                <div class="mt-1 text-lg font-semibold text-highlighted">
                  {{ strengthSummary.blockCount }}
                </div>
              </div>
              <div class="rounded-xl border border-default bg-muted p-3">
                <div class="text-xs font-medium text-muted">
                  {{ t('strength_exercises') }}
                </div>
                <div class="mt-1 text-lg font-semibold text-highlighted">
                  {{ strengthSummary.exerciseCount }}
                </div>
              </div>
              <div class="rounded-xl border border-default bg-muted p-3">
                <div class="text-xs font-medium text-muted">
                  {{ t('strength_sets') }}
                </div>
                <div class="mt-1 text-lg font-semibold text-highlighted">
                  {{ strengthSummary.totalSets }}
                </div>
              </div>
              <div class="rounded-xl border border-default bg-muted p-3">
                <div class="text-xs font-medium text-muted">
                  {{ t('detail_col_duration') }}
                </div>
                <div class="mt-1 text-lg font-semibold text-highlighted">
                  {{ formatDuration(plannedWorkout.durationSec || strengthSummary.durationSec) }}
                </div>
              </div>
            </div>

            <div class="space-y-3">
              <div
                v-for="(block, blockIndex) in strengthBlocks"
                :key="block.id"
                class="overflow-hidden rounded-xl border border-default bg-default"
              >
                <div class="border-b border-default bg-muted px-4 py-3">
                  <div class="flex items-center justify-between gap-3">
                    <div>
                      <div class="text-xs font-semibold text-primary">
                        {{ strengthBlockTypeLabel(block.type) }}
                      </div>
                      <div class="text-sm font-semibold text-highlighted">
                        {{ block.title || t('modal_block_number', { number: blockIndex + 1 }) }}
                      </div>
                      <div v-if="block.notes" class="mt-1 text-xs text-muted">
                        {{ block.notes }}
                      </div>
                    </div>
                    <div v-if="block.durationSec" class="text-xs font-medium text-muted">
                      {{ formatDuration(block.durationSec) }}
                    </div>
                  </div>
                </div>

                <div class="divide-y divide-default">
                  <div v-for="(step, stepIndex) in block.steps" :key="step.id" class="px-4 py-3">
                    <div class="min-w-0">
                      <div class="text-sm font-semibold text-highlighted">
                        {{ blockIndex + 1 }}{{ alphabet(stepIndex) }}. {{ step.name }}
                      </div>
                      <div class="mt-1 text-xs font-medium text-muted">
                        {{ t('strength_set_count', { count: step.setRows.length }) }}
                        <span v-if="step.defaultRest">
                          {{ t('modal_step_rest', { value: step.defaultRest }) }}</span
                        >
                      </div>
                      <div v-if="step.notes" class="mt-1 text-xs text-muted">
                        {{ step.notes }}
                      </div>
                    </div>

                    <div class="mt-3 flex flex-wrap gap-2">
                      <div
                        v-for="setRow in step.setRows"
                        :key="setRow.id"
                        class="rounded-lg border border-default bg-muted px-2.5 py-1.5 text-xs"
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
            v-else-if="workoutView === 'run'"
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
          class="mt-4 pt-4 border-t border-default"
        >
          <WorkoutMessagesTimeline
            :workout="plannedWorkout.structuredWorkout"
            :planned-workout="plannedWorkout"
            :sport-settings="effectiveSportSettings"
            :user-ftp="userFtp"
          />
        </div>

        <!-- Status Badge -->
        <div v-if="plannedWorkout.completed" class="flex items-center gap-2 pt-4">
          <UBadge color="success" variant="soft" size="md" class="font-semibold text-xs px-3">
            <UIcon name="i-ph-check-circle-bold" class="w-4 h-4 mr-1.5" />
            {{ t('modal_completed') }}
          </UBadge>
          <UButton
            v-if="showCompletionActions && !plannedWorkout.completedWorkouts?.length"
            color="neutral"
            variant="ghost"
            size="sm"
            :label="t('modal_undo_done')"
            :loading="loading"
            @click="undoCompletion()"
          />
        </div>

        <UBadge v-else-if="isSkippedWorkout(plannedWorkout)" color="neutral" variant="subtle">
          {{ t('detail_skipped') }}
        </UBadge>

        <!-- Mark Complete Section -->
        <div
          v-if="
            showCompletionActions && !isNote && !plannedWorkout.completed && !showWorkoutSelector
          "
          class="flex flex-col gap-3 pt-4"
        >
          <UButton
            v-if="!isOnFutureDay"
            color="primary"
            block
            class="py-2.5"
            :loading="loading"
            @click="
              () => {
                void confirmStatusChange()
              }
            "
          >
            <UIcon name="i-ph-check-bold" class="w-4 h-4 mr-2" />
            {{ t('modal_mark_done_no_activity') }}
          </UButton>

          <UButton
            color="neutral"
            variant="outline"
            block
            class="py-2.5"
            :loading="loading"
            @click="
              () => {
                showWorkoutSelector = true
              }
            "
          >
            <UIcon name="i-ph-link-bold" class="w-4 h-4 mr-2" />
            {{ t('modal_link_activity') }}
          </UButton>

          <UButton
            v-if="plannedWorkout.type !== 'Rest' && !isSkippedWorkout(plannedWorkout)"
            color="neutral"
            variant="outline"
            block
            class="py-2.5"
            :loading="loading"
            @click="confirmStatusChange('skip')"
          >
            {{ t('modal_skip') }}
          </UButton>
        </div>

        <!-- Workout Selector -->
        <div
          v-if="showCompletionActions && showWorkoutSelector && !plannedWorkout.completed"
          class="space-y-3"
        >
          <div>
            <h4 class="text-sm font-semibold text-highlighted mb-2">
              {{ t('modal_select_completed') }}
            </h4>
            <p class="text-xs text-muted mb-3">
              {{ t('modal_choose_workout', { date: formatScheduledDate(plannedWorkout.date) }) }}
            </p>
          </div>

          <!-- Loading State -->
          <div v-if="loadingWorkouts" class="flex items-center justify-center py-4">
            <UIcon name="i-ph-circle-notch-bold" class="w-5 h-5 animate-spin" />
            <span class="ml-2 text-sm text-muted">{{ t('modal_loading_workouts') }}</span>
          </div>

          <div v-else-if="workoutsFailed" class="text-center py-4">
            <p class="text-sm text-muted mb-3">
              {{ t('modal_workouts_failed') }}
            </p>
            <div class="flex gap-2 justify-center">
              <UButton
                color="primary"
                size="sm"
                @click="
                  () => {
                    void fetchAvailableWorkouts()
                  }
                "
              >
                {{ t('detail_retry') }}
              </UButton>
              <UButton
                color="neutral"
                variant="outline"
                size="sm"
                @click="
                  () => {
                    showWorkoutSelector = false
                  }
                "
              >
                {{ t('detail_cancel') }}
              </UButton>
            </div>
          </div>

          <!-- No Workouts -->
          <div v-else-if="availableWorkouts.length === 0" class="text-center py-4">
            <p class="text-sm text-muted mb-3">
              {{ t('modal_no_workouts') }}
            </p>
            <div class="flex gap-2 justify-center">
              <UButton
                v-if="!isOnFutureDay"
                color="primary"
                size="sm"
                @click="
                  () => {
                    showManualEntry = true
                  }
                "
              >
                {{ t('modal_create_manual_entry') }}
              </UButton>
              <UButton
                color="neutral"
                variant="outline"
                size="sm"
                @click="
                  () => {
                    showWorkoutSelector = false
                  }
                "
              >
                {{ t('detail_cancel') }}
              </UButton>
            </div>
          </div>

          <!-- Workout List -->
          <div v-else class="space-y-2 max-h-64 overflow-y-auto">
            <button
              v-for="workout in availableWorkouts"
              :key="workout.id"
              :disabled="loading"
              :aria-pressed="selectedWorkoutId === workout.id"
              class="w-full text-left p-3 rounded-lg border-2 transition-colors"
              :class="[
                selectedWorkoutId === workout.id
                  ? 'border-success bg-success/10'
                  : 'border-default hover:border-accented',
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
                    <UiSportIcon :type="workout.type" size="sm" />
                    <span class="text-sm font-medium truncate">{{ workout.title }}</span>
                    <UBadge
                      v-if="workout.plannedWorkoutId"
                      color="primary"
                      variant="subtle"
                      size="xs"
                    >
                      {{ t('modal_already_linked') }}
                    </UBadge>
                  </div>
                  <div class="flex items-center gap-3 text-xs text-muted">
                    <span v-if="workout.durationSec">{{
                      formatDuration(workout.durationSec)
                    }}</span>
                    <span v-if="workout.distanceMeters">{{
                      distanceText(workout.distanceMeters)
                    }}</span>
                    <span v-if="formatStressScore(workout)">{{ formatStressScore(workout) }}</span>
                  </div>
                </div>
                <div v-if="selectedWorkoutId === workout.id" class="ml-2">
                  <UIcon name="i-ph-check-circle-bold" class="w-5 h-5 text-success" />
                </div>
              </div>
            </button>
          </div>

          <!-- Action Buttons -->
          <div v-if="availableWorkouts.length > 0" class="flex gap-2 pt-2">
            <UButton
              color="primary"
              :disabled="!selectedWorkoutId"
              :loading="loading"
              class="flex-1"
              @click="
                () => {
                  void markComplete()
                }
              "
            >
              {{ t('modal_confirm_complete') }}
            </UButton>
            <UButton
              color="neutral"
              variant="outline"
              :disabled="loading"
              @click="
                () => {
                  showWorkoutSelector = false
                }
              "
            >
              {{ t('detail_cancel') }}
            </UButton>
          </div>

          <!-- Or Create Manual Entry -->
          <div v-if="availableWorkouts.length > 0" class="relative">
            <div class="absolute inset-0 flex items-center">
              <div class="w-full border-t border-default" />
            </div>
            <div class="relative flex justify-center text-xs">
              <span class="bg-default px-2 text-muted">{{ t('modal_or') }}</span>
            </div>
          </div>

          <UButton
            v-if="availableWorkouts.length > 0 && !isOnFutureDay"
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
            {{ t('modal_create_manual_instead') }}
          </UButton>
        </div>

        <!-- Manual Workout Entry Form -->
        <div v-if="showManualEntry" class="space-y-3">
          <div class="flex items-center justify-between mb-2">
            <h4 class="text-sm font-semibold text-highlighted">
              {{ t('modal_create_manual_workout') }}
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
              {{ t('detail_back') }}
            </UButton>
          </div>

          <fieldset :disabled="loading" class="min-w-0">
            <ManualWorkoutFields v-model="manualWorkout" :errors="manualWorkoutErrors" />
          </fieldset>

          <div class="flex gap-2 pt-2">
            <UButton
              color="primary"
              :disabled="!isManualWorkoutValid"
              :loading="loading"
              class="flex-1"
              @click="
                () => {
                  void createManualWorkout()
                }
              "
            >
              {{ t('modal_create_complete') }}
            </UButton>
            <UButton
              color="neutral"
              variant="outline"
              :disabled="loading"
              @click="
                () => {
                  void cancelManualEntry()
                }
              "
            >
              {{ t('detail_cancel') }}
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
          <UIcon name="i-ph-trash-bold" class="w-4 h-4" />
          {{ t('detail_menu_delete') }}
        </UButton>
        <div class="flex-1" />
        <div class="flex flex-wrap justify-end gap-2">
          <UButton
            color="neutral"
            variant="outline"
            :disabled="loading"
            @click="
              () => {
                void closeModal()
              }
            "
          >
            {{ t('detail_close') }}
          </UButton>
          <UButton v-if="isNote" color="primary" :disabled="loading" @click="openNoteModal">
            {{ t('modal_note_edit') }}
          </UButton>
          <UButton
            v-if="showSaveToLibrary && plannedWorkout"
            color="neutral"
            variant="outline"
            :loading="savingToLibrary"
            @click="
              () => {
                void emit('save-to-library', plannedWorkout)
              }
            "
          >
            {{ t('detail_save_library') }}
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
            {{ t('modal_view_details') }}
          </UButton>
        </div>
      </div>
    </template>
  </UModal>

  <UiSaveModal
    v-model:open="showStatusConfirm"
    :saving="loading"
    :title="statusAction === 'skip' ? t('modal_skip') : t('modal_mark_done_title')"
    :description="statusAction === 'skip' ? t('modal_skip_desc') : t('modal_mark_done_desc')"
  >
    <template #footer>
      <div class="flex justify-end gap-2">
        <UButton
          color="neutral"
          variant="outline"
          @click="
            () => {
              showStatusConfirm = false
            }
          "
        >
          {{ t('detail_cancel') }}
        </UButton>
        <UButton
          color="primary"
          :loading="loading"
          @click="
            () => {
              void saveStatusChange()
            }
          "
        >
          {{ t('modal_confirm') }}
        </UButton>
      </div>
    </template>
  </UiSaveModal>

  <!-- Delete Confirmation Modal -->
  <UiSaveModal
    v-model:open="showDeleteConfirm"
    :saving="loading"
    :title="isNote ? t('modal_note_delete') : t('detail_delete_title')"
    :description="isNote ? t('modal_note_delete_desc') : t('modal_delete_desc')"
  >
    <template #footer>
      <div class="flex justify-end gap-2">
        <UButton
          color="neutral"
          variant="outline"
          @click="
            () => {
              showDeleteConfirm = false
            }
          "
        >
          {{ t('detail_cancel') }}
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
          {{ t('detail_menu_delete') }}
        </UButton>
      </div>
    </template>
  </UiSaveModal>

  <!-- Schedule Modal -->
  <UModal
    v-if="showTimeModal"
    v-model:open="showTimeModal"
    :title="isNote ? t('modal_note_move') : t('detail_set_schedule')"
    :description="isNote ? t('modal_note_move_desc') : t('modal_schedule_desc')"
  >
    <template #body>
      <div class="flex flex-col gap-5">
        <div class="w-full">
          <label class="block text-sm font-medium mb-1.5 text-default">{{
            t('detail_scheduled_date')
          }}</label>
          <UInput
            v-model="timeForm.date"
            :aria-label="t('detail_scheduled_date')"
            type="date"
            :disabled="updatingTime"
            class="w-full"
          />
        </div>

        <div v-if="!isNote" class="w-full">
          <label class="block text-sm font-medium mb-1.5 text-default">{{
            t('detail_start_time')
          }}</label>
          <UInput
            v-model="timeForm.startTime"
            :aria-label="t('detail_start_time')"
            type="time"
            :disabled="updatingTime"
            class="w-full"
          />
        </div>

        <div class="flex justify-end pt-2 gap-2">
          <UButton
            color="neutral"
            variant="outline"
            @click="
              () => {
                showTimeModal = false
              }
            "
            >{{ t('detail_cancel') }}</UButton
          >
          <UButton
            color="primary"
            :loading="updatingTime"
            :disabled="!timeForm.date"
            @click="
              () => {
                void submitTime()
              }
            "
            >{{ isNote ? t('modal_note_move') : t('detail_update_schedule') }}</UButton
          >
        </div>
      </div>
    </template>
  </UModal>

  <!-- Edit Note Modal -->
  <UModal
    v-model:open="showNoteModal"
    :title="t('modal_note_edit')"
    :description="t('modal_note_edit_desc')"
  >
    <template #body>
      <div class="flex flex-col gap-5">
        <UFormField :label="t('modal_field_title')" required>
          <UInput v-model="noteForm.title" :disabled="savingNote" class="w-full" />
        </UFormField>
        <UFormField :label="t('modal_note_text')">
          <UTextarea
            v-model="noteForm.description"
            :disabled="savingNote"
            :rows="6"
            autoresize
            class="w-full"
          />
        </UFormField>
      </div>
    </template>
    <template #footer>
      <div class="flex w-full justify-end gap-2">
        <UButton
          color="neutral"
          variant="outline"
          :disabled="savingNote"
          @click="showNoteModal = false"
        >
          {{ t('detail_cancel') }}
        </UButton>
        <UButton :disabled="!noteForm.title.trim()" :loading="savingNote" @click="saveNote">
          {{ t('modal_note_save') }}
        </UButton>
      </div>
    </template>
  </UModal>
</template>

<script setup lang="ts">
  import { formatStressScore } from '~~/shared/training-load'
  import { isPlannedNote } from '~~/shared/planned-note'
  import { useTranslate } from '@tolgee/vue'

  import ManualWorkoutFields from '~/components/workouts/ManualWorkoutFields.vue'
  import WorkoutChart from '~/components/workouts/WorkoutChart.vue'
  import { useEnumLabel } from '~/composables/useEnumLabel'
  import { useManualWorkout } from '~/composables/useManualWorkout'
  import WorkoutRunChart from '~/components/workouts/WorkoutRunChart.vue'
  import WorkoutMessagesTimeline from '~/components/workouts/WorkoutMessagesTimeline.vue'
  import {
    normalizeStrengthBlocks,
    summarizeStrengthBlocks,
    type StrengthBlock,
    type StrengthBlockStep,
    type StrengthBlockType,
    type StrengthSetRow
  } from '~/utils/strengthWorkout'
  import { formatCompactDuration } from '~/utils/duration'
  import { localTimeInstant } from '~/utils/local-time'
  import { plannedWorkoutView } from '~/utils/planned-workout-view'
  import { isSkippedWorkout } from '~/utils/today-answer'
  import { createLatestRequest } from '~/utils/latest-request'
  import { pendingSyncTextKey } from '~/utils/planned-workout-sync'
  import { getSportSettingsForActivity } from '~/utils/sportSettings'
  import {
    getStructuredWorkoutPayload,
    getWorkoutChartPreference,
    resolveWorkoutChartSportSettings
  } from '~/utils/workoutChartContext'

  const { serverError } = useServerMessage()

  const { t } = useTranslate('planned-workout')
  const { t: tWorkout } = useTranslate('workout')
  const { formatLocalizedDate } = useLocalizedDate()

  const { units, distanceText, distanceValue, distanceUnit } = useDistanceUnits()

  const { timezone, localDay } = useAthleteDay()
  const { formatDate, formatDateUTC } = useFormat(timezone)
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
    completed: [plannedWorkoutId: string]
    deleted: [plannedWorkoutId: string]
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
  // A note has no page of its own: the workout page would read as an empty session.
  const isNote = computed(() => isPlannedNote(props.plannedWorkout || {}))
  const showViewDetails = computed(() => props.showViewDetails && !isNote.value)
  const showSaveToLibrary = computed(() => props.showSaveToLibrary)

  const loading = ref(false)
  const showWorkoutSelector = ref(false)
  const selectedWorkoutId = ref<string | null>(null)
  const availableWorkouts = ref<any[]>([])
  const loadingWorkouts = ref(false)
  const workoutsFailed = ref(false)
  const generating = ref(false)
  const updatingStrategy = ref(false)
  const showManualEntry = ref(false)
  const showTimeModal = ref(false)
  const updatingTime = ref(false)
  const timeForm = reactive({
    date: '',
    startTime: ''
  })
  const showNoteModal = ref(false)
  const savingNote = ref(false)
  const noteForm = reactive({ title: '', description: '' })
  /** The schedule that the form was opened with. */
  const seenSchedule = { date: '', startTime: '' }

  const fuelingStrategies = computed(() => [
    { label: t.value('modal_fuel_standard'), value: 'STANDARD' },
    { label: t.value('modal_fuel_low'), value: 'TRAIN_LOW' },
    { label: t.value('modal_fuel_high'), value: 'HIGH_CARB' }
  ])

  function formatScheduledDate(value: string | Date) {
    return formatLocalizedDate(value, {
      weekday: 'long',
      month: 'long',
      day: 'numeric',
      year: 'numeric',
      timeZone: 'UTC'
    })
  }

  const fuelingStrategy = computed({
    get: () => props.plannedWorkout?.fuelingStrategy || 'STANDARD',
    set: async (val) => {
      if (!props.plannedWorkout || val === props.plannedWorkout.fuelingStrategy) return

      updatingStrategy.value = true
      const id = props.plannedWorkout.id
      try {
        await $fetch<any, string & {}>(`${plannedWorkoutEndpointBase.value}/${id}`, {
          method: 'PATCH',
          body: { fuelingStrategy: val }
        })

        toast.add({
          title: t.value('detail_toast_strategy_updated'),
          description: t.value('modal_fueling_set', { strategy: val.replace('_', ' ') }),
          color: 'success'
        })

        emit('completed', id) // Trigger refresh
      } catch (error: any) {
        toast.add({
          title: t.value('detail_toast_update_failed'),
          description: serverError(error) || t.value('detail_toast_strategy_failed'),
          color: 'error'
        })
      } finally {
        updatingStrategy.value = false
      }
    }
  })

  const showDeleteConfirm = ref(false)
  const statusAction = ref<'complete' | 'skip'>('complete')
  const showStatusConfirm = ref(false)

  const workoutView = computed(() =>
    plannedWorkoutView(props.plannedWorkout?.type, props.plannedWorkout?.structuredWorkout)
  )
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
    const id = props.plannedWorkout.id
    try {
      await $fetch<any, string & {}>(`/api/workouts/planned/${id}/generate-structure`, {
        method: 'POST'
      })

      // Refresh planned workout data
      const updated = await $fetch<any, string & {}>(`/api/planned-workouts/${id}`)
      if (updated) {
        // We can't directly mutate props, so we might need a local copy or emit an event
        // For now, let's just refresh the parent
        emit('completed', id) // Using this to trigger refresh in parent
      }
    } catch (error: any) {
      console.error('Error generating workout structure:', error)
      toast.add({
        title: t.value('detail_generation_failed'),
        description: serverError(error) || t.value('detail_toast_generate_failed'),
        color: 'error',
        duration: 6000
      })
    } finally {
      generating.value = false
    }
  }

  const { activityTypeLabel } = useEnumLabel()

  const {
    draft: manualWorkout,
    values: manualWorkoutValues,
    errors: manualWorkoutErrors,
    isValid: isManualWorkoutValid,
    withEntryId,
    reset: resetManualWorkout
  } = useManualWorkout(() => props.plannedWorkout?.type)

  // Watch for workout selector opening
  watch(showWorkoutSelector, async (show) => {
    if (show && props.plannedWorkout) {
      await fetchAvailableWorkouts()
    }
  })

  function resetDialogs() {
    showWorkoutSelector.value = false
    selectedWorkoutId.value = null
    availableWorkouts.value = []
    workoutsFailed.value = false
    showManualEntry.value = false
    showDeleteConfirm.value = false
    showStatusConfirm.value = false
    showTimeModal.value = false
    showNoteModal.value = false
    resetManualWorkout()
  }

  // Reset state when modal closes
  watch(isOpen, (open) => {
    if (!open) resetDialogs()
  })

  // A confirmation or form belongs to the workout it was opened for
  watch(() => props.plannedWorkout?.id, resetDialogs)

  /** Closes the modal unless it shows another workout by now. */
  function closeModalFor(plannedWorkoutId: string) {
    if (props.plannedWorkout?.id === plannedWorkoutId) closeModal()
  }

  function cancelManualEntry() {
    showManualEntry.value = false
    showWorkoutSelector.value = true
    resetManualWorkout()
  }

  const workoutChoices = createLatestRequest(() => props.plannedWorkout?.id)

  async function fetchAvailableWorkouts() {
    if (!props.plannedWorkout) return

    const isLatest = workoutChoices.begin()
    loadingWorkouts.value = true
    workoutsFailed.value = false
    try {
      const date = new Date(props.plannedWorkout.date).toISOString().split('T')[0]
      const response = await $fetch<any[], string & {}>(`/api/workouts/by-date?date=${date}`)
      if (isLatest()) availableWorkouts.value = response
    } catch (error) {
      console.error('Error fetching workouts:', error)
      if (isLatest()) {
        availableWorkouts.value = []
        workoutsFailed.value = true
      }
    } finally {
      if (isLatest()) loadingWorkouts.value = false
    }
  }

  function selectWorkout(workoutId: string) {
    selectedWorkoutId.value = workoutId
  }

  async function markComplete() {
    if (!selectedWorkoutId.value || !props.plannedWorkout) return

    loading.value = true
    const id = props.plannedWorkout.id
    const selected = availableWorkouts.value.find((w) => w.id === selectedWorkoutId.value)
    try {
      await $fetch<any, string & {}>(`/api/planned-workouts/${id}/complete`, {
        method: 'POST',
        body: {
          workoutId: selectedWorkoutId.value,
          // The link the list showed: one made elsewhere since must not be replaced unseen
          ...(selected?.plannedWorkoutId
            ? { expectedPlannedWorkoutId: selected.plannedWorkoutId }
            : { expectUnlinked: true })
        }
      })

      emit('completed', id)
      closeModalFor(id)
    } catch (error: any) {
      console.error('Error marking complete:', error)
      toast.add({
        title: t.value('modal_error'),
        description: serverError(error) || t.value('modal_complete_failed'),
        color: 'error'
      })
      // The list is out of date: show the links as they are now before another try
      if (error?.statusCode === 409 && props.plannedWorkout?.id === id) {
        selectedWorkoutId.value = null
        await fetchAvailableWorkouts()
      }
    } finally {
      loading.value = false
    }
  }

  const isOnFutureDay = computed(
    () =>
      Boolean(props.plannedWorkout?.date) && new Date(props.plannedWorkout.date) > localDay.value
  )

  /** Takes back "Mark as done" of a workout without an activity. */
  async function undoCompletion() {
    if (!props.plannedWorkout) return

    loading.value = true
    const id = props.plannedWorkout.id
    try {
      await $fetch<any, string & {}>(`/api/planned-workouts/${id}/reopen`, { method: 'POST' })
      emit('completed', id)
      closeModalFor(id)
    } catch (error: any) {
      toast.add({
        title: t.value('modal_error'),
        description: serverError(error) || t.value('modal_undo_done_failed'),
        color: 'error'
      })
    } finally {
      loading.value = false
    }
  }

  function confirmStatusChange(action: 'complete' | 'skip' = 'complete') {
    if (!props.plannedWorkout) return
    statusAction.value = action
    showStatusConfirm.value = true
  }

  async function saveStatusChange() {
    if (!props.plannedWorkout) return

    const action = statusAction.value
    loading.value = true
    const id = props.plannedWorkout.id
    try {
      await $fetch<any, string & {}>(`/api/planned-workouts/${id}/${action}`, {
        method: 'POST',
        timeout: 60_000,
        body: action === 'complete' ? {} : undefined
      })

      if (props.plannedWorkout?.id === id) showStatusConfirm.value = false
      emit('completed', id)
      closeModalFor(id)
    } catch (error: any) {
      toast.add({
        title: t.value('modal_error'),
        description:
          serverError(error) ||
          t.value(action === 'skip' ? 'modal_skip_failed' : 'modal_complete_failed'),
        color: 'error'
      })
    } finally {
      loading.value = false
    }
  }

  async function createManualWorkout() {
    if (!isManualWorkoutValid.value || !props.plannedWorkout) return

    // Planned dates are calendar days. With a planned start time, send that moment; without one,
    // send the day so the server applies the user's timezone.
    const day = formatDateUTC(props.plannedWorkout.date, 'yyyy-MM-dd')
    const startTime = props.plannedWorkout.startTime
    let date = day
    if (/^\d{2}:\d{2}$/.test(startTime || '')) {
      const instant = localTimeInstant(day, `${startTime}:00`, timezone.value)
      if (!instant) {
        toast.add({
          title: t.value('modal_error'),
          description: tWorkout.value('log_skipped_time'),
          color: 'error'
        })
        return
      }
      date = instant.toISOString()
    }

    loading.value = true
    const id = props.plannedWorkout.id
    try {
      await $fetch<any, string & {}>('/api/workouts/manual', {
        method: 'POST',
        body: withEntryId({
          ...manualWorkoutValues.value,
          type: props.plannedWorkout.type || 'Activity',
          date,
          plannedWorkoutId: id
        })
      })

      emit('completed', id)
      closeModalFor(id)
    } catch (error: any) {
      console.error('Error creating manual workout:', error)
      toast.add({
        title: t.value('modal_error'),
        description: serverError(error) || t.value('modal_create_failed'),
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
    const id = props.plannedWorkout.id
    try {
      const response = await $fetch<any, string & {}>(`${plannedWorkoutEndpointBase.value}/${id}`, {
        method: 'DELETE',
        timeout: 60_000
      })

      if (response?.syncStatus === 'pending') {
        toast.add({
          title: t.value(isNote.value ? 'modal_note_deleted' : 'detail_toast_deleted'),
          description: t.value('toast_removal_pending_desc'),
          color: 'warning'
        })
      }
      if (props.plannedWorkout?.id === id) showDeleteConfirm.value = false
      emit('deleted', id)
      closeModalFor(id)
    } catch (error: any) {
      console.error('Error deleting planned workout:', error)
      toast.add({
        title: t.value('modal_error'),
        description:
          serverError(error) ||
          t.value(isNote.value ? 'modal_note_delete_failed' : 'modal_delete_failed'),
        color: 'error'
      })
    } finally {
      loading.value = false
    }
  }

  function closeModal() {
    isOpen.value = false
  }

  function openNoteModal() {
    noteForm.title = props.plannedWorkout?.title || ''
    noteForm.description = props.plannedWorkout?.description || ''
    showNoteModal.value = true
  }

  async function saveNote() {
    const title = noteForm.title.trim()
    if (!props.plannedWorkout?.id || !title) return
    savingNote.value = true
    const id = props.plannedWorkout.id
    try {
      const response = await $fetch<any, string & {}>(`${plannedWorkoutEndpointBase.value}/${id}`, {
        method: 'PATCH',
        // The form is locked while it saves
        timeout: 60_000,
        body: { title, description: noteForm.description.trim() }
      })
      const pendingKey = pendingSyncTextKey(response)
      toast.add({
        title: t.value('modal_note_saved'),
        description: pendingKey ? t.value(pendingKey) : undefined,
        color: pendingKey ? 'warning' : 'success'
      })
      if (props.plannedWorkout?.id === id) showNoteModal.value = false
      emit('completed', id) // Refresh parent data
    } catch (error: any) {
      toast.add({
        title: t.value('modal_note_save_failed'),
        description: serverError(error),
        color: 'error'
      })
    } finally {
      savingNote.value = false
    }
  }

  function openTimeModal() {
    timeForm.date = props.plannedWorkout?.date
      ? formatDateUTC(props.plannedWorkout.date, 'yyyy-MM-dd')
      : ''
    timeForm.startTime = props.plannedWorkout?.startTime || ''
    Object.assign(seenSchedule, timeForm)
    showTimeModal.value = true
  }

  async function submitTime() {
    if (!props.plannedWorkout?.id) return
    updatingTime.value = true
    const id = props.plannedWorkout.id
    const note = isNote.value
    try {
      const response = await $fetch<any, string & {}>(`${plannedWorkoutEndpointBase.value}/${id}`, {
        method: 'PATCH',
        // The form is locked while it saves
        timeout: 60_000,
        body: {
          date: timeForm.date,
          startTime: timeForm.startTime,
          sourceDate: seenSchedule.date || undefined,
          sourceStartTime: seenSchedule.startTime
        }
      })
      const pendingKey = pendingSyncTextKey(response)

      // Update local state (since plannedWorkout is a prop, we need to notify parent or have a local copy)
      // The parent activities.vue refreshes on 'completed' emit, but that's a bit heavy.
      // However, PlannedWorkoutModal uses the prop directly.
      // Many other actions here call emit('completed', id) to trigger a parent refresh.
      toast.add({
        title: t.value(note ? 'modal_note_moved' : 'detail_toast_schedule_updated'),
        description:
          note && !pendingKey
            ? undefined
            : t.value(pendingKey ?? 'detail_toast_schedule_updated_desc'),
        color: pendingKey ? 'warning' : 'success'
      })
      if (props.plannedWorkout?.id === id) showTimeModal.value = false
      emit('completed', id) // Refresh parent data
    } catch (error: any) {
      toast.add({
        title: t.value('detail_toast_update_failed'),
        description:
          serverError(error) ||
          t.value(note ? 'modal_note_move_failed' : 'detail_toast_schedule_failed'),
        color: 'error'
      })
      // The view is out of date, so another try from it would fail as well.
      if (error?.statusCode === 409) {
        emit('completed', id)
        closeModalFor(id)
      }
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
    if (seconds < 60) return formatCompactDuration(seconds)
    const h = Math.floor(seconds / 3600)
    const m = Math.floor((seconds % 3600) / 60)

    if (h > 0) {
      return `${h}h ${m}m`
    }
    return `${m}m`
  }

  function strengthBlockTypeLabel(value: StrengthBlockType) {
    if (value === 'warmup') return t.value('strength_block_warmup')
    if (value === 'cooldown') return t.value('strength_block_cooldown')
    if (value === 'superset') return t.value('strength_block_superset')
    if (value === 'circuit') return t.value('strength_block_circuit')
    return t.value('strength_block_single')
  }

  function alphabet(index: number) {
    return String.fromCharCode(97 + (index % 26))
  }

  function formatStrengthSet(step: StrengthBlockStep, setRow: StrengthSetRow) {
    const parts = [t.value('modal_set_number', { number: setRow.index })]

    if (setRow.value) {
      parts.push(formatStrengthSetValue(step.prescriptionMode, setRow.value, t.value))
    }

    if (setRow.loadValue) {
      parts.push(`@ ${formatStrengthLoad(step.loadMode, setRow.loadValue, t.value)}`)
    }
    if (setRow.restOverride) parts.push(t.value('modal_set_rest', { value: setRow.restOverride }))

    return parts.join(' • ')
  }
</script>
