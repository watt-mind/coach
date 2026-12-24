<template>
  <UDashboardPanel id="plan-architect">
    <template #header>
      <UDashboardNavbar>
        <template #leading>
          <div class="flex items-center gap-1">
            <UDashboardSidebarCollapse />
            <UButton
              :aria-label="$t({ key: 'a11y_back', ns: 'common' })"
              color="neutral"
              variant="ghost"
              icon="i-heroicons-chevron-left"
              @click="
                () => {
                  void navigateTo('/library/plans')
                }
              "
            />
          </div>
        </template>

        <template #title>
          <ClientOnly>
            <span v-if="draftPlan">{{ draftPlan.name }}</span>
            <template #fallback>
              <span>{{ t('architect_title') }}</span>
            </template>
          </ClientOnly>
        </template>

        <template #right>
          <ClientOnly>
            <div class="flex flex-wrap items-center justify-end gap-2">
              <UButton
                color="neutral"
                variant="outline"
                size="sm"
                icon="i-heroicons-squares-2x2"
                @click="
                  () => {
                    isUtilityPanelOpen = true
                  }
                "
              >
                <span class="sm:hidden">{{ t('architect_tools') }}</span>
                <span class="hidden sm:inline">{{ t('architect_utility_panel') }}</span>
              </UButton>
              <UBadge v-if="hasUnsavedChanges" color="warning" variant="soft" size="sm">{{
                t('architect_unsaved')
              }}</UBadge>
              <UButton
                color="neutral"
                variant="outline"
                size="sm"
                icon="i-heroicons-pencil-square"
                @click="
                  () => {
                    isPlanEditorOpen = true
                  }
                "
              >
                <span class="sm:hidden">{{ t('architect_edit') }}</span>
                <span class="hidden sm:inline">{{ t('architect_edit_details') }}</span>
              </UButton>
              <UButton
                color="primary"
                size="sm"
                icon="i-heroicons-cloud-arrow-up"
                :loading="saving"
                :disabled="!hasUnsavedChanges"
                @click="
                  () => {
                    void savePlan()
                  }
                "
              >
                <span class="sm:hidden">{{ t('architect_save') }}</span>
                <span class="hidden sm:inline">{{ t('architect_save_changes') }}</span>
              </UButton>
            </div>
          </ClientOnly>
        </template>
      </UDashboardNavbar>
    </template>

    <template #body>
      <div class="min-h-full bg-default">
        <ClientOnly>
          <div class="px-0 py-4 sm:p-6">
            <div v-if="loading" class="space-y-4">
              <UCard v-for="i in 4" :key="i" :ui="{ body: 'p-5' }">
                <USkeleton class="h-28 w-full" />
              </UCard>
            </div>

            <div v-else-if="!draftPlan">
              <div class="space-y-4">
                <UAlert
                  color="error"
                  variant="soft"
                  :title="t('architect_not_found')"
                  :description="t('architect_not_found_desc')"
                />
                <div class="flex flex-wrap gap-3">
                  <UButton
                    color="primary"
                    icon="i-heroicons-plus"
                    :loading="isImportingPlan"
                    @click="
                      () => {
                        void importPlanToLibrary()
                      }
                    "
                  >
                    {{ t('architect_add_to_library') }}
                  </UButton>
                  <UButton
                    color="neutral"
                    variant="ghost"
                    @click="
                      () => {
                        void navigateTo('/library/plans')
                      }
                    "
                  >
                    {{ t('architect_back_to_library') }}
                  </UButton>
                </div>
              </div>
            </div>

            <div v-else class="space-y-6 pb-32">
              <!-- Unified Header & Analytics Section -->
              <section
                class="rounded-none border-y border-default/80 bg-default/95 px-4 py-5 shadow-sm sm:rounded-3xl sm:border sm:p-6"
              >
                <!-- Top Row: Title & Stats -->
                <div
                  class="flex flex-col gap-5 border-b border-default/60 pb-5 lg:flex-row lg:items-start lg:justify-between"
                >
                  <div class="min-w-0 space-y-1.5">
                    <h2 class="text-2xl font-black tracking-tight text-highlighted sm:truncate">
                      {{ draftPlan.name }}
                    </h2>
                  </div>

                  <div class="flex w-full flex-col gap-4 lg:w-auto lg:gap-5">
                    <!-- Headline metrics -->
                    <div class="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:hidden xl:grid-cols-4">
                      <div
                        v-for="metric in headlineMetrics"
                        :key="metric.label"
                        class="rounded-2xl border border-default/70 bg-muted/20 px-3 py-2.5"
                      >
                        <div class="min-w-0">
                          <div class="text-[9px] font-black uppercase tracking-[0.18em] text-muted">
                            {{ metric.label }}
                          </div>
                          <div
                            class="mt-1 truncate text-sm font-bold leading-none text-highlighted"
                          >
                            {{ metric.value }}
                          </div>
                        </div>
                      </div>
                    </div>

                    <div class="hidden lg:flex lg:flex-wrap lg:items-center lg:gap-5">
                      <div
                        v-for="(metric, i) in headlineMetrics"
                        :key="`desktop-${metric.label}`"
                        class="flex items-center gap-5"
                      >
                        <div v-if="i > 0" class="h-6 w-px bg-default/60" />
                        <div class="min-w-0">
                          <div class="text-[9px] font-black uppercase tracking-[0.18em] text-muted">
                            {{ metric.label }}
                          </div>
                          <div class="mt-1 text-sm font-bold leading-none text-highlighted">
                            {{ metric.value }}
                          </div>
                        </div>
                      </div>
                    </div>

                    <div
                      class="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center lg:justify-end"
                    >
                      <!-- Chart metric toggle -->
                      <div
                        class="inline-flex w-full items-center rounded-xl border border-default bg-muted/30 p-1 sm:w-auto"
                      >
                        <UButton
                          :color="chartMetric === 'tss' ? 'primary' : 'neutral'"
                          :variant="chartMetric === 'tss' ? 'soft' : 'ghost'"
                          size="sm"
                          class="flex-1 sm:flex-none"
                          @click="
                            () => {
                              chartMetric = 'tss'
                            }
                          "
                          >TSS</UButton
                        >
                        <UButton
                          :color="chartMetric === 'minutes' ? 'primary' : 'neutral'"
                          :variant="chartMetric === 'minutes' ? 'soft' : 'ghost'"
                          size="sm"
                          class="flex-1 sm:flex-none"
                          @click="
                            () => {
                              chartMetric = 'minutes'
                            }
                          "
                          >{{ t('architect_minutes') }}</UButton
                        >
                      </div>

                      <div class="mx-1 hidden h-6 w-px bg-default/60 sm:block" />

                      <!-- View switcher -->
                      <div
                        class="inline-flex w-full items-center rounded-xl border border-default bg-muted/30 p-1 sm:w-auto"
                      >
                        <UButton
                          :color="viewMode === 'board' ? 'primary' : 'neutral'"
                          :variant="viewMode === 'board' ? 'soft' : 'ghost'"
                          size="sm"
                          icon="i-heroicons-calendar-days"
                          class="flex-1 sm:flex-none"
                          @click="
                            () => {
                              viewMode = 'board'
                            }
                          "
                        >
                          <span class="sm:hidden">{{ t('architect_board') }}</span>
                          <span class="hidden sm:inline">{{ t('architect_weekly_board') }}</span>
                        </UButton>
                        <UButton
                          :color="viewMode === 'table' ? 'primary' : 'neutral'"
                          :variant="viewMode === 'table' ? 'soft' : 'ghost'"
                          size="sm"
                          icon="i-heroicons-table-cells"
                          class="flex-1 sm:flex-none"
                          @click="
                            () => {
                              viewMode = 'table'
                            }
                          "
                        >
                          <span class="sm:hidden">{{ t('architect_table') }}</span>
                          <span class="hidden sm:inline">{{ t('architect_plan_table') }}</span>
                        </UButton>
                      </div>
                    </div>
                  </div>
                </div>

                <!-- Chart Area -->
                <div class="mt-6">
                  <PlanArchitectTimelineChart
                    :metric="chartMetric"
                    :weeks="weekAnalytics"
                    :block-ranges="chartBlockRanges"
                    :selected-week-id="selectedChartWeekId"
                    @select-week="handleChartWeekSelect"
                  />
                </div>
              </section>

              <!-- Table / Board View Switcher Area -->
              <section v-if="viewMode === 'table'" class="space-y-6">
                <div class="grid gap-6 xl:grid-cols-[minmax(0,1.8fr)_minmax(320px,1fr)]">
                  <PlanArchitectBlockTable
                    :block-analytics="blockAnalytics"
                    :week-analytics="weekAnalytics"
                    :expanded-ids="expandedAnalyticsBlockIds"
                    :selected-week-id="selectedChartWeekId"
                    :sorted-blocks="sortedBlocks"
                    @toggle-expanded="toggleAnalyticsBlockExpanded"
                    @edit-block="(id) => openBlockEditor(findBlock(id))"
                    @select-week="handleChartWeekSelect"
                    @add-week="addWeekToBlock"
                    @add-block="addBlock"
                    @add-day-item="createAndEditDayItem"
                    @update-week-target="updateWeekTarget"
                    @table-workout-drop="handleTableWorkoutDrop"
                  />

                  <!-- Selected Week Summary Card -->
                  <div
                    class="rounded-none border-y border-default/70 bg-muted/10 px-4 py-5 sm:rounded-2xl sm:border sm:p-5"
                  >
                    <div v-if="selectedWeekAnalytics" class="h-full flex flex-col">
                      <div class="flex items-start justify-between gap-3">
                        <div class="min-w-0">
                          <div
                            class="text-[10px] font-black uppercase tracking-[0.22em] text-muted"
                          >
                            {{ t('architect_selected_week') }}
                          </div>
                          <div
                            class="mt-2 text-xl font-black tracking-tight text-highlighted line-clamp-2"
                          >
                            {{ selectedWeekAnalytics.focus || selectedWeekAnalytics.weekFocus }}
                          </div>
                          <div class="mt-1 text-sm text-muted">
                            {{
                              t('architect_block_week', {
                                block: selectedWeekAnalytics.blockName,
                                week: selectedWeekAnalytics.weekNumber
                              })
                            }}
                          </div>
                        </div>
                        <UButton
                          color="neutral"
                          variant="ghost"
                          size="sm"
                          icon="i-heroicons-arrow-right"
                          class="shrink-0"
                          @click="
                            () => {
                              if (selectedWeekAnalytics)
                                void scrollToWeek(selectedWeekAnalytics.weekId)
                            }
                          "
                        >
                          {{ t('architect_board') }}
                        </UButton>
                      </div>

                      <div class="mt-6 grid grid-cols-2 gap-3">
                        <div class="rounded-xl border border-default/60 bg-default p-3">
                          <div
                            class="text-[10px] font-black uppercase tracking-[0.18em] text-muted"
                          >
                            {{ t('architect_minutes') }}
                          </div>
                          <div class="mt-1 text-sm font-bold text-highlighted">
                            {{ formatMinutes(selectedWeekAnalytics.scheduledMinutes) }} /
                            {{ formatMinutes(selectedWeekAnalytics.targetMinutes) }}
                          </div>
                        </div>
                        <div class="rounded-xl border border-default/60 bg-default p-3">
                          <div
                            class="text-[10px] font-black uppercase tracking-[0.18em] text-muted"
                          >
                            TSS
                          </div>
                          <div class="mt-1 text-sm font-bold text-highlighted">
                            {{ selectedWeekAnalytics.scheduledTss }} /
                            {{ selectedWeekAnalytics.targetTss }}
                          </div>
                        </div>
                      </div>

                      <div class="mt-6 flex-1">
                        <div
                          class="text-[10px] font-black uppercase tracking-[0.18em] text-muted mb-4"
                        >
                          {{ t('architect_weekly_composition') }}
                        </div>
                        <div class="space-y-4">
                          <div
                            v-for="bucket in selectedWeekBreakdown"
                            :key="bucket.label"
                            class="space-y-1.5"
                          >
                            <div class="flex items-center justify-between gap-3 text-[12px]">
                              <div class="font-bold text-highlighted">
                                {{ bucketLabel(bucket.label) }}
                              </div>
                              <div class="text-muted font-medium">
                                {{ t('architect_items', { count: bucket.count }) }} •
                                {{ formatMinutes(bucket.minutes) }}
                              </div>
                            </div>
                            <UProgress
                              size="xs"
                              :model-value="
                                selectedWeekAnalytics.workoutCount
                                  ? Math.round(
                                      (bucket.count / selectedWeekAnalytics.workoutCount) * 100
                                    )
                                  : 0
                              "
                              :color="bucket.color"
                            />
                          </div>
                        </div>
                      </div>
                    </div>
                    <div
                      v-else
                      class="h-full flex flex-col items-center justify-center text-center p-8"
                    >
                      <UIcon name="i-heroicons-calendar" class="w-8 h-8 text-muted/40 mb-3" />
                      <div class="text-xs font-bold text-muted uppercase tracking-widest">
                        {{ t('architect_no_week') }}
                      </div>
                    </div>
                  </div>
                </div>
              </section>

              <!-- Board View -->
              <PlanArchitectBoard
                v-else-if="viewMode === 'board'"
                :sorted-blocks="sortedBlocks"
                :days="DAYS"
                :active-week-id="activeWeekId"
                :collapsed-ids="collapsedBlockIds"
                :drag-over-key="dragOverDayKey"
                :is-workout-in-library="isWorkoutInLibrary"
                @toggle-collapsed="toggleBlockCollapsed"
                @edit-block="openBlockEditor"
                @remove-block="removeBlock"
                @select-week="(id) => (activeWeekId = id)"
                @duplicate-week="duplicateWeek"
                @edit-week="openWeekEditor"
                @add-workout="
                  (weekId, dayIndex) => createAndEditDayItem(weekId, dayIndex, 'workout')
                "
                @add-note="(weekId, dayIndex) => createAndEditDayItem(weekId, dayIndex, 'note')"
                @edit-workout="openWorkoutEditor"
                @remove-workout="removeWorkout"
                @copy-to-library="copyWorkoutToLibrary"
                @dragover="onArchitectDayDragOver"
                @dragleave="onArchitectDayDragLeave"
                @drop="onArchitectDayDrop"
              />
            </div>
          </div>
          <template #fallback>
            <div class="p-6 space-y-12">
              <div class="space-y-4">
                <USkeleton class="h-12 w-1/3" />
                <div class="grid grid-cols-4 gap-4">
                  <USkeleton v-for="i in 4" :key="i" class="h-24" />
                </div>
              </div>
              <USkeleton class="h-96 w-full rounded-3xl" />
              <USkeleton class="h-96 w-full rounded-3xl" />
            </div>
          </template>
        </ClientOnly>
      </div>
    </template>
  </UDashboardPanel>

  <!-- Modals -->
  <USlideover v-model:open="isPlanEditorOpen" :title="t('architect_plan_details')">
    <template #content>
      <div v-if="draftPlan" class="flex flex-col h-full">
        <div class="flex-1 overflow-y-auto p-6 space-y-8">
          <!-- General Info Section -->
          <section class="space-y-4">
            <div class="text-[10px] font-black uppercase tracking-[0.2em] text-muted">
              {{ t('architect_general') }}
            </div>
            <UFormField :label="t('architect_name')" :help="t('architect_name_help')">
              <UInput
                v-model="draftPlan.name"
                :placeholder="t('architect_name_placeholder')"
                class="w-full"
              />
            </UFormField>
            <UFormField :label="t('architect_description')" :help="t('architect_description_help')">
              <UTextarea
                v-model="draftPlan.description"
                :rows="3"
                :placeholder="t('architect_description_placeholder')"
                class="w-full"
              />
            </UFormField>
          </section>

          <!-- Strategy & Methodology Section -->
          <section class="space-y-4 pt-4 border-t border-default/60">
            <div class="text-[10px] font-black uppercase tracking-[0.2em] text-muted">
              {{ t('architect_methodology') }}
            </div>
            <div class="grid gap-4 sm:grid-cols-2">
              <UFormField :label="t('architect_strategy')" :help="t('architect_strategy_help')">
                <USelect v-model="draftPlan.strategy" :items="strategyItems" />
              </UFormField>
              <UFormField :label="t('architect_rhythm')" :help="t('architect_rhythm_help')">
                <UInput v-model.number="draftPlan.recoveryRhythm" type="number" min="1" max="6" />
              </UFormField>
            </div>
            <UFormField :label="t('architect_difficulty')" :help="t('architect_difficulty_help')">
              <div class="flex items-center gap-4">
                <USlider v-model.number="draftPlan.difficulty" :min="1" :max="10" class="flex-1" />
                <span class="text-sm font-bold text-highlighted w-4 text-center">{{
                  draftPlan.difficulty
                }}</span>
              </div>
            </UFormField>
          </section>

          <PlanPublicationSettings
            v-model:plan="draftPlan"
            :week-options="publicationWeekOptions"
          />
        </div>

        <div class="p-6 border-t border-default/60 bg-muted/5 flex justify-end gap-3">
          <UButton
            color="neutral"
            variant="ghost"
            @click="
              () => {
                isPlanEditorOpen = false
              }
            "
            >{{ t('architect_cancel') }}</UButton
          >
          <UButton
            color="primary"
            @click="
              () => {
                isPlanEditorOpen = false
              }
            "
            >{{ t('architect_apply_changes') }}</UButton
          >
        </div>
      </div>
    </template>
  </USlideover>

  <UModal v-model:open="isBlockEditorOpen" :title="t('architect_edit_block')">
    <template #body>
      <div v-if="editingBlock" class="space-y-4">
        <UFormField :label="t('architect_block_name')"
          ><UInput v-model="editingBlock.name"
        /></UFormField>
        <div class="grid gap-4 sm:grid-cols-2">
          <UFormField :label="t('architect_block_type')"
            ><USelect v-model="editingBlock.type" :items="blockTypeOptions"
          /></UFormField>
          <UFormField :label="t('architect_primary_focus')"
            ><UInput v-model="editingBlock.primaryFocus"
          /></UFormField>
        </div>
      </div>
    </template>
    <template #footer>
      <div class="flex justify-end gap-2">
        <UButton
          color="primary"
          @click="
            () => {
              void applyBlockEditor()
            }
          "
          >{{ t('architect_apply') }}</UButton
        >
      </div>
    </template>
  </UModal>

  <UModal v-model:open="isWeekEditorOpen" :title="t('architect_edit_week')">
    <template #body>
      <div v-if="editingWeek" class="space-y-4">
        <UFormField :label="t('architect_week_focus')"
          ><UInput v-model="editingWeek.focus"
        /></UFormField>
        <div class="grid gap-4 sm:grid-cols-2">
          <UFormField :label="t('architect_volume_target')"
            ><UInput v-model.number="editingWeek.volumeTargetMinutes" type="number"
          /></UFormField>
          <UFormField :label="t('architect_tss_target')"
            ><UInput v-model.number="editingWeek.tssTarget" type="number"
          /></UFormField>
        </div>
      </div>
    </template>
    <template #footer>
      <div class="flex justify-end gap-2">
        <UButton
          color="primary"
          @click="
            () => {
              void applyWeekEditor()
            }
          "
          >{{ t('architect_apply') }}</UButton
        >
      </div>
    </template>
  </UModal>

  <UModal
    v-model:open="isWorkoutEditorOpen"
    :title="
      editingWorkout?.category === 'Note' ? t('architect_edit_note') : t('architect_edit_workout')
    "
  >
    <template #body>
      <div v-if="editingWorkout" class="space-y-6">
        <div
          class="-mx-4 flex items-start gap-3 rounded-none border-y border-default/70 bg-muted/15 px-4 py-4 sm:mx-0 sm:rounded-2xl sm:border sm:p-4"
          :class="isEditingNote ? 'border-amber-500/20 bg-amber-500/5' : ''"
        >
          <div
            class="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl"
            :class="isEditingNote ? 'bg-amber-500/10 text-amber-300' : 'bg-primary/10 text-primary'"
          >
            <UIcon
              :name="isEditingNote ? 'i-heroicons-document-text' : 'i-tabler-bike'"
              class="h-5 w-5"
            />
          </div>
          <div class="min-w-0">
            <div class="text-sm font-bold text-highlighted">
              {{ isEditingNote ? t('architect_plan_note') : t('architect_planned_workout') }}
            </div>
            <div class="mt-1 text-[12px] leading-5 text-muted">
              {{ isEditingNote ? t('architect_note_hint') : t('architect_workout_hint') }}
            </div>
          </div>
        </div>

        <div
          v-if="isEditingNote"
          class="-mx-4 space-y-4 rounded-none border-y border-default/70 bg-default/70 px-4 py-4 sm:mx-0 sm:rounded-2xl sm:border sm:bg-default sm:p-4"
        >
          <UFormField :label="t('architect_field_title')" :help="t('architect_title_help')">
            <UInput
              v-model="editingWorkout.title"
              :placeholder="t('architect_note_title_placeholder')"
            />
          </UFormField>
          <UFormField :label="t('architect_body')" :help="t('architect_body_help')">
            <UTextarea
              v-model="editingWorkout.description"
              :rows="8"
              autoresize
              :placeholder="t('architect_body_placeholder')"
            />
          </UFormField>
        </div>

        <div v-else class="space-y-5">
          <section
            class="-mx-4 space-y-4 rounded-none border-y border-default/70 bg-default/70 px-4 py-4 sm:mx-0 sm:rounded-2xl sm:border sm:bg-default sm:p-4"
          >
            <div class="text-[10px] font-black uppercase tracking-[0.2em] text-muted">
              {{ t('architect_identity') }}
            </div>
            <UFormField
              :label="t('architect_workout_title')"
              :help="t('architect_workout_title_help')"
            >
              <UInput
                v-model="editingWorkout.title"
                :placeholder="t('architect_workout_title_placeholder')"
              />
            </UFormField>
            <UFormField :label="t('architect_description')" :help="t('architect_optional_context')">
              <UTextarea
                v-model="editingWorkout.description"
                :rows="4"
                autoresize
                :placeholder="t('architect_focus_placeholder')"
              />
            </UFormField>
          </section>

          <section
            class="-mx-4 space-y-4 rounded-none border-y border-default/70 bg-default/70 px-4 py-4 sm:mx-0 sm:rounded-2xl sm:border sm:bg-default sm:p-4"
          >
            <div class="text-[10px] font-black uppercase tracking-[0.2em] text-muted">
              {{ t('architect_metadata') }}
            </div>
            <div class="grid gap-4 sm:grid-cols-2">
              <UFormField :label="t('architect_type')">
                <USelect v-model="editingWorkout.type" :items="workoutTypeItems" />
              </UFormField>
              <UFormField :label="t('architect_category')">
                <UInput
                  v-model="editingWorkout.category"
                  :placeholder="t('architect_category_placeholder')"
                />
              </UFormField>
            </div>
          </section>

          <section
            class="-mx-4 space-y-4 rounded-none border-y border-default/70 bg-default/70 px-4 py-4 sm:mx-0 sm:rounded-2xl sm:border sm:bg-default sm:p-4"
          >
            <div class="text-[10px] font-black uppercase tracking-[0.2em] text-muted">
              {{ t('architect_load') }}
            </div>
            <div class="grid gap-4 sm:grid-cols-2">
              <UFormField :label="t('architect_minutes')">
                <UInput
                  v-model.number="editingWorkout.durationMinutes"
                  type="number"
                  min="0"
                  placeholder="60"
                />
              </UFormField>
              <UFormField label="TSS">
                <UInput
                  v-model.number="editingWorkout.tss"
                  type="number"
                  min="0"
                  placeholder="50"
                />
              </UFormField>
            </div>
          </section>
        </div>
      </div>
    </template>
    <template #footer>
      <div class="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <UButton
          v-if="workoutEditorMode === 'edit'"
          color="error"
          variant="ghost"
          icon="i-heroicons-trash"
          @click="
            () => {
              void handleRemoveWorkout()
            }
          "
        >
          {{ isEditingNote ? t('architect_delete_note') : t('architect_remove_workout') }}
        </UButton>
        <div v-else />

        <div class="flex flex-col gap-2 sm:flex-row">
          <UButton
            color="neutral"
            variant="ghost"
            @click="
              () => {
                isWorkoutEditorOpen = false
              }
            "
          >
            {{ t('architect_cancel') }}
          </UButton>
          <UButton
            v-if="workoutEditorMode === 'edit'"
            color="neutral"
            variant="ghost"
            @click="
              () => {
                void saveEditingWorkoutToLibrary()
              }
            "
          >
            {{
              isEditingNote ? t('architect_save_note_library') : t('architect_save_workout_library')
            }}
          </UButton>
          <UButton
            color="primary"
            icon="i-heroicons-check"
            @click="
              () => {
                void applyWorkoutEditor()
              }
            "
          >
            {{
              workoutEditorMode === 'create'
                ? isEditingNote
                  ? t('architect_add_note')
                  : t('architect_add_workout')
                : isEditingNote
                  ? t('architect_save_note')
                  : t('architect_save_workout')
            }}
          </UButton>
        </div>
      </div>
    </template>
  </UModal>

  <USlideover v-model:open="isUtilityPanelOpen" :title="t('architect_utility_panel')" side="right">
    <template #content>
      <div class="h-full overflow-y-auto p-0 sm:p-4">
        <PlanArchitectUtilityPanel
          v-if="draftPlan"
          v-model:coach-notes="draftPlan.coachNotes"
          v-model:athlete-notes="draftPlan.athleteNotes"
          :stats="utilityPanelStats"
        />
      </div>
    </template>
  </USlideover>

  <ClientOnly>
    <PlanArchitectWorkoutDrawer
      :open="isWorkoutDrawerOpen"
      :templates="workoutTemplates || []"
      :loading="workoutTemplateStatus === 'pending'"
      :error="workoutTemplateStatus === 'error'"
      :library-source="librarySource"
      :is-coaching-mode="isCoachingLibraryMode"
      @toggle="isWorkoutDrawerOpen = !isWorkoutDrawerOpen"
      @update:library-source="librarySource = $event"
      @created="refreshWorkoutTemplates"
    />
  </ClientOnly>
