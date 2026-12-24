<template>
  <div
    v-bind="rootAttrs"
    :class="[
      rootContainerClass,
      attrs.class,
      'transition-all duration-200 ease-out',
      dragPassThrough ? 'pointer-events-none' : '',
      isDragging ? 'opacity-[0.04] scale-[0.985] saturate-50' : 'opacity-100 scale-100'
    ]"
  >
    <div :class="shellClass">
      <div
        v-if="isBottomSurface && open"
        class="flex items-center justify-center px-4 pt-2 pb-1 cursor-ns-resize touch-none"
        role="separator"
        aria-orientation="vertical"
        :aria-label="t('architect_resize_drawer')"
        tabindex="0"
        :aria-valuenow="drawerHeight"
        :aria-valuemin="minDrawerHeight"
        :aria-valuemax="getMaxDrawerHeight()"
        @pointerdown.stop.prevent="startResize"
        @keydown.up.prevent="drawerHeight = clampDrawerHeight(drawerHeight + 40)"
        @keydown.down.prevent="drawerHeight = clampDrawerHeight(drawerHeight - 40)"
      >
        <div class="h-1.5 w-16 rounded-full bg-default" />
      </div>

      <button
        v-if="isBottomSurface"
        class="w-full items-center justify-between gap-3 border-b border-default px-4 py-3 text-left sm:flex sm:py-3.5"
        :class="open ? 'hidden' : 'flex'"
        :aria-expanded="open"
        @click="
          () => {
            void $emit('toggle')
          }
        "
      >
        <div class="flex min-w-0 items-center gap-3">
          <UIcon name="i-ph-stack-bold" class="size-5 shrink-0 text-muted" />
          <div class="min-w-0">
            <div class="text-xs font-semibold text-primary">
              {{ t('architect_workouts_drawer') }}
            </div>
            <div class="truncate text-sm font-semibold text-highlighted">
              {{ t('architect_drag_items_from', { folder: selectedFolderLabel.toLowerCase() }) }}
            </div>
          </div>
        </div>

        <div class="flex shrink-0 items-center gap-3">
          <span class="hidden text-xs text-muted sm:inline">{{
            t('architect_item_count', { count: normalizedTemplates.length })
          }}</span>
          <span class="text-xs text-muted sm:hidden">{{ normalizedTemplates.length }}</span>
          <UIcon
            :name="open ? 'i-ph-caret-down-bold' : 'i-ph-caret-up-bold'"
            class="size-4 text-muted"
          />
        </div>
      </button>

      <div v-if="surfaceOpen" class="overflow-hidden flex flex-col" :style="surfaceBodyStyle">
        <div :class="toolbarClass">
          <div v-if="isRailSurface" class="flex flex-col gap-2.5">
            <div class="flex items-center gap-2">
              <UInput
                v-model="localSearch"
                :aria-label="t('architect_search_items')"
                :placeholder="t('architect_search_items')"
                size="sm"
                icon="i-ph-magnifying-glass-bold"
                class="min-w-0 flex-1"
              />

              <UDropdownMenu :items="railActionMenuItems" :content="{ align: 'end' }">
                <UButton
                  size="sm"
                  color="neutral"
                  variant="ghost"
                  icon="i-ph-dots-three-bold"
                  class="h-9 w-9 shrink-0 justify-center rounded-xl p-0"
                  :title="t('architect_workout_actions')"
                  :aria-label="t('architect_workout_actions')"
                />
              </UDropdownMenu>
            </div>

            <div class="flex items-center gap-2">
              <UButton
                size="sm"
                color="neutral"
                variant="outline"
                icon="i-ph-folder-open-bold"
                class="h-9 min-w-0 flex-1 justify-start rounded-xl px-3"
                @click="
                  () => {
                    showFolderPicker = true
                  }
                "
              >
                <span class="truncate">{{ selectedScopeLabel }}</span>
              </UButton>

              <UPopover>
                <UButton
                  size="sm"
                  color="neutral"
                  variant="outline"
                  icon="i-ph-funnel-bold"
                  class="h-9 shrink-0 rounded-xl px-3"
                >
                  {{ filtersButtonLabel }}
                </UButton>

                <template #content>
                  <div class="w-72 space-y-3 p-3">
                    <div class="space-y-1">
                      <div class="text-xs font-medium text-muted">
                        {{ t('dashboard_type') }}
                      </div>
                      <USelectMenu
                        v-model="selectedType"
                        :aria-label="t('dashboard_type')"
                        value-key="value"
                        :items="typeFilterOptions"
                        size="sm"
                        class="w-full"
                        :ui="railCompactSelectUi"
                      />
                    </div>

                    <div class="space-y-1">
                      <div class="text-xs font-medium text-muted">
                        {{ t('wizard_duration') }}
                      </div>
                      <USelectMenu
                        v-model="selectedDuration"
                        :aria-label="t('wizard_duration')"
                        value-key="value"
                        :items="durationFilterOptions"
                        size="sm"
                        class="w-full"
                        :ui="railCompactSelectUi"
                      />
                    </div>

                    <div class="flex justify-end">
                      <UButton
                        size="xs"
                        color="neutral"
                        variant="ghost"
                        :disabled="activeRailFilterCount === 0"
                        @click="
                          () => {
                            void resetRailFilters()
                          }
                        "
                      >
                        {{ t('architect_reset_filters') }}
                      </UButton>
                    </div>
                  </div>
                </template>
              </UPopover>
            </div>

            <div v-if="activeRailFilterChips.length" class="flex flex-wrap gap-1.5">
              <UBadge
                v-for="chip in activeRailFilterChips"
                :key="chip.key"
                v-press
                :aria-label="`${$t({ key: 'a11y_delete', ns: 'common' })}: ${chip.label}`"
                color="neutral"
                variant="soft"
                class="cursor-pointer rounded-full px-2.5 py-1 text-2xs font-semibold"
                @click="
                  () => {
                    void chip.clear()
                  }
                "
              >
                {{ chip.label }}
              </UBadge>
            </div>
          </div>

          <div v-else class="hidden items-center gap-2 sm:flex">
            <div v-if="isCoachingMode" class="flex items-center gap-1 overflow-x-auto no-scrollbar">
              <UButton
                v-for="option in librarySourceOptions"
                :key="option.value"
                size="xs"
                :aria-pressed="librarySource === option.value"
                :color="librarySource === option.value ? 'primary' : 'neutral'"
                :variant="librarySource === option.value ? 'solid' : 'ghost'"
                class="h-8 shrink-0 justify-start rounded-xl px-3"
                @click="
                  () => {
                    void $emit('update:librarySource', option.value)
                  }
                "
              >
                {{ option.label }}
              </UButton>
            </div>

            <UButton
              size="xs"
              :aria-pressed="selectedScope === 'all'"
              :color="selectedScope === 'all' ? 'primary' : 'neutral'"
              :variant="selectedScope === 'all' ? 'solid' : 'ghost'"
              icon="i-ph-squares-four-bold"
              class="h-8 shrink-0 justify-start rounded-xl px-3"
              :disabled="librarySource === 'all'"
              @click="
                () => {
                  void setSelectedScope('all')
                }
              "
            >
              {{ t('library_show_all') }}
            </UButton>

            <UButton
              size="xs"
              color="neutral"
              variant="outline"
              icon="i-ph-folder-open-bold"
              class="min-w-0 max-w-[220px] shrink-0 justify-start rounded-xl px-3 h-8"
              :disabled="librarySource === 'all'"
              @click="
                () => {
                  showFolderPicker = true
                }
              "
            >
              <span class="truncate">{{ selectedFolderLabel }}</span>
            </UButton>

            <div class="mx-1 h-6 w-px shrink-0 bg-default" />

            <div class="flex min-w-0 flex-1 items-center gap-2 overflow-x-auto no-scrollbar">
              <UTooltip :text="t('architect_all_types')">
                <UButton
                  :aria-label="t('architect_all_types')"
                  size="xs"
                  :aria-pressed="selectedType === 'all'"
                  :color="selectedType === 'all' ? 'primary' : 'neutral'"
                  :variant="selectedType === 'all' ? 'solid' : 'ghost'"
                  icon="i-ph-squares-four-bold"
                  class="h-8 shrink-0 rounded-xl px-2.5"
                  @click="
                    () => {
                      selectedType = 'all'
                    }
                  "
                />
              </UTooltip>
              <UTooltip v-for="type in workoutTypes" :key="type.value" :text="type.label">
                <UButton
                  :aria-label="type.label"
                  size="xs"
                  :aria-pressed="selectedType === type.value"
                  :color="selectedType === type.value ? 'primary' : 'neutral'"
                  :variant="selectedType === type.value ? 'solid' : 'ghost'"
                  :icon="type.icon"
                  class="h-8 shrink-0 rounded-xl px-2.5"
                  @click="
                    () => {
                      selectedType = type.value
                    }
                  "
                />
              </UTooltip>

              <div class="mx-1 h-6 w-px shrink-0 bg-default" />

              <UButton
                v-for="range in durationRanges"
                :key="range.label"
                size="xs"
                :aria-pressed="selectedDuration === range.value"
                :color="selectedDuration === range.value ? 'primary' : 'neutral'"
                :variant="selectedDuration === range.value ? 'solid' : 'ghost'"
                class="h-8 shrink-0 rounded-xl px-3 text-xs font-semibold"
                @click="
                  () => {
                    selectedDuration = range.value
                  }
                "
              >
                {{ range.label }}
              </UButton>
            </div>

            <div class="flex items-center gap-2 pl-2">
              <UButton
                size="xs"
                color="neutral"
                variant="ghost"
                icon="i-ph-plus-bold"
                class="h-8 w-8 shrink-0 justify-center rounded-xl p-0"
                :title="t('architect_create_item')"
                @click="
                  () => {
                    void openCreateModal('workout')
                  }
                "
              />
              <UButton
                :aria-label="$t({ key: 'a11y_toggle', ns: 'common' })"
                size="xs"
                color="neutral"
                variant="ghost"
                :icon="open ? 'i-ph-caret-down-bold' : 'i-ph-caret-up-bold'"
                class="h-8 w-8 shrink-0 justify-center rounded-xl p-0"
                @click="
                  () => {
                    void $emit('toggle')
                  }
                "
              />
            </div>
          </div>

          <!-- Mobile Toolbar -->
          <div class="flex flex-col gap-3 sm:hidden">
            <div class="flex items-center justify-between">
              <div class="flex items-center gap-2">
                <UIcon name="i-ph-stack-bold" class="size-5 shrink-0 text-muted" />
                <div class="text-sm font-semibold text-highlighted">{{ t('wizard_workouts') }}</div>
              </div>

              <div class="flex items-center gap-1">
                <UButton
                  :aria-label="$t({ key: 'a11y_search', ns: 'common' })"
                  size="sm"
                  color="neutral"
                  variant="ghost"
                  icon="i-ph-magnifying-glass-bold"
                  class="h-9 w-9 rounded-xl p-0"
                  @click="
                    () => {
                      mobileSearchOpen = !mobileSearchOpen
                    }
                  "
                />
                <UButton
                  :aria-label="$t({ key: 'a11y_folders', ns: 'common' })"
                  size="sm"
                  color="neutral"
                  variant="ghost"
                  icon="i-ph-folder-open-bold"
                  class="h-9 w-9 rounded-xl p-0"
                  @click="
                    () => {
                      showFolderPicker = true
                    }
                  "
                />
                <UDropdownMenu :items="mobileActionMenuItems" :content="{ align: 'end' }">
                  <UButton
                    :aria-label="$t({ key: 'a11y_more', ns: 'common' })"
                    size="sm"
                    color="neutral"
                    variant="ghost"
                    icon="i-ph-dots-three-bold"
                    class="h-9 w-9 rounded-xl p-0"
                  />
                </UDropdownMenu>
                <UButton
                  size="sm"
                  color="neutral"
                  variant="ghost"
                  :icon="open ? 'i-ph-caret-down-bold' : 'i-ph-caret-up-bold'"
                  class="h-9 w-9 rounded-xl p-0"
                  :aria-label="open ? t('architect_collapse_drawer') : t('architect_expand_drawer')"
                  @click.stop="$emit('toggle')"
                />
              </div>
            </div>

            <UInput
              v-if="mobileSearchOpen || localSearch"
              v-model="localSearch"
              :aria-label="t('architect_search_items')"
              :placeholder="t('architect_search_items')"
              size="sm"
              icon="i-ph-magnifying-glass-bold"
              class="w-full"
            />

            <div class="flex items-center gap-2 overflow-x-auto no-scrollbar">
              <UTooltip :text="t('architect_all_types')">
                <UButton
                  :aria-label="t('architect_all_types')"
                  size="xs"
                  :aria-pressed="selectedType === 'all'"
                  :color="selectedType === 'all' ? 'primary' : 'neutral'"
                  :variant="selectedType === 'all' ? 'solid' : 'ghost'"
                  icon="i-ph-squares-four-bold"
                  class="h-9 shrink-0 rounded-xl px-2.5"
                  @click="
                    () => {
                      selectedType = 'all'
                    }
                  "
                />
              </UTooltip>
              <UTooltip v-for="type in workoutTypes" :key="type.value" :text="type.label">
                <UButton
                  :aria-label="type.label"
                  size="xs"
                  :aria-pressed="selectedType === type.value"
                  :color="selectedType === type.value ? 'primary' : 'neutral'"
                  :variant="selectedType === type.value ? 'solid' : 'ghost'"
                  :icon="type.icon"
                  class="h-9 shrink-0 rounded-xl px-2.5"
                  @click="
                    () => {
                      selectedType = type.value
                    }
                  "
                />
              </UTooltip>

              <div class="mx-1 h-6 w-px shrink-0 bg-default" />

              <UButton
                v-for="range in durationRanges"
                :key="range.label"
                size="xs"
                :aria-pressed="selectedDuration === range.value"
                :color="selectedDuration === range.value ? 'primary' : 'neutral'"
                :variant="selectedDuration === range.value ? 'solid' : 'ghost'"
                class="h-9 shrink-0 rounded-xl px-3 text-xs font-semibold"
                @click="
                  () => {
                    selectedDuration = range.value
                  }
                "
              >
                {{ range.label }}
              </UButton>
            </div>
          </div>
        </div>

        <div class="flex-1 overflow-y-auto px-4 py-3 sm:py-4">
          <div v-if="loading" :class="templatesGridClass">
            <USkeleton v-for="i in 6" :key="i" class="h-24 w-full rounded-xl" />
          </div>

          <UAlert
            v-else-if="error"
            color="warning"
            variant="soft"
            :title="t('architect_workouts_unavailable')"
            :description="t('architect_templates_failed')"
          />

          <div
            v-else-if="filteredTemplates.length === 0"
            class="rounded-xl border border-dashed border-default px-4 py-8 text-center text-sm text-muted"
          >
            {{ t('architect_no_matching') }}
          </div>

          <div v-else :class="templatesGridClass">
            <div
              v-for="template in filteredTemplates"
              :key="template.id"
              draggable="true"
              data-mouse-shortcut
              class="group/card relative flex h-[12.5rem] cursor-grab flex-col rounded-xl border border-default bg-muted p-3.5 transition hover:border-primary/40 hover:bg-muted active:cursor-grabbing sm:h-[11.5rem] sm:rounded-xl sm:p-4"
              @dragstart="onTemplateDragStart($event, template)"
              @dragend="onTemplateDragEnd"
              @click="
                () => {
                  previewTemplateId = template.id
                }
              "
            >
              <div class="flex min-h-0 items-start justify-between gap-3">
                <div class="min-w-0 flex-1">
                  <!-- Not a <button>: Firefox doesn't start a drag on one. -->
                  <div
                    v-press
                    class="line-clamp-2 text-base font-semibold text-highlighted sm:text-sm"
                  >
                    {{ template.title }}
                  </div>
                  <div class="mt-1 text-xs font-medium text-muted">
                    {{ displayTemplateLabel(template) }}
                  </div>
                  <div
                    v-if="librarySource === 'all' && template.ownerScope"
                    class="mt-1 text-xs font-semibold text-primary"
                  >
                    {{
                      template.ownerScope === 'coach'
                        ? t('architect_coach_workouts')
                        : t('architect_athlete_workouts')
                    }}
                  </div>
                  <div
                    v-if="template.description"
                    class="mt-1.5 hidden line-clamp-3 overflow-hidden text-2xs leading-5 text-muted sm:block"
                  >
                    {{ template.description }}
                  </div>
                </div>

                <div class="flex shrink-0 flex-col items-end gap-2 text-right">
                  <UDropdownMenu :items="scheduleMenuItems(template)" :content="{ align: 'end' }">
                    <UButton
                      size="xs"
                      color="neutral"
                      variant="outline"
                      icon="i-ph-plus-bold"
                      class="h-8 w-8 justify-center rounded-xl p-0 opacity-0 transition-opacity group-hover/card:opacity-100 focus-visible:opacity-100 max-lg:opacity-100 sm:h-7 sm:w-7"
                      :title="t('architect_add_to_calendar')"
                      @click.stop
                    />
                  </UDropdownMenu>

                  <div class="text-right">
                    <div class="text-sm font-semibold text-highlighted sm:text-xs">
                      {{ formatMinutes((template.durationSec || 0) / 60) }}
                    </div>
                    <div v-if="template.tss" class="text-xs font-medium text-muted">
                      {{ template.tss }} TSS
                    </div>
                  </div>
                </div>
              </div>

              <div v-if="template.structuredWorkout?.steps" class="mt-auto overflow-hidden">
                <MiniWorkoutChart
                  :steps="template.structuredWorkout.steps"
                  class="h-14 w-full sm:h-12"
                />
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  </div>

  <WorkoutTemplatePreviewModal
    v-model:open="previewTemplateId"
    :template-id="previewTemplateId!"
    :template-owner-scope="
      normalizedTemplates.find((item) => item.id === previewTemplateId)?.ownerScope
    "
    @view="onPreviewViewDetails"
  />

  <LibraryScopeModal
    v-model:open="showFolderPicker"
    mode="workout"
    :title="t('architect_choose_folder_title')"
    :description="t('architect_choose_folder_description')"
    :source="librarySource"
    :source-options="librarySourceOptions"
    :is-coaching-mode="isCoachingMode"
    :folder-tree="folderTree"
    :folder-counts="folderCounts"
    :selected-scope="selectedScope"
    :expanded-set="expandedSet"
    @update:source="updateLibrarySourceFromPicker"
    @select-scope="selectScopeFromPicker"
    @toggle-folder="toggleExpanded"
  />

  <!-- Technical View Modal -->
  <WorkoutTechnicalViewModal
    v-if="showTechnicalModal"
    :workout="technicalWorkout"
    @update:open="showTechnicalModal = $event"
  />

  <UModal
    v-model:open="isCreateModalOpen"
    :title="createMode === 'note' ? t('architect_create_note') : t('architect_create_workout')"
  >
    <template #body>
      <div class="space-y-4">
        <UFormField
          :label="createMode === 'note' ? t('architect_note_title') : t('architect_workout_title')"
        >
          <UInput v-model="draftTemplate.title" />
        </UFormField>

        <div v-if="createMode !== 'note'" class="grid gap-4 sm:grid-cols-2">
          <UFormField :label="t('dashboard_type')">
            <USelect v-model="draftTemplate.type" :items="workoutTypeOptions" />
          </UFormField>
          <UFormField :label="t('architect_category')">
            <UInput v-model="draftTemplate.category" :placeholder="t('dashboard_workout')" />
          </UFormField>
        </div>

        <div v-if="createMode !== 'note'" class="grid gap-4 sm:grid-cols-2">
          <UFormField :label="t('architect_minutes')">
            <UInput v-model.number="draftTemplate.durationMinutes" type="number" min="0" />
          </UFormField>
          <UFormField label="TSS">
            <UInput v-model.number="draftTemplate.tss" type="number" min="0" />
          </UFormField>
        </div>

        <UFormField
          :label="createMode === 'note' ? t('architect_body') : t('dashboard_description_label')"
        >
          <UTextarea v-model="draftTemplate.description" :rows="createMode === 'note' ? 6 : 4" />
        </UFormField>
      </div>
    </template>
    <template #footer>
      <div class="flex justify-end gap-2 p-4 pt-0">
        <UButton
          color="neutral"
          variant="outline"
          @click="
            () => {
              isCreateModalOpen = false
            }
          "
          >{{ t('dashboard_cancel') }}</UButton
        >
        <UButton
          color="primary"
          :loading="creatingTemplate"
          @click="
            () => {
              void createLibraryTemplate()
            }
          "
          >{{ t('architect_create') }}</UButton
        >
      </div>
    </template>
  </UModal>
