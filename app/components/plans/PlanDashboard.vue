<template>
  <div class="space-y-3 sm:space-y-6">
    <!-- Header / Overview -->
    <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-3 sm:gap-4">
      <div>
        <h2 class="text-lg font-semibold text-highlighted">
          {{ plan.goal?.title || plan.name || t('dashboard_untitled') }}
        </h2>
        <div class="flex items-center gap-2 text-muted mt-1">
          <UIcon name="i-heroicons-calendar" class="w-4 h-4" />
          <span>{{ t('dashboard_target', { date: formatTargetDate(plan.targetDate) }) }}</span>
          <span class="text-xs px-2 py-0.5 bg-primary/10 text-primary rounded-full">{{
            enumLabel(plan.strategy)
          }}</span>
        </div>
      </div>
      <div
        class="flex flex-row sm:flex-col items-center sm:items-end justify-between sm:justify-end w-full sm:w-auto border-t sm:border-t-0 border-default pt-3 sm:pt-0"
      >
        <div class="flex flex-col items-start sm:items-end">
          <div class="text-sm text-muted">{{ t('dashboard_current_phase') }}</div>
          <div class="font-semibold text-lg text-primary">
            {{ currentBlock?.name || t('dashboard_prep') }}
          </div>
        </div>
        <div class="flex gap-2 justify-end mt-0 sm:mt-1">
          <UButton
            :aria-label="t('dashboard_overview')"
            size="xs"
            color="neutral"
            variant="ghost"
            icon="i-heroicons-list-bullet"
            @click="
              () => {
                showOverview = true
              }
            "
          >
            <span class="hidden sm:inline">{{ t('dashboard_overview') }}</span>
          </UButton>
          <UButton
            :aria-label="t('dashboard_edit_structure')"
            size="xs"
            color="primary"
            variant="ghost"
            icon="i-heroicons-squares-plus"
            @click="
              () => {
                showTimelineEditor = true
              }
            "
          >
            <span class="hidden sm:inline">{{ t('dashboard_edit_structure') }}</span>
          </UButton>
          <UButton
            :aria-label="t('dashboard_adapt')"
            size="xs"
            color="neutral"
            variant="ghost"
            icon="i-heroicons-adjustments-horizontal"
            @click="
              () => {
                showAdaptModal = true
              }
            "
          >
            <span class="hidden sm:inline">{{ t('dashboard_adapt') }}</span>
          </UButton>
          <UButton
            v-if="!plan.isTemplate && !plan.hasBeenSavedAsTemplate"
            :aria-label="t('dashboard_save')"
            size="xs"
            color="neutral"
            variant="ghost"
            icon="i-heroicons-bookmark"
            @click="
              () => {
                showSaveTemplateModal = true
              }
            "
          >
            <span class="hidden sm:inline">{{ t('dashboard_save') }}</span>
          </UButton>
          <UButton
            :aria-label="$t({ key: 'a11y_delete', ns: 'common' })"
            size="xs"
            color="error"
            variant="ghost"
            icon="i-heroicons-trash"
            @click="
              () => {
                showAbandonModal = true
              }
            "
          />
        </div>
      </div>
    </div>

    <!-- Abandon Plan Modal -->
    <UModal
      v-model:open="showAbandonModal"
      :title="t('dashboard_abandon_title')"
      :description="t('dashboard_abandon_description')"
    >
      <template #body>
        <div class="p-6 space-y-4">
          <div
            class="bg-red-50 dark:bg-red-900/20 p-4 rounded-lg text-sm text-red-800 dark:text-red-200 flex gap-3"
          >
            <UIcon name="i-heroicons-exclamation-triangle" class="w-5 h-5 flex-shrink-0" />
            <div>
              <p class="font-semibold">{{ t('dashboard_cannot_undo') }}</p>
              <p class="mt-1">
                {{ t('dashboard_abandon_warning') }}
              </p>
            </div>
          </div>

          <div class="flex justify-end gap-2 mt-4">
            <UButton
              color="neutral"
              variant="ghost"
              @click="
                () => {
                  showAbandonModal = false
                }
              "
              >{{ t('dashboard_cancel') }}</UButton
            >
            <UButton
              color="error"
              :loading="abandoning"
              @click="
                () => {
                  void confirmAbandon()
                }
              "
              >{{ t('dashboard_abandon_plan') }}</UButton
            >
          </div>
        </div>
      </template>
    </UModal>

    <!-- Save Template Modal -->
    <UModal
      v-model:open="showSaveTemplateModal"
      :title="t('dashboard_save_template_title')"
      :description="t('dashboard_save_template_description')"
    >
      <template #body>
        <div class="p-6 space-y-4">
          <p class="text-sm text-muted">{{ t('dashboard_save_template_hint') }}</p>
          <UFormField :label="t('dashboard_template_name')" required>
            <UInput
              v-model="templateName"
              :placeholder="t('dashboard_template_name_placeholder')"
              class="w-full"
            />
          </UFormField>
          <UFormField :label="t('dashboard_description_label')">
            <UTextarea
              v-model="templateDescription"
              :placeholder="t('dashboard_notes_placeholder')"
              class="w-full"
            />
          </UFormField>

          <div class="flex justify-end gap-2 mt-4">
            <UButton
              color="neutral"
              variant="ghost"
              @click="
                () => {
                  showSaveTemplateModal = false
                }
              "
              >{{ t('dashboard_cancel') }}</UButton
            >
            <UButton
              color="primary"
              :loading="savingTemplate"
              @click="
                () => {
                  void saveTemplate()
                }
              "
              >{{ t('dashboard_save') }}</UButton
            >
          </div>
        </div>
      </template>
    </UModal>

    <!-- Plan Structure Editor Modal -->
    <UModal
      v-model:open="showTimelineEditor"
      :title="t('dashboard_edit_plan_structure')"
      :ui="{ content: 'sm:max-w-2xl' }"
      :description="t('dashboard_edit_structure_description')"
    >
      <template #body>
        <div class="p-4 sm:p-6">
          <PlanTimelineEditor
            :plan-id="plan.id"
            :blocks="plan.blocks"
            :start-date="plan.startDate"
            @save="onStructureSaved"
            @cancel="showTimelineEditor = false"
          />
        </div>
      </template>
    </UModal>

    <UModal
      v-model:open="showAdaptModal"
      :title="t('dashboard_adapt_title')"
      :description="t('dashboard_adapt_description')"
      :ui="{ content: 'max-w-3xl' }"
    >
      <template #body>
        <div class="p-6 space-y-4">
          <p class="text-sm text-muted">
            {{ t('dashboard_adapt_intro') }}
          </p>

          <div class="grid grid-cols-1 gap-3">
            <UButton
              block
              variant="outline"
              color="primary"
              icon="i-heroicons-forward"
              :loading="adapting === 'RECALCULATE_WEEK'"
              @click="
                () => {
                  void adaptPlan('RECALCULATE_WEEK')
                }
              "
            >
              {{ t('dashboard_recalculate_week') }}
            </UButton>
            <p class="text-2xs text-muted text-center px-4">
              {{ t('dashboard_recalculate_hint') }}
            </p>

            <UButton
              block
              variant="outline"
              color="primary"
              icon="i-heroicons-arrow-right-circle"
              :loading="adapting === 'PUSH_FORWARD'"
              @click="
                () => {
                  void adaptPlan('PUSH_FORWARD')
                }
              "
            >
              {{ t('dashboard_push_forward') }}
            </UButton>
            <p class="text-2xs text-muted text-center px-4">
              {{ t('dashboard_push_forward_hint') }}
            </p>
          </div>

          <PlanSettingsForm
            :plan="plan"
            :can-regenerate="!!blockToRegenerate && !generatingWorkouts && !isGenerating"
            class="border-t border-default pt-5"
            @saved="handleSettingsSaved"
          />
        </div>
      </template>
    </UModal>

    <!-- Plan with AI Modal -->
    <PlanAIModal
      v-model="showAIPlanModal"
      :loading="generatingWorkouts"
      :week-label="
        selectedWeek
          ? t('dashboard_week_label', {
              number: selectedWeek.weekNumber,
              start: formatShortDay(selectedWeek.startDate),
              end: formatShortDay(selectedWeek.endDate)
            })
          : undefined
      "
      :start-date="selectedWeek?.startDate"
      :end-date="selectedWeek?.endDate"
      @generate="generatePlanWithAI"
    />

    <!-- Plan Overview Modal -->
    <PlanOverviewModal v-model:open="showOverview" :plan="plan" />

    <!-- Plan Timeline (Proportional) -->
    <div class="space-y-2">
      <div class="flex justify-between items-end px-1">
        <h3 class="text-base font-semibold text-highlighted">
          {{ t('dashboard_season_timeline') }}
        </h3>
        <div class="text-xs text-muted">
          {{ t('dashboard_weeks_total', { count: totalWeeksInPlan }) }}
        </div>
      </div>

      <div
        class="relative w-full h-14 bg-elevated/50 rounded-xl overflow-hidden flex shadow-inner border border-default group/timeline"
      >
        <div
          v-for="block in plan.blocks"
          :key="block.id"
          class="h-full relative border-r last:border-r-0 border-default/50 transition-all cursor-pointer group bg-default/40 hover:bg-default/60"
          :style="{ flex: block.durationWeeks }"
          :class="[selectedBlockId === block.id ? 'z-10' : '']"
          @click="
            () => {
              selectedBlockId = block.id
            }
          "
        >
          <!-- Content Container (Side-by-side) -->
          <div class="absolute inset-0 flex items-center justify-between px-2 pb-2">
            <!-- Text Info -->
            <div class="flex flex-col min-w-0 justify-center">
              <span
                class="text-xs font-semibold truncate"
                :class="
                  selectedBlockId === block.id
                    ? 'text-primary-600 dark:text-primary-400'
                    : 'text-toned'
                "
              >
                {{ block.name.split(' ')[0] }}
              </span>
              <span class="text-2xs font-semibold text-muted tabular-nums">
                {{ t('dashboard_weeks_short', { count: block.durationWeeks }) }}
              </span>
            </div>

            <!-- Sparkline Rhythm -->
            <div
              class="flex items-end gap-0.5 h-6 self-center opacity-60 group-hover:opacity-100 transition-opacity"
            >
              <div
                v-for="w in block.durationWeeks"
                :key="w"
                class="w-1 rounded-t-sm"
                :style="{
                  height:
                    w % (block.recoveryWeekIndex || 4) === 0
                      ? '4px'
                      : 6 + (w % (block.recoveryWeekIndex || 4)) * 2 + 'px',
                  backgroundColor:
                    w % (block.recoveryWeekIndex || 4) === 0
                      ? 'rgba(16, 185, 129, 0.6)'
                      : 'rgba(59, 130, 246, 0.5)'
                }"
              />
            </div>
          </div>

          <!-- Bottom Accent Bar -->
          <div
            class="absolute bottom-0 left-0 right-0 transition-all duration-300"
            :style="{
              backgroundColor: getBlockTypeColor(block.type),
              height: selectedBlockId === block.id ? '6px' : '4px'
            }"
            :class="
              selectedBlockId === block.id ? 'opacity-100' : 'opacity-60 group-hover:opacity-100'
            "
          />

          <!-- Selection Glow -->
          <div
            v-if="selectedBlockId === block.id"
            class="absolute inset-0 ring-2 ring-inset ring-primary-500/20 pointer-events-none"
          />
        </div>

        <!-- Event Markers -->
        <template v-for="event in eventMarkers" :key="event.id">
          <div
            class="absolute bottom-1 w-px z-20 pointer-events-auto shadow-sm group/event transition-all duration-300"
            :style="{
              left: `${event.position}%`,
              top: '30px',
              backgroundColor:
                event.priority === 'A' ? '#fbbf24' : event.priority === 'B' ? '#94a3b8' : '#cd7f32'
            }"
          >
            <div
              class="absolute -top-1 left-1/2 -translate-x-1/2 w-2 h-2 rounded-full border border-white dark:border-gray-900 shadow-sm transition-transform group-hover/timeline:scale-110"
              :style="{
                backgroundColor:
                  event.priority === 'A'
                    ? '#fbbf24'
                    : event.priority === 'B'
                      ? '#94a3b8'
                      : '#cd7f32'
              }"
            />
            <!-- Hover Label -->
            <div
              class="absolute -top-6 left-1/2 -translate-x-1/2 opacity-0 group-hover/timeline:opacity-100 transition-all duration-300 pointer-events-none"
            >
              <div
                class="text-2xs text-white px-1.5 py-0.5 rounded shadow-sm font-semibold whitespace-nowrap"
                :style="{
                  backgroundColor:
                    event.priority === 'A'
                      ? '#fbbf24'
                      : event.priority === 'B'
                        ? '#94a3b8'
                        : '#cd7f32'
                }"
              >
                {{ event.priority || t('dashboard_event') }}: {{ event.title }}
              </div>
            </div>
          </div>
        </template>

        <!-- "Now" indicator overlay -->
        <div
          v-if="currentBlockPosition !== null"
          class="absolute bottom-1 w-[1.5px] bg-blue-600 dark:bg-blue-500 z-30 transition-all duration-300"
          :style="{
            left: `${currentBlockPosition}%`,
            top: '30px'
          }"
        >
          <div
            class="absolute -top-1 left-1/2 -translate-x-1/2 w-2 h-2 bg-blue-600 dark:bg-blue-500 rounded-full border border-white dark:border-gray-900"
          />
          <!-- Hover Label -->
          <div
            class="absolute -top-6 left-1/2 -translate-x-1/2 opacity-0 group-hover/timeline:opacity-100 transition-opacity duration-200 pointer-events-none"
          >
            <div
              class="bg-blue-600 text-2xs text-white px-1.5 py-0.5 rounded shadow-sm font-semibold whitespace-nowrap"
            >
              {{ t('dashboard_today') }}
            </div>
          </div>
        </div>
      </div>
    </div>

    <!-- Active Week View -->
    <div v-if="selectedBlock" class="bg-default rounded-lg shadow border border-default">
      <!-- Header -->
      <div
        class="p-3 sm:p-4 border-b border-default flex flex-col sm:flex-row justify-between items-start sm:items-center gap-3 sm:gap-4"
      >
        <h3 class="text-base font-semibold text-highlighted">
          {{ t('dashboard_block_overview', { name: selectedBlock.name }) }}
        </h3>

        <div
          v-if="selectedBlock.weeks?.length > 0"
          class="flex flex-wrap gap-2 w-full sm:w-auto items-center"
        >
          <UTooltip :text="t('dashboard_independent_tooltip')">
            <UButton
              :color="showIndependentWorkouts ? 'primary' : 'neutral'"
              variant="ghost"
              size="xs"
              class="sm:flex-none justify-center"
              :loading="fetchingIndependent"
              @click="
                () => {
                  showIndependentWorkouts = !showIndependentWorkouts
                }
              "
            >
              <template #leading>
                <UIcon
                  :name="showIndependentWorkouts ? 'i-heroicons-eye' : 'i-heroicons-eye-slash'"
                  class="w-4 h-4"
                />
              </template>
              <span class="hidden sm:inline ml-1">{{ t('dashboard_independent') }}</span>
            </UButton>
          </UTooltip>
          <UButton
            size="xs"
            color="primary"
            variant="soft"
            class="sm:flex-none justify-center"
            @click="
              () => {
                showAIPlanModal = true
              }
            "
          >
            <template #leading>
              <UIcon name="i-heroicons-sparkles" class="w-4 h-4" />
            </template>
            <span class="hidden sm:inline ml-1">{{ t('dashboard_plan_with_ai') }}</span>
          </UButton>
          <div class="flex overflow-x-auto pb-1 sm:pb-0 gap-1 flex-1 sm:flex-none">
            <UButton
              v-for="week in selectedBlock.weeks"
              :key="week.id"
              size="xs"
              :variant="selectedWeekId === week.id ? 'solid' : 'ghost'"
              class="whitespace-nowrap"
              @click="
                () => {
                  selectedWeekId = week.id
                }
              "
            >
              {{ t('dashboard_week_number', { number: week.weekNumber }) }}
            </UButton>
          </div>
        </div>
      </div>

      <div class="p-3 sm:p-4">
        <!-- 1. Case: Block has NO weeks (Failure or corrupted state) -->
        <div
          v-if="!selectedBlock.weeks || selectedBlock.weeks.length === 0"
          class="py-12 text-center space-y-4"
        >
          <div
            class="inline-flex items-center justify-center w-16 h-16 rounded-full bg-amber-50 dark:bg-amber-900/20 text-amber-500 mb-2"
          >
            <UIcon name="i-heroicons-exclamation-circle" class="w-10 h-10" />
          </div>
          <div>
            <h4 class="text-sm font-semibold text-highlighted">
              {{ t('dashboard_empty_phase') }}
            </h4>
            <p class="text-sm text-muted max-w-xs mx-auto mt-1">
              {{ t('dashboard_empty_phase_description') }}
            </p>
          </div>
          <UButton
            size="lg"
            color="primary"
            icon="i-heroicons-sparkles"
            :loading="generatingWorkouts"
            @click="
              () => {
                void generateWorkoutsForBlock()
              }
            "
          >
            {{ t('dashboard_initialize_phase') }}
          </UButton>
        </div>

        <!-- 2. Case: Block has weeks, show Active Week -->
        <div v-else-if="selectedWeek" class="space-y-3 sm:space-y-4">
          <!-- Week Stats (Interactive Tuning) -->
          <div class="grid grid-cols-2 sm:grid-cols-4 gap-2 sm:gap-4 mb-3 sm:mb-4">
            <!-- 1. Focus Tuning -->
            <UPopover :ui="{ content: 'w-64 p-4' }">
              <div
                class="p-3 bg-muted rounded-lg cursor-pointer hover:ring-1 hover:ring-primary-500/50 transition-all group"
              >
                <div class="flex justify-between items-center mb-0.5">
                  <div class="text-xs font-medium text-muted">
                    {{ t('dashboard_focus') }}
                  </div>
                  <UIcon
                    name="i-heroicons-pencil"
                    class="w-3 h-3 text-primary-500 opacity-0 group-hover:opacity-100"
                  />
                </div>
                <div class="font-semibold text-sm sm:text-base truncate">
                  {{ selectedWeek.focusLabel || selectedWeek.focus || selectedBlock.primaryFocus }}
                </div>
              </div>

              <template #content>
                <div class="space-y-3">
                  <div class="font-medium text-xs text-muted">
                    {{ t('dashboard_change_week_focus') }}
                  </div>
                  <USelect
                    :model-value="selectedWeek.focusKey || selectedWeek.focus"
                    :items="focusOptions"
                    value-key="value"
                    size="sm"
                    class="w-full"
                    @update:model-value="updateWeekFocus"
                  />
                  <p class="text-2xs text-muted leading-tight">
                    {{ t('dashboard_focus_hint') }}
                  </p>
                </div>
              </template>
            </UPopover>

            <!-- 2. Volume Tuning -->
            <UPopover :ui="{ content: 'w-48 p-4' }">
              <div
                class="p-3 bg-muted rounded-lg cursor-pointer hover:ring-1 hover:ring-primary-500/50 transition-all group"
              >
                <div class="flex justify-between items-center mb-0.5">
                  <div class="text-xs font-medium text-muted">
                    {{ t('dashboard_volume') }}
                  </div>
                  <UIcon
                    name="i-heroicons-pencil"
                    class="w-3 h-3 text-primary-500 opacity-0 group-hover:opacity-100"
                  />
                </div>
                <div class="font-semibold text-sm sm:text-base tabular-nums">
                  {{ Math.round((selectedWeek.volumeTargetMinutes / 60) * 10) / 10 }}h
                </div>
              </div>

              <template #content>
                <div class="space-y-3">
                  <div class="font-medium text-xs text-muted">
                    {{ t('dashboard_target_hours') }}
                  </div>
                  <div class="flex items-center gap-2">
                    <UInput
                      :model-value="Math.round((selectedWeek.volumeTargetMinutes / 60) * 10) / 10"
                      type="number"
                      step="0.5"
                      min="0"
                      size="sm"
                      class="flex-1"
                      :model-modifiers="{ lazy: true }"
                      @update:model-value="updateWeekVolume"
                    />
                    <span class="text-xs font-semibold text-muted">{{
                      t('dashboard_hours_unit')
                    }}</span>
                  </div>
                </div>
              </template>
            </UPopover>

            <!-- 3. TSS Tuning -->
            <UPopover :ui="{ content: 'w-48 p-4' }">
              <div
                class="p-3 bg-muted rounded-lg cursor-pointer hover:ring-1 hover:ring-primary-500/50 transition-all group"
              >
                <div class="flex justify-between items-center mb-0.5">
                  <div class="text-xs font-medium text-muted">TSS</div>
                  <UIcon
                    name="i-heroicons-pencil"
                    class="w-3 h-3 text-primary-500 opacity-0 group-hover:opacity-100"
                  />
                </div>
                <div class="font-semibold text-sm sm:text-base tabular-nums">
                  {{ selectedWeek.tssTarget }}
                </div>
              </div>

              <template #content>
                <div class="space-y-3">
                  <div class="font-medium text-xs text-muted">
                    {{ t('dashboard_target_tss') }}
                  </div>
                  <UInput
                    :model-value="selectedWeek.tssTarget"
                    type="number"
                    min="0"
                    size="sm"
                    class="w-full"
                    :model-modifiers="{ lazy: true }"
                    @update:model-value="updateWeekTss"
                  />
                </div>
              </template>
            </UPopover>

            <!-- 4. Type Tuning -->
            <div
              class="p-3 bg-muted rounded-lg cursor-pointer hover:ring-1 hover:ring-primary-500/50 transition-all group select-none"
              @click="
                () => {
                  void toggleWeekRecovery()
                }
              "
            >
              <div class="flex justify-between items-center mb-0.5">
                <div class="text-xs font-medium text-muted">
                  {{ t('dashboard_type') }}
                </div>
                <UIcon
                  name="i-heroicons-arrows-right-left"
                  class="w-3 h-3 text-primary-500 opacity-0 group-hover:opacity-100"
                />
              </div>
              <div
                class="font-semibold text-sm sm:text-base"
                :class="
                  selectedWeek.isRecovery
                    ? 'text-green-500'
                    : 'text-primary-600 dark:text-primary-400'
                "
              >
                {{ selectedWeek.isRecovery ? t('dashboard_recovery') : t('dashboard_training') }}
              </div>
            </div>
          </div>

          <div class="flex items-center gap-2 text-xs text-muted mb-2 px-1">
            <UIcon name="i-heroicons-information-circle" class="w-4 h-4" />
            <span>{{ t('dashboard_drag_tip') }}</span>
          </div>

          <!-- Workouts Table (Desktop) -->
          <div class="hidden sm:block overflow-x-auto">
            <table class="w-full text-sm">
              <thead class="bg-muted text-muted">
                <tr>
                  <th class="w-8" />
                  <th class="px-4 py-2 text-left w-10" />
                  <th class="px-4 py-2 text-left">{{ t('dashboard_day') }}</th>
                  <th class="px-4 py-2 text-left">{{ t('dashboard_workout') }}</th>
                  <th class="px-4 py-2 text-left">{{ t('dashboard_targets') }}</th>
                  <th class="px-4 py-2 text-center">
                    <div class="flex items-center justify-center gap-1">
                      <UIcon
                        name="i-heroicons-chart-bar"
                        class="w-4 h-4 inline"
                        :title="t('dashboard_structured_workout')"
                      />
                      <UButton
                        v-if="visibleWorkouts.some((w: any) => !w.structuredWorkout)"
                        size="xs"
                        color="primary"
                        variant="ghost"
                        icon="i-heroicons-sparkles"
                        :title="t('dashboard_generate_all_structure')"
                        :loading="generatingAllStructures"
                        @click="
                          () => {
                            void generateAllStructureForWeek()
                          }
                        "
                      />
                    </div>
                  </th>
                  <th class="px-4 py-2 text-right">{{ t('dashboard_status') }}</th>
                  <th class="w-10 px-2 py-2" />
                </tr>
              </thead>
              <tbody class="divide-y divide-default">
                <tr
                  v-for="workout in visibleWorkouts"
                  :key="workout.id"
                  class="hover:bg-muted/50 cursor-pointer transition-colors group"
                  draggable="true"
                  :class="{
                    'opacity-50': draggingId === workout.id,
                    'bg-independent-stripes': workout.isIndependent,
                    'opacity-60 text-muted': workout.type === 'Rest'
                  }"
                  @dragstart="onDragStart($event, workout)"
                  @dragover.prevent
                  @drop="onDrop($event, workout)"
                  @click="
                    () => {
                      void navigateToWorkout(workout.id)
                    }
                  "
                >
                  <td class="pl-2 text-center cursor-move text-dimmed group-hover:text-muted">
                    <UTooltip v-if="workout.isIndependent" :text="t('dashboard_link_to_plan')">
                      <UButton
                        :aria-label="t('dashboard_link_to_plan')"
                        :icon="
                          hoveredLinkId === workout.id
                            ? 'i-heroicons-link'
                            : 'i-heroicons-link-slash'
                        "
                        color="neutral"
                        variant="ghost"
                        size="xs"
                        @mouseenter="hoveredLinkId = workout.id"
                        @mouseleave="hoveredLinkId = null"
                        @click.stop="linkWorkout(workout)"
                      />
                    </UTooltip>
                    <UTooltip v-else :text="t('dashboard_unlink_from_plan')">
                      <UButton
                        :aria-label="t('dashboard_unlink_from_plan')"
                        :icon="
                          hoveredLinkId === workout.id
                            ? 'i-heroicons-link-slash'
                            : 'i-heroicons-link'
                        "
                        color="neutral"
                        variant="ghost"
                        size="xs"
                        @mouseenter="hoveredLinkId = workout.id"
                        @mouseleave="hoveredLinkId = null"
                        @click.stop="unlinkWorkout(workout)"
                      />
                    </UTooltip>
                  </td>
                  <td
                    class="px-4 py-3 text-center border-l-4"
                    :class="getSportColorClass(workout.type)"
                  >
                    <UIcon
                      :name="getWorkoutIcon(workout.type)"
                      class="w-5 h-5"
                      :class="getIconColorClass(workout.type)"
                    />
                  </td>
                  <td class="px-4 py-3 font-medium hidden sm:table-cell">
                    {{ formatDay(workout.date) }}
                  </td>
                  <td class="px-4 py-3">
                    <div class="font-semibold">{{ workout.title }}</div>
                    <div class="text-xs text-muted">{{ formatActivityType(workout.type) }}</div>
                  </td>
                  <td class="px-4 py-3">
                    <div v-if="workout.type === 'Rest'" class="text-xs">
                      {{ t('dashboard_rest_day') }}
                    </div>
                    <div v-else-if="workout.type === 'Ride' || workout.type === 'VirtualRide'">
                      {{ formatDuration(workout.durationSec) }}
                    </div>
                    <div v-else-if="workout.type === 'Run'">
                      {{ formatDuration(workout.durationSec) }}
                      <span v-if="workout.distanceMeters"
                        >/ {{ distanceText(workout.distanceMeters) }}</span
                      >
                    </div>
                    <div v-else-if="workout.type === 'Swim'">
                      {{ Math.round(workout.distanceMeters || 0) }}m
                    </div>
                    <div v-else-if="workout.type === 'Gym' || workout.type === 'WeightTraining'">
                      {{ formatDuration(workout.durationSec) }}
                      <div v-if="workout.targetArea" class="text-xs text-muted mt-0.5">
                        {{ t('dashboard_focus_area', { area: workout.targetArea }) }}
                      </div>
                    </div>
                    <div v-else>-</div>
                  </td>
                  <td class="px-4 py-3 text-center">
                    <div class="flex justify-center">
                      <MiniWorkoutChart
                        v-if="workout.structuredWorkout && workout.type !== 'Rest'"
                        :workout="workout"
                      />
                      <UButton
                        v-else-if="workout.type !== 'Rest'"
                        size="xs"
                        color="neutral"
                        variant="ghost"
                        icon="i-heroicons-sparkles"
                        :loading="generatingStructureForWorkoutId === workout.id"
                        :title="t('dashboard_generate_structured')"
                        @click.stop="generateStructureForWorkout(workout.id)"
                      />
                    </div>
                  </td>
                  <td class="px-4 py-3 text-right whitespace-nowrap">
                    <UBadge
                      :color="workout.completed ? 'success' : 'neutral'"
                      size="xs"
                      variant="subtle"
                    >
                      {{ workout.completed ? t('dashboard_done') : t('dashboard_planned') }}
                    </UBadge>
                  </td>
                  <td class="px-2 py-3 text-center w-10">
                    <UTooltip
                      :text="
                        isLocalWorkout(workout)
                          ? t('dashboard_publish_intervals')
                          : t('dashboard_update_intervals')
                      "
                    >
                      <UButton
                        v-if="workout.type !== 'Rest' && workout.type !== 'Active Recovery'"
                        :aria-label="
                          isLocalWorkout(workout)
                            ? t('dashboard_publish_intervals')
                            : t('dashboard_update_intervals')
                        "
                        size="xs"
                        color="neutral"
                        variant="ghost"
                        :icon="
                          isLocalWorkout(workout)
                            ? 'i-heroicons-cloud-arrow-up'
                            : 'i-heroicons-arrow-path'
                        "
                        :loading="publishingId === workout.id"
                        @click.stop="publishWorkout(workout)"
                      />
                    </UTooltip>
                  </td>
                </tr>
              </tbody>
            </table>
          </div>

          <!-- Workouts List (Mobile) -->
          <div class="block sm:hidden space-y-2">
            <div
              v-for="workout in visibleWorkouts"
              :key="workout.id"
              class="bg-default border border-default rounded-lg p-3 cursor-pointer active:bg-muted w-full"
              :data-mobile-workout-id="workout.id"
              :class="{
                'bg-independent-stripes border-dashed': workout.isIndependent,
                'opacity-60 grayscale text-muted': workout.type === 'Rest',
                'ring-2 ring-primary-500/40': mobileDropTargetId === workout.id && draggingId,
                'opacity-50': draggingId === workout.id
              }"
              @click="
                () => {
                  void navigateToWorkout(workout.id)
                }
              "
            >
              <div class="flex items-start gap-3">
                <!-- Sport Icon & Color Strip -->
                <div
                  class="w-10 h-10 rounded-full bg-muted border flex-shrink-0 flex items-center justify-center border-l-4"
                  :class="getSportColorClass(workout.type)"
                >
                  <UIcon
                    :name="getWorkoutIcon(workout.type)"
                    class="w-5 h-5"
                    :class="getIconColorClass(workout.type)"
                  />
                </div>

                <!-- Info Column -->
                <div class="flex-1 min-w-0">
                  <div class="flex justify-between items-start mb-0.5">
                    <span class="text-xs font-medium text-muted">
                      {{ formatDay(workout.date) }}
                    </span>
                    <div class="flex items-center gap-1.5 ml-2">
                      <UButton
                        icon="i-heroicons-bars-3"
                        color="neutral"
                        variant="ghost"
                        size="xs"
                        :aria-label="t('dashboard_drag_workout')"
                        class="touch-none"
                        @click.stop.prevent
                        @touchstart.stop.prevent="onMobileDragStart($event, workout)"
                        @touchmove.stop.prevent="onMobileDragMove($event)"
                        @touchend.stop.prevent="onMobileDragEnd"
                        @touchcancel.stop.prevent="onMobileDragCancel"
                      />
                      <UButton
                        v-if="workout.isIndependent"
                        :aria-label="$t({ key: 'a11y_link', ns: 'common' })"
                        icon="i-heroicons-link-slash"
                        color="neutral"
                        variant="ghost"
                        size="xs"
                        @click.stop="linkWorkout(workout)"
                      />
                      <UButton
                        v-else
                        :aria-label="$t({ key: 'a11y_unlink', ns: 'common' })"
                        icon="i-heroicons-link"
                        color="neutral"
                        variant="ghost"
                        size="xs"
                        @click.stop="unlinkWorkout(workout)"
                      />
                      <UBadge
                        :color="workout.completed ? 'success' : 'neutral'"
                        size="xs"
                        variant="subtle"
                        class="text-2xs"
                      >
                        {{ workout.completed ? t('dashboard_done') : t('dashboard_planned') }}
                      </UBadge>
                      <UButton
                        v-if="workout.type !== 'Rest' && workout.type !== 'Active Recovery'"
                        :aria-label="
                          isLocalWorkout(workout)
                            ? $t({ key: 'a11y_publish', ns: 'common' })
                            : $t({ key: 'a11y_sync', ns: 'common' })
                        "
                        size="xs"
                        color="neutral"
                        variant="ghost"
                        :icon="
                          isLocalWorkout(workout)
                            ? 'i-heroicons-cloud-arrow-up'
                            : 'i-heroicons-arrow-path'
                        "
                        :loading="publishingId === workout.id"
                        @click.stop="publishWorkout(workout)"
                      />
                    </div>
                  </div>

                  <div class="font-semibold text-sm text-highlighted leading-snug">
                    {{ workout.title }}
                  </div>

                  <div class="text-xs text-muted mt-1 flex flex-wrap items-center gap-x-1.5">
                    <template v-if="workout.type === 'Rest'">
                      <span>{{ t('dashboard_rest_day') }}</span>
                    </template>
                    <template v-else-if="workout.type === 'Ride' || workout.type === 'VirtualRide'">
                      <span>{{ formatDuration(workout.durationSec) }}</span>
                      <span class="text-dimmed">•</span>
                      <span class="font-medium">{{ formatActivityType(workout.type) }}</span>
                    </template>
                    <span v-else-if="workout.type === 'Run'"
                      >{{ formatDuration(workout.durationSec) }}
                      <span v-if="workout.distanceMeters"
                        >/ {{ distanceText(workout.distanceMeters) }}</span
                      >
                      <span class="text-dimmed">•</span>
                      <span class="font-medium">{{ formatActivityType(workout.type) }}</span>
                    </span>
                    <template v-else>
                      <span>{{ formatDuration(workout.durationSec) }}</span>
                      <span class="text-dimmed">•</span>
                      <span class="font-medium">{{ formatActivityType(workout.type) }}</span>
                    </template>
                  </div>

                  <!-- Mini Chart / Secondary Info Row -->
                  <div
                    v-if="workout.structuredWorkout && workout.type !== 'Rest'"
                    class="mt-2.5"
                    @click.stop
                  >
                    <MiniWorkoutChart :workout="workout" class="h-10 w-full" />
                  </div>
                  <div
                    v-else-if="workout.type !== 'Rest' && workout.type !== 'Active Recovery'"
                    class="mt-2 text-left"
                  >
                    <UButton
                      size="xs"
                      color="neutral"
                      variant="ghost"
                      :label="t('dashboard_ai_structure')"
                      icon="i-heroicons-sparkles"
                      :loading="generatingStructureForWorkoutId === workout.id"
                      @click.stop="generateStructureForWorkout(workout.id)"
                    />
                  </div>
                </div>
              </div>
            </div>
          </div>

          <!-- Empty State (Shared) -->
          <div
            v-if="selectedWeek.workouts.length === 0"
            class="px-4 py-8 text-center text-muted border-t sm:border-t-0 border-default"
          >
            <div
              v-if="isGenerating"
              class="flex flex-col items-center justify-center space-y-2 text-yellow-600 py-8"
            >
              <UIcon name="i-heroicons-arrow-path" class="w-8 h-8 animate-spin" />
              <span class="font-medium animate-pulse">{{
                t('dashboard_generating_workouts')
              }}</span>
              <span class="text-xs text-muted">{{ t('dashboard_generating_hint') }}</span>
            </div>
            <div v-else>
              {{ t('dashboard_no_workouts') }}
              <div class="mt-2 flex justify-center">
                <UButton
                  size="xs"
                  color="primary"
                  variant="soft"
                  :loading="generatingWorkouts"
                  @click="
                    () => {
                      void generateWorkoutsForBlock()
                    }
                  "
                >
                  {{ t('dashboard_generate_workouts') }}
                </UButton>
              </div>
            </div>
          </div>
        </div>
      </div>

      <!-- Zone Distribution Chart -->
      <WeeklyZoneSummary
        v-if="selectedWeek"
        :workouts="visibleWorkouts"
        :loading="generatingAllStructures"
        @generate="generateAllStructureForWeek"
      />

      <!-- Week Explanation / Coach's Note -->
      <div
        v-if="selectedWeek?.explanation"
        class="mt-4 p-4 bg-primary/5 dark:bg-primary/10 rounded-lg border border-primary/20"
      >
        <div class="flex items-center gap-2 mb-2 text-primary font-semibold">
          <UIcon name="i-heroicons-chat-bubble-left-right" class="w-5 h-5" />
          <h3 class="text-base font-semibold text-highlighted">{{ t('dashboard_coach_note') }}</h3>
        </div>
        <p class="text-sm text-default leading-relaxed">
          {{ selectedWeek.explanation }}
        </p>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'
  import MiniWorkoutChart from '~/components/workouts/MiniWorkoutChart.vue'
  import WeeklyZoneSummary from '~/components/ui/WeeklyZoneSummary.vue'
  import PlanAIModal from '~/components/plans/PlanAIModal.vue'
  import PlanOverviewModal from '~/components/plans/PlanOverviewModal.vue'
  import PlanSettingsForm from '~/components/plans/PlanSettingsForm.vue'
  import PlanTimelineEditor from '~/components/plans/PlanTimelineEditor.vue'
  import { TRAINING_BLOCK_FOCUSES } from '~/utils/training-constants'
  import {
    getWorkoutIcon,
    getWorkoutColorClass as getIconColorClass,
    getWorkoutBorderColorClass as getSportColorClass
  } from '~/utils/activity-types'

  const { t } = useTranslate('plans')

  const { distanceText } = useDistanceUnits()

  const { getUserLocalDate, timezone } = useFormat()

  const props = defineProps<{
    plan: any
    userFtp?: number
    isGenerating?: boolean
    shouldAutoGenerate?: boolean
  }>()

  const emit = defineEmits(['refresh', 'generation-started'])

  const selectedBlockId = ref<string | null>(null)
  const selectedWeekId = ref<string | null>(null)
  const { trackPlanBlockSelect, trackPlanWeekSelect } = useAnalytics()
  const showAdaptModal = ref(false)
  const showSaveTemplateModal = ref(false)
  const showTimelineEditor = ref(false)
  const showAbandonModal = ref(false)
  const showAIPlanModal = ref(false)
  const showOverview = ref(false)
  const templateName = ref('')
  const templateDescription = ref('')
  const savingTemplate = ref(false)
  const abandoning = ref(false)
  const generatingWorkouts = ref(false)
  const generatingBlockId = ref<string | null>(null)
  const generatingStructureForWorkoutId = ref<string | null>(null)
  const generatingAllStructures = ref(false)
  const pendingBatchStructureWorkoutIds = ref<Set<string>>(new Set())
  const adapting = ref<string | null>(null)
  const draggingId = ref<string | null>(null)
  const mobileDropTargetId = ref<string | null>(null)
  const hoveredLinkId = ref<string | null>(null)
  const publishingId = ref<string | null>(null)
  const toast = useToast()
  const upgradeModal = useUpgradeModal()

  // Independent Workouts Logic
  const showIndependentWorkouts = ref(false)
  const independentWorkouts = ref<any[]>([])
  const fetchingIndependent = ref(false)

  function onStructureSaved() {
    showTimelineEditor.value = false

    emit('refresh')
  }

  function handleQuotaError(
    error: any,
    featureTitle: string,
    featureDescription: string,
    operation: 'weekly_plan_generation' | 'generate_structured_workout' = 'weekly_plan_generation'
  ) {
    if (error.statusCode === 429 || error.message?.toLowerCase().includes('quota exceeded')) {
      void (async () => {
        const { showQuotaPaywall } = useQuotaPaywall()
        await showQuotaPaywall({
          operation,
          title: t.value('dashboard_quota_title'),
          featureTitle,
          reason: 'quota_exceeded'
        })
      })()
      return true
    }

    if (error.statusCode === 403 || error.message?.toLowerCase().includes('upgrade to pro')) {
      upgradeModal.show({
        title: t.value('dashboard_pro_feature'),
        featureTitle,
        featureDescription,
        recommendedTier: 'pro',
        bullets: [
          t.value('dashboard_bullet_weekly_plans'),
          t.value('dashboard_bullet_blocks'),
          t.value('dashboard_bullet_race'),
          t.value('dashboard_bullet_analysis')
        ]
      })
      return true
    }
    return false
  }

  // Week Tuning Methods

  const focusOptions = computed(() =>
    TRAINING_BLOCK_FOCUSES.map((focus) => ({
      value: focus.value,
      label: t.value(`dashboard_focus_option_${focus.value.toLowerCase()}`)
    }))
  )

  async function updateWeekFocus(value: string) {
    if (!selectedWeek.value) return

    const focus = TRAINING_BLOCK_FOCUSES.find((f) => f.value === value)

    if (!focus) return

    try {
      await $fetch<any, string & {}>(`/api/plans/weeks/${selectedWeek.value.id}`, {
        method: 'PATCH',

        body: {
          focusKey: focus.value,

          focusLabel: focus.label,

          isRecovery: focus.value === 'RECOVERY'
        }
      })

      emit('refresh')

      toast.add({ title: t.value('dashboard_focus_updated'), color: 'success' })
    } catch (e) {
      toast.add({ title: t.value('dashboard_focus_update_failed'), color: 'error' })
    }
  }

  /** The number in a target field, or null when the field was emptied. */
  const parseTarget = (value: unknown) => {
    const target = value === '' || value == null ? NaN : Number(value)
    return Number.isFinite(target) ? target : null
  }

  async function updateWeekVolume(value: unknown) {
    const hours = parseTarget(value)
    if (!selectedWeek.value || hours === null) return

    try {
      await $fetch<any, string & {}>(`/api/plans/weeks/${selectedWeek.value.id}`, {
        method: 'PATCH',

        body: { volumeTargetMinutes: Math.round(hours * 60) }
      })

      emit('refresh')

      toast.add({ title: t.value('dashboard_volume_updated'), color: 'success' })
    } catch (e) {
      toast.add({ title: t.value('dashboard_volume_update_failed'), color: 'error' })
    }
  }

  async function updateWeekTss(value: unknown) {
    const tss = parseTarget(value)
    if (!selectedWeek.value || tss === null) return

    try {
      await $fetch<any, string & {}>(`/api/plans/weeks/${selectedWeek.value.id}`, {
        method: 'PATCH',

        body: { tssTarget: tss }
      })

      emit('refresh')

      toast.add({ title: t.value('dashboard_tss_updated'), color: 'success' })
    } catch (e) {
      toast.add({ title: t.value('dashboard_tss_update_failed'), color: 'error' })
    }
  }

  async function toggleWeekRecovery() {
    if (!selectedWeek.value) return

    try {
      const newState = !selectedWeek.value.isRecovery

      await $fetch<any, string & {}>(`/api/plans/weeks/${selectedWeek.value.id}`, {
        method: 'PATCH',

        body: { isRecovery: newState }
      })

      emit('refresh')

      toast.add({
        title: newState
          ? t.value('dashboard_week_set_recovery')
          : t.value('dashboard_week_set_training'),

        color: 'success'
      })
    } catch (e) {
      toast.add({ title: t.value('dashboard_week_type_failed'), color: 'error' })
    }
  }

  watch([showIndependentWorkouts, selectedWeekId], async ([show, weekId]) => {
    if (show && weekId && selectedWeek.value) {
      fetchingIndependent.value = true

      try {
        const workouts = await $fetch<any, string & {}>('/api/planned-workouts', {
          query: {
            startDate: selectedWeek.value.startDate,

            endDate: selectedWeek.value.endDate,

            independentOnly: true,

            limit: 50
          }
        })

        independentWorkouts.value = workouts
      } catch (e) {
        console.error('Failed to fetch independent workouts', e)
      } finally {
        fetchingIndependent.value = false
      }
    } else {
      independentWorkouts.value = []
    }
  })

  const visibleWorkouts = computed(() => {
    if (!selectedWeek.value) return []

    const baseWorkouts = selectedWeek.value.workouts || []

    if (!showIndependentWorkouts.value) return baseWorkouts

    const baseIds = new Set(baseWorkouts.map((w: any) => w.id))

    const extras = independentWorkouts.value

      .filter((w: any) => !baseIds.has(w.id))

      .map((w: any) => ({
        ...w,

        isIndependent: true,

        syncStatus: w.syncStatus || 'LOCAL_ONLY'
      }))

    return [...baseWorkouts, ...extras].sort(
      (a: any, b: any) => new Date(a.date).getTime() - new Date(b.date).getTime()
    )
  })

  // Background Task Monitoring

  const { refresh: refreshRuns } = useUserRuns()

  const { onTaskCompleted, onTaskFailed } = useUserRunsState()

  const plannedWorkoutIdFromRun = (run: { tags?: string[] }) => {
    const tag = run.tags?.find((entry) => entry.startsWith('planned-workout:'))
    return tag ? tag.slice('planned-workout:'.length) : null
  }

  const finishBatchStructureWorkout = (workoutId: string | null) => {
    if (!workoutId || !pendingBatchStructureWorkoutIds.value.has(workoutId)) return
    const next = new Set(pendingBatchStructureWorkoutIds.value)
    next.delete(workoutId)
    pendingBatchStructureWorkoutIds.value = next
    if (next.size === 0) {
      generatingAllStructures.value = false
    }
  }

  const showNothingGenerated = () => {
    toast.add({
      title: t.value('dashboard_nothing_generated'),
      description: t.value('dashboard_nothing_generated_description'),
      color: 'neutral'
    })
  }

  // Listeners

  onTaskCompleted('generate-training-block', async (run) => {
    emit('refresh')

    generatingWorkouts.value = false

    generatingBlockId.value = null

    if (run.output?.skipped) {
      showNothingGenerated()
      return
    }

    toast.add({ title: t.value('dashboard_block_generated'), color: 'success' })
  })

  onTaskCompleted('generate-structured-workout', async (run) => {
    emit('refresh')

    generatingStructureForWorkoutId.value = null
    finishBatchStructureWorkout(plannedWorkoutIdFromRun(run))
  })

  onTaskFailed('generate-structured-workout', async (run) => {
    emit('refresh')

    generatingStructureForWorkoutId.value = null
    finishBatchStructureWorkout(plannedWorkoutIdFromRun(run))
    toast.add({
      title: t.value('dashboard_structure_failed'),
      description: run.error?.message || t.value('dashboard_structure_failed_description'),
      color: 'error',
      icon: 'i-heroicons-exclamation-circle'
    })
  })

  onTaskFailed('generate-training-block', async () => {
    emit('refresh')
    generatingWorkouts.value = false
    generatingBlockId.value = null
    toast.add({
      title: t.value('dashboard_block_failed'),
      description: t.value('dashboard_block_failed_description'),
      color: 'error',
      icon: 'i-heroicons-exclamation-circle'
    })
  })

  onTaskFailed('adapt-training-plan', async (run) => {
    emit('refresh')
    adapting.value = null
    toast.add({
      title: t.value('dashboard_adapt_failed'),
      description: run.error?.message || t.value('dashboard_adapt_failed_description'),
      color: 'error',
      icon: 'i-heroicons-exclamation-circle'
    })
  })

  onTaskFailed('generate-weekly-plan', async (run) => {
    emit('refresh')
    generatingWorkouts.value = false
    toast.add({
      title: t.value('dashboard_plan_failed'),
      description: run.error?.message || t.value('dashboard_plan_failed_description'),
      color: 'error',
      icon: 'i-heroicons-exclamation-circle'
    })
  })

  onTaskCompleted('adapt-training-plan', async (run) => {
    emit('refresh')

    adapting.value = null

    toast.add({
      title: t.value('dashboard_adapt_complete'),

      description: t.value('dashboard_plan_has_been_updated'),

      color: 'success'
    })
  })

  onTaskCompleted('generate-weekly-plan', async (run) => {
    emit('refresh')

    generatingWorkouts.value = false

    if (run.output?.skipped) {
      showNothingGenerated()
      return
    }

    if (run.output?.success === false) {
      toast.add({
        title: t.value('dashboard_plan_not_updated'),
        description:
          run.output.reason === 'QUOTA_EXCEEDED'
            ? t.value('dashboard_weekly_limit_reached')
            : t.value('dashboard_no_workouts_saved'),
        color: 'error'
      })
      return
    }

    toast.add({
      title: t.value('dashboard_plan_updated'),
      description: t.value('dashboard_check_schedule'),
      color: 'info'
    })
  })

  // Computed

  const currentBlock = computed(() => {
    // Find block encompassing "today" in user's timezone

    const today = getUserLocalDate()

    const todayTime = today.getTime()

    return (
      props.plan.blocks.find((b: any) => {
        const start = new Date(b.startDate).getTime()

        const end = start + b.durationWeeks * 7 * 24 * 3600 * 1000 - 1

        return todayTime >= start && todayTime <= end
      }) || props.plan.blocks[0]
    )
  })

  const selectedBlock = computed(() => {
    return props.plan.blocks.find((b: any) => b.id === selectedBlockId.value)
  })

  const selectedWeek = computed(() => {
    return selectedBlock.value?.weeks.find((w: any) => w.id === selectedWeekId.value)
  })

  const totalWeeksInPlan = computed(() => {
    return props.plan.blocks.reduce((acc: number, b: any) => acc + b.durationWeeks, 0)
  })

  const currentBlockPosition = computed(() => {
    if (!props.plan.blocks.length) return null

    // Find how many weeks from start to current block
    const today = getUserLocalDate()
    const todayTime = today.getTime()

    let weeksAccumulated = 0
    let found = false

    for (const b of props.plan.blocks) {
      const start = new Date(b.startDate).getTime()
      const end = start + b.durationWeeks * 7 * 24 * 3600 * 1000 - 1

      if (todayTime >= start && todayTime <= end) {
        // We are in this block. Find exact week within block
        const diffDays = Math.max(0, Math.floor((todayTime - start) / (1000 * 3600 * 24)))
        const weekOffset = Math.min(b.durationWeeks - 1, Math.floor(diffDays / 7))
        weeksAccumulated += weekOffset + 0.5 // Place it in middle of current week
        found = true
        break
      }

      if (todayTime < start) {
        // We haven't reached this block yet (future)
        break
      }

      weeksAccumulated += b.durationWeeks
    }

    return found ? (weeksAccumulated / totalWeeksInPlan.value) * 100 : null
  })

  const eventMarkers = computed(() => {
    if (!props.plan.goal?.events?.length || !props.plan.startDate) return []

    const planStart = new Date(props.plan.startDate).getTime()
    const planEnd = planStart + totalWeeksInPlan.value * 7 * 24 * 3600 * 1000

    return props.plan.goal.events
      .map((event: any) => {
        const eventTime = new Date(event.date).getTime()
        if (eventTime < planStart || eventTime > planEnd) return null

        const position = ((eventTime - planStart) / (planEnd - planStart)) * 100
        return {
          ...event,
          position
        }
      })
      .filter(Boolean)
  })

  // Helpers
  const { formatLocalizedDate } = useLocalizedDate()

  function formatDay(d: string) {
    return formatLocalizedDate(d, {
      weekday: 'short',
      month: 'short',
      day: 'numeric',
      timeZone: 'UTC'
    })
  }

  function formatShortDay(d: string) {
    return formatLocalizedDate(d, { month: 'short', day: 'numeric', timeZone: 'UTC' })
  }

  // Calendar days are stored at UTC midnight
  function formatTargetDate(d: string) {
    if (!d) return ''
    const isUtcMidnight = new Date(d).getTime() % (24 * 60 * 60 * 1000) === 0
    return formatLocalizedDate(d, {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
      timeZone: isUtcMidnight ? 'UTC' : timezone.value
    })
  }

  function getBlockTypeColor(type: string) {
    const colors: Record<string, string> = {
      PREP: 'rgb(148, 163, 184)', // Slate 400
      BASE: 'rgb(59, 130, 246)', // Blue
      BUILD: 'rgb(245, 158, 11)', // Amber
      PEAK: 'rgb(239, 68, 68)', // Red
      RACE: 'rgb(168, 85, 247)', // Purple
      TRANSITION: 'rgb(16, 185, 129)' // Green
    }
    return colors[type] || 'rgb(0, 220, 130)' // Brand Green
  }

  function isLocalWorkout(workout: any) {
    return (
      workout.syncStatus === 'LOCAL_ONLY' ||
      (workout.externalId &&
        (workout.externalId.startsWith('ai_gen_') || workout.externalId.startsWith('ai-gen-')))
    )
  }

  function navigateToWorkout(workoutId: string) {
    navigateTo(`/workouts/planned/${workoutId}`)
  }

  function onDragStart(event: DragEvent, workout: any) {
    if (event.dataTransfer) {
      event.dataTransfer.effectAllowed = 'move'
      event.dataTransfer.setData('text/plain', workout.id)
    }
    draggingId.value = workout.id
  }

  function findWorkoutById(workoutId: string) {
    // Find source in either list
    let sourceWorkout = selectedWeek.value?.workouts?.find((w: any) => w.id === workoutId)
    if (!sourceWorkout) {
      sourceWorkout = independentWorkouts.value.find((w: any) => w.id === workoutId)
    }
    return sourceWorkout
  }

  async function moveWorkout(sourceId: string, targetWorkout: any) {
    if (sourceId === targetWorkout.id) return

    const sourceWorkout = findWorkoutById(sourceId)

    if (!sourceWorkout) return

    // Optimistic Swap Dates
    const sourceDate = sourceWorkout.date
    const targetDate = targetWorkout.date

    // Swap in UI (mutating reactive objects)
    sourceWorkout.date = targetDate
    targetWorkout.date = sourceDate

    // Call API
    try {
      await $fetch<any, string & {}>(`/api/workouts/planned/${sourceId}/move`, {
        method: 'POST',
        body: { targetDate: targetDate }
      })
      toast.add({ title: t.value('dashboard_workout_moved'), color: 'success' })
      emit('refresh')
    } catch (error) {
      // Revert on fail
      sourceWorkout.date = sourceDate
      targetWorkout.date = targetDate
      toast.add({ title: t.value('dashboard_move_failed'), color: 'error' })
    }
  }

  async function onDrop(event: DragEvent, targetWorkout: any) {
    const sourceId = draggingId.value
    draggingId.value = null
    mobileDropTargetId.value = null
    if (!sourceId) return
    await moveWorkout(sourceId, targetWorkout)
  }

  function onMobileDragStart(event: TouchEvent, workout: any) {
    if (!event.touches.length) return
    draggingId.value = workout.id
    mobileDropTargetId.value = workout.id
  }

  function onMobileDragMove(event: TouchEvent) {
    if (!draggingId.value || !event.touches.length) return

    const touch = event.touches[0]
    if (!touch) return

    const targetElement = document
      .elementFromPoint(touch.clientX, touch.clientY)
      ?.closest('[data-mobile-workout-id]') as HTMLElement | null

    mobileDropTargetId.value = targetElement?.dataset.mobileWorkoutId || mobileDropTargetId.value
  }

  async function onMobileDragEnd() {
    const sourceId = draggingId.value
    const targetId = mobileDropTargetId.value

    draggingId.value = null
    mobileDropTargetId.value = null

    if (!sourceId || !targetId || sourceId === targetId) return

    const targetWorkout = findWorkoutById(targetId)
    if (!targetWorkout) return

    await moveWorkout(sourceId, targetWorkout)
  }

  function onMobileDragCancel() {
    draggingId.value = null
    mobileDropTargetId.value = null
  }

  async function linkWorkout(workout: any) {
    if (!selectedWeek.value?.id) return
    try {
      console.log('[Dashboard] Linking workout to week', {
        workoutId: workout.id,
        weekId: selectedWeek.value.id
      })
      await $fetch<any, string & {}>(`/api/workouts/planned/${workout.id}/link`, {
        method: 'POST',
        body: { trainingWeekId: selectedWeek.value.id }
      })

      // Optimistically remove from independent list
      independentWorkouts.value = independentWorkouts.value.filter((w) => w.id !== workout.id)

      emit('refresh')
      toast.add({ title: t.value('dashboard_workout_linked'), color: 'success' })
    } catch (e) {
      console.error('[Dashboard] Link failed', e)
      toast.add({ title: t.value('dashboard_link_failed'), color: 'error' })
    }
  }

  async function unlinkWorkout(workout: any) {
    try {
      console.log('[Dashboard] Unlinking workout', { workoutId: workout.id })
      await $fetch<any, string & {}>(`/api/workouts/planned/${workout.id}/unlink`, {
        method: 'POST'
      })

      // Optimistically add to independent list if showing
      if (showIndependentWorkouts.value) {
        if (!independentWorkouts.value.some((w) => w.id === workout.id)) {
          independentWorkouts.value.push({ ...workout })
        }
      }

      emit('refresh')
      toast.add({ title: t.value('dashboard_workout_unlinked'), color: 'success' })
    } catch (e) {
      console.error('[Dashboard] Unlink failed', e)
      toast.add({ title: t.value('dashboard_unlink_failed'), color: 'error' })
    }
  }

  async function generateWorkoutsForBlock() {
    if (!selectedBlockId.value) return

    const blockId = selectedBlockId.value
    console.log('[Dashboard] Starting generateWorkoutsForBlock', { blockId })
    generatingWorkouts.value = true
    generatingBlockId.value = blockId

    try {
      const response: any = await $fetch<any, string & {}>('/api/plans/generate-block', {
        method: 'POST',
        body: { blockId }
      })
      console.log('[Dashboard] API response for generate-block', response)
      refreshRuns()

      toast.add({
        title: t.value('dashboard_generation_started'),
        description: t.value('dashboard_designing_block'),
        color: 'info'
      })
    } catch (error: any) {
      console.error('[Dashboard] API error for generate-block', error)
      generatingWorkouts.value = false
      generatingBlockId.value = null

      if (
        handleQuotaError(
          error,
          t.value('dashboard_phase_initialization'),
          t.value('dashboard_phase_upgrade')
        )
      ) {
        return
      }

      toast.add({
        title: t.value('dashboard_generation_failed'),
        description: error.data?.message || t.value('dashboard_trigger_generation_failed'),
        color: 'error'
      })
    }
  }

  async function generateStructureForWorkout(workoutId: string) {
    generatingStructureForWorkoutId.value = workoutId
    try {
      console.log('[Dashboard] Generating structure for workout', { workoutId })
      await $fetch<any, string & {}>(`/api/workouts/planned/${workoutId}/generate-structure`, {
        method: 'POST'
      })
      refreshRuns()

      toast.add({
        title: t.value('dashboard_generating'),
        description: t.value('dashboard_designing_workout'),
        color: 'info'
      })
    } catch (error: any) {
      console.error('[Dashboard] Structure generation failed', error)

      if (
        handleQuotaError(
          error,
          t.value('dashboard_workout_design'),
          t.value('dashboard_workout_design_upgrade'),
          'generate_structured_workout'
        )
      ) {
        generatingStructureForWorkoutId.value = null
        return
      }

      toast.add({
        title: t.value('dashboard_generation_failed'),
        description: error.data?.message || t.value('dashboard_structure_request_failed'),
        color: 'error'
      })
      generatingStructureForWorkoutId.value = null
    }
  }

  async function generateAllStructureForWeek() {
    if (!visibleWorkouts.value.length) return

    // Find workouts without structure
    const pendingWorkouts = visibleWorkouts.value.filter((w: any) => !w.structuredWorkout)
    console.log('[Dashboard] generateAllStructureForWeek', { count: pendingWorkouts.length })

    if (pendingWorkouts.length === 0) return

    generatingAllStructures.value = true
    pendingBatchStructureWorkoutIds.value = new Set(
      pendingWorkouts.map((w: { id: string }) => w.id)
    )
    toast.add({
      title: t.value('dashboard_batch_started'),
      description: t.value('dashboard_batch_designing', { count: pendingWorkouts.length }),
      color: 'info'
    })

    try {
      // Process in batches of 3 to avoid overwhelming the server/LLM
      const batchSize = 3
      for (let i = 0; i < pendingWorkouts.length; i += batchSize) {
        const batch = pendingWorkouts.slice(i, i + batchSize)
        const results = await Promise.allSettled(
          batch.map((w: any) =>
            $fetch<any, string & {}>(`/api/workouts/planned/${w.id}/generate-structure`, {
              method: 'POST'
            })
          )
        )

        // Check for quota or other errors in this batch
        const firstError = results.find((r) => r.status === 'rejected') as any
        if (firstError) {
          if (
            handleQuotaError(
              firstError.reason,
              t.value('dashboard_batch_design'),
              t.value('dashboard_batch_limit'),
              'generate_structured_workout'
            )
          ) {
            pendingBatchStructureWorkoutIds.value = new Set()
            generatingAllStructures.value = false
            return // Stop completely on quota error
          }
          // For other errors, we might want to log and continue or stop.
          // For now, let's stop this week's batch if any fails.
          throw firstError.reason
        }
      }
      refreshRuns()

      toast.add({
        title: t.value('dashboard_generation_queued'),
        description: t.value('dashboard_waiting_for_ai'),
        color: 'info'
      })
    } catch (error: any) {
      console.error('Batch generation failed', error)
      pendingBatchStructureWorkoutIds.value = new Set()
      generatingAllStructures.value = false
      if (
        !handleQuotaError(
          error,
          t.value('dashboard_batch_design'),
          t.value('dashboard_batch_week_failed')
        )
      ) {
        toast.add({
          title: t.value('dashboard_batch_failed'),
          description: error.data?.message || t.value('dashboard_check_console'),
          color: 'error'
        })
      }
    }
  }

  /** The current block, or the first one of a plan that starts later. */
  const blockToRegenerate = computed(() => {
    const today = getUserLocalDate().getTime()
    return [...props.plan.blocks]
      .sort((a: any, b: any) => a.order - b.order)
      .find(
        (b: any) => new Date(b.startDate).getTime() + b.durationWeeks * 7 * 24 * 3600 * 1000 > today
      )
  })

  function handleSettingsSaved(regenerate: boolean) {
    showAdaptModal.value = false
    emit('refresh')
    if (!regenerate || !blockToRegenerate.value) return
    selectedBlockId.value = blockToRegenerate.value.id
    void generateWorkoutsForBlock()
  }

  async function adaptPlan(type: string) {
    adapting.value = type
    try {
      console.log('[Dashboard] Adapting plan', { type })
      await $fetch<any, string & {}>('/api/plans/adapt', {
        method: 'POST',
        body: {
          planId: props.plan.id,
          adaptationType: type
        }
      })
      refreshRuns()

      toast.add({
        title: t.value('dashboard_adapt_started'),
        description: t.value('dashboard_recalculating'),
        color: 'success'
      })

      showAdaptModal.value = false
    } catch (error: any) {
      console.error('[Dashboard] Adaptation failed', error)

      if (
        handleQuotaError(
          error,
          t.value('dashboard_dynamic_adaptation'),
          t.value('dashboard_adaptation_upgrade')
        )
      ) {
        adapting.value = null
        return
      }

      toast.add({
        title: t.value('dashboard_adapt_failed'),
        description: error.data?.message || t.value('dashboard_trigger_adaptation_failed'),
        color: 'error'
      })
      adapting.value = null
    }
  }

  async function confirmAbandon() {
    abandoning.value = true
    try {
      console.log('[Dashboard] Abandoning plan', { id: props.plan.id })
      await $fetch<any, string & {}>(`/api/plans/${props.plan.id}/abandon`, { method: 'POST' })
      toast.add({ title: t.value('dashboard_plan_abandoned'), color: 'success' })
      emit('refresh')
      showAbandonModal.value = false
    } catch (error: any) {
      console.error('[Dashboard] Abandon failed', error)
      toast.add({
        title: t.value('dashboard_abandon_failed'),
        description: error.message,
        color: 'error'
      })
    } finally {
      abandoning.value = false
    }
  }

  async function saveTemplate() {
    if (!templateName.value) {
      toast.add({ title: t.value('dashboard_name_required'), color: 'error' })
      return
    }

    savingTemplate.value = true
    try {
      console.log('[Dashboard] Saving plan as template', {
        id: props.plan.id,
        name: templateName.value
      })
      await $fetch<any, string & {}>(`/api/plans/${props.plan.id}/save-template`, {
        method: 'POST',
        body: {
          name: templateName.value,
          description: templateDescription.value
        }
      })
      toast.add({ title: t.value('dashboard_template_saved'), color: 'success' })
      showSaveTemplateModal.value = false
      emit('refresh')
    } catch (error: any) {
      console.error('[Dashboard] Save template failed', error)
      toast.add({
        title: t.value('dashboard_template_save_failed'),
        description: error.message,
        color: 'error'
      })
    } finally {
      savingTemplate.value = false
    }
  }

  async function generatePlanWithAI(instructions: string, anchorWorkoutIds?: string[]) {
    if (!selectedBlockId.value || !selectedWeekId.value) return

    showAIPlanModal.value = false
    generatingWorkouts.value = true

    try {
      console.log('[Dashboard] Starting generate-ai-week', { weekId: selectedWeekId.value })
      await $fetch<any, string & {}>('/api/plans/generate-ai-week', {
        method: 'POST',
        body: {
          blockId: selectedBlockId.value,
          weekId: selectedWeekId.value,
          instructions,
          anchorWorkoutIds
        }
      })
      refreshRuns()

      toast.add({
        title: t.value('dashboard_plan_generation_started'),
        description: t.value('dashboard_redesigning_week'),
        color: 'success'
      })
    } catch (error: any) {
      console.error('[Dashboard] AI planning failed', error)

      if (
        handleQuotaError(
          error,
          t.value('dashboard_week_planning'),
          t.value('dashboard_week_planning_upgrade')
        )
      ) {
        generatingWorkouts.value = false
        return
      }

      toast.add({
        title: t.value('dashboard_generation_failed'),
        description: error.data?.message || t.value('dashboard_ai_planning_failed'),
        color: 'error'
      })
      generatingWorkouts.value = false
    }
  }

  async function publishWorkout(workout: any) {
    if (!workout.id) return
    publishingId.value = workout.id
    try {
      console.log('[Dashboard] Publishing workout to Intervals.icu', { id: workout.id })
      const response: any = await $fetch<any, string & {}>(
        `/api/workouts/planned/${workout.id}/publish`,
        {
          method: 'POST'
        }
      )
      if (response.success && response.workout) {
        workout.syncStatus = response.workout.syncStatus
        workout.externalId = response.workout.externalId
        workout.lastSyncedAt = response.workout.lastSyncedAt
        toast.add({
          title: isLocalWorkout(workout)
            ? t.value('dashboard_published')
            : t.value('dashboard_updated'),
          description: response.message || t.value('dashboard_workout_synced'),
          color: 'success'
        })
      }
    } catch (error: any) {
      console.error('[Dashboard] Publish failed', error)
      toast.add({
        title: t.value('dashboard_sync_failed'),
        description: error.data?.message || t.value('dashboard_sync_failed_description'),
        color: 'error'
      })
    } finally {
      publishingId.value = null
    }
  }

  // Watchers to auto-select defaults
  watch(
    () => props.plan,
    (newPlan) => {
      console.log('[Dashboard] plan watcher triggered', {
        hasPlan: !!newPlan,
        blocksCount: newPlan?.blocks?.length
      })
      if (newPlan && newPlan.blocks.length > 0) {
        const currentBlockObj = newPlan.blocks.find((b: any) => b.id === selectedBlockId.value)

        if (currentBlockObj) {
          const weekExists = currentBlockObj.weeks.some((w: any) => w.id === selectedWeekId.value)
          if (!weekExists && currentBlockObj.weeks.length > 0) {
            const today = getUserLocalDate()
            const todayTime = today.getTime()
            const activeWeek = currentBlockObj.weeks.find((w: any) => {
              const start = new Date(w.startDate).getTime()
              const end = new Date(w.endDate).getTime()
              return todayTime >= start && todayTime <= end
            })
            selectedWeekId.value = activeWeek ? activeWeek.id : currentBlockObj.weeks[0].id
            console.log('[Dashboard] selectedWeekId updated (recovery)', {
              id: selectedWeekId.value
            })
          }
          return
        }

        const today = getUserLocalDate()
        const todayTime = today.getTime()
        const getBlockRange = (b: any) => {
          const start = new Date(b.startDate).getTime()
          const end = start + b.durationWeeks * 7 * 24 * 3600 * 1000 - 1
          return { start, end }
        }

        let targetBlock = newPlan.blocks[0]
        const activeBlock = newPlan.blocks.find((b: any) => {
          const { start, end } = getBlockRange(b)
          return todayTime >= start && todayTime <= end
        })

        if (activeBlock) {
          targetBlock = activeBlock
        } else {
          const firstBlock = newPlan.blocks[0]
          const lastBlock = newPlan.blocks[newPlan.blocks.length - 1]
          const { end: lastEnd } = getBlockRange(lastBlock)
          if (todayTime > lastEnd) {
            targetBlock = lastBlock
          } else {
            targetBlock =
              newPlan.blocks.find((b: any) => {
                const { end } = getBlockRange(b)
                return end >= todayTime
              }) || lastBlock
          }
        }

        selectedBlockId.value = targetBlock.id
        // console.log('[Dashboard] selectedBlockId initial set', { id: selectedBlockId.value })

        if (targetBlock.weeks.length > 0) {
          const currentWeek = targetBlock.weeks.find((w: any) => {
            const start = new Date(w.startDate).getTime()
            const end = new Date(w.endDate).getTime()
            return todayTime >= start && todayTime <= end
          })

          if (currentWeek) {
            selectedWeekId.value = currentWeek.id
          } else {
            const lastWeek = targetBlock.weeks[targetBlock.weeks.length - 1]
            const endLast = new Date(lastWeek.endDate).getTime()
            selectedWeekId.value = todayTime > endLast ? lastWeek.id : targetBlock.weeks[0].id
          }
          console.log('[Dashboard] selectedWeekId initial set', { id: selectedWeekId.value })
        }

        if (props.shouldAutoGenerate) {
          nextTick(() => {
            generateAllStructureForWeek()
            emit('generation-started')
          })
        }
      }
    },
    { immediate: true }
  )

  watch(selectedWeekId, (weekId) => {
    if (weekId) {
      trackPlanWeekSelect(weekId)
    }
  })

  watch(selectedBlockId, (newId) => {
    if (newId) {
      trackPlanBlockSelect(newId)
      console.log('[Dashboard] block manually changed', { newId })
      const block = props.plan.blocks.find((b: any) => b.id === newId)
      if (block && block.weeks.length > 0) {
        const weekInBlock = block.weeks.find((w: any) => w.id === selectedWeekId.value)
        if (!weekInBlock) {
          const today = getUserLocalDate()
          const todayTime = today.getTime()
          const currentWeek = block.weeks.find((w: any) => {
            return (
              new Date(w.startDate).getTime() <= todayTime &&
              new Date(w.endDate).getTime() >= todayTime
            )
          })
          selectedWeekId.value = currentWeek ? currentWeek.id : block.weeks[0].id
          console.log('[Dashboard] week reset due to block change', { id: selectedWeekId.value })
        }
      }
    }
  })
</script>