</template>

<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'

  import PlanArchitectTimelineChart from '~/components/plans/PlanArchitectTimelineChart.vue'
  import PlanArchitectWorkoutDrawer from '~/components/plans/PlanArchitectWorkoutDrawer.vue'
  import PlanArchitectBlockTable from '~/components/plans/PlanArchitectBlockTable.vue'
  import PlanArchitectBoard from '~/components/plans/PlanArchitectBoard.vue'
  import PlanPublicationSettings from '~/components/plans/PlanPublicationSettings.vue'
  import PlanArchitectUtilityPanel from '~/components/plans/PlanArchitectUtilityPanel.vue'
  import { usePlanArchitect } from '~/composables/usePlanArchitect'
  import { useLibrarySource } from '~/composables/useLibrarySource'

  const { t } = useTranslate('library')

  const route = useRoute()
  const planId = route.params.id as string

  useHead(computed(() => ({ title: t.value('architect_meta_title') })))
  const toast = useToast()
  const { isCoachingMode: isCoachingLibraryMode } = useLibrarySource(`plan-architect:${planId}`)
  const isImportingPlan = ref(false)

  const {
    DAYS,
    blockTypeOptions,
    loading,
    saving,
    isWorkoutDrawerOpen,
    dragOverDayKey,
    draftPlan,
    activeWeekId,
    viewMode,
    chartMetric,
    selectedChartWeekId,
    collapsedBlockIds,
    expandedAnalyticsBlockIds,
    isPlanEditorOpen,
    isUtilityPanelOpen,
    isBlockEditorOpen,
    isWeekEditorOpen,
    isWorkoutEditorOpen,
    editingBlock,
    editingWeek,
    editingWorkout,
    editingWorkoutTarget,
    workoutTemplates,
    workoutTemplateStatus,
    librarySource,
    sortedBlocks,
    totalWeeks,
    totalWorkouts,
    totalTargetMinutes,
    totalTargetTss,
    hasUnsavedChanges,
    refreshWorkoutTemplates,
    addBlock,
    removeBlock,
    openBlockEditor,
    applyBlockEditor,
    openWeekEditor,
    applyWeekEditor,
    addWeekToBlock,
    duplicateWeek,
    addWorkout,
    addNote,
    beginWorkoutDraft,
    addWorkoutFromTemplate,
    moveWorkout,
    removeWorkout,
    openWorkoutEditor,
    applyWorkoutEditor,
    workoutEditorMode,
    savePlan,
    findWeek,
    findBlock,
    orderedWeeks
  } = usePlanArchitect(planId)

  async function importPlanToLibrary() {
    if (isImportingPlan.value) return

    isImportingPlan.value = true
    try {
      const imported: any = await $fetch<any, string & {}>(`/api/library/plans/${planId}/import`, {
        method: 'POST'
      })
      toast.add({
        title: imported.imported
          ? t.value('architect_toast_added')
          : t.value('architect_toast_opened'),
        color: 'success'
      })
      await navigateTo(`/library/plans/${imported.planId}/architect`)
    } catch (error: any) {
      toast.add({
        title: t.value('architect_toast_add_failed'),
        description: error?.data?.message || t.value('architect_try_again'),
        color: 'error'
      })
    } finally {
      isImportingPlan.value = false
    }
  }

  const STRATEGIES = ['LINEAR', 'POLARIZED', 'PYRAMIDAL', 'BASE_BUILD_PEAK', 'REVERSE_LINEAR']

  const strategyItems = computed(() =>
    STRATEGIES.map((value) => ({
      value,
      label: t.value(`architect_strategy_option_${value.toLowerCase()}`)
    }))
  )

  function formatStrategy(strategy?: string | null) {
    if (!strategy) return t.value('architect_not_set')
    if (STRATEGIES.includes(strategy)) {
      return t.value(`architect_strategy_${strategy.toLowerCase()}`)
    }
    return (strategy.charAt(0) + strategy.slice(1).toLowerCase()).replaceAll('_', ' ')
  }

  function formatMinutes(minutes: number) {
    const safeMinutes = Math.max(0, Math.round(minutes || 0))
    const hours = Math.floor(safeMinutes / 60)
    const remainder = safeMinutes % 60
    if (!hours) return `${remainder}m`
    if (!remainder) return `${hours}h`
    return `${hours}h ${remainder}m`
  }

  const isEditingNote = computed(
    () => editingWorkout.value?.category === 'Note' || editingWorkout.value?.type === 'Note'
  )

  const workoutTypeItems = computed(() =>
    [
      ['Ride', 'architect_type_ride'],
      ['Run', 'architect_type_run'],
      ['Swim', 'architect_type_swim'],
      ['WeightTraining', 'architect_type_weights'],
      ['Workout', 'architect_type_workout'],
      ['Recovery', 'architect_type_recovery']
    ].map(([value, key]) => ({ value: value!, label: t.value(key!) }))
  )

  // Buckets are grouped by their English name; only the display is translated.
  function bucketLabel(bucket: string) {
    const keys: Record<string, string> = {
      Run: 'architect_type_run',
      Ride: 'architect_type_ride',
      Gym: 'architect_bucket_gym',
      'Rest/Recovery': 'architect_bucket_rest',
      Notes: 'architect_bucket_notes',
      Other: 'architect_bucket_other'
    }
    return keys[bucket] ? t.value(keys[bucket]) : bucket
  }

  // Page Specific Analytics & Helpers
  const classifyWorkout = (w: any) => {
    const f = `${w.type || ''} ${w.category || ''}`.toUpperCase()
    if (f.includes('NOTE')) return 'Notes'
    if (f.includes('RUN')) return 'Run'
    if (f.includes('RIDE') || f.includes('BIKE') || f.includes('CYCLE')) return 'Ride'
    if (f.includes('GYM') || f.includes('STRENGTH')) return 'Gym'
    if (f.includes('REST') || f.includes('RECOVERY')) return 'Rest/Recovery'
    return 'Other'
  }

  const weekAnalytics = computed(() => {
    let globalWeek = 1
    return sortedBlocks.value.flatMap((block: any) => {
      return orderedWeeks(block).map((week: any) => {
        const workouts = week.workouts || []
        const scheduledMinutes = workouts.reduce(
          (sum: number, w: any) => sum + Math.round((w.durationSec || 0) / 60),
          0
        )
        const scheduledTss = workouts.reduce(
          (sum: number, w: any) => sum + Math.round(w.tss || 0),
          0
        )

        // Calculate type breakdown for stacked chart
        const activityLabels = ['Run', 'Ride', 'Gym', 'Rest/Recovery', 'Notes', 'Other']
        const breakdown = activityLabels.map((label) => ({
          label,
          count: 0,
          minutes: 0,
          tss: 0
        }))

        workouts.forEach((w: any) => {
          const label = classifyWorkout(w)
          const entry = breakdown.find((b) => b.label === label) ?? breakdown[breakdown.length - 1]!
          entry.count++
          entry.minutes += Math.round((w.durationSec || 0) / 60)
          entry.tss += Math.round(w.tss || 0)
        })

        return {
          weekId: week.id,
          weekNumber: globalWeek++,
          focus: week.focus,
          weekFocus: week.focus || t.value('architect_untitled'),
          blockId: block.id,
          blockName: block.name,
          blockType: block.type,
          targetMinutes: Number(week.volumeTargetMinutes) || 0,
          scheduledMinutes,
          targetTss: Number(week.tssTarget) || 0,
          scheduledTss,
          workoutCount: workouts.length,
          typeBreakdown: breakdown
        }
      })
    })
  })

  const blockAnalytics = computed(() => {
    return sortedBlocks.value.map((block) => {
      const relatedWeeks = weekAnalytics.value.filter((w) => w.blockId === block.id)
      return {
        blockId: block.id,
        blockName: block.name,
        blockType: block.type,
        startWeekNumber: relatedWeeks[0]?.weekNumber || 0,
        endWeekNumber: relatedWeeks[relatedWeeks.length - 1]?.weekNumber || 0,
        weekCount: block.weeks?.length || 0,
        targetMinutes: relatedWeeks.reduce((s, w) => s + w.targetMinutes, 0),
        scheduledMinutes: relatedWeeks.reduce((s, w) => s + w.scheduledMinutes, 0),
        targetTss: relatedWeeks.reduce((s, w) => s + w.targetTss, 0),
        scheduledTss: relatedWeeks.reduce((s, w) => s + w.scheduledTss, 0),
        workoutCount: relatedWeeks.reduce((s, w) => s + w.workoutCount, 0)
      }
    })
  })

  const selectedWeekAnalytics = computed(
    () =>
      weekAnalytics.value.find((w) => w.weekId === selectedChartWeekId.value) ||
      weekAnalytics.value[0] ||
      null
  )

  const selectedWeekBreakdown = computed(() => {
    const selected = selectedWeekAnalytics.value
    if (!selected || !draftPlan.value) return []

    const week = findWeek(selected.weekId)
    const workouts = week?.workouts || []
    const buckets = workouts.reduce((acc: any, w: any) => {
      const label = classifyWorkout(w)
      if (!acc[label]) acc[label] = { count: 0, minutes: 0 }
      acc[label].count++
      acc[label].minutes += Math.round((w.durationSec || 0) / 60)
      return acc
    }, {})

    const colorMap: any = {
      Run: 'success',
      Ride: 'info',
      Gym: 'secondary',
      'Rest/Recovery': 'warning',
      Notes: 'warning',
      Other: 'neutral'
    }

    return ['Run', 'Ride', 'Gym', 'Rest/Recovery', 'Notes', 'Other']
      .map((label) => ({
        label,
        count: buckets[label]?.count || 0,
        minutes: buckets[label]?.minutes || 0,
        color: colorMap[label] || 'neutral'
      }))
      .filter((b) => b.count > 0)
  })

  const headlineMetrics = computed(() => [
    { label: t.value('architect_metric_blocks'), value: sortedBlocks.value.length },
    { label: t.value('architect_metric_weeks'), value: totalWeeks.value },
    { label: t.value('architect_metric_items'), value: totalWorkouts.value },
    { label: t.value('architect_metric_difficulty'), value: draftPlan.value?.difficulty || 1 },
    {
      label: t.value('architect_metric_strategy'),
      value: formatStrategy(draftPlan.value?.strategy)
    },
    { label: t.value('architect_metric_time'), value: formatMinutes(totalTargetMinutes.value) },
    { label: 'TSS', value: totalTargetTss.value }
  ])

  const utilityPanelStats = computed(() => {
    const disciplineBreakdown: Record<string, number> = {
      Run: 0,
      Ride: 0,
      Gym: 0,
      'Rest/Recovery': 0,
      Notes: 0,
      Other: 0
    }

    weekAnalytics.value.forEach((w: any) => {
      w.typeBreakdown.forEach((b: any) => {
        disciplineBreakdown[b.label] += b.count
      })
    })

    return {
      totalWeeks: totalWeeks.value,
      totalWorkouts: totalWorkouts.value,
      avgWeeklyMinutes: totalWeeks.value ? totalTargetMinutes.value / totalWeeks.value : 0,
      avgWeeklyTss: totalWeeks.value ? totalTargetTss.value / totalWeeks.value : 0,
      workoutDensity: totalWeeks.value ? totalWorkouts.value / totalWeeks.value : 0,
      disciplineBreakdown
    }
  })

  const chartBlockRanges = computed(() => {
    return blockAnalytics.value
      .map((block) => ({
        blockId: block.blockId,
        blockName: block.blockName,
        blockType: block.blockType,
        startIndex: weekAnalytics.value.findIndex((w) => w.blockId === block.blockId),
        endIndex:
          weekAnalytics.value.length -
          1 -
          [...weekAnalytics.value].reverse().findIndex((w) => w.blockId === block.blockId)
      }))
      .filter((b) => b.startIndex >= 0)
  })

  const publicationWeekOptions = computed(() =>
    sortedBlocks.value.flatMap((block: any) =>
      orderedWeeks(block).map((week: any) => ({
        id: week.id,
        label: week.focus
          ? t.value('architect_week_option_focus', { week: week.weekNumber, focus: week.focus })
          : t.value('architect_week_option', { week: week.weekNumber }),
        blockName: block.name
      }))
    )
  )

  // Local View Logic
  function toggleBlockCollapsed(blockId: string) {
    collapsedBlockIds.value = collapsedBlockIds.value.includes(blockId)
      ? collapsedBlockIds.value.filter((id) => id !== blockId)
      : [...collapsedBlockIds.value, blockId]
  }

  function toggleAnalyticsBlockExpanded(blockId: string) {
    expandedAnalyticsBlockIds.value = expandedAnalyticsBlockIds.value.includes(blockId)
      ? expandedAnalyticsBlockIds.value.filter((id) => id !== blockId)
      : [...expandedAnalyticsBlockIds.value, blockId]
  }

  async function handleChartWeekSelect(weekId: string) {
    selectedChartWeekId.value = weekId
    activeWeekId.value = weekId
  }

  async function scrollToWeek(weekId: string) {
    activeWeekId.value = weekId
    if (viewMode.value === 'board') {
      await nextTick()
      const el = document.getElementById(`architect-week-${weekId}`)
      if (el) el.scrollIntoView({ behavior: 'smooth', block: 'center' })
    }
  }

  function updateWeekTarget(weekId: string, field: string, value: number) {
    const week = findWeek(weekId)
    if (week) week[field] = value
  }

  function createAndEditDayItem(
    weekId: string,
    dayIndex: number,
    kind: 'workout' | 'note' = 'workout'
  ) {
    beginWorkoutDraft(weekId, dayIndex, kind)
  }

  function handleRemoveWorkout() {
    if (editingWorkout.value && editingWorkoutTarget.value?.workoutId) {
      removeWorkout(editingWorkoutTarget.value.weekId, editingWorkoutTarget.value.workoutId)
      isWorkoutEditorOpen.value = false
    }
  }

  function isWorkoutInLibrary(workout: any) {
    return (workoutTemplates.value || []).some(
      (t: any) =>
        t.title === workout.title && String(t.category || '') === String(workout.category || '')
    )
  }

  async function copyWorkoutToLibrary(workout: any) {
    try {
      await $fetch<any, string & {}>('/api/library/workouts', {
        method: 'POST',
        body: {
          title: workout.title,
          description: workout.description || undefined,
          type: workout.type,
          category: workout.category,
          durationSec: workout.durationSec,
          tss: workout.tss,
          structuredWorkout: workout.structuredWorkout || null
        }
      })
      await refreshWorkoutTemplates()
      toast.add({ title: t.value('architect_toast_copied'), color: 'success' })
    } catch (e) {
      toast.add({ title: t.value('architect_toast_copy_failed'), color: 'error' })
    }
  }

  async function saveEditingWorkoutToLibrary() {
    if (!editingWorkout.value) return

    try {
      await $fetch<any, string & {}>('/api/library/workouts', {
        method: 'POST',
        body: {
          title: editingWorkout.value.title,
          description: editingWorkout.value.description || undefined,
          type: editingWorkout.value.type,
          category: editingWorkout.value.category,
          durationSec:
            editingWorkout.value.category === 'Note'
              ? 0
              : (Number(editingWorkout.value.durationMinutes) || 0) * 60,
          tss: editingWorkout.value.category === 'Note' ? 0 : Number(editingWorkout.value.tss) || 0,
          structuredWorkout:
            editingWorkout.value.category === 'Note'
              ? null
              : editingWorkout.value.structuredWorkout || null
        }
      })
      await refreshWorkoutTemplates()
      toast.add({ title: t.value('architect_toast_saved'), color: 'success' })
    } catch (error) {
      toast.add({ title: t.value('architect_toast_save_failed'), color: 'error' })
    }
  }

  // Drag and Drop
  function onArchitectDayDragOver(weekId: string, dayIndex: number) {
    dragOverDayKey.value = `${weekId}:${dayIndex}`
  }
  function onArchitectDayDragLeave() {
    dragOverDayKey.value = null
  }
  function onArchitectDayDrop(weekId: string, dayIndex: number, event: DragEvent) {
    dragOverDayKey.value = null
    const data = event.dataTransfer?.getData('application/json')
    if (data) {
      const { template } = JSON.parse(data)
      addWorkoutFromTemplate(weekId, dayIndex, template)
    }
  }

  function handleTableWorkoutDrop(payload: { toWeekId: string; toDayIndex: number; data: string }) {
    const parsed = JSON.parse(payload.data)
    if (parsed.moveWorkout) {
      // Reorder: existing workout dragged to new day
      moveWorkout(parsed.fromWeekId, parsed.workoutId, payload.toWeekId, payload.toDayIndex)
    } else if (parsed.template) {
      // From drawer: add from library template
      addWorkoutFromTemplate(payload.toWeekId, payload.toDayIndex, parsed.template)
    }
  }
</script>
