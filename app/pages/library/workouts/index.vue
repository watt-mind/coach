<template>
  <UDashboardPanel id="workout-library">
    <template #header>
      <UDashboardNavbar :ui="{ title: 'hidden!' }" :title="tl('workouts_title')">
        <template #leading><UDashboardSidebarCollapse /></template>
        <template #right>
          <UButton
            color="primary"
            icon="i-ph-plus-bold"
            :label="tl('workouts_new')"
            @click="
              () => {
                void createNewTemplate()
              }
            "
          />
        </template>
      </UDashboardNavbar>
    </template>

    <template #body>
      <div class="space-y-6">
        <div class="flex flex-col justify-between gap-4 md:flex-row md:items-center">
          <div>
            <h1 class="text-2xl font-semibold tracking-tight text-highlighted">
              {{ $t({ key: 'navigation_library_workouts', ns: 'common' }) }}
            </h1>
          </div>
          <div class="flex flex-col items-stretch gap-2 md:items-end">
            <div v-if="isCoachingMode" class="flex items-center gap-1 overflow-x-auto no-scrollbar">
              <UButton
                v-for="option in librarySourceOptions"
                :key="option.value"
                size="xs"
                :aria-pressed="librarySource === option.value"
                :color="librarySource === option.value ? 'primary' : 'neutral'"
                :variant="librarySource === option.value ? 'soft' : 'ghost'"
                class="shrink-0 px-3"
                @click="
                  () => {
                    librarySource = option.value
                  }
                "
              >
                {{ option.label }}
              </UButton>
            </div>
            <div class="flex items-center gap-2">
              <UButton
                color="neutral"
                variant="outline"
                icon="i-ph-folder-open-bold"
                class="lg:hidden"
                :disabled="librarySource === 'all'"
                @click="
                  () => {
                    showFolderSlideover = true
                  }
                "
              >
                {{ tl('workouts_folders') }}
              </UButton>
              <UInput
                v-model="searchQuery"
                :aria-label="tl('workouts_search')"
                icon="i-ph-magnifying-glass-bold"
                :placeholder="tl('workouts_search')"
                class="w-full md:w-64"
              />
            </div>
          </div>
        </div>

        <div class="grid gap-6 lg:grid-cols-[280px_minmax(0,1fr)]">
          <div v-if="librarySource !== 'all'" class="hidden lg:block">
            <UCard :ui="{ body: 'p-4' }" class="sticky top-4">
              <UAlert
                v-if="folderError"
                color="error"
                variant="soft"
                icon="i-ph-warning-circle-bold"
                :title="folderError"
                :description="tl('workouts_folders_load_failed')"
                class="mb-4"
              >
                <template #actions>
                  <UButton
                    color="error"
                    variant="soft"
                    size="xs"
                    icon="i-ph-arrows-clockwise-bold"
                    @click="
                      () => {
                        void refreshFolders()
                      }
                    "
                  >
                    {{ tl('workouts_retry') }}
                  </UButton>
                </template>
              </UAlert>
              <WorkoutFolderSelector
                :title="tl('workouts_library_title')"
                :tree="folderTree"
                :counts="folderCounts"
                :selected-scope="selectedScope"
                :expanded-set="expandedSet"
                :dragged-item="draggedItem"
                allow-manage
                @select-scope="setSelectedScope"
                @toggle-folder="toggleExpanded"
                @create-folder="openCreateFolder"
                @rename-folder="openRenameFolder"
                @delete-folder="openDeleteFolder"
                @move-folder="moveFolder"
                @drop-templates="dropTemplatesToFolder"
                @drag-start="draggedItem = $event"
                @drag-end="draggedItem = null"
              />
            </UCard>
          </div>

          <div class="space-y-4">
            <div
              class="flex flex-col gap-3 rounded-xl border border-default bg-default px-4 py-3 md:flex-row md:flex-wrap md:items-center sm:p-4"
            >
              <div class="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
                <UTooltip :text="tl('workouts_all_types')">
                  <UButton
                    size="xs"
                    :aria-pressed="selectedType === 'all'"
                    :color="selectedType === 'all' ? 'primary' : 'neutral'"
                    :variant="selectedType === 'all' ? 'soft' : 'ghost'"
                    icon="i-ph-squares-four-bold"
                    :aria-label="tl('workouts_all_types_aria')"
                    class="size-11 min-h-11 min-w-11 justify-center md:size-auto md:min-h-0 md:min-w-0"
                    @click="
                      () => {
                        selectedType = 'all'
                      }
                    "
                  />
                </UTooltip>
                <UTooltip v-for="type in workoutTypes" :key="type.value" :text="type.label">
                  <UButton
                    size="xs"
                    :aria-pressed="selectedType === type.value"
                    :color="selectedType === type.value ? 'primary' : 'neutral'"
                    :variant="selectedType === type.value ? 'soft' : 'ghost'"
                    :icon="type.icon"
                    :aria-label="type.label"
                    class="size-11 min-h-11 min-w-11 justify-center md:size-auto md:min-h-0 md:min-w-0"
                    @click="
                      () => {
                        selectedType = type.value
                      }
                    "
                  />
                </UTooltip>
              </div>

              <div class="hidden h-4 w-px bg-default md:block" />

              <div class="flex items-center gap-1.5">
                <UButton
                  v-for="range in durationRanges"
                  :key="range.label"
                  size="xs"
                  :aria-pressed="selectedDuration === range.value"
                  :color="selectedDuration === range.value ? 'primary' : 'neutral'"
                  :variant="selectedDuration === range.value ? 'soft' : 'ghost'"
                  class="px-2"
                  @click="
                    () => {
                      selectedDuration = range.value
                    }
                  "
                >
                  {{ range.label }}
                </UButton>
              </div>

              <div class="hidden h-4 w-px bg-default md:block" />

              <div class="flex items-center gap-2 md:ml-auto">
                <span class="text-xs font-medium text-muted">
                  {{ tl('workouts_sort') }}
                </span>
                <USelect
                  v-model="sortBy"
                  :aria-label="tl('workouts_sort')"
                  :items="sortOptions"
                  size="xs"
                  class="min-w-[150px]"
                />
              </div>
            </div>

            <div
              v-if="librarySource !== 'all' && selectedTemplateIds.length"
              class="flex flex-wrap items-center justify-between gap-3 rounded-xl border-y bg-muted px-4 py-4 sm:p-4"
            >
              <div class="text-sm font-medium text-highlighted">
                {{ tl('workouts_selected', { count: selectedTemplateIds.length }) }}
              </div>
              <div class="flex items-center gap-2">
                <UButton
                  size="sm"
                  color="neutral"
                  variant="outline"
                  icon="i-ph-folder-open-bold"
                  @click="
                    () => {
                      void openMoveTemplatesModal(selectedTemplateIds)
                    }
                  "
                >
                  {{ tl('workouts_move_to_folder_button') }}
                </UButton>
                <UButton
                  size="sm"
                  color="neutral"
                  variant="ghost"
                  @click="
                    () => {
                      selectedTemplateIds = []
                    }
                  "
                >
                  {{ tl('workouts_clear') }}
                </UButton>
              </div>
            </div>

            <UAlert
              v-if="loadError"
              color="error"
              variant="soft"
              icon="i-ph-warning-circle-bold"
              :title="tl('workouts_load_failed')"
            >
              <template #actions>
                <UButton
                  color="error"
                  variant="soft"
                  size="xs"
                  icon="i-ph-arrows-clockwise-bold"
                  @click="
                    () => {
                      void refresh()
                    }
                  "
                >
                  {{ tl('workouts_retry') }}
                </UButton>
              </template>
            </UAlert>

            <div
              v-if="loading && !templateItems.length"
              class="grid grid-cols-1 gap-3 md:grid-cols-2 md:gap-4 xl:grid-cols-3"
            >
              <UCard v-for="i in 6" :key="i" class="min-h-[200px]" :ui="mobileListCardUi">
                <USkeleton class="mb-4 h-4 w-3/4" />
                <USkeleton class="mb-4 h-20 w-full" />
                <div class="flex justify-between">
                  <USkeleton class="h-4 w-20" />
                  <USkeleton class="h-4 w-20" />
                </div>
              </UCard>
            </div>

            <!-- A failed load is not an empty library. -->
            <template v-else-if="loadError && !templateItems.length" />

            <UiEmptyState
              v-else-if="librarySource !== 'all' && filteredTemplates.length === 0"
              icon="i-ph-bookmark-simple-bold"
              :title="templateItems.length ? tl('workouts_empty_filtered') : tl('workouts_empty')"
              :description="
                templateItems.length
                  ? tl('workouts_empty_filtered_desc')
                  : tl('workouts_empty_desc')
              "
            >
              <UButton
                @click="
                  () => {
                    void createNewTemplate()
                  }
                "
              >
                {{ tl('workouts_create_first') }}
              </UButton>
            </UiEmptyState>

            <div
              v-else-if="librarySource !== 'all'"
              class="grid grid-cols-1 gap-3 md:grid-cols-2 md:gap-4 xl:grid-cols-3"
            >
              <UCard
                v-for="template in visibleTemplates"
                :key="template.id"
                data-mouse-shortcut
                class="group cursor-pointer transition-colors hover:ring-accented"
                :ui="{
                  ...mobileListCardUi,
                  header: 'px-4 py-3 sm:px-4',
                  body: 'px-4 py-3 sm:px-4',
                  footer: 'px-4 py-2 sm:px-4'
                }"
                draggable="true"
                @click="
                  () => {
                    previewTemplateId = template.id
                  }
                "
                @dragstart="onTemplateDragStart(template)"
                @dragend="draggedItem = null"
              >
                <template #header>
                  <div class="flex items-start justify-between gap-3">
                    <div class="flex min-w-0 items-start gap-3">
                      <UiSportIcon :type="template.type" size="sm" />
                      <div class="min-w-0">
                        <button
                          type="button"
                          class="text-left line-clamp-2 text-sm font-semibold leading-snug text-highlighted"
                        >
                          {{ template.title }}
                        </button>
                        <div class="mt-2 flex flex-wrap items-center gap-1.5 empty:hidden">
                          <UBadge
                            v-if="isCoachingMode && template.ownerScope"
                            color="primary"
                            variant="outline"
                            size="xs"
                            class="font-medium"
                          >
                            {{
                              template.ownerScope === 'coach'
                                ? tl('workouts_owner_coach')
                                : tl('workouts_owner_athlete')
                            }}
                          </UBadge>
                          <UBadge
                            v-if="template.folder?.name"
                            color="neutral"
                            variant="soft"
                            size="xs"
                            class="font-medium"
                          >
                            {{ template.folder.name }}
                          </UBadge>
                          <UBadge
                            v-for="tag in (template.tags || []).slice(0, 2)"
                            :key="tag"
                            color="neutral"
                            variant="soft"
                            size="xs"
                            class="font-medium"
                          >
                            {{ tag }}
                          </UBadge>
                        </div>
                      </div>
                    </div>
                    <div class="flex items-start gap-1">
                      <UDropdownMenu
                        :items="[
                          [
                            {
                              label: tl('workouts_move_to_folder_button'),
                              icon: 'i-ph-folder-open-bold',
                              onSelect: () => openMoveTemplatesModal([template.id])
                            }
                          ],
                          [
                            {
                              label: tl('workouts_delete'),
                              icon: 'i-ph-trash-bold',
                              color: 'error',
                              onSelect: () => confirmDelete(template)
                            }
                          ]
                        ]"
                        :content="{ align: 'end' }"
                      >
                        <UButton
                          :aria-label="$t({ key: 'a11y_more', ns: 'common' })"
                          size="xs"
                          color="neutral"
                          variant="ghost"
                          icon="i-ph-dots-three-bold"
                          class="opacity-0 transition-opacity group-hover:opacity-100"
                          @click.stop
                        />
                      </UDropdownMenu>
                      <UCheckbox
                        :aria-label="tl('workouts_select_item', { title: template.title })"
                        :model-value="selectedTemplateIds.includes(template.id)"
                        @click.stop
                        @update:model-value="toggleTemplateSelection(template.id)"
                      />
                    </div>
                  </div>
                </template>

                <div class="space-y-2">
                  <div
                    v-if="template.structuredWorkout"
                    class="h-12 w-full px-1.5 opacity-85 transition-opacity group-hover:opacity-100"
                  >
                    <MiniWorkoutChart :workout="template" class="h-full w-full" />
                  </div>
                  <div
                    v-else
                    class="mx-1.5 flex h-12 items-center justify-center rounded-lg bg-muted text-2xs text-muted"
                  >
                    {{ tl('workouts_no_structure') }}
                  </div>
                </div>

                <template #footer>
                  <div class="flex items-center justify-between gap-3 text-xs text-muted">
                    <div class="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
                      <div class="flex items-center gap-1 whitespace-nowrap">
                        <UIcon name="i-ph-clock-bold" class="h-3.5 w-3.5" />
                        {{ formatDuration(template.durationSec) }}
                      </div>
                      <div v-if="template.tss" class="flex items-center gap-1 whitespace-nowrap">
                        <UIcon name="i-ph-gauge-bold" class="h-3.5 w-3.5" />
                        {{ Math.round(template.tss) }} TSS
                      </div>
                      <div
                        v-if="template.usageCount"
                        class="flex items-center gap-1 whitespace-nowrap"
                      >
                        <UIcon name="i-ph-calendar-blank-bold" class="h-3.5 w-3.5" />
                        {{ tl('workouts_uses', { count: template.usageCount }) }}
                      </div>
                    </div>

                    <UButton
                      size="xs"
                      color="neutral"
                      variant="outline"
                      icon="i-ph-plus-bold"
                      class="h-7 w-7 shrink-0 rounded-full"
                      :ui="{ base: 'h-7 w-7 items-center justify-center p-0' }"
                      :aria-label="t('library_use_session')"
                      :title="t('library_use_session')"
                      @click.stop="openUseSession(template)"
                    />
                  </div>
                </template>
              </UCard>
            </div>

            <div v-else-if="templateGroups.length === 0" class="space-y-3">
              <UAlert
                color="neutral"
                variant="soft"
                :title="tl('workouts_none_available')"
                :description="tl('workouts_none_available_desc')"
              />
            </div>

            <div v-else class="space-y-6">
              <section v-for="group in visibleGroups" :key="group.key" class="space-y-3">
                <div class="flex items-center justify-between gap-3">
                  <div>
                    <h2 class="text-lg font-semibold text-highlighted">{{ group.label }}</h2>
                    <p class="text-xs text-muted">
                      {{ tl('workouts_items', { count: group.total }) }}
                    </p>
                  </div>
                </div>

                <div
                  v-if="group.items.length"
                  class="grid grid-cols-1 gap-3 md:grid-cols-2 md:gap-4 xl:grid-cols-3"
                >
                  <UCard
                    v-for="template in group.items"
                    :key="template.id"
                    data-mouse-shortcut
                    class="group cursor-pointer transition-colors hover:ring-accented"
                    :ui="{
                      ...mobileListCardUi,
                      header: 'px-4 py-3 sm:px-4',
                      body: 'px-4 py-3 sm:px-4',
                      footer: 'px-4 py-2 sm:px-4'
                    }"
                    draggable="true"
                    @click="
                      () => {
                        previewTemplateId = template.id
                      }
                    "
                    @dragstart="onTemplateDragStart(template)"
                    @dragend="draggedItem = null"
                  >
                    <template #header>
                      <div class="flex items-start justify-between gap-3">
                        <div class="flex min-w-0 items-start gap-3">
                          <UiSportIcon :type="template.type" size="sm" />
                          <div class="min-w-0">
                            <button
                              type="button"
                              class="text-left line-clamp-2 text-sm font-semibold leading-snug text-highlighted"
                            >
                              {{ template.title }}
                            </button>
                            <div class="mt-2 flex flex-wrap items-center gap-1.5 empty:hidden">
                              <UBadge
                                v-if="isCoachingMode"
                                color="primary"
                                variant="outline"
                                size="xs"
                                class="font-medium"
                              >
                                {{
                                  template.ownerScope === 'coach'
                                    ? tl('workouts_owner_coach')
                                    : tl('workouts_owner_athlete')
                                }}
                              </UBadge>
                              <UBadge
                                v-if="template.folder?.name"
                                color="neutral"
                                variant="soft"
                                size="xs"
                                class="font-medium"
                              >
                                {{ template.folder.name }}
                              </UBadge>
                            </div>
                          </div>
                        </div>
                      </div>
                    </template>

                    <div class="space-y-2">
                      <div
                        v-if="template.structuredWorkout"
                        class="h-12 w-full px-1.5 opacity-85 transition-opacity group-hover:opacity-100"
                      >
                        <MiniWorkoutChart :workout="template" class="h-full w-full" />
                      </div>
                      <div
                        v-else
                        class="mx-1.5 flex h-12 items-center justify-center rounded-lg bg-muted text-2xs text-muted"
                      >
                        {{ tl('workouts_no_structure') }}
                      </div>
                    </div>

                    <template #footer>
                      <div class="flex items-center justify-between gap-3 text-xs text-muted">
                        <div class="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
                          <div class="flex items-center gap-1 whitespace-nowrap">
                            <UIcon name="i-ph-clock-bold" class="h-3.5 w-3.5" />
                            {{ formatDuration(template.durationSec) }}
                          </div>
                          <div
                            v-if="template.tss"
                            class="flex items-center gap-1 whitespace-nowrap"
                          >
                            <UIcon name="i-ph-gauge-bold" class="h-3.5 w-3.5" />
                            {{ Math.round(template.tss) }} TSS
                          </div>
                        </div>

                        <UButton
                          size="xs"
                          color="neutral"
                          variant="outline"
                          icon="i-ph-plus-bold"
                          class="h-7 w-7 shrink-0 rounded-full"
                          :ui="{ base: 'h-7 w-7 items-center justify-center p-0' }"
                          :aria-label="t('library_use_session')"
                          :title="t('library_use_session')"
                          @click.stop="openUseSession(template)"
                        />
                      </div>
                    </template>
                  </UCard>
                </div>
              </section>
            </div>
            <UPagination
              v-if="templateCount > pageSize"
              v-model:page="templatePage"
              :total="templateCount"
              :items-per-page="pageSize"
              class="mt-4 flex justify-center"
            />
          </div>
        </div>
      </div>
    </template>
  </UDashboardPanel>

  <!-- Editor Modal -->
  <UiSaveModal
    v-model:open="isEditorOpen"
    :saving="savingTemplate"
    :title="editingTemplate?.id ? tl('workouts_edit_template') : tl('workouts_new_template')"
    :description="tl('workouts_template_desc')"
  >
    <template #body>
      <div>
        <WorkoutTemplateEditor
          v-model:saving="savingTemplate"
          :template="editingTemplate"
          :owner-scope="
            editingTemplate?.ownerScope || (librarySource === 'athlete' ? 'athlete' : 'coach')
          "
          @save="onTemplateSaved"
          @cancel="isEditorOpen = false"
        />
      </div>
    </template>
  </UiSaveModal>

  <UiSaveModal
    v-model:open="isUseSessionModalOpen"
    :saving="schedulingSession"
    :title="t('library_use_session')"
    :description="useSessionDescription"
  >
    <template #body>
      <div>
        <UFormField :label="t('library_use_session_date')">
          <UInput v-model="useSessionDate" type="date" />
        </UFormField>
      </div>
    </template>
    <template #footer>
      <div class="flex w-full justify-end gap-3">
        <UButton
          color="neutral"
          variant="outline"
          @click="
            () => {
              isUseSessionModalOpen = false
            }
          "
          >{{ t('library_cancel') }}</UButton
        >
        <UButton
          color="primary"
          :loading="schedulingSession"
          :disabled="!useSessionDate"
          @click="
            () => {
              void scheduleSession()
            }
          "
          >{{ t('library_use_session_confirm') }}</UButton
        >
      </div>
    </template>
  </UiSaveModal>

  <!-- Delete Confirmation -->
  <UModal
    v-model:open="isDeleteModalOpen"
    :title="tl('workouts_delete_template')"
    :description="tl('workouts_delete_template_desc')"
  >
    <template #footer>
      <div class="flex justify-end gap-3 w-full">
        <UButton
          color="neutral"
          variant="outline"
          @click="
            () => {
              isDeleteModalOpen = false
            }
          "
          >{{ tl('workouts_cancel') }}</UButton
        >
        <UButton
          color="error"
          :loading="deleting"
          @click="
            () => {
              void deleteTemplate()
            }
          "
          >{{ tl('workouts_delete_template') }}</UButton
        >
      </div>
    </template>
  </UModal>

  <UiSaveModal
    v-model:open="isFolderModalOpen"
    :saving="savingFolder"
    :title="folderModalMode === 'rename' ? tl('workouts_rename_folder') : tl('workouts_new_folder')"
  >
    <template #body>
      <div class="space-y-4">
        <UFormField :label="tl('workouts_folder_name')">
          <UInput v-model="folderFormName" :placeholder="tl('workouts_folder_placeholder')" />
        </UFormField>
      </div>
    </template>
    <template #footer>
      <div class="flex w-full justify-end gap-3">
        <UButton
          color="neutral"
          variant="outline"
          @click="
            () => {
              isFolderModalOpen = false
            }
          "
          >{{ tl('workouts_cancel') }}</UButton
        >
        <UButton
          color="primary"
          :loading="savingFolder"
          @click="
            () => {
              void submitFolderForm()
            }
          "
        >
          {{ folderModalMode === 'rename' ? tl('workouts_save') : tl('workouts_create_folder') }}
        </UButton>
      </div>
    </template>
  </UiSaveModal>

  <UModal
    v-model:open="isDeleteFolderModalOpen"
    :title="tl('workouts_delete_folder')"
    :description="tl('workouts_delete_folder_desc')"
  >
    <template #footer>
      <div class="flex w-full justify-end gap-3">
        <UButton
          color="neutral"
          variant="outline"
          @click="
            () => {
              isDeleteFolderModalOpen = false
            }
          "
          >{{ tl('workouts_cancel') }}</UButton
        >
        <UButton
          color="error"
          :loading="savingFolder"
          @click="
            () => {
              void deleteFolder()
            }
          "
          >{{ tl('workouts_delete_folder') }}</UButton
        >
      </div>
    </template>
  </UModal>

  <UModal v-model:open="isMoveTemplatesModalOpen" :title="tl('workouts_move_to_folder_title')">
    <template #body>
      <div>
        <WorkoutFolderSelector
          :title="tl('workouts_choose_destination')"
          :tree="folderTree"
          :counts="folderCounts"
          :selected-scope="moveTemplatesTargetScope"
          :expanded-set="expandedSet"
          @select-scope="moveTemplatesTargetScope = $event"
          @toggle-folder="toggleExpanded"
        />
      </div>
    </template>
    <template #footer>
      <div class="flex w-full justify-end gap-3">
        <UButton
          color="neutral"
          variant="outline"
          @click="
            () => {
              isMoveTemplatesModalOpen = false
            }
          "
          >{{ tl('workouts_cancel') }}</UButton
        >
        <UButton
          color="primary"
          :loading="movingTemplates"
          @click="
            () => {
              void moveSelectedTemplates()
            }
          "
        >
          {{ tl('workouts_move') }}
        </UButton>
      </div>
    </template>
  </UModal>

  <USlideover
    v-if="librarySource !== 'all'"
    v-model:open="showFolderSlideover"
    side="left"
    :title="tl('workouts_folders')"
  >
    <template #body>
      <div>
        <WorkoutFolderSelector
          :title="tl('workouts_library_title')"
          :tree="folderTree"
          :counts="folderCounts"
          :selected-scope="selectedScope"
          :expanded-set="expandedSet"
          :dragged-item="draggedItem"
          allow-manage
          @select-scope="selectScopeFromSlideover"
          @toggle-folder="toggleExpanded"
          @create-folder="openCreateFolder"
          @rename-folder="openRenameFolder"
          @delete-folder="openDeleteFolder"
          @move-folder="moveFolder"
          @drop-templates="dropTemplatesToFolder"
          @drag-start="draggedItem = $event"
          @drag-end="draggedItem = null"
        />
      </div>
    </template>
  </USlideover>

  <WorkoutTemplatePreviewModal
    v-model:template-id="previewTemplateId"
    :template-owner-scope="activePreviewTemplate?.ownerScope"
    @view="openPreviewDetails"
  />
