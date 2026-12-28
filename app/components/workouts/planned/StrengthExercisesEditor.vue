<template>
  <div class="space-y-5">
    <div class="flex flex-wrap items-end gap-x-4 gap-y-3">
      <UFormField :label="t('editor_duration_min')" class="w-32">
        <UInput
          v-model.number="manualDurationMinutes"
          type="number"
          min="1"
          step="any"
          class="w-full"
        />
      </UFormField>
      <UFormField :label="t('editor_tss_override')" class="w-32">
        <UInput
          v-model="manualTssInput"
          type="number"
          min="0"
          step="1"
          class="w-full"
          :placeholder="`${t('editor_auto')} (${calculatedTss})`"
        />
      </UFormField>
      <p class="py-1.5 text-sm text-muted">
        {{ t('editor_summary_blocks', { count: summary.blockCount }) }} ·
        {{ t('strength_exercise_count', { count: summary.exerciseCount }) }} ·
        {{ t('strength_set_count', { count: summary.totalSets }) }}
      </p>
    </div>

    <div v-if="localBlocks.length" class="space-y-4">
      <div
        v-for="(block, blockIndex) in localBlocks"
        :key="block.id"
        class="border-t border-default pt-4"
      >
        <div>
          <div class="space-y-3">
            <div class="flex items-center gap-1">
              <h3 class="me-auto text-sm font-medium text-muted">
                {{ blockTypeLabel(block.type) }} ·
                {{ t('strength_exercise_count', { count: block.steps.length }) }}
              </h3>
              <UButton
                size="sm"
                color="neutral"
                variant="ghost"
                icon="i-ph-caret-up-bold"
                :aria-label="`${block.title || blockIndex + 1}: ${t('editor_up')}`"
                :disabled="blockIndex === 0"
                @click="
                  () => {
                    void moveBlock(blockIndex, -1)
                  }
                "
              />
              <UButton
                size="sm"
                color="neutral"
                variant="ghost"
                icon="i-ph-caret-down-bold"
                :aria-label="`${block.title || blockIndex + 1}: ${t('editor_down')}`"
                :disabled="blockIndex === localBlocks.length - 1"
                @click="
                  () => {
                    void moveBlock(blockIndex, 1)
                  }
                "
              />
              <UButton
                size="sm"
                color="neutral"
                variant="ghost"
                icon="i-ph-trash-bold"
                :aria-label="`${block.title || blockIndex + 1}: ${t('editor_delete_block')}`"
                :disabled="localBlocks.length === 1"
                @click="
                  () => {
                    void removeBlock(blockIndex)
                  }
                "
              />
            </div>

            <div
              class="grid grid-cols-[minmax(0,1fr)_9.5rem] gap-3 sm:grid-cols-[minmax(0,1fr)_160px]"
            >
              <UInput
                v-model="block.title"
                :aria-label="`${blockIndex + 1}. ${t('editor_block_title')}`"
                :placeholder="t('editor_block_title')"
              />
              <UInput
                v-model.number="block.durationSec"
                :aria-label="`${block.title || blockIndex + 1}: ${t('editor_block_duration')}`"
                type="number"
                min="0"
                :placeholder="t('editor_block_duration')"
              />
            </div>

            <UTextarea
              v-model="block.notes"
              :aria-label="`${block.title || blockIndex + 1}: ${t('editor_block_notes')}`"
              :rows="2"
              autoresize
              class="w-full"
              :placeholder="t('editor_block_notes')"
            />
          </div>
        </div>

        <div v-if="block.steps.length" class="mt-2">
          <draggable
            v-model="block.steps"
            item-key="id"
            handle=".drag-handle"
            ghost-class="opacity-50"
            chosen-class="strength-step-chosen"
            class="divide-y divide-default"
            data-reorder-list
            @start="startExerciseDrag(block, $event)"
            @end="endExerciseDrag"
          >
            <template #item="{ element: step, index: stepIndex }">
              <div
                :class="[
                  'bg-default py-4 transition-all',
                  isStepBeingDragged(step) ? 'strength-step-dragging' : ''
                ]"
              >
                <div class="space-y-4">
                  <div class="flex items-center gap-1">
                    <UButton
                      :aria-label="$t({ key: 'a11y_reorder', ns: 'common' })"
                      color="neutral"
                      variant="ghost"
                      size="sm"
                      icon="i-ph-list-bold"
                      class="drag-handle -ms-2 cursor-grab active:cursor-grabbing"
                    />
                    <UiReorderButtons
                      :index="stepIndex"
                      :length="block.steps.length"
                      :label="step.name || `${t('editor_exercise')} ${stepIndex + 1}`"
                      @move="block.steps = moveItem(block.steps, stepIndex, $event)"
                    />
                    <UButton
                      color="neutral"
                      variant="outline"
                      class="min-w-0 max-w-xl flex-1 justify-start"
                      :aria-label="`${t('editor_exercise')} ${stepIndex + 1}: ${step.name || t('editor_select_exercise')}`"
                      @click="
                        () => {
                          void openLibraryPicker(blockIndex, stepIndex)
                        }
                      "
                    >
                      <span class="truncate">{{ step.name || t('editor_select_exercise') }}</span>
                    </UButton>
                    <UBadge
                      v-if="step.libraryExerciseId"
                      color="neutral"
                      variant="soft"
                      size="sm"
                      class="ms-2 max-sm:hidden"
                    >
                      {{ t('strength_saved_exercise') }}
                    </UBadge>
                    <UDropdownMenu
                      :items="stepMenuItems(blockIndex, stepIndex, step)"
                      :content="{ align: 'end' }"
                    >
                      <UButton
                        class="ms-auto"
                        color="neutral"
                        variant="ghost"
                        size="sm"
                        icon="i-ph-dots-three-bold"
                        :loading="savingLibraryExerciseId === step.id"
                        :aria-label="$t({ key: 'a11y_more', ns: 'common' })"
                      />
                    </UDropdownMenu>
                  </div>

                  <div v-if="isDraggingExercises" class="text-sm text-muted">
                    {{ t('editor_set_count', { count: step.setRows.length }) }}
                  </div>

                  <div v-else class="overflow-x-auto">
                    <table class="min-w-full divide-y divide-default text-sm xl:table-fixed">
                      <colgroup>
                        <col style="width: 56px" />
                        <col v-if="step.loadMode !== 'none'" style="width: 150px" />
                        <col />
                        <col v-if="step.showRestColumn" style="width: 180px" />
                      </colgroup>
                      <thead>
                        <tr>
                          <th class="px-3 py-2 text-left text-xs font-medium text-muted">
                            {{ t('strength_set') }}
                          </th>
                          <th
                            v-if="step.loadMode !== 'none'"
                            class="px-3 py-2 text-left text-xs font-medium text-muted"
                          >
                            {{ loadModeLabel(step.loadMode) }}
                          </th>
                          <th class="px-3 py-2 text-left text-xs font-medium text-muted">
                            {{ prescriptionColumnLabel(step.prescriptionMode) }}
                          </th>
                          <th
                            v-if="step.showRestColumn"
                            class="px-3 py-2 text-left text-xs font-medium text-muted"
                          >
                            {{ t('editor_rest_override') }}
                          </th>
                        </tr>
                      </thead>
                      <tbody class="divide-y divide-default">
                        <tr v-for="row in step.setRows" :key="row.id">
                          <td class="px-3 py-2 font-medium text-highlighted">{{ row.index }}</td>
                          <td v-if="step.loadMode !== 'none'" class="px-3 py-2">
                            <UInput
                              v-model="row.loadValue"
                              :aria-label="`${step.name || stepIndex + 1}: ${t('strength_set')} ${row.index}, ${loadModeLabel(step.loadMode)}`"
                              :placeholder="loadModePlaceholder(step.loadMode)"
                            />
                          </td>
                          <td class="px-3 py-2">
                            <UInput
                              v-model="row.value"
                              :aria-label="`${step.name || stepIndex + 1}: ${t('strength_set')} ${row.index}, ${prescriptionColumnLabel(step.prescriptionMode)}`"
                              :placeholder="prescriptionPlaceholder(step.prescriptionMode)"
                            />
                          </td>
                          <td v-if="step.showRestColumn" class="px-3 py-2">
                            <UInput
                              v-model="row.restOverride"
                              :aria-label="`${step.name || stepIndex + 1}: ${t('strength_set')} ${row.index}, ${t('editor_rest_override')}`"
                              :placeholder="t('editor_use_default')"
                            />
                          </td>
                        </tr>
                      </tbody>
                    </table>
                  </div>

                  <div v-if="!isDraggingExercises" class="flex gap-2">
                    <UButton
                      size="xs"
                      color="neutral"
                      variant="outline"
                      @click="
                        () => {
                          void addSetRow(step)
                        }
                      "
                    >
                      {{ t('editor_add_set') }}
                    </UButton>
                    <UButton
                      size="xs"
                      color="neutral"
                      variant="outline"
                      :disabled="step.setRows.length <= 1"
                      @click="
                        () => {
                          void removeSetRow(step)
                        }
                      "
                    >
                      {{ t('editor_remove_set') }}
                    </UButton>
                  </div>

                  <div v-if="step.notes && !isDraggingExercises" class="text-sm text-muted">
                    {{ step.notes }}
                  </div>
                </div>
              </div>
            </template>
          </draggable>
        </div>
        <div v-else class="mt-4 text-sm text-muted">
          {{ t('editor_no_exercises') }}
        </div>
        <UButton
          class="mt-2"
          color="neutral"
          variant="outline"
          icon="i-ph-plus-bold"
          @click="
            () => {
              void openLibraryPicker(blockIndex)
            }
          "
        >
          {{ t('editor_add_exercise') }}
        </UButton>
      </div>
    </div>

    <div class="border-t border-default pt-4">
      <UButton
        color="neutral"
        variant="outline"
        icon="i-ph-plus-bold"
        @click="
          () => {
            isBlockTypeModalOpen = true
          }
        "
      >
        {{ t('editor_add_block') }}
      </UButton>
    </div>

    <div
      class="sticky -bottom-8 z-10 -mx-4 -mb-4 flex justify-end gap-2 rounded-b-xl border-t border-default bg-default p-4 sm:-bottom-20 sm:-mx-6 sm:-mb-6 sm:px-6"
    >
      <UButton
        color="neutral"
        variant="outline"
        @click="
          () => {
            void cancelEditing()
          }
        "
        >{{ t('detail_cancel') }}</UButton
      >
      <UButton
        color="primary"
        :loading="saving"
        @click="
          () => {
            void saveChanges()
          }
        "
        >{{ t('editor_save_routine') }}</UButton
      >
    </div>

    <UModal
      v-model:open="isBlockTypeModalOpen"
      :title="t('editor_add_block')"
      :description="t('editor_add_block_desc')"
    >
      <template #body>
        <div class="grid gap-3 sm:grid-cols-2">
          <UButton
            v-for="blockType in blockTypeOptions"
            :key="blockType.value"
            color="neutral"
            variant="outline"
            class="justify-start"
            @click="
              () => {
                void addBlock(blockType.value)
              }
            "
          >
            {{ blockType.label }}
          </UButton>
        </div>
      </template>
    </UModal>

    <UModal
      v-model:open="isLibraryModalOpen"
      :title="t('editor_add_exercise')"
      :description="t('editor_add_exercise_desc')"
      :ui="{ content: 'sm:max-w-3xl' }"
    >
      <template #body>
        <div class="space-y-4">
          <UInput
            v-model="libraryQuery"
            :aria-label="t('editor_search_placeholder')"
            icon="i-ph-magnifying-glass-bold"
            class="w-full"
            :placeholder="t('editor_search_placeholder')"
          />

          <div class="flex justify-between gap-2">
            <div class="text-sm text-muted">{{ t('editor_pick_or_create') }}</div>
            <UButton
              size="sm"
              color="neutral"
              variant="outline"
              @click="
                () => {
                  void openCustomExerciseModal()
                }
              "
            >
              {{ t('editor_create_custom') }}
            </UButton>
          </div>

          <div
            v-if="libraryLoading"
            class="rounded-xl border border-default bg-muted p-4 text-sm text-muted"
          >
            {{ t('editor_loading_saved') }}
          </div>
          <div
            v-else-if="!libraryItems.length"
            class="rounded-xl border border-dashed border-default bg-muted p-5 text-sm text-muted"
          >
            {{ t('editor_no_matches') }}
          </div>
          <div v-else class="space-y-3">
            <div
              v-for="item in libraryItems"
              :key="item.id"
              class="flex flex-col gap-3 rounded-xl border border-default bg-default p-4 sm:flex-row sm:items-start sm:justify-between"
            >
              <div class="min-w-0 flex-1 space-y-1">
                <div class="flex flex-wrap items-center gap-2">
                  <div class="font-semibold text-highlighted">{{ item.title }}</div>
                  <UBadge v-if="item.ownerScope" color="neutral" variant="soft" size="sm">
                    {{ enumLabel(item.ownerScope) }}
                  </UBadge>
                  <UBadge v-if="item.movementPattern" color="neutral" variant="subtle" size="sm">
                    {{ formatOptionLabel(item.movementPattern) }}
                  </UBadge>
                  <UBadge v-if="item.prescriptionMode" color="neutral" variant="subtle" size="sm">
                    {{ prescriptionColumnLabel(item.prescriptionMode) }}
                  </UBadge>
                </div>
                <div class="text-sm text-muted">
                  <span>{{
                    t('strength_set_count', { count: item.setRows?.length || item.sets || 1 })
                  }}</span>
                  <span v-if="item.defaultRest || item.rest" class="mx-1">•</span>
                  <span v-if="item.defaultRest || item.rest">
                    {{ t('strength_rest_value', { value: item.defaultRest || item.rest }) }}
                  </span>
                </div>
                <div v-if="item.notes" class="line-clamp-2 text-sm text-muted">
                  {{ item.notes }}
                </div>
              </div>
              <div class="flex shrink-0 gap-2">
                <UButton
                  size="sm"
                  color="primary"
                  @click="
                    () => {
                      void selectLibraryExercise(item)
                    }
                  "
                >
                  {{ t('editor_use_exercise') }}
                </UButton>
                <UButton
                  size="sm"
                  color="error"
                  variant="ghost"
                  :loading="deletingLibraryExerciseId === item.id"
                  @click="
                    () => {
                      void deleteLibraryExercise(item)
                    }
                  "
                >
                  {{ t('editor_delete') }}
                </UButton>
              </div>
            </div>
          </div>
        </div>
      </template>
    </UModal>

    <UiSaveModal
      v-model:open="isCustomExerciseModalOpen"
      :saving="creatingCustomExercise"
      :title="t('editor_create_custom')"
      :description="t('editor_create_desc')"
      :ui="{ content: 'sm:max-w-4xl' }"
    >
      <template #body>
        <div class="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)]">
          <div class="space-y-4">
            <UInput
              v-model="customExerciseForm.title"
              :aria-label="t('editor_exercise_title')"
              :placeholder="t('editor_exercise_title')"
            />
            <USelect
              :aria-label="t('strength_movement_pattern')"
              :items="movementPatternOptions"
              :model-value="selectValue(customExerciseForm.movementPattern)"
              class="w-full"
              @update:model-value="
                customExerciseForm.movementPattern = normalizeSelectValue($event)
              "
            />
            <USelect
              :aria-label="t('strength_intent')"
              :items="intentOptions"
              :model-value="selectValue(customExerciseForm.intent)"
              class="w-full"
              @update:model-value="customExerciseForm.intent = normalizeSelectValue($event)"
            />
            <UInput
              v-model="customExerciseForm.videoUrl"
              :aria-label="t('editor_video_url')"
              :placeholder="t('editor_video_url')"
            />
            <UTextarea
              v-model="customExerciseForm.notes"
              :aria-label="t('editor_instructions_notes')"
              :rows="4"
              autoresize
              :placeholder="t('editor_instructions_notes')"
            />
          </div>

          <div class="space-y-4">
            <div class="space-y-3 rounded-xl border border-default bg-muted p-4">
              <div class="text-sm font-semibold text-highlighted">{{ t('editor_parameters') }}</div>
              <div
                v-for="(parameter, parameterIndex) in getCustomParameterTokens()"
                :key="`custom-parameter-${parameterIndex}`"
                class="grid gap-3 md:grid-cols-[120px_minmax(0,1fr)_auto]"
              >
                <div class="flex items-center text-xs font-medium text-muted">
                  {{
                    parameterIndex === 0
                      ? t('editor_primary_metric')
                      : t('editor_additional_metric')
                  }}
                </div>
                <USelect
                  :aria-label="
                    parameterIndex === 0
                      ? t('editor_primary_metric')
                      : t('editor_additional_metric')
                  "
                  :items="
                    parameterIndex === 0
                      ? primaryParameterOptions
                      : secondaryParameterOptions(customExerciseForm, parameterIndex)
                  "
                  :model-value="parameter"
                  class="w-full"
                  @update:model-value="updateCustomParameter(parameterIndex, $event)"
                />
                <UButton
                  v-if="parameterIndex > 0"
                  size="sm"
                  color="error"
                  variant="ghost"
                  @click="
                    () => {
                      void removeCustomParameter(parameterIndex)
                    }
                  "
                >
                  {{ t('editor_remove') }}
                </UButton>
              </div>
              <div class="flex flex-wrap items-center gap-3">
                <UButton
                  size="sm"
                  color="neutral"
                  variant="outline"
                  :disabled="!canAddParameter(customExerciseForm)"
                  @click="
                    () => {
                      void addCustomParameter()
                    }
                  "
                >
                  {{ t('editor_add_parameter') }}
                </UButton>
                <UInput
                  v-if="customExerciseForm.showRestColumn"
                  v-model="customExerciseForm.defaultRest"
                  :aria-label="t('editor_default_rest')"
                  class="max-w-48"
                  :placeholder="t('editor_default_rest')"
                />
              </div>
            </div>

            <div class="rounded-xl border border-default">
              <div class="flex items-center justify-between border-b border-default px-4 py-3">
                <div class="text-sm font-semibold text-highlighted">
                  {{ t('editor_starter_rows') }}
                </div>
                <div class="flex gap-2">
                  <UButton
                    size="xs"
                    color="neutral"
                    variant="outline"
                    @click="
                      () => {
                        void addCustomSetRow()
                      }
                    "
                  >
                    {{ t('editor_add_set') }}
                  </UButton>
                  <UButton
                    size="xs"
                    color="neutral"
                    variant="outline"
                    :disabled="customExerciseForm.setRows.length <= 1"
                    @click="
                      () => {
                        void removeCustomSetRow()
                      }
                    "
                  >
                    {{ t('editor_remove_set') }}
                  </UButton>
                </div>
              </div>

              <div class="overflow-x-auto">
                <table class="min-w-full divide-y divide-default text-sm">
                  <thead>
                    <tr>
                      <th class="px-3 py-2 text-left text-xs font-medium text-muted">
                        {{ t('strength_set') }}
                      </th>
                      <th
                        v-if="customExerciseForm.loadMode !== 'none'"
                        class="px-3 py-2 text-left text-xs font-medium text-muted"
                      >
                        {{ loadModeLabel(customExerciseForm.loadMode) }}
                      </th>
                      <th class="px-3 py-2 text-left text-xs font-medium text-muted">
                        {{ prescriptionColumnLabel(customExerciseForm.prescriptionMode) }}
                      </th>
                      <th
                        v-if="customExerciseForm.showRestColumn"
                        class="px-3 py-2 text-left text-xs font-medium text-muted"
                      >
                        {{ t('editor_rest_override') }}
                      </th>
                    </tr>
                  </thead>
                  <tbody class="divide-y divide-default">
                    <tr v-for="row in customExerciseForm.setRows" :key="row.id">
                      <td class="px-3 py-2 font-medium text-highlighted">{{ row.index }}</td>
                      <td v-if="customExerciseForm.loadMode !== 'none'" class="px-3 py-2">
                        <UInput
                          v-model="row.loadValue"
                          :aria-label="`${t('strength_set')} ${row.index}, ${loadModeLabel(customExerciseForm.loadMode)}`"
                          :placeholder="loadModePlaceholder(customExerciseForm.loadMode)"
                        />
                      </td>
                      <td class="px-3 py-2">
                        <UInput
                          v-model="row.value"
                          :aria-label="`${t('strength_set')} ${row.index}, ${prescriptionColumnLabel(customExerciseForm.prescriptionMode)}`"
                          :placeholder="
                            prescriptionPlaceholder(customExerciseForm.prescriptionMode)
                          "
                        />
                      </td>
                      <td v-if="customExerciseForm.showRestColumn" class="px-3 py-2">
                        <UInput
                          v-model="row.restOverride"
                          :aria-label="`${t('strength_set')} ${row.index}, ${t('editor_rest_override')}`"
                          :placeholder="t('editor_use_default')"
                        />
                      </td>
                    </tr>
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        </div>
      </template>
      <template #footer>
        <div class="flex justify-end gap-2">
          <UButton
            color="neutral"
            variant="outline"
            @click="
              () => {
                isCustomExerciseModalOpen = false
              }
            "
          >
            {{ t('detail_cancel') }}
          </UButton>
          <UButton
            color="primary"
            :loading="creatingCustomExercise"
            @click="
              () => {
                void createCustomExercise()
              }
            "
          >
            {{ t('editor_save_insert') }}
          </UButton>
        </div>
      </template>
    </UiSaveModal>

    <USlideover
      v-model:open="isAdvancedOpen"
      side="right"
      :title="t('strength_details_title')"
      :description="t('editor_details_desc')"
    >
      <template #body>
        <div v-if="activeStep" class="flex flex-col gap-4">
          <UInput
            v-model="activeStep.name"
            :aria-label="t('editor_exercise_name')"
            :placeholder="t('editor_exercise_name')"
            size="lg"
          />

          <div class="grid gap-3 md:grid-cols-2">
            <USelect
              :aria-label="t('strength_movement_pattern')"
              :items="movementPatternOptions"
              :model-value="selectValue(activeStep.movementPattern)"
              @update:model-value="activeStep.movementPattern = normalizeSelectValue($event)"
            />
            <USelect
              :aria-label="t('strength_intent')"
              :items="intentOptions"
              :model-value="selectValue(activeStep.intent)"
              @update:model-value="activeStep.intent = normalizeSelectValue($event)"
            />
          </div>

          <UInput
            v-model="activeStep.videoUrl"
            :aria-label="t('editor_video_url')"
            :placeholder="t('editor_video_url')"
          />

          <div class="rounded-xl border border-default bg-muted p-4">
            <div class="text-sm font-semibold text-highlighted">
              {{ t('editor_table_options') }}
            </div>
            <div class="mt-3 space-y-3">
              <div
                v-for="(parameter, parameterIndex) in getStepParameterTokens(activeStep)"
                :key="`${activeStep.id}-parameter-${parameterIndex}`"
                class="grid gap-3 md:grid-cols-[120px_minmax(0,1fr)_auto]"
              >
                <div class="flex items-center text-xs font-medium text-muted">
                  {{
                    parameterIndex === 0
                      ? t('editor_primary_metric')
                      : t('editor_additional_metric')
                  }}
                </div>
                <USelect
                  :aria-label="
                    parameterIndex === 0
                      ? t('editor_primary_metric')
                      : t('editor_additional_metric')
                  "
                  :items="
                    parameterIndex === 0
                      ? primaryParameterOptions
                      : secondaryParameterOptions(activeStep, parameterIndex)
                  "
                  :model-value="parameter"
                  @update:model-value="updateStepParameter(activeStep, parameterIndex, $event)"
                />
                <UButton
                  v-if="parameterIndex > 0"
                  size="sm"
                  color="error"
                  variant="ghost"
                  @click="
                    () => {
                      if (activeStep) void removeStepParameter(activeStep, parameterIndex)
                    }
                  "
                >
                  {{ t('editor_remove') }}
                </UButton>
              </div>
              <div class="flex flex-wrap items-center gap-3">
                <UButton
                  size="sm"
                  color="neutral"
                  variant="outline"
                  :disabled="!activeStep || !canAddParameter(activeStep)"
                  @click="
                    () => {
                      if (activeStep) void addStepParameter(activeStep)
                    }
                  "
                >
                  {{ t('editor_add_parameter') }}
                </UButton>
                <UInput
                  v-if="activeStep.showRestColumn"
                  v-model="activeStep.defaultRest"
                  :aria-label="t('editor_default_rest')"
                  class="max-w-48"
                  :placeholder="t('editor_default_rest')"
                />
              </div>
            </div>
          </div>

          <div
            v-if="getYouTubeEmbedUrl(activeStep.videoUrl)"
            class="overflow-hidden rounded-xl border border-default bg-default"
          >
            <iframe
              :src="getYouTubeEmbedUrl(activeStep.videoUrl) || undefined"
              :title="t('editor_video_preview')"
              class="aspect-video w-full"
              loading="lazy"
              allow="
                accelerometer;
                autoplay;
                clipboard-write;
                encrypted-media;
                gyroscope;
                picture-in-picture;
              "
              allowfullscreen
            />
          </div>

          <UTextarea
            v-model="activeStep.notes"
            :aria-label="t('editor_notes_placeholder')"
            :rows="6"
            autoresize
            :placeholder="t('editor_notes_placeholder')"
          />
        </div>
      </template>
      <template v-if="activeStep" #footer>
        <UButton
          color="neutral"
          variant="outline"
          :loading="savingLibraryExerciseId === activeStep.id"
          @click="
            () => {
              void saveActiveStepToLibrary()
            }
          "
        >
          {{
            activeStep.libraryExerciseId
              ? t('editor_update_saved_exercise')
              : t('editor_save_library')
          }}
        </UButton>
        <UButton
          color="primary"
          @click="
            () => {
              isAdvancedOpen = false
            }
          "
          >{{ t('editor_done') }}</UButton
        >
      </template>
    </USlideover>
  </div>