</template>

<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'
  import { useMediaQuery } from '@vueuse/core'
  import { useAttrs } from 'vue'
  import MiniWorkoutChart from '~/components/workouts/MiniWorkoutChart.vue'
  import LibraryScopeModal from '~/components/library/LibraryScopeModal.vue'
  import WorkoutFolderSelector from '~/components/workouts/library/WorkoutFolderSelector.vue'
  import WorkoutTemplatePreviewModal from '~/components/workouts/WorkoutTemplatePreviewModal.vue'
  import WorkoutTechnicalViewModal from '~/components/workouts/WorkoutTechnicalViewModal.vue'

  const { serverError } = useServerMessage()

  const { t } = useTranslate('plans')

  defineOptions({
    inheritAttrs: false
  })

  const props = defineProps<{
    open: boolean
    surface?: 'bottom' | 'rail'
    templates: any[] | Record<string, any[]>
    loading?: boolean
    error?: boolean
    allowCalendarTarget?: boolean
    calendarTargetLabel?: string
    librarySource?: 'athlete' | 'coach' | 'all'
    isCoachingMode?: boolean
    scheduleTargets?: Array<{
      label: string
      date: string
      athleteId?: string
    }>
  }>()

  const emit = defineEmits<{
    toggle: []
    created: []
    'open-calendar-picker': [payload: { template: any }]
    'schedule-template': [payload: { template: any; date: string; athleteId?: string }]
    'update:librarySource': [value: 'athlete' | 'coach' | 'all']
  }>()

  const attrs = useAttrs()
  const rootAttrs = computed(() => {
    const { class: _class, ...rest } = attrs
    return rest
  })
  const isBottomSurface = computed(() => (props.surface || 'bottom') === 'bottom')
  const isRailSurface = computed(() => !isBottomSurface.value)
  const surfaceOpen = computed(() => (isBottomSurface.value ? props.open : true))
  const rootContainerClass = computed(() =>
    isBottomSurface.value
      ? 'fixed inset-x-0 bottom-[var(--tab-bar,0px)] z-[70] sm:inset-x-4 sm:bottom-[calc(1rem+var(--tab-bar,0px))]'
      : 'h-full'
  )
  const shellClass = computed(() =>
    isBottomSurface.value
      ? 'overflow-hidden rounded-t-xl border-x-0 border-t border-default bg-default shadow-sm backdrop-blur rounded-xl sm:border'
      : 'flex h-full flex-col overflow-hidden rounded-xl border border-default bg-default shadow-sm'
  )
  const toolbarClass = computed(() =>
    isBottomSurface.value
      ? 'sticky top-0 z-10 border-t border-default bg-default px-4 py-2.5 backdrop-blur-sm sm:border-t-0 sm:border-b sm:bg-default sm:py-3'
      : 'border-b border-default bg-default px-3 py-3'
  )
  const surfaceBodyStyle = computed(() =>
    isBottomSurface.value ? { height: `${drawerHeight.value}px` } : undefined
  )
  const templatesGridClass = computed(() =>
    isRailSurface.value ? 'grid grid-cols-1 gap-3' : 'grid gap-3 md:grid-cols-2 xl:grid-cols-4'
  )
  const railCompactSelectUi = {
    base: 'h-9 rounded-xl border-default bg-muted px-3 text-sm font-semibold text-highlighted',
    content: 'min-w-[12rem]'
  }
  const toast = useToast()
  const localSearch = ref('')
  const mobileSearchOpen = ref(false)
  const isDragging = ref(false)
  const dragPassThrough = ref(false)
  let dragPassThroughFrame: number | null = null
  const generatingId = ref<string | null>(null)
  const selectedType = ref('all')
  const selectedDuration = ref('all')
  const previewTemplateId = ref<string | null>(null)
  const isCreateModalOpen = ref(false)
  const createMode = ref<'workout' | 'note'>('workout')
  const creatingTemplate = ref(false)
  const drawerHeight = ref(420)
  const resizing = ref(false)
  const resizeStartY = ref(0)
  const resizeStartHeight = ref(420)
  const showFolderPicker = ref(false)
  const librarySource = computed(() => props.librarySource || 'athlete')

  const { options: librarySourceOptions, isCoachingMode: isCoachingLibraryMode } = useLibrarySource(
    'workout-drawer',
    { itemLabel: 'workouts' }
  )

  const {
    tree: folderTree,
    counts: folderCounts,
    selectedScope,
    selectedFolderLabel,
    expandedSet,
    scopedFolderIds,
    ensureFoldersLoaded,
    setSelectedScope,
    toggleExpanded
  } = useWorkoutTemplateFolders('workout-drawer', {
    librarySource
  })

  // Technical Modal state
  const showTechnicalModal = ref(false)
  const technicalWorkout = ref<any>(null)

  const normalizedTemplates = computed(() => {
    if (Array.isArray(props.templates)) {
      return props.templates
    }

    return [...(props.templates?.coach || []), ...(props.templates?.athlete || [])]
  })

  const workoutTypeOptions = computed(() =>
    [
      ['Ride', 'activity_ride'],
      ['Run', 'activity_run'],
      ['Swim', 'activity_swim'],
      ['WeightTraining', 'activity_weight_training'],
      ['Workout', 'activity_workout'],
      ['Recovery', 'dashboard_recovery']
    ].map(([value, key]) => ({ label: t.value(key!), value: value! }))
  )
  const draftTemplate = ref({
    title: '',
    description: '',
    type: 'Ride',
    category: 'Workout',
    durationMinutes: 60,
    tss: 50
  })

  const minDrawerHeight = 240

  function getMaxDrawerHeight() {
    if (typeof window === 'undefined') {
      return 640
    }

    return Math.max(minDrawerHeight, window.innerHeight - 140)
  }

  function clampDrawerHeight(value: number) {
    return Math.min(getMaxDrawerHeight(), Math.max(minDrawerHeight, value))
  }

  function onPreviewViewDetails() {
    const template = normalizedTemplates.value.find((t) => t.id === previewTemplateId.value)
    if (template) {
      technicalWorkout.value = template
      showTechnicalModal.value = true
    }
  }

  function isNoteTemplate(template: any) {
    return template?.category === 'Note' || template?.type === 'Note'
  }

  function getTemplateLabel(template: any) {
    return isNoteTemplate(template) ? 'Note' : template?.type || template?.category || 'Workout'
  }

  // Translated form of getTemplateLabel, for display only
  function displayTemplateLabel(template: any) {
    const label = getTemplateLabel(template)
    const keys: Record<string, string> = {
      Note: 'architect_note',
      Ride: 'activity_ride',
      Run: 'activity_run',
      Swim: 'activity_swim',
      Gym: 'activity_gym',
      WeightTraining: 'activity_weight_training',
      Workout: 'activity_workout',
      Recovery: 'dashboard_recovery'
    }
    const key = keys[label]
    return key ? t.value(key) : label
  }

  function scheduleMenuItems(template: any) {
    const items = (props.scheduleTargets || []).map((target) => ({
      label: target.label,
      icon: 'i-ph-calendar-dots-bold',
      onSelect: () =>
        emit('schedule-template', {
          template,
          date: target.date,
          athleteId: target.athleteId
        })
    }))

    if (props.allowCalendarTarget) {
      items.push({
        label: props.calendarTargetLabel || t.value('architect_choose_from_calendar'),
        icon: 'i-ph-calendar-blank-bold',
        onSelect: () => emit('open-calendar-picker', { template })
      })
    }

    return items
  }

  const workoutTypes = computed(() => [
    { label: t.value('activity_ride'), value: 'Ride', icon: 'i-ph-person-simple-bike-bold' },
    { label: t.value('activity_run'), value: 'Run', icon: 'i-ph-person-simple-run-bold' },
    { label: t.value('activity_swim'), value: 'Swim', icon: 'i-ph-person-simple-swim-bold' },
    { label: t.value('activity_gym'), value: 'WeightTraining', icon: 'i-ph-barbell-bold' },
    { label: t.value('activity_notes'), value: 'Note', icon: 'i-ph-file-text-bold' }
  ])

  const durationRanges = computed(() => [
    { label: t.value('architect_filter_all'), value: 'all' },
    { label: '<30m', value: 'short' },
    { label: '30-60m', value: 'medium' },
    { label: '60m+', value: 'long' }
  ])
  const typeFilterOptions = computed(() => [
    { label: t.value('architect_all_types_option'), value: 'all' },
    ...workoutTypes.value.map((type) => ({ label: type.label, value: type.value }))
  ])
  const durationFilterOptions = computed(() =>
    durationRanges.value.map((range) => ({
      label: range.value === 'all' ? t.value('architect_all_durations') : range.label,
      value: range.value
    }))
  )
  const activeRailFilterCount = computed(() => {
    let count = 0
    if (selectedType.value !== 'all') count += 1
    if (selectedDuration.value !== 'all') count += 1
    return count
  })
  const filtersButtonLabel = computed(() =>
    activeRailFilterCount.value > 0
      ? t.value('architect_filters_count', { count: activeRailFilterCount.value })
      : t.value('architect_filters')
  )
  const selectedScopeLabel = computed(() => {
    const sourceLabel =
      librarySourceOptions.value.find((option) => option.value === librarySource.value)?.label ||
      t.value('architect_coach')
    const folderLabel =
      selectedScope.value === 'all'
        ? t.value('architect_all_workouts')
        : selectedScope.value === 'unfiled'
          ? t.value('architect_unfiled_workouts')
          : selectedFolderLabel.value

    return `${sourceLabel} • ${folderLabel}`
  })
  const activeRailFilterChips = computed(() => {
    const chips: Array<{ key: string; label: string; clear: () => void }> = []

    if (selectedType.value !== 'all') {
      const typeLabel =
        typeFilterOptions.value.find((option) => option.value === selectedType.value)?.label ||
        selectedType.value
      chips.push({
        key: `type-${selectedType.value}`,
        label: typeLabel,
        clear: () => {
          selectedType.value = 'all'
        }
      })
    }

    if (selectedDuration.value !== 'all') {
      const durationLabel =
        durationFilterOptions.value.find((option) => option.value === selectedDuration.value)
          ?.label || selectedDuration.value
      chips.push({
        key: `duration-${selectedDuration.value}`,
        label: durationLabel,
        clear: () => {
          selectedDuration.value = 'all'
        }
      })
    }

    return chips
  })
  const railActionMenuItems = computed(() => [
    [
      {
        label: t.value('architect_new_workout'),
        icon: 'i-ph-plus-bold',
        onSelect: () => openCreateModal('workout')
      },
      {
        label: t.value('architect_new_note'),
        icon: 'i-ph-file-text-bold',
        onSelect: () => openCreateModal('note')
      }
    ],
    [
      {
        label: t.value('architect_open_workout_library'),
        icon: 'i-ph-arrow-square-out-bold',
        onSelect: () => navigateTo('/library/workouts')
      },
      ...(librarySource.value === 'all'
        ? []
        : [
            {
              label: t.value('architect_choose_folder'),
              icon: 'i-ph-folder-open-bold',
              onSelect: () => {
                showFolderPicker.value = true
              }
            }
          ])
    ]
  ])

  const mobileActionMenuItems = computed(() => [
    [
      {
        label: t.value('architect_new_note'),
        icon: 'i-ph-file-text-bold',
        onSelect: () => openCreateModal('note')
      },
      ...(props.librarySource === 'all'
        ? []
        : [
            {
              label: t.value('architect_choose_folder'),
              icon: 'i-ph-folder-open-bold',
              onSelect: () => {
                showFolderPicker.value = true
              }
            }
          ])
    ],
    [
      {
        label: t.value('architect_open_library'),
        icon: 'i-ph-arrow-square-out-bold',
        onSelect: () => navigateTo('/library/workouts')
      }
    ]
  ])

  const filteredTemplates = computed(() => {
    let result = normalizedTemplates.value

    if (props.librarySource !== 'all' && selectedScope.value === 'unfiled') {
      result = result.filter((template) => !template.folderId)
    } else if (props.librarySource !== 'all' && scopedFolderIds.value?.length) {
      result = result.filter((template) => scopedFolderIds.value?.includes(template.folderId))
    }

    // Type filter
    if (selectedType.value !== 'all') {
      result = result.filter((t) => t.type === selectedType.value)
    }

    // Duration filter
    if (selectedDuration.value !== 'all') {
      result = result.filter((t) => {
        const mins = (t.durationSec || 0) / 60
        if (selectedDuration.value === 'short') return mins < 30
        if (selectedDuration.value === 'medium') return mins >= 30 && mins <= 60
        if (selectedDuration.value === 'long') return mins > 60
        return true
      })
    }

    // Search filter
    const query = localSearch.value.trim().toLowerCase()
    if (query) {
      result = result.filter(
        (template) =>
          template.title?.toLowerCase().includes(query) ||
          getTemplateLabel(template).toLowerCase().includes(query) ||
          template.type?.toLowerCase().includes(query) ||
          template.category?.toLowerCase().includes(query)
      )
    }

    return result
  })

  function formatMinutes(minutes: number) {
    const safeMinutes = Math.max(0, Math.round(minutes || 0))
    const hours = Math.floor(safeMinutes / 60)
    const remainder = safeMinutes % 60

    if (!hours) {
      return `${remainder}m`
    }

    if (!remainder) {
      return `${hours}h`
    }

    return `${hours}h ${remainder}m`
  }

  function onTemplateDragStart(event: DragEvent, template: any) {
    if (!event.dataTransfer) {
      return
    }

    isDragging.value = true
    if (typeof window !== 'undefined') {
      if (dragPassThroughFrame !== null) {
        window.cancelAnimationFrame(dragPassThroughFrame)
      }
      // Delay pass-through until the browser has established the active drag source.
      dragPassThroughFrame = window.requestAnimationFrame(() => {
        dragPassThrough.value = true
        dragPassThroughFrame = null
      })
    }
    event.dataTransfer.effectAllowed = 'copy'
    event.dataTransfer.setData(
      'application/json',
      JSON.stringify({
        source: 'library-template',
        template
      })
    )
  }

  function onTemplateDragEnd() {
    if (typeof window !== 'undefined' && dragPassThroughFrame !== null) {
      window.cancelAnimationFrame(dragPassThroughFrame)
      dragPassThroughFrame = null
    }
    isDragging.value = false
    dragPassThrough.value = false
  }

  function startResize(event: PointerEvent) {
    resizing.value = true
    resizeStartY.value = event.clientY
    resizeStartHeight.value = drawerHeight.value
    window.addEventListener('pointermove', onResizeMove)
    window.addEventListener('pointerup', stopResize)
  }

  function onResizeMove(event: PointerEvent) {
    if (!resizing.value) {
      return
    }

    const delta = resizeStartY.value - event.clientY
    drawerHeight.value = clampDrawerHeight(resizeStartHeight.value + delta)
  }

  function stopResize() {
    resizing.value = false
    window.removeEventListener('pointermove', onResizeMove)
    window.removeEventListener('pointerup', stopResize)
  }

  onBeforeUnmount(() => {
    stopResize()
    onTemplateDragEnd()
    if (typeof window !== 'undefined') {
      window.removeEventListener('dragend', onTemplateDragEnd)
      window.removeEventListener('drop', onTemplateDragEnd)
    }
  })

  onMounted(() => {
    if (props.librarySource !== 'all') {
      void ensureFoldersLoaded()
    }
    window.addEventListener('dragend', onTemplateDragEnd)
    window.addEventListener('drop', onTemplateDragEnd)
  })

  function selectScopeFromPicker(scope: string) {
    setSelectedScope(scope)
    showFolderPicker.value = false
  }

  function updateLibrarySourceFromPicker(value: string) {
    emit('update:librarySource', value as 'athlete' | 'coach' | 'all')
  }

  function resetRailFilters() {
    selectedType.value = 'all'
    selectedDuration.value = 'all'
  }

  function openCreateModal(mode: 'workout' | 'note') {
    createMode.value = mode
    draftTemplate.value = {
      title: '',
      description: '',
      type: mode === 'note' ? 'Note' : 'Ride',
      category: mode === 'note' ? 'Note' : 'Workout',
      durationMinutes: mode === 'note' ? 0 : 60,
      tss: mode === 'note' ? 0 : 50
    }
    isCreateModalOpen.value = true
  }

  async function createLibraryTemplate() {
    if (!draftTemplate.value.title.trim()) {
      toast.add({ title: t.value('architect_title_required'), color: 'warning' })
      return
    }

    creatingTemplate.value = true
    try {
      await $fetch<any, string & {}>('/api/library/workouts', {
        method: 'POST',
        body: {
          title: draftTemplate.value.title.trim(),
          description: draftTemplate.value.description.trim() || undefined,
          type: createMode.value === 'note' ? 'Note' : draftTemplate.value.type,
          category: createMode.value === 'note' ? 'Note' : draftTemplate.value.category,
          durationSec:
            createMode.value === 'note'
              ? 0
              : Math.max(0, Number(draftTemplate.value.durationMinutes) || 0) * 60,
          tss: createMode.value === 'note' ? 0 : Math.max(0, Number(draftTemplate.value.tss) || 0),
          structuredWorkout: null,
          ownerScope: props.librarySource === 'athlete' ? 'athlete' : 'coach'
        }
      })
      isCreateModalOpen.value = false
      toast.add({
        title:
          createMode.value === 'note'
            ? t.value('architect_note_created')
            : t.value('architect_workout_created'),
        color: 'success'
      })
      emit('created')
    } catch (error: any) {
      toast.add({
        title: t.value('architect_create_failed'),
        description: serverError(error) || t.value('architect_create_failed_description'),
        color: 'error'
      })
    } finally {
      creatingTemplate.value = false
    }
  }

  async function generateTemplateStructure(id: string) {
    generatingId.value = id
    try {
      const template = normalizedTemplates.value.find((entry) => entry.id === id)
      await $fetch<any, string & {}>(`/api/library/workouts/${id}/generate-structure`, {
        method: 'POST',
        query: {
          scope: template?.ownerScope
        }
      })
      toast.add({
        title: t.value('dashboard_generation_started'),
        description: t.value('architect_building_structure'),
        color: 'success'
      })
    } catch (error: any) {
      toast.add({
        title: t.value('dashboard_generation_failed'),
        description: serverError(error) || t.value('dashboard_trigger_generation_failed'),
        color: 'error'
      })
    } finally {
      generatingId.value = null
    }
  }
</script>