</template>

<script setup lang="ts">
  import {
    matchesTemplateDuration,
    matchesTemplateSearch,
    matchesTemplateType
  } from '~/utils/template-steps'
  import { useTranslate } from '@tolgee/vue'
  import { currentDateLocale } from '~/utils/date-locale'
  import WorkoutFolderSelector from '~/components/workouts/library/WorkoutFolderSelector.vue'
  import MiniWorkoutChart from '~/components/workouts/MiniWorkoutChart.vue'
  import WorkoutTemplateEditor from '~/components/workouts/WorkoutTemplateEditor.vue'
  import WorkoutTemplatePreviewModal from '~/components/workouts/WorkoutTemplatePreviewModal.vue'
  import { getWorkoutIcon } from '~/utils/activity-types'
  import { mobileListCardUi } from '~/utils/mobile-surface-ui'

  definePageMeta({
    middleware: 'auth'
  })

  const { serverError } = useServerMessage()

  const {
    source: librarySource,
    options: librarySourceOptions,
    isCoachingMode
  } = useLibrarySource('library-page')
  // Forwards the visitor's cookies during server rendering; plain $fetch does not (401 on reload).
  const requestFetch = useRequestFetch() as any
  const {
    data: loadedTemplates,
    error: loadError,
    refresh,
    status
  } = (await useAsyncData<any>(
    'library-workouts',
    () =>
      requestFetch('/api/library/workouts', {
        query: {
          scope: librarySource.value
        }
      }),
    {
      watch: [librarySource]
    }
  )) as any
  const templates = useLastLoaded<any>(loadedTemplates, () => librarySource.value)
  const loading = computed(() => status.value === 'pending')
  const searchQuery = ref('')
  const selectedType = ref('all')
  const selectedDuration = ref('all')
  const sortBy = ref('updated')
  const toast = useToast()
  const { formatDuration } = useFormat()
  const { t } = useTranslate('common')
  const { activityTypeLabel } = useEnumLabel()
  const { t: tl } = useTranslate('library')
  useHead(computed(() => ({ title: tl.value('workouts_title') })))
  const coachingStore = useCoachingStore()
  const { getUserLocalDate } = useFormat()

  const isUseSessionModalOpen = ref(false)
  const sessionTemplate = ref<any>(null)
  const useSessionDate = ref('')
  const schedulingSession = ref(false)
  const createWorkout = createRepeatable()
  // The calendar written to is the signed-in one, which is the athlete's while acting as them.
  const useSessionDescription = computed(() => {
    const name = sessionTemplate.value?.title || ''
    return coachingStore.isCoachingMode
      ? t.value('library_use_session_athlete_description', {
          name,
          athlete: coachingStore.actingAsUserName || ''
        })
      : t.value('library_use_session_description', { name })
  })

  function openUseSession(template: any) {
    sessionTemplate.value = template
    useSessionDate.value = getUserLocalDate().toISOString().split('T')[0]!
    isUseSessionModalOpen.value = true
  }

  async function scheduleSession() {
    const template = sessionTemplate.value
    if (!template || !useSessionDate.value || schedulingSession.value) return

    schedulingSession.value = true
    try {
      const date = useSessionDate.value
      await createWorkout(`${template.id}:${date}`, (creationId) =>
        $fetch<any, string & {}>('/api/planned-workouts', {
          method: 'POST',
          timeout: 60_000,
          body: {
            creationId,
            date,
            title: template.title,
            description: template.description,
            type: template.type,
            category: template.category,
            durationSec: template.durationSec,
            tss: template.tss,
            workIntensity: template.workIntensity,
            structuredWorkout: template.structuredWorkout,
            libraryTemplateId: template.id
          }
        })
      )
      void refresh()
      isUseSessionModalOpen.value = false
      toast.add({ title: t.value('library_use_session_done'), color: 'success' })
    } catch (error: any) {
      toast.add({
        title: t.value('library_use_session_failed'),
        description: serverError(error),
        color: 'error'
      })
    } finally {
      schedulingSession.value = false
    }
  }

  const isEditorOpen = ref(false)
  const savingTemplate = ref(false)
  const isDeleteModalOpen = ref(false)
  const editingTemplate = ref<any>(null)
  const deleting = ref(false)
  const selectedTemplateIds = ref<string[]>([])
  const showFolderSlideover = ref(false)
  const draggedItem = ref<{ type: 'folder' | 'templates'; ids: string[] } | null>(null)
  const isFolderModalOpen = ref(false)
  const isDeleteFolderModalOpen = ref(false)
  const folderModalMode = ref<'create' | 'rename'>('create')
  const folderFormName = ref('')
  const folderParentId = ref<string | null>(null)
  const activeFolder = ref<any>(null)
  const savingFolder = ref(false)
  const isMoveTemplatesModalOpen = ref(false)
  const movingTemplates = ref(false)
  const moveTemplateIds = ref<string[]>([])
  const moveTemplatesTargetScope = ref<string>('all')
  const previewTemplateId = ref<string | null>(null)
  const {
    tree: folderTree,
    flat: loadedFolders,
    counts: folderCounts,
    selectedScope,
    selectedFolderLabel,
    expandedSet,
    scopedFolderIds,
    ensureFoldersLoaded,
    refreshFolders,
    error: folderError,
    setSelectedScope,
    toggleExpanded
  } = useWorkoutTemplateFolders('library-page', {
    librarySource
  })

  const workoutTypes = computed(() => [
    { label: tl.value('workouts_type_ride'), value: 'Ride', icon: getWorkoutIcon('Ride') },
    { label: tl.value('workouts_type_run'), value: 'Run', icon: getWorkoutIcon('Run') },
    { label: tl.value('workouts_type_swim'), value: 'Swim', icon: getWorkoutIcon('Swim') },
    {
      label: tl.value('workouts_type_gym'),
      value: 'WeightTraining',
      icon: getWorkoutIcon('WeightTraining')
    }
  ])

  const durationRanges = computed(() => [
    { label: tl.value('workouts_duration_all'), value: 'all' },
    { label: '<30m', value: 'short' },
    { label: '30-60m', value: 'medium' },
    { label: '60m+', value: 'long' }
  ])

  const sortOptions = computed(() => [
    { label: tl.value('workouts_sort_updated'), value: 'updated' },
    { label: tl.value('workouts_sort_title'), value: 'title' },
    { label: tl.value('workouts_sort_duration'), value: 'duration' },
    { label: 'TSS', value: 'tss' }
  ])

  const templateItems = computed(() => {
    if (Array.isArray(templates.value)) {
      return templates.value
    }

    return [...(templates.value?.coach || []), ...(templates.value?.athlete || [])]
  })

  const activePreviewTemplate = computed(
    () => templateItems.value.find((item: any) => item.id === previewTemplateId.value) || null
  )

  function applyTemplateFilters(items: any[]) {
    let result = items

    if (librarySource.value !== 'all') {
      if (selectedScope.value === 'unfiled') {
        result = result.filter((t) => !t.folderId)
      } else if (scopedFolderIds.value?.length) {
        result = result.filter((t) => scopedFolderIds.value?.includes(t.folderId))
      }
    }

    if (selectedType.value !== 'all') {
      result = result.filter((t) => matchesTemplateType(t.type, selectedType.value))
    }

    if (selectedDuration.value !== 'all') {
      result = result.filter((t) => matchesTemplateDuration(t.durationSec, selectedDuration.value))
    }

    const query = searchQuery.value.trim().toLowerCase()
    if (query) {
      result = result.filter((template) => {
        const sport = workoutTypes.value.find((option) =>
          matchesTemplateType(template.type, option.value)
        )
        return matchesTemplateSearch(
          template,
          query,
          sport?.label ?? '',
          activityTypeLabel(template.type)
        )
      })
    }

    const language = currentDateLocale().code
    return [...result].sort((a, b) => {
      if (sortBy.value === 'title') {
        return (a.title || '').localeCompare(b.title || '', language)
      }

      if (sortBy.value === 'duration') {
        return (b.durationSec || 0) - (a.durationSec || 0)
      }

      if (sortBy.value === 'tss') {
        return (b.tss || 0) - (a.tss || 0)
      }

      const aUpdated = new Date(a.updatedAt || a.createdAt || 0).getTime()
      const bUpdated = new Date(b.updatedAt || b.createdAt || 0).getTime()
      return bUpdated - aUpdated
    })
  }

  const filteredTemplates = computed(() => {
    return applyTemplateFilters(Array.isArray(templates.value) ? templates.value : [])
  })

  const templateGroups = computed(() => {
    if (librarySource.value !== 'all' || Array.isArray(templates.value)) {
      return []
    }

    return [
      {
        key: 'coach',
        label: tl.value('workouts_group_coach'),
        items: applyTemplateFilters(templates.value?.coach || [])
      },
      {
        key: 'athlete',
        label: tl.value('workouts_group_athlete'),
        items: applyTemplateFilters(templates.value?.athlete || [])
      }
    ].filter((group) => group.items.length > 0)
  })

  const pageSize = 24
  const templatePage = ref(1)
  const templateCount = computed(
    () =>
      filteredTemplates.value.length +
      templateGroups.value.reduce((sum, g) => sum + g.items.length, 0)
  )
  watch([searchQuery, selectedType, selectedDuration, sortBy, selectedScope, librarySource], () => {
    templatePage.value = 1
  })
  watch(templateCount, (count) => {
    const lastPage = Math.max(1, Math.ceil(count / pageSize))
    if (templatePage.value > lastPage) templatePage.value = lastPage
  })
  const pageOffset = computed(() => (templatePage.value - 1) * pageSize)
  const visibleTemplates = computed(() =>
    filteredTemplates.value.slice(pageOffset.value, pageOffset.value + pageSize)
  )
  const visibleGroups = computed(() => {
    let offset = pageOffset.value
    return templateGroups.value
      .map((group) => {
        const total = group.items.length
        const items = group.items.slice(Math.max(0, offset), Math.max(0, offset + pageSize))
        offset -= total
        return { ...group, total, items }
      })
      .filter((group) => group.items.length)
  })
  function createNewTemplate() {
    editingTemplate.value = null
    isEditorOpen.value = true
  }

  function editTemplate(template: any) {
    editingTemplate.value = template
    isEditorOpen.value = true
  }

  function openPreviewDetails() {
    const template = activePreviewTemplate.value
    if (!template) return
    editTemplate(template)
  }

  function onTemplateSaved() {
    isEditorOpen.value = false
    selectedTemplateIds.value = []
    refresh()
    refreshFolders()
  }

  function confirmDelete(template: any) {
    editingTemplate.value = template
    isDeleteModalOpen.value = true
  }

  async function deleteTemplate() {
    if (!editingTemplate.value) return

    deleting.value = true
    try {
      await $fetch<any, string & {}>(`/api/library/workouts/${editingTemplate.value.id}`, {
        method: 'DELETE',
        query: {
          scope: editingTemplate.value.ownerScope
        }
      })
      toast.add({ title: tl.value('workouts_toast_deleted'), color: 'success' })
      isDeleteModalOpen.value = false
      selectedTemplateIds.value = selectedTemplateIds.value.filter(
        (id) => id !== editingTemplate.value.id
      )
      refresh()
      refreshFolders()
    } catch (error: any) {
      toast.add({ title: tl.value('workouts_toast_delete_failed'), color: 'error' })
    } finally {
      deleting.value = false
    }
  }

  onMounted(() => {
    if (librarySource.value !== 'all') {
      void ensureFoldersLoaded()
    }
  })

  watch(librarySource, (value) => {
    selectedTemplateIds.value = []
    if (value === 'all') {
      selectedScope.value = 'all'
    }
  })

  function toggleTemplateSelection(templateId: string) {
    selectedTemplateIds.value = selectedTemplateIds.value.includes(templateId)
      ? selectedTemplateIds.value.filter((id) => id !== templateId)
      : [...selectedTemplateIds.value, templateId]
  }

  function openCreateFolder(parentId: string | null) {
    folderModalMode.value = 'create'
    folderParentId.value = parentId
    folderFormName.value = ''
    isFolderModalOpen.value = true
  }

  function openRenameFolder(folder: any) {
    folderModalMode.value = 'rename'
    activeFolder.value = folder
    folderFormName.value = folder.name
    isFolderModalOpen.value = true
  }

  function openDeleteFolder(folder: any) {
    activeFolder.value = folder
    isDeleteFolderModalOpen.value = true
  }

  const createFolderOnce = createRepeatable()
  watch(loadedFolders, (loaded) => createFolderOnce.forgetShown(loaded))

  async function submitFolderForm() {
    if (!folderFormName.value.trim()) return

    savingFolder.value = true
    try {
      if (folderModalMode.value === 'create') {
        const body = {
          name: folderFormName.value.trim(),
          parentId: folderParentId.value,
          ownerScope: librarySource.value
        }
        await createFolderOnce(`folder:${JSON.stringify(body)}`, (creationId) =>
          $fetch<any, string & {}>('/api/library/workout-folders', {
            method: 'POST',
            timeout: 60_000,
            body: { ...body, creationId }
          })
        )
      } else if (activeFolder.value) {
        await $fetch<any, string & {}>(`/api/library/workout-folders/${activeFolder.value.id}`, {
          method: 'PATCH',
          timeout: 60_000,
          body: {
            name: folderFormName.value.trim(),
            ownerScope: activeFolder.value.ownerScope || librarySource.value
          }
        })
      }

      await refreshFolders()
      // The cards name their folder.
      if (folderModalMode.value === 'rename') await refresh()
      isFolderModalOpen.value = false
    } catch (error: any) {
      toast.add({
        title: tl.value('workouts_toast_folder_save_failed'),
        description: serverError(error) || tl.value('workouts_toast_folder_save_desc'),
        color: 'error'
      })
    } finally {
      savingFolder.value = false
    }
  }

  async function deleteFolder() {
    if (!activeFolder.value) return

    savingFolder.value = true
    try {
      await $fetch<any, string & {}>(`/api/library/workout-folders/${activeFolder.value.id}`, {
        method: 'DELETE',
        query: {
          scope: activeFolder.value.ownerScope || librarySource.value
        }
      })
      await refresh()
      await refreshFolders()
      isDeleteFolderModalOpen.value = false
    } catch (error: any) {
      toast.add({
        title: tl.value('workouts_toast_folder_delete_failed'),
        description: serverError(error) || tl.value('workouts_toast_folder_delete_desc'),
        color: 'error'
      })
    } finally {
      savingFolder.value = false
    }
  }

  async function moveFolder(payload: {
    folderId: string
    parentId: string | null
    beforeId: string | null
  }) {
    draggedItem.value = null
    try {
      await $fetch<any, string & {}>(`/api/library/workout-folders/${payload.folderId}`, {
        method: 'PATCH',
        body: {
          parentId: payload.parentId,
          beforeId: payload.beforeId,
          ownerScope: librarySource.value
        }
      })
      await refreshFolders()
    } catch (error: any) {
      toast.add({
        title: tl.value('workouts_toast_folder_move_failed'),
        description: serverError(error) || tl.value('workouts_toast_folder_move_desc'),
        color: 'error'
      })
    }
  }

  function openMoveTemplatesModal(templateIds: string[]) {
    moveTemplateIds.value = [...templateIds]
    moveTemplatesTargetScope.value = 'all'
    isMoveTemplatesModalOpen.value = true
  }

  async function moveSelectedTemplates() {
    if (moveTemplatesTargetScope.value === 'all') {
      toast.add({
        title: tl.value('workouts_toast_choose'),
        description: tl.value('workouts_toast_choose_desc'),
        color: 'warning'
      })
      return
    }

    movingTemplates.value = true
    try {
      await $fetch<any, string & {}>('/api/library/workouts/bulk-move', {
        method: 'POST',
        body: {
          templateIds: moveTemplateIds.value,
          folderId:
            moveTemplatesTargetScope.value === 'unfiled' ? null : moveTemplatesTargetScope.value,
          ownerScope: librarySource.value
        }
      })
      selectedTemplateIds.value = selectedTemplateIds.value.filter(
        (id) => !moveTemplateIds.value.includes(id)
      )
      isMoveTemplatesModalOpen.value = false
      await refresh()
      await refreshFolders()
    } catch (error: any) {
      toast.add({
        title: tl.value('workouts_toast_move_failed'),
        description: serverError(error) || tl.value('workouts_toast_move_desc'),
        color: 'error'
      })
    } finally {
      movingTemplates.value = false
    }
  }

  function selectScopeFromSlideover(scope: string) {
    setSelectedScope(scope)
    showFolderSlideover.value = false
  }

  function onTemplateDragStart(template: any) {
    const ids = selectedTemplateIds.value.includes(template.id)
      ? selectedTemplateIds.value
      : [template.id]

    draggedItem.value = {
      type: 'templates',
      ids
    }
  }

  async function dropTemplatesToFolder({
    templateIds,
    folderId
  }: {
    templateIds: string[]
    folderId: string | null
  }) {
    draggedItem.value = null

    try {
      await $fetch<any, string & {}>('/api/library/workouts/bulk-move', {
        method: 'POST',
        body: {
          templateIds,
          folderId,
          ownerScope: librarySource.value
        }
      })

      selectedTemplateIds.value = selectedTemplateIds.value.filter(
        (id) => !templateIds.includes(id)
      )
      await refresh()
      await refreshFolders()
      toast.add({
        title: folderId ? tl.value('workouts_toast_moved') : tl.value('workouts_toast_unfiled'),
        color: 'success'
      })
    } catch (error: any) {
      toast.add({
        title: tl.value('workouts_toast_move_failed'),
        description: serverError(error) || tl.value('workouts_toast_move_desc'),
        color: 'error'
      })
    }
  }
</script>