</template>

<script setup lang="ts">
  import { confirmStructureDiscard, hasStructureDraft } from '~/utils/structure-draft'
  import { useTranslate } from '@tolgee/vue'

  import draggable from 'vuedraggable'
  import UiReorderButtons from '~/components/ui/ReorderButtons.vue'
  import { moveItem } from '~/utils/reorder'
  import { strengthSessionTss } from '#shared/strength-load'
  import {
    DEFAULT_LOAD_MODE,
    DEFAULT_PRESCRIPTION_MODE,
    createStrengthBlock,
    createStrengthSetRow,
    flattenStrengthBlocksToExercises,
    normalizeStrengthBlocks,
    normalizeStrengthSetRows,
    changeStrengthLoad,
    canOfferStrengthParameter,
    summarizeStrengthBlocks,
    type StrengthBlock,
    type StrengthBlockStep,
    type StrengthBlockType,
    type StrengthLoadMode,
    type StrengthPrescriptionMode,
    type StrengthSetRow
  } from '~/utils/strengthWorkout'
  import {
    getYouTubeEmbedUrl,
    replaceStrengthStep,
    normalizeYouTubeUrl,
    type StrengthLibraryExercise,
    type StrengthLibraryExercisePayload
  } from '~/utils/strengthExerciseLibrary'

  const { serverError, errorText } = useServerMessage()

  const { t } = useTranslate('planned-workout')
  const { enumLabel } = useEnumLabel()

  const props = defineProps<{
    structuredWorkout?: any
    exercises?: any[]
    ownerScope?: 'athlete' | 'coach'
    initialDurationSec?: number | null
    initialTss?: number | null
    saving?: boolean
    openStepTarget?: { blockIndex: number; stepIndex: number; requestId?: number } | null
  }>()

  const emit = defineEmits(['save', 'cancel'])

  async function cancelEditing() {
    if (await confirmStructureDiscard()) emit('cancel')
  }
  const toast = useToast()

  const EMPTY_SELECT_VALUE = '__none__'

  const blockTypeOptions = computed<Array<{ label: string; value: StrengthBlockType }>>(() => [
    { label: t.value('strength_block_warmup'), value: 'warmup' },
    { label: t.value('strength_block_single'), value: 'single_exercise' },
    { label: t.value('strength_block_cooldown'), value: 'cooldown' },
    { label: t.value('strength_block_superset'), value: 'superset' },
    { label: t.value('strength_block_circuit'), value: 'circuit' }
  ])

  const prescriptionModeOptions = computed<
    Array<{ label: string; value: StrengthPrescriptionMode }>
  >(() => [
    { label: t.value('strength_col_reps'), value: 'reps' },
    { label: t.value('strength_col_reps_side'), value: 'reps_per_side' },
    { label: t.value('detail_col_duration'), value: 'duration' },
    { label: t.value('strength_col_distance_m'), value: 'distance_meters' },
    { label: t.value('strength_col_distance_km'), value: 'distance_km' },
    { label: t.value('strength_col_distance_ft'), value: 'distance_ft' },
    { label: t.value('strength_col_distance_yd'), value: 'distance_yd' },
    { label: t.value('strength_col_distance_miles'), value: 'distance_miles' }
  ])

  const loadModeOptions = computed<Array<{ label: string; value: StrengthLoadMode }>>(() => [
    { label: t.value('editor_col_no_load'), value: 'none' },
    { label: t.value('editor_col_generic_load'), value: 'generic' },
    { label: t.value('strength_col_weight_lb'), value: 'weight_lb' },
    { label: t.value('strength_col_weight_kg'), value: 'weight_kg' },
    { label: t.value('strength_col_weight_side_lb'), value: 'weight_per_side_lb' },
    { label: t.value('strength_col_weight_side_kg'), value: 'weight_per_side_kg' }
  ])

  type ParameterToken =
    | `prescription:${StrengthPrescriptionMode}`
    | `load:${Exclude<StrengthLoadMode, 'none'>}`
    | 'rest'

  const primaryParameterOptions = computed<Array<{ label: string; value: ParameterToken }>>(() =>
    prescriptionModeOptions.value.map((option) => ({
      label: option.label,
      value: `prescription:${option.value}` as ParameterToken
    }))
  )

  const intentOptions = computed(() => [
    { label: t.value('editor_intent_none'), value: EMPTY_SELECT_VALUE },
    { label: t.value('editor_intent_max'), value: 'max_strength' },
    { label: t.value('editor_intent_power'), value: 'power' },
    { label: t.value('editor_intent_endurance'), value: 'muscular_endurance' },
    { label: t.value('editor_intent_prehab'), value: 'prehab' }
  ])

  const movementPatternOptions = computed(() => [
    { label: t.value('editor_pattern_none'), value: EMPTY_SELECT_VALUE },
    { label: t.value('editor_pattern_squat'), value: 'squat' },
    { label: t.value('editor_pattern_hinge'), value: 'hinge' },
    { label: t.value('editor_pattern_push'), value: 'push' },
    { label: t.value('editor_pattern_pull'), value: 'pull' },
    { label: t.value('editor_pattern_lunge'), value: 'lunge' },
    { label: t.value('editor_pattern_core'), value: 'core' },
    { label: t.value('editor_pattern_carry'), value: 'carry' },
    { label: t.value('editor_pattern_mobility'), value: 'mobility' }
  ])

  const localBlocks = ref<StrengthBlock[]>([])
  const isBlockTypeModalOpen = ref(false)
  const isLibraryModalOpen = ref(false)
  const isCustomExerciseModalOpen = ref(false)
  const isAdvancedOpen = ref(false)
  const libraryItems = ref<StrengthLibraryExercise[]>([])
  const libraryLoading = ref(false)
  const libraryQuery = ref('')
  const creatingCustomExercise = ref(false)
  const savingLibraryExerciseId = ref<string | null>(null)
  const deletingLibraryExerciseId = ref<string | null>(null)
  const isDraggingExercises = ref(false)
  const draggedStepId = ref<string | null>(null)
  const pickerTarget = reactive<{ blockIndex: number; stepIndex: number | null }>({
    blockIndex: 0,
    stepIndex: null
  })
  const activeTarget = ref<{ blockIndex: number; stepIndex: number } | null>(null)
  let libraryRequest = 0
  let libraryQueryTimer: ReturnType<typeof setTimeout> | null = null

  const customExerciseForm = reactive<{
    title: string
    movementPattern: string
    intent: string
    notes: string
    videoUrl: string
    prescriptionMode: StrengthPrescriptionMode
    loadMode: StrengthLoadMode
    defaultRest: string
    showRestColumn: boolean
    setRows: StrengthSetRow[]
  }>({
    title: '',
    movementPattern: '',
    intent: '',
    notes: '',
    videoUrl: '',
    prescriptionMode: DEFAULT_PRESCRIPTION_MODE,
    loadMode: DEFAULT_LOAD_MODE,
    defaultRest: '',
    showRestColumn: false,
    setRows: normalizeStrengthSetRows([{ value: '', loadValue: '' }])
  })

  const activeBlock = computed(() =>
    activeTarget.value ? localBlocks.value[activeTarget.value.blockIndex] : null
  )
  const activeStep = computed(() =>
    activeTarget.value && activeBlock.value
      ? activeBlock.value.steps[activeTarget.value.stepIndex]
      : null
  )
  const summary = computed(() => summarizeStrengthBlocks(localBlocks.value))
  const manualDurationMinutes = ref<number>(0)
  const manualTssInput = ref<string>('')
  const calculatedTss = computed(() =>
    strengthSessionTss(Number(manualDurationMinutes.value || 0) * 60)
  )

  const draftText = () =>
    JSON.stringify([localBlocks.value, manualDurationMinutes.value, manualTssInput.value])
  let initialDraft = ''
  let initialTssInput = ''

  // Only a load somebody chose fills the field: a calculated one there would stay as it is.
  const toTssInput = (value?: number | null) => {
    const tss = Math.round(Number(value ?? NaN))
    const isChosen =
      Number.isFinite(tss) && tss !== strengthSessionTss(manualDurationMinutes.value * 60)
    return isChosen ? String(tss) : ''
  }
  const isTssEdited = () => String(manualTssInput.value ?? '').trim() !== initialTssInput

  function resetFromProps() {
    localBlocks.value = normalizeStrengthBlocks({
      ...(props.structuredWorkout || {}),
      exercises: props.exercises || props.structuredWorkout?.exercises || []
    })

    if (!localBlocks.value.length) {
      localBlocks.value = [createStrengthBlock('single_exercise')]
    }

    const initialDurationSec = Number(props.initialDurationSec || 0)
    // Two decimals of a minute give the stored seconds back when saving.
    manualDurationMinutes.value = Math.max(
      1,
      initialDurationSec > 0
        ? Number((initialDurationSec / 60).toFixed(2))
        : Math.round(summarizeStrengthBlocks(localBlocks.value).durationSec / 60) || 1
    )
    initialTssInput = toTssInput(props.initialTss)
    manualTssInput.value = initialTssInput
    initialDraft = draftText()
  }

  watch(() => [props.structuredWorkout, props.exercises], resetFromProps, {
    immediate: true,
    deep: true
  })

  // The load can also be changed in the page header while the exercises are being edited.
  watch(
    () => props.initialTss,
    (tss) => {
      if (isTssEdited()) return
      initialTssInput = toTssInput(tss)
      manualTssInput.value = initialTssInput
      const [blocks, minutes] = JSON.parse(initialDraft)
      initialDraft = JSON.stringify([blocks, minutes, initialTssInput])
    }
  )

  watch(
    [localBlocks, manualDurationMinutes, manualTssInput],
    () => {
      hasStructureDraft.value = draftText() !== initialDraft
    },
    { deep: true }
  )
  onBeforeUnmount(() => {
    hasStructureDraft.value = false
  })

  watch(
    () => props.openStepTarget?.requestId,
    async () => {
      const target = props.openStepTarget
      if (!target) return
      await nextTick()
      if (!localBlocks.value[target.blockIndex]?.steps?.[target.stepIndex]) return
      openAdvancedStep(target.blockIndex, target.stepIndex)
    },
    { flush: 'post' }
  )

  watch(
    libraryQuery,
    () => {
      if (!isLibraryModalOpen.value) return
      libraryRequest++
      if (libraryQueryTimer) clearTimeout(libraryQueryTimer)
      libraryQueryTimer = setTimeout(fetchLibraryExercises, 200)
    },
    { flush: 'post' }
  )

  watch(isLibraryModalOpen, (open) => {
    if (open) {
      fetchLibraryExercises()
      return
    }
    libraryRequest++
    if (libraryQueryTimer) clearTimeout(libraryQueryTimer)
    libraryLoading.value = false
    libraryQuery.value = ''
  })

  // Stored with the workout, so not translated.
  function defaultBlockTitle(value: StrengthBlockType) {
    const titles: Record<string, string> = {
      warmup: 'Warm Up',
      single_exercise: 'Single Exercise',
      cooldown: 'Cooldown',
      superset: 'Superset',
      circuit: 'Circuit'
    }
    return titles[value] || 'Block'
  }

  function blockTypeLabel(value: StrengthBlockType) {
    return (
      blockTypeOptions.value.find((option) => option.value === value)?.label ||
      t.value('detail_block')
    )
  }

  function addBlock(type: StrengthBlockType) {
    localBlocks.value.push(createStrengthBlock(type))
    isBlockTypeModalOpen.value = false
  }

  function removeBlock(index: number) {
    if (localBlocks.value.length === 1) {
      localBlocks.value[0] = createStrengthBlock(localBlocks.value[0]?.type || 'single_exercise')
      return
    }
    localBlocks.value.splice(index, 1)
  }

  function moveBlock(index: number, direction: number) {
    const targetIndex = index + direction
    if (targetIndex < 0 || targetIndex >= localBlocks.value.length) return
    const [block] = localBlocks.value.splice(index, 1)
    if (block) localBlocks.value.splice(targetIndex, 0, block)
  }

  function openLibraryPicker(blockIndex: number, stepIndex: number | null = null) {
    pickerTarget.blockIndex = blockIndex
    pickerTarget.stepIndex = stepIndex
    isLibraryModalOpen.value = true
  }

  function stepMenuItems(blockIndex: number, stepIndex: number, step: StrengthBlockStep) {
    return [
      [
        {
          label: t.value('editor_details'),
          icon: 'i-ph-sliders-horizontal-bold',
          onSelect: () => openAdvancedStep(blockIndex, stepIndex)
        },
        {
          label: step.libraryExerciseId
            ? t.value('editor_update_saved')
            : t.value('editor_save_library'),
          icon: 'i-ph-bookmark-simple-bold',
          onSelect: () => void saveStepToLibrary(step)
        },
        ...(step.name
          ? [
              {
                label: t.value('strength_youtube_aria'),
                icon: 'i-ph-youtube-logo-bold',
                to: getYouTubeSearchUrl(step.name),
                target: '_blank'
              }
            ]
          : [])
      ],
      [
        {
          label: t.value('editor_delete'),
          icon: 'i-ph-trash-bold',
          color: 'error' as const,
          onSelect: () => removeStep(blockIndex, stepIndex)
        }
      ]
    ]
  }

  function openAdvancedStep(blockIndex: number, stepIndex: number) {
    activeTarget.value = { blockIndex, stepIndex }
    isAdvancedOpen.value = true
  }

  function startExerciseDrag(block: StrengthBlock, event: any) {
    isDraggingExercises.value = true
    const draggedStep = block.steps?.[event?.oldIndex ?? -1]
    draggedStepId.value = draggedStep?.id || null
  }

  function endExerciseDrag() {
    isDraggingExercises.value = false
    draggedStepId.value = null
  }

  function isStepBeingDragged(step: StrengthBlockStep) {
    return isDraggingExercises.value && draggedStepId.value === step.id
  }

  function addSetRow(step: StrengthBlockStep) {
    const previousRow = step.setRows[step.setRows.length - 1]
    step.setRows = normalizeStrengthSetRows(
      [
        ...step.setRows,
        createStrengthSetRow({
          value: String(previousRow?.value || '').trim(),
          loadValue: String(previousRow?.loadValue || '').trim(),
          restOverride: String(previousRow?.restOverride || '').trim()
        })
      ],
      step.setRows.length + 1
    )
  }

  function removeSetRow(step: StrengthBlockStep) {
    if (step.setRows.length <= 1) return
    step.setRows = normalizeStrengthSetRows(step.setRows.slice(0, -1))
  }

  function updatePrescriptionMode(step: StrengthBlockStep, value: unknown) {
    step.prescriptionMode = String(value || DEFAULT_PRESCRIPTION_MODE) as StrengthPrescriptionMode
    step.setRows = normalizeStrengthSetRows(
      step.setRows.map((row) => ({ ...row, value: '' })),
      step.setRows.length
    )
  }

  function updateLoadMode(step: StrengthBlockStep, value: unknown) {
    changeStrengthLoad(step, String(value || DEFAULT_LOAD_MODE) as StrengthLoadMode)
  }

  function availableSecondaryParameterOptions(
    selected: ParameterToken[],
    current?: ParameterToken
  ): Array<{ label: string; value: ParameterToken }> {
    const options: Array<{ label: string; value: ParameterToken }> = [
      ...loadModeOptions.value
        .filter((option) => option.value !== 'none')
        .map((option) => ({
          label: option.label,
          value: `load:${option.value as Exclude<StrengthLoadMode, 'none'>}` as ParameterToken
        })),
      { label: t.value('editor_rest_override'), value: 'rest' as ParameterToken }
    ]

    return options.filter(
      (option) => option.value === current || canOfferStrengthParameter(selected, option.value)
    )
  }

  function canAddParameter(target: {
    prescriptionMode: StrengthPrescriptionMode
    loadMode: StrengthLoadMode
    showRestColumn?: boolean
  }) {
    return availableSecondaryParameterOptions(getParameterTokens(target)).length > 0
  }

  function getParameterTokens(target: {
    prescriptionMode: StrengthPrescriptionMode
    loadMode: StrengthLoadMode
    showRestColumn?: boolean
  }): ParameterToken[] {
    const tokens: ParameterToken[] = [
      `prescription:${target.prescriptionMode || DEFAULT_PRESCRIPTION_MODE}` as ParameterToken
    ]

    if (target.loadMode && target.loadMode !== 'none') {
      tokens.push(`load:${target.loadMode as Exclude<StrengthLoadMode, 'none'>}` as ParameterToken)
    }

    if (target.showRestColumn) {
      tokens.push('rest')
    }

    return tokens
  }

  function parameterTokenLabel(token: ParameterToken) {
    if (token === 'rest') return t.value('editor_rest_override')
    if (token.startsWith('load:'))
      return loadModeLabel(token.replace('load:', '') as StrengthLoadMode)
    return prescriptionColumnLabel(token.replace('prescription:', '') as StrengthPrescriptionMode)
  }

  function parameterLabels(step: StrengthBlockStep) {
    return getParameterTokens(step).map(parameterTokenLabel)
  }

  function secondaryParameterOptions(
    target: {
      prescriptionMode: StrengthPrescriptionMode
      loadMode: StrengthLoadMode
      showRestColumn?: boolean
    },
    index: number
  ) {
    const tokens = getParameterTokens(target)
    return availableSecondaryParameterOptions(
      tokens.filter((_, tokenIndex) => tokenIndex !== index),
      tokens[index]
    )
  }

  function setPrimaryParameter(
    target: { prescriptionMode: StrengthPrescriptionMode; setRows: StrengthSetRow[] },
    value: ParameterToken
  ) {
    const mode = String(value || `prescription:${DEFAULT_PRESCRIPTION_MODE}`).replace(
      'prescription:',
      ''
    ) as StrengthPrescriptionMode

    if (target.prescriptionMode === mode) return
    target.prescriptionMode = mode
    target.setRows = normalizeStrengthSetRows(
      target.setRows.map((row) => ({ ...row, value: '' })),
      target.setRows.length
    )
  }

  function applyParameterTokens(
    target: {
      prescriptionMode: StrengthPrescriptionMode
      loadMode: StrengthLoadMode
      showRestColumn?: boolean
      setRows: StrengthSetRow[]
    },
    tokens: ParameterToken[]
  ) {
    const nextPrimary = tokens.find((token) => token.startsWith('prescription:'))
    setPrimaryParameter(
      target,
      nextPrimary || (`prescription:${DEFAULT_PRESCRIPTION_MODE}` as ParameterToken)
    )

    const nextLoad = tokens.find((token) => token.startsWith('load:'))
    updateLoadMode(
      target as StrengthBlockStep,
      nextLoad ? nextLoad.replace('load:', '') : DEFAULT_LOAD_MODE
    )

    const hasRest = tokens.includes('rest')
    toggleRestOverrideColumn(target as StrengthBlockStep, hasRest)
  }

  function updateStepParameter(step: StrengthBlockStep, index: number, value: unknown) {
    const tokens = getParameterTokens(step)
    tokens[index] = String(value) as ParameterToken
    applyParameterTokens(step, tokens)
  }

  function addStepParameter(step: StrengthBlockStep) {
    const tokens = getParameterTokens(step)
    const next = availableSecondaryParameterOptions(tokens)[0]
    if (!next) {
      toast.add({
        title: t.value('editor_no_more_title'),
        description: t.value('editor_no_more_desc'),
        color: 'neutral'
      })
      return
    }
    tokens.push(next.value)
    applyParameterTokens(step, tokens)
  }

  function removeStepParameter(step: StrengthBlockStep, index: number) {
    if (index === 0) return
    const tokens = getParameterTokens(step).filter((_, tokenIndex) => tokenIndex !== index)
    applyParameterTokens(step, tokens)
  }

  function getStepParameterTokens(step: StrengthBlockStep) {
    return getParameterTokens(step)
  }

  function toggleRestOverrideColumn(step: StrengthBlockStep, value: unknown) {
    const enabled = Boolean(value)
    step.showRestColumn = enabled
    if (!enabled) {
      step.setRows = normalizeStrengthSetRows(
        step.setRows.map((row) => ({ ...row, restOverride: '' })),
        step.setRows.length
      )
    }
  }

  async function fetchLibraryExercises() {
    const request = ++libraryRequest
    libraryLoading.value = true
    try {
      const items = await ($fetch as any)('/api/library/strength-exercises', {
        query: {
          scope: props.ownerScope,
          q: libraryQuery.value || undefined,
          all: true
        }
      })
      if (request === libraryRequest) libraryItems.value = items
    } catch (error: any) {
      if (request !== libraryRequest) return
      toast.add({
        title: t.value('editor_load_failed'),
        description: serverError(error) || t.value('editor_load_failed_desc'),
        color: 'error'
      })
    } finally {
      if (request === libraryRequest) libraryLoading.value = false
    }
  }

  function applyExerciseToTarget(source: StrengthLibraryExercise) {
    const block = localBlocks.value[pickerTarget.blockIndex]
    if (!block) return

    const currentStep = pickerTarget.stepIndex !== null ? block.steps[pickerTarget.stepIndex] : null
    const nextStep = replaceStrengthStep(currentStep, source)

    if (pickerTarget.stepIndex !== null && block.steps[pickerTarget.stepIndex]) {
      block.steps.splice(pickerTarget.stepIndex, 1, nextStep)
    } else {
      block.steps.push(nextStep)
    }
  }

  function selectLibraryExercise(item: StrengthLibraryExercise) {
    applyExerciseToTarget(item)
    isLibraryModalOpen.value = false
    toast.add({
      title: t.value('editor_added'),
      description: t.value('editor_added_desc', { title: item.title }),
      color: 'success'
    })
  }

  function openCustomExerciseModal() {
    customExerciseForm.title = ''
    customExerciseForm.movementPattern = ''
    customExerciseForm.intent = ''
    customExerciseForm.notes = ''
    customExerciseForm.videoUrl = ''
    customExerciseForm.prescriptionMode = DEFAULT_PRESCRIPTION_MODE
    customExerciseForm.loadMode = DEFAULT_LOAD_MODE
    customExerciseForm.defaultRest = ''
    customExerciseForm.showRestColumn = false
    customExerciseForm.setRows = normalizeStrengthSetRows([{ value: '', loadValue: '' }])
    isCustomExerciseModalOpen.value = true
  }

  function addCustomSetRow() {
    const previousRow = customExerciseForm.setRows[customExerciseForm.setRows.length - 1]
    customExerciseForm.setRows = normalizeStrengthSetRows(
      [
        ...customExerciseForm.setRows,
        createStrengthSetRow({
          value: String(previousRow?.value || '').trim(),
          loadValue: String(previousRow?.loadValue || '').trim(),
          restOverride: String(previousRow?.restOverride || '').trim()
        })
      ],
      customExerciseForm.setRows.length + 1
    )
  }

  function removeCustomSetRow() {
    if (customExerciseForm.setRows.length <= 1) return
    customExerciseForm.setRows = normalizeStrengthSetRows(customExerciseForm.setRows.slice(0, -1))
  }

  function createCustomExercisePayload(): StrengthLibraryExercisePayload {
    const title = String(customExerciseForm.title || '').trim()
    if (!title) throw new Error(t.value('editor_title_required'))

    return {
      title,
      movementPattern: customExerciseForm.movementPattern || undefined,
      intent: customExerciseForm.intent || undefined,
      notes: customExerciseForm.notes || undefined,
      videoUrl: customExerciseForm.videoUrl || undefined,
      prescriptionMode: customExerciseForm.prescriptionMode,
      loadMode: customExerciseForm.loadMode,
      defaultRest: customExerciseForm.defaultRest || undefined,
      setRows: customExerciseForm.setRows.map((row) => ({
        id: row.id,
        index: row.index,
        value: String(row.value || '').trim() || undefined,
        loadValue: String(row.loadValue || '').trim() || undefined,
        restOverride: String(row.restOverride || '').trim() || undefined
      }))
    }
  }

  function updateCustomParameter(index: number, value: unknown) {
    const tokens = getParameterTokens(customExerciseForm)
    tokens[index] = String(value) as ParameterToken
    applyParameterTokens(customExerciseForm, tokens)
  }

  function addCustomParameter() {
    const tokens = getParameterTokens(customExerciseForm)
    const next = availableSecondaryParameterOptions(tokens)[0]
    if (!next) {
      toast.add({
        title: t.value('editor_no_more_title'),
        description: t.value('editor_no_more_desc'),
        color: 'neutral'
      })
      return
    }
    tokens.push(next.value)
    applyParameterTokens(customExerciseForm, tokens)
  }

  function removeCustomParameter(index: number) {
    if (index === 0) return
    const tokens = getParameterTokens(customExerciseForm).filter(
      (_, tokenIndex) => tokenIndex !== index
    )
    applyParameterTokens(customExerciseForm, tokens)
  }

  function getCustomParameterTokens() {
    return getParameterTokens(customExerciseForm)
  }

  const createExercise = createRepeatable()

  function addLibraryExercise(source: string, exercise: StrengthLibraryExercisePayload) {
    return createExercise(JSON.stringify([source, exercise]), (creationId) =>
      $fetch<any, string & {}>('/api/library/strength-exercises', {
        method: 'POST',
        timeout: 60_000,
        body: { ...exercise, creationId }
      })
    )
  }

  async function createCustomExercise() {
    creatingCustomExercise.value = true
    try {
      const saved: any = await addLibraryExercise('custom', createCustomExercisePayload())
      libraryItems.value = [saved, ...libraryItems.value.filter((item) => item.id !== saved.id)]
      applyExerciseToTarget(saved)
      isCustomExerciseModalOpen.value = false
      isLibraryModalOpen.value = false
      toast.add({
        title: t.value('editor_custom_created'),
        description: t.value('editor_custom_created_desc', { title: saved.title }),
        color: 'success'
      })
    } catch (error: any) {
      toast.add({
        title: t.value('editor_create_failed'),
        description: errorText(error) || t.value('editor_create_failed_desc'),
        color: 'error'
      })
    } finally {
      creatingCustomExercise.value = false
    }
  }

  function selectValue(value: unknown) {
    const normalized = String(value || '').trim()
    return normalized || EMPTY_SELECT_VALUE
  }

  function normalizeSelectValue(value: unknown) {
    const normalized = String(value || '').trim()
    return normalized === EMPTY_SELECT_VALUE ? '' : normalized
  }

  function prescriptionColumnLabel(mode: StrengthPrescriptionMode | undefined) {
    switch (mode) {
      case 'reps_per_side':
        return t.value('strength_col_reps_side')
      case 'duration':
        return t.value('detail_col_duration')
      case 'distance_meters':
        return t.value('strength_col_distance_m')
      case 'distance_km':
        return t.value('strength_col_distance_km')
      case 'distance_ft':
        return t.value('strength_col_distance_ft')
      case 'distance_yd':
        return t.value('strength_col_distance_yd')
      case 'distance_miles':
        return t.value('strength_col_distance_miles')
      default:
        return t.value('strength_col_reps')
    }
  }

  function loadModeLabel(mode: StrengthLoadMode | undefined) {
    switch (mode) {
      case 'weight_lb':
        return t.value('strength_col_weight_lb')
      case 'weight_kg':
        return t.value('strength_col_weight_kg')
      case 'weight_per_side_lb':
        return t.value('strength_col_weight_side_lb')
      case 'weight_per_side_kg':
        return t.value('strength_col_weight_side_kg')
      default:
        return t.value('strength_col_load')
    }
  }

  function prescriptionPlaceholder(mode: StrengthPrescriptionMode | undefined) {
    switch (mode) {
      case 'reps_per_side':
        return t.value('editor_ph_reps_side')
      case 'duration':
        return t.value('editor_ph_seconds')
      case 'distance_meters':
        return t.value('editor_ph_meters')
      case 'distance_km':
        return t.value('editor_ph_km')
      case 'distance_ft':
        return t.value('editor_ph_feet')
      case 'distance_yd':
        return t.value('editor_ph_yards')
      case 'distance_miles':
        return t.value('editor_ph_miles')
      default:
        return t.value('strength_col_reps')
    }
  }

  function loadModePlaceholder(mode: StrengthLoadMode | undefined) {
    switch (mode) {
      case 'weight_lb':
        return 'lb'
      case 'weight_kg':
        return 'kg'
      case 'weight_per_side_lb':
        return t.value('editor_ph_lb_side')
      case 'weight_per_side_kg':
        return t.value('editor_ph_kg_side')
      default:
        return t.value('strength_col_load')
    }
  }

  function formatOptionLabel(value: string) {
    const known = movementPatternOptions.value.find((option) => option.value === value)
    if (known) return known.label
    return value.replace(/_/g, ' ').replace(/\b\w/g, (char) => char.toUpperCase())
  }

  function cleanStep(step: StrengthBlockStep) {
    const name = String(step?.name || '').trim()
    if (!name) return null

    const cleaned: Record<string, any> = {
      id: step.id,
      name,
      prescriptionMode: step.prescriptionMode || DEFAULT_PRESCRIPTION_MODE,
      loadMode: step.loadMode || DEFAULT_LOAD_MODE,
      defaultRest: String(step?.defaultRest || '').trim() || undefined,
      showRestColumn: step?.showRestColumn ? true : undefined,
      setRows: normalizeStrengthSetRows(step.setRows).map((row) => ({
        id: row.id,
        index: row.index,
        value: String(row.value || '').trim() || undefined,
        loadValue: String(row.loadValue || '').trim() || undefined,
        restOverride: String(row.restOverride || '').trim() || undefined
      }))
    }

    if (String(step?.libraryExerciseId || '').trim()) {
      cleaned.libraryExerciseId = String(step.libraryExerciseId).trim()
    }
    if (String(step?.videoUrl || '').trim()) {
      const normalizedVideoUrl = normalizeYouTubeUrl(step.videoUrl)
      if (!normalizedVideoUrl) {
        throw new Error(t.value('editor_invalid_youtube', { name }))
      }
      cleaned.videoUrl = normalizedVideoUrl
    }
    if (String(step?.notes || '').trim()) cleaned.notes = String(step.notes).trim()
    if (String(step?.movementPattern || '').trim()) {
      cleaned.movementPattern = String(step.movementPattern).trim()
    }
    if (String(step?.intent || '').trim()) cleaned.intent = String(step.intent).trim()

    return cleaned
  }

  /** Anything somebody entered for an exercise, apart from its name. */
  function hasStepContent(step: StrengthBlockStep) {
    const rows = step.setRows || []
    return [
      step.libraryExerciseId,
      step.notes,
      step.videoUrl,
      step.movementPattern,
      step.intent,
      step.defaultRest,
      ...rows.flatMap((row) => [row.value, row.loadValue, row.restOverride])
    ].some((value) => String(value || '').trim())
  }

  function cleanBlock(block: StrengthBlock, blockIndex: number) {
    // A nameless exercise is dropped, which must not lose what was entered for it
    if (block.steps.some((step) => !String(step.name || '').trim() && hasStepContent(step))) {
      const title = String(block.title || '').trim() || defaultBlockTitle(block.type)
      throw new Error(
        t.value('editor_block_name_required', { number: blockIndex + 1, block: title })
      )
    }
    const cleanedSteps = block.steps.map(cleanStep).filter(Boolean) as any[]
    return {
      id: block.id,
      type: block.type,
      title: String(block.title || '').trim() || defaultBlockTitle(block.type),
      notes: String(block.notes || '').trim() || undefined,
      durationSec:
        Number.isFinite(Number(block.durationSec)) && Number(block.durationSec) > 0
          ? Math.trunc(Number(block.durationSec))
          : undefined,
      steps: cleanedSteps
    }
  }

  function buildStructuredWorkoutPayload() {
    const cleanedBlocks = localBlocks.value.map(cleanBlock)
    const blocks = cleanedBlocks.filter(
      (block) => block.steps.length > 0 || block.notes || block.durationSec
    )
    const exercises = flattenStrengthBlocksToExercises(blocks as any)
    const durationSec = Math.max(60, Math.round(Number(manualDurationMinutes.value || 0) * 60))
    const parsedTss = String(manualTssInput.value ?? '').trim()
    const tss = parsedTss ? Number(parsedTss) : undefined

    return {
      blocks,
      exercises,
      durationSec,
      tss: Number.isFinite(tss) && tss !== undefined ? tss : undefined,
      tssEdited: isTssEdited()
    }
  }

  function buildLibraryPayload(step: StrengthBlockStep): StrengthLibraryExercisePayload {
    const cleaned = cleanStep(step)
    if (!cleaned) {
      throw new Error(t.value('editor_name_required'))
    }

    // Empty fields are sent as '' so that updating a saved exercise clears them.
    return {
      title: cleaned.name,
      movementPattern: cleaned.movementPattern || '',
      intent: cleaned.intent || '',
      notes: cleaned.notes || '',
      videoUrl: cleaned.videoUrl || '',
      prescriptionMode: cleaned.prescriptionMode,
      loadMode: cleaned.loadMode,
      defaultRest: cleaned.defaultRest || '',
      setRows: cleaned.setRows
    }
  }

  function getYouTubeSearchUrl(name: string) {
    return `https://www.youtube.com/results?search_query=${encodeURIComponent(name).replace(/%20/g, '+')}`
  }

  function syncLibraryItemLocally(item: StrengthLibraryExercise) {
    const nextItems = [...libraryItems.value]
    const index = nextItems.findIndex((entry) => entry.id === item.id)
    if (index >= 0) nextItems.splice(index, 1, item)
    else nextItems.unshift(item)
    libraryItems.value = nextItems
  }

  async function saveStepToLibrary(step: StrengthBlockStep) {
    savingLibraryExerciseId.value = step.id
    try {
      const isUpdate = Boolean(step.libraryExerciseId)
      const saved: any = step.libraryExerciseId
        ? await $fetch<any, string & {}>(
            `/api/library/strength-exercises/${step.libraryExerciseId}`,
            {
              method: 'PATCH',
              body: buildLibraryPayload(step)
            }
          )
        : await addLibraryExercise(step.id, buildLibraryPayload(step))

      step.libraryExerciseId = saved.id
      step.videoUrl = saved.videoUrl || step.videoUrl
      syncLibraryItemLocally(saved)
      toast.add({
        title: isUpdate ? t.value('editor_saved_updated') : t.value('editor_saved_created'),
        description: t.value('editor_saved_desc', { title: saved.title }),
        color: 'success'
      })
    } catch (error: any) {
      toast.add({
        title: t.value('editor_library_save_failed'),
        description: errorText(error) || t.value('editor_save_failed_desc'),
        color: 'error'
      })
    } finally {
      savingLibraryExerciseId.value = null
    }
  }

  async function saveActiveStepToLibrary() {
    if (!activeStep.value) return
    await saveStepToLibrary(activeStep.value)
  }

  async function deleteLibraryExercise(item: StrengthLibraryExercise) {
    if (!window.confirm(t.value('editor_confirm_delete', { title: item.title }))) return
    deletingLibraryExerciseId.value = item.id
    try {
      await $fetch<any, string & {}>(`/api/library/strength-exercises/${item.id}`, {
        method: 'DELETE'
      })
      libraryItems.value = libraryItems.value.filter((entry) => entry.id !== item.id)
      toast.add({
        title: t.value('editor_saved_deleted'),
        description: t.value('editor_saved_deleted_desc', { title: item.title }),
        color: 'success'
      })
    } catch (error: any) {
      toast.add({
        title: t.value('editor_delete_failed'),
        description: serverError(error) || t.value('editor_delete_failed_desc'),
        color: 'error'
      })
    } finally {
      deletingLibraryExerciseId.value = null
    }
  }

  function removeStep(blockIndex: number, stepIndex: number) {
    localBlocks.value[blockIndex]?.steps.splice(stepIndex, 1)
  }

  function saveChanges() {
    try {
      emit('save', buildStructuredWorkoutPayload())
    } catch (error: any) {
      toast.add({
        title: t.value('editor_fix_details'),
        description: error.message || t.value('editor_fix_details_desc'),
        color: 'error'
      })
    }
  }
</script>

<style scoped>
  :deep(.strength-step-chosen),
  .strength-step-dragging {
    opacity: 0.9;
  }

  :deep(.strength-step-chosen .space-y-4),
  .strength-step-dragging .space-y-4 {
    gap: 0.75rem;
  }
</style>
