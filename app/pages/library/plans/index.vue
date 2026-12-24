<template>
  <UDashboardPanel id="plan-library">
    <template #header>
      <UDashboardNavbar :title="tl('plans_title')">
        <template #leading><UDashboardSidebarCollapse /></template>
        <template #right>
          <UButton
            color="primary"
            icon="i-heroicons-plus"
            :label="tl('plans_new')"
            :loading="isCreating"
            @click="
              () => {
                void createNewPlanTemplate()
              }
            "
          />
        </template>
      </UDashboardNavbar>
    </template>

    <template #body>
      <div class="space-y-6 px-0 py-4 sm:p-6">
        <div class="flex flex-col justify-between gap-4 px-4 md:flex-row md:items-center sm:px-0">
          <div>
            <h1 class="text-3xl font-black uppercase tracking-tight">{{ tl('plans_title') }}</h1>
            <p class="mt-1 text-xs font-bold uppercase italic tracking-[0.2em] text-muted">
              {{ tl('plans_subtitle') }}
            </p>
          </div>

          <div class="flex flex-col items-stretch gap-2 md:items-end">
            <div v-if="isCoachingMode" class="flex items-center gap-1 overflow-x-auto no-scrollbar">
              <UButton
                v-for="option in librarySourceOptions"
                :key="option.value"
                size="xs"
                :color="librarySource === option.value ? 'primary' : 'neutral'"
                :variant="librarySource === option.value ? 'solid' : 'ghost'"
                class="shrink-0 rounded-xl px-3"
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
                variant="soft"
                icon="i-heroicons-folder-open"
                class="min-w-0 flex-1 justify-start rounded-xl px-3 lg:hidden"
                @click="
                  () => {
                    showContextModal = true
                  }
                "
              >
                <span class="truncate text-xs">{{ contextButtonLabel }}</span>
              </UButton>

              <UInput
                v-model="searchQuery"
                icon="i-heroicons-magnifying-glass"
                :placeholder="tl('plans_search')"
                class="min-w-0 flex-1 md:w-64 md:flex-none"
              />
            </div>
          </div>
        </div>

        <div class="grid gap-6 lg:grid-cols-[280px_minmax(0,1fr)]">
          <div class="hidden space-y-4 lg:block">
            <UCard :ui="{ body: 'p-4' }" class="sticky top-4 space-y-6 shadow-sm">
              <UButton
                color="neutral"
                variant="soft"
                icon="i-heroicons-folder-open"
                class="w-full justify-start rounded-xl px-3"
                @click="
                  () => {
                    showContextModal = true
                  }
                "
              >
                <span class="truncate">{{ selectedTabLabel }}</span>
              </UButton>

              <div v-if="selectedTab === 'my'" class="space-y-1 border-t border-default/60 pt-6">
                <TrainingPlanFolderSelector
                  :title="tl('plans_my_folders')"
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
                  @drop-plans="dropPlansToFolder"
                  @drag-start="draggedItem = $event"
                  @drag-end="draggedItem = null"
                />
              </div>
            </UCard>
          </div>

          <div class="space-y-4">
            <div
              v-if="selectedPlanIds.length"
              class="flex flex-wrap items-center justify-between gap-3 rounded-none border-y border-primary/20 bg-primary/5 px-4 py-4 sm:rounded-2xl sm:border sm:p-4"
            >
              <div class="text-sm font-medium text-highlighted">
                {{ tl('plans_selected', { count: selectedPlanIds.length }) }}
              </div>

              <div class="flex items-center gap-2">
                <UButton
                  v-if="selectedTab === 'my'"
                  size="sm"
                  color="primary"
                  variant="soft"
                  icon="i-heroicons-folder-open"
                  @click="
                    () => {
                      void openMovePlansModal(selectedPlanIds)
                    }
                  "
                >
                  {{ tl('plans_move_to_folder_button') }}
                </UButton>
                <UButton
                  size="sm"
                  color="neutral"
                  variant="ghost"
                  @click="
                    () => {
                      selectedPlanIds = []
                    }
                  "
                >
                  {{ tl('plans_clear') }}
                </UButton>
              </div>
            </div>

            <div
              v-if="loading && !planItems.length"
              class="grid grid-cols-1 gap-0 md:grid-cols-2 md:gap-4 xl:grid-cols-3"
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

            <div
              v-else-if="filteredPlans.length === 0"
              class="border-y border-dashed border-gray-200 bg-gray-50 px-4 py-20 text-center dark:border-gray-800 dark:bg-gray-900/50 sm:rounded-xl sm:border"
            >
              <UIcon name="i-heroicons-document-duplicate" class="mb-4 h-12 w-12 text-gray-300" />
              <h3 class="text-lg font-bold">{{ tl('plans_empty_title') }}</h3>
              <p class="mx-auto mb-6 max-w-xs text-sm text-muted">
                {{ searchQuery ? tl('plans_empty_search') : tl('plans_empty_new') }}
              </p>
              <UButton
                color="primary"
                @click="
                  () => {
                    void createNewPlanTemplate()
                  }
                "
                >{{ tl('plans_create_template') }}</UButton
              >
            </div>

            <div v-else class="grid grid-cols-1 gap-0 md:grid-cols-2 md:gap-4 xl:grid-cols-3">
              <UCard
                v-for="plan in filteredPlans"
                :key="plan.id"
                class="group relative flex cursor-pointer flex-col transition-all hover:border-primary/50"
                :ui="mobileListCardUi"
                :draggable="selectedTab === 'my'"
                @click="
                  () => {
                    void editPlan(plan)
                  }
                "
                @dragstart="onPlanDragStart(plan)"
                @dragend="draggedItem = null"
              >
                <template #header>
                  <div class="flex items-start justify-between gap-2">
                    <div class="min-w-0 flex-1">
                      <div class="flex items-center gap-2">
                        <div class="truncate font-bold text-highlighted group-hover:text-primary">
                          {{ plan.name || tl('plans_untitled') }}
                        </div>
                        <UButton
                          :aria-label="
                            plan.isFavorite
                              ? $t({ key: 'a11y_unfavorite', ns: 'common' })
                              : $t({ key: 'a11y_favorite', ns: 'common' })
                          "
                          :icon="plan.isFavorite ? 'i-heroicons-star-solid' : 'i-heroicons-star'"
                          :color="plan.isFavorite ? 'warning' : 'neutral'"
                          variant="ghost"
                          size="xs"
                          class="h-5 w-5 p-0"
                          @click.stop="toggleFavorite(plan)"
                        />
                      </div>

                      <div class="mt-1 flex items-center gap-2">
                        <div class="text-[10px] font-bold uppercase tracking-wider text-muted">
                          {{ plan.strategy }}
                        </div>
                        <UBadge
                          v-if="plan.ownerScope && librarySource === 'all'"
                          color="primary"
                          variant="outline"
                          size="xs"
                        >
                          {{
                            plan.ownerScope === 'coach'
                              ? tl('plans_owner_coach')
                              : tl('plans_owner_athlete')
                          }}
                        </UBadge>
                        <UBadge v-if="plan.folder?.name" color="neutral" variant="soft" size="xs">
                          {{ plan.folder.name }}
                        </UBadge>
                      </div>
                    </div>

                    <div class="flex items-center gap-1">
                      <UDropdownMenu :items="getPlanActions(plan)" :content="{ align: 'end' }">
                        <UButton
                          :aria-label="$t({ key: 'a11y_more', ns: 'common' })"
                          size="xs"
                          color="neutral"
                          variant="ghost"
                          icon="i-heroicons-ellipsis-horizontal"
                          class="opacity-0 transition-opacity group-hover:opacity-100"
                          @click.stop
                        />
                      </UDropdownMenu>

                      <UCheckbox
                        :aria-label="tl('plans_select')"
                        :model-value="selectedPlanIds.includes(plan.id)"
                        @click.stop
                        @update:model-value="togglePlanSelection(plan.id)"
                      />
                    </div>
                  </div>
                </template>

                <div class="flex-1 space-y-4">
                  <p class="min-h-[2.5rem] line-clamp-2 text-xs text-muted">
                    {{ plan.description || tl('plans_no_description') }}
                  </p>

                  <div
                    class="flex items-center justify-between border-t border-default/40 pt-3 text-[11px] font-bold uppercase tracking-tight text-muted"
                  >
                    <div class="flex items-center gap-1.5">
                      <UIcon name="i-heroicons-calendar-days" class="h-3.5 w-3.5 text-primary" />
                      {{ tl('plans_weeks', { count: getTotalWeeks(plan) }) }}
                    </div>
                    <div class="flex items-center gap-1.5">
                      <UIcon name="i-heroicons-bolt" class="h-3.5 w-3.5 text-amber-500" />
                      {{ plan.difficulty || 5 }}/10
                    </div>
                    <div v-if="plan.primarySport" class="flex items-center gap-1.5">
                      <UIcon name="i-heroicons-tag" class="h-3.5 w-3.5" />
                      {{ plan.primarySport }}
                    </div>
                  </div>
                </div>

                <template #footer>
                  <div class="flex w-full items-center justify-between">
                    <div class="flex items-center gap-2">
                      <UBadge
                        v-if="plan.visibility === 'PUBLIC'"
                        color="success"
                        variant="soft"
                        size="xs"
                      >
                        {{ tl('plans_public') }}
                      </UBadge>
                      <UBadge
                        v-else-if="plan.visibility === 'TEAM'"
                        color="info"
                        variant="soft"
                        size="xs"
                      >
                        {{ tl('plans_team') }}
                      </UBadge>
                    </div>

                    <UButton
                      size="xs"
                      color="primary"
                      variant="soft"
                      :label="
                        canEditPlan(plan) ? tl('plans_architect') : tl('plans_add_to_library')
                      "
                      icon="i-heroicons-pencil-square"
                      :loading="importingPlanIds.includes(plan.id)"
                      @click.stop="editStructure(plan)"
                    />
                  </div>
                </template>
              </UCard>
            </div>
          </div>
        </div>
      </div>
    </template>
  </UDashboardPanel>

  <UModal
    v-model:open="isFolderModalOpen"
    :title="folderModalMode === 'rename' ? tl('plans_rename_folder') : tl('plans_new_folder')"
  >
    <template #body>
      <div class="space-y-4 p-4">
        <UFormField :label="tl('plans_folder_name')">
          <UInput v-model="folderFormName" :placeholder="tl('plans_folder_placeholder')" />
        </UFormField>
      </div>
    </template>
    <template #footer>
      <div class="flex w-full justify-end gap-3">
        <UButton
          color="neutral"
          variant="ghost"
          @click="
            () => {
              isFolderModalOpen = false
            }
          "
          >{{ tl('plans_cancel') }}</UButton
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
          {{ folderModalMode === 'rename' ? tl('plans_save') : tl('plans_create_folder') }}
        </UButton>
      </div>
    </template>
  </UModal>

  <UModal
    v-model:open="isDeleteFolderModalOpen"
    :title="tl('plans_delete_folder')"
    :description="tl('plans_delete_folder_desc')"
  >
    <template #footer>
      <div class="flex w-full justify-end gap-3">
        <UButton
          color="neutral"
          variant="ghost"
          @click="
            () => {
              isDeleteFolderModalOpen = false
            }
          "
        >
          {{ tl('plans_cancel') }}
        </UButton>
        <UButton
          color="error"
          :loading="savingFolder"
          @click="
            () => {
              void deleteFolder()
            }
          "
          >{{ tl('plans_delete_folder') }}</UButton
        >
      </div>
    </template>
  </UModal>

  <UModal v-model:open="isMovePlansModalOpen" :title="tl('plans_move_to_folder_title')">
    <template #body>
      <div class="p-4">
        <TrainingPlanFolderSelector
          :title="tl('plans_choose_destination')"
          :tree="folderTree"
          :counts="folderCounts"
          :selected-scope="movePlansTargetScope"
          :expanded-set="expandedSet"
          @select-scope="movePlansTargetScope = $event"
          @toggle-folder="toggleExpanded"
        />
      </div>
    </template>
    <template #footer>
      <div class="flex w-full justify-end gap-3">
        <UButton
          color="neutral"
          variant="ghost"
          @click="
            () => {
              isMovePlansModalOpen = false
            }
          "
        >
          {{ tl('plans_cancel') }}
        </UButton>
        <UButton
          color="primary"
          :loading="movingPlans"
          @click="
            () => {
              void moveSelectedPlans()
            }
          "
          >{{ tl('plans_move') }}</UButton
        >
      </div>
    </template>
  </UModal>

  <UModal
    v-model:open="showContextModal"
    :title="tl('plans_context_title')"
    :description="tl('plans_context_desc')"
  >
    <template #body>
      <div class="space-y-6 p-4">
        <div class="space-y-1">
          <div class="mb-2 text-[10px] font-black uppercase tracking-[0.22em] text-muted">
            {{ tl('plans_view') }}
          </div>
          <UButton
            v-for="tab in planTabs"
            :key="tab.value"
            class="w-full justify-start gap-3 rounded-2xl border px-3 py-2 text-left"
            :color="selectedTab === tab.value ? 'primary' : 'neutral'"
            :variant="selectedTab === tab.value ? 'soft' : 'ghost'"
            :icon="tab.icon"
            @click="
              () => {
                void selectPlanTab(tab.value)
              }
            "
          >
            <span class="flex-1 text-sm font-medium">{{ tab.label }}</span>
          </UButton>
        </div>

        <div v-if="selectedTab === 'my'" class="space-y-4">
          <div v-if="isCoachingMode" class="space-y-2 border-t border-default/60 pt-4">
            <div class="text-[10px] font-black uppercase tracking-[0.22em] text-muted">
              {{ tl('plans_library_source') }}
            </div>
            <div class="flex flex-wrap gap-2">
              <UButton
                v-for="option in librarySourceOptions"
                :key="option.value"
                size="sm"
                :color="librarySource === option.value ? 'primary' : 'neutral'"
                :variant="librarySource === option.value ? 'soft' : 'ghost'"
                class="rounded-xl px-3"
                @click="
                  () => {
                    librarySource = option.value
                  }
                "
              >
                {{ option.label }}
              </UButton>
            </div>
          </div>

          <div class="space-y-2 border-t border-default/60 pt-4">
            <div class="text-[10px] font-black uppercase tracking-[0.22em] text-muted">
              {{ tl('plans_folders') }}
            </div>
            <TrainingPlanFolderSelector
              :title="tl('plans_my_folders')"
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
              @drop-plans="dropPlansToFolder"
              @drag-start="draggedItem = $event"
              @drag-end="draggedItem = null"
            />
          </div>
        </div>
      </div>
    </template>
    <template #footer>
      <div class="flex w-full justify-end">
        <UButton
          color="primary"
          variant="soft"
          @click="
            () => {
              showContextModal = false
            }
          "
          >{{ tl('plans_done') }}</UButton
        >
      </div>
    </template>
  </UModal>

  <PlanShareModal v-model:open="isShareModalOpen" :plan="activePlan" @updated="refresh" />

  <UModal
    v-model:open="isDeletePlanModalOpen"
    :title="t('library_plan_delete_title')"
    :description="deletePlanDescription"
  >
    <template #footer>
      <div class="flex w-full justify-end gap-3">
        <UButton
          color="neutral"
          variant="ghost"
          @click="
            () => {
              isDeletePlanModalOpen = false
            }
          "
          >{{ t('library_cancel') }}</UButton
        >
        <UButton
          color="error"
          :loading="deletingPlan"
          @click="
            () => {
              void deletePlan()
            }
          "
          >{{ t('library_plan_delete_title') }}</UButton
        >
      </div>
    </template>
  </UModal>
</template>

<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'
  import TrainingPlanFolderSelector from '~/components/plans/library/TrainingPlanFolderSelector.vue'
  import PlanShareModal from '~/components/plans/library/PlanShareModal.vue'
  import { mobileListCardUi } from '~/utils/mobile-surface-ui'

  const toast = useToast()
  const { t } = useTranslate('common')
  const { t: tl } = useTranslate('library')
  useHead(computed(() => ({ title: tl.value('plans_meta_title') })))
  const isCoachingMode = computed(() => useCoachingStore().isCoachingMode)
  const { source: librarySource, options: librarySourceOptions } = useLibrarySource(
    'plan-library',
    { itemLabel: 'plans' }
  )

  const selectedTab = ref<'my' | 'team' | 'public' | 'favorites'>('my')
  const searchQuery = ref('')
  const isCreating = ref(false)
  const selectedPlanIds = ref<string[]>([])
  const showContextModal = ref(false)
  const draggedItem = ref<{ type: 'folder' | 'plans'; ids: string[] } | null>(null)
  const importingPlanIds = ref<string[]>([])

  const {
    tree: folderTree,
    counts: folderCounts,
    selectedScope,
    selectedFolderLabel,
    expandedSet,
    scopedFolderIds,
    ensureFoldersLoaded,
    refreshFolders,
    setSelectedScope,
    toggleExpanded
  } = useTrainingPlanFolders('plan-library', {
    librarySource
  })

  const planTabs = computed(() => [
    { label: tl.value('plans_tab_my'), value: 'my' as const, icon: 'i-heroicons-document-text' },
    {
      label: tl.value('plans_tab_favorites'),
      value: 'favorites' as const,
      icon: 'i-heroicons-star'
    },
    { label: tl.value('plans_tab_team'), value: 'team' as const, icon: 'i-heroicons-users' },
    { label: tl.value('plans_tab_public'), value: 'public' as const, icon: 'i-heroicons-globe-alt' }
  ])

  const queryParams = computed(() => ({
    scope: librarySource.value,
    type: selectedTab.value,
    folderId:
      selectedTab.value === 'my' && selectedScope.value !== 'all'
        ? selectedScope.value === 'unfiled'
          ? null
          : selectedScope.value
        : undefined
  }))

  // Forwards the visitor's cookies during server rendering; plain $fetch does not (401 on reload).
  const requestFetch = useRequestFetch() as any
  const {
    data: plans,
    refresh,
    status
  } = (await useAsyncData<any>(
    'library-plans',
    () =>
      requestFetch('/api/library/plans', {
        query: {
          scope: librarySource.value,
          type: selectedTab.value,
          folderId:
            selectedTab.value === 'my' && selectedScope.value !== 'all'
              ? selectedScope.value === 'unfiled'
                ? null
                : selectedScope.value
              : undefined
        }
      }),
    {
      // A server-side $fetch carries no session or act-as cookie, and the server does not
      // know the stored source and folder.
      server: false,
      watch: [librarySource, selectedTab, selectedScope]
    }
  )) as any

  // `idle` until the browser starts the first request.
  const loading = computed(() => status.value === 'idle' || status.value === 'pending')

  const planItems = computed(() => {
    if (Array.isArray(plans.value)) return plans.value
    return [...(plans.value?.coach || []), ...(plans.value?.athlete || [])]
  })

  const filteredPlans = computed(() => {
    let result = planItems.value
    const query = searchQuery.value.trim().toLowerCase()
    if (query) {
      result = result.filter(
        (p: any) =>
          p.name?.toLowerCase().includes(query) ||
          p.description?.toLowerCase().includes(query) ||
          p.goal?.title?.toLowerCase().includes(query)
      )
    }
    return result
  })

  const selectedTabLabel = computed(
    () =>
      planTabs.value.find((tab) => tab.value === selectedTab.value)?.label ||
      tl.value('plans_title')
  )
  const selectedLibrarySourceLabel = computed(
    () =>
      librarySourceOptions.value.find((option) => option.value === librarySource.value)?.label ||
      tl.value('plans_owner_coach')
  )
  const selectedFolderContextLabel = computed(() => {
    if (librarySource.value === 'all')
      return tl.value('plans_context_source', { source: selectedLibrarySourceLabel.value })
    if (selectedScope.value === 'all')
      return tl.value('plans_context_all', { source: selectedLibrarySourceLabel.value })
    if (selectedScope.value === 'unfiled') {
      return tl.value('plans_context_unfiled', { source: selectedLibrarySourceLabel.value })
    }
    return `${selectedLibrarySourceLabel.value} • ${selectedFolderLabel.value}`
  })
  const contextButtonLabel = computed(() =>
    selectedTab.value === 'my'
      ? `${selectedTabLabel.value} • ${selectedFolderContextLabel.value}`
      : selectedTabLabel.value
  )

  const isFolderModalOpen = ref(false)
  const isDeleteFolderModalOpen = ref(false)
  const folderModalMode = ref<'create' | 'rename'>('create')
  const folderFormName = ref('')
  const folderParentId = ref<string | null>(null)
  const activeFolder = ref<any>(null)
  const savingFolder = ref(false)
  const isMovePlansModalOpen = ref(false)
  const movingPlans = ref(false)
  const movePlanIds = ref<string[]>([])
  const movePlansTargetScope = ref<string>('all')

  const isShareModalOpen = ref(false)
  const activePlan = ref<any>(null)

  const isDeletePlanModalOpen = ref(false)
  const planToDelete = ref<any>(null)
  const deletingPlan = ref(false)
  const deletePlanDescription = computed(() => {
    const plan = planToDelete.value
    const params = { name: plan?.name || tl.value('plans_untitled') }
    return plan?.visibility === 'PUBLIC' || plan?.visibility === 'TEAM'
      ? t.value('library_plan_delete_shared_description', params)
      : t.value('library_plan_delete_description', params)
  })

  async function createNewPlanTemplate() {
    isCreating.value = true
    try {
      const newPlan: any = await $fetch<any, string & {}>('/api/library/plans', {
        method: 'POST',
        body: {
          name: 'New Training Blueprint',
          description: 'A professional-grade training progression.',
          folderId:
            selectedTab.value === 'my' &&
            selectedScope.value !== 'all' &&
            selectedScope.value !== 'unfiled'
              ? selectedScope.value
              : null
        }
      })

      toast.add({ title: tl.value('plans_toast_created'), color: 'success' })
      navigateTo(`/library/plans/${newPlan.id}/architect`)
    } catch (error: any) {
      toast.add({ title: tl.value('plans_toast_create_failed'), color: 'error' })
    } finally {
      isCreating.value = false
    }
  }

  function canEditPlan(plan: any) {
    return !!plan?.isEditable
  }

  async function importPlanToLibrary(
    plan: any,
    destination: 'overview' | 'architect' = 'architect'
  ) {
    if (!plan?.id) return
    if (importingPlanIds.value.includes(plan.id)) return

    importingPlanIds.value = [...importingPlanIds.value, plan.id]
    try {
      const imported: any = await $fetch<any, string & {}>(`/api/library/plans/${plan.id}/import`, {
        method: 'POST',
        body: {
          folderId:
            selectedTab.value === 'my' &&
            selectedScope.value !== 'all' &&
            selectedScope.value !== 'unfiled'
              ? selectedScope.value
              : null
        }
      })

      if (imported.imported) {
        toast.add({ title: tl.value('plans_toast_added'), color: 'success' })
      }

      const targetPath =
        destination === 'overview'
          ? `/library/plans/${imported.planId}/overview`
          : `/library/plans/${imported.planId}/architect`

      await Promise.all([refresh(), refreshFolders()])
      navigateTo(targetPath)
    } catch (error: any) {
      toast.add({
        title: tl.value('plans_toast_add_failed'),
        description: error?.data?.message || tl.value('plans_try_again'),
        color: 'error'
      })
    } finally {
      importingPlanIds.value = importingPlanIds.value.filter((id) => id !== plan.id)
    }
  }

  function editPlan(plan: any) {
    if (canEditPlan(plan)) {
      navigateTo(`/library/plans/${plan.id}/overview`)
      return
    }
    void importPlanToLibrary(plan, 'overview')
  }

  function editStructure(plan: any) {
    if (canEditPlan(plan)) {
      navigateTo(`/library/plans/${plan.id}/architect`)
      return
    }
    void importPlanToLibrary(plan, 'architect')
  }

  function selectPlanTab(tab: typeof selectedTab.value) {
    selectedTab.value = tab
  }

  async function toggleFavorite(plan: any) {
    const next = !plan.isFavorite
    plan.isFavorite = next
    try {
      await $fetch<any, string & {}>('/api/library/plans/favorite', {
        method: 'POST',
        body: { planId: plan.id, isFavorite: next }
      })
    } catch (e) {
      plan.isFavorite = !next
      toast.add({ title: tl.value('plans_toast_update_failed'), color: 'error' })
    }
  }

  function togglePlanSelection(id: string) {
    selectedPlanIds.value = selectedPlanIds.value.includes(id)
      ? selectedPlanIds.value.filter((i) => i !== id)
      : [...selectedPlanIds.value, id]
  }

  function onPlanDragStart(plan: any) {
    if (selectedTab.value !== 'my') return
    const ids = selectedPlanIds.value.includes(plan.id) ? selectedPlanIds.value : [plan.id]
    draggedItem.value = { type: 'plans', ids }
  }

  function getPlanActions(plan: any): any {
    if (!canEditPlan(plan)) {
      return [
        [
          {
            label: tl.value('plans_menu_add'),
            icon: 'i-heroicons-plus',
            onSelect: () => importPlanToLibrary(plan, 'architect')
          }
        ]
      ]
    }

    return [
      [
        {
          label: tl.value('plans_menu_copy_link'),
          icon: 'i-heroicons-link',
          onSelect: () => sharePlan(plan)
        },
        {
          label: tl.value('plans_menu_share'),
          icon: 'i-heroicons-share',
          onSelect: () => {
            activePlan.value = plan
            isShareModalOpen.value = true
          }
        },
        {
          label: tl.value('plans_move_to_folder_button'),
          icon: 'i-heroicons-folder-open',
          onSelect: () => openMovePlansModal([plan.id]),
          disabled: selectedTab.value !== 'my'
        }
      ],
      [
        {
          label: t.value('library_plan_delete_title'),
          icon: 'i-heroicons-trash',
          color: 'error',
          onSelect: () => confirmDeletePlan(plan)
        }
      ]
    ]
  }

  function confirmDeletePlan(plan: any) {
    planToDelete.value = plan
    isDeletePlanModalOpen.value = true
  }

  async function deletePlan() {
    const id = planToDelete.value?.id
    if (!id || deletingPlan.value) return

    deletingPlan.value = true
    try {
      // Removes the template only: calendars and activated plans hold their own copies.
      await $fetch<any, string & {}>(`/api/plans/${id}`, { method: 'DELETE' })
      selectedPlanIds.value = selectedPlanIds.value.filter((selected) => selected !== id)
      isDeletePlanModalOpen.value = false
      toast.add({ title: t.value('library_plan_deleted'), color: 'success' })
      await Promise.all([refresh(), refreshFolders()])
    } catch (error: any) {
      toast.add({
        title: t.value('library_plan_delete_failed'),
        description: error?.data?.message,
        color: 'error'
      })
    } finally {
      deletingPlan.value = false
    }
  }

  async function sharePlan(plan: any) {
    try {
      const res = (await ($fetch as any)('/api/share/generate', {
        method: 'POST',
        body: { resourceType: 'TRAINING_PLAN', resourceId: plan.id }
      })) as { url: string }
      if (import.meta.client && navigator?.clipboard) {
        await navigator.clipboard.writeText(res.url)
      }
      toast.add({ title: tl.value('plans_toast_link_copied'), color: 'success' })
    } catch (error: any) {
      toast.add({ title: tl.value('plans_toast_share_failed'), color: 'error' })
    }
  }

  function getTotalWeeks(plan: any) {
    if (!plan.blocks) return 0
    return plan.blocks.reduce(
      (acc: number, b: any) => acc + (b._count?.weeks || b.durationWeeks || 0),
      0
    )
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

  async function submitFolderForm() {
    if (!folderFormName.value.trim()) return
    savingFolder.value = true
    try {
      if (folderModalMode.value === 'create') {
        await $fetch<any, string & {}>('/api/library/plan-folders', {
          method: 'POST',
          body: {
            name: folderFormName.value.trim(),
            parentId: folderParentId.value,
            ownerScope: librarySource.value
          }
        })
      } else {
        await $fetch<any, string & {}>(`/api/library/plan-folders/${activeFolder.value.id}`, {
          method: 'PATCH',
          body: { name: folderFormName.value.trim(), ownerScope: librarySource.value }
        })
      }
      await refreshFolders()
      isFolderModalOpen.value = false
    } catch (error) {
      console.error('Failed to save folder:', error)
      toast.add({ title: tl.value('plans_toast_folder_save_failed'), color: 'error' })
    } finally {
      savingFolder.value = false
    }
  }

  async function deleteFolder() {
    if (!activeFolder.value) return
    savingFolder.value = true
    try {
      await $fetch<any, string & {}>(`/api/library/plan-folders/${activeFolder.value.id}`, {
        method: 'DELETE',
        query: { scope: librarySource.value }
      })
      await Promise.all([refresh(), refreshFolders()])
      isDeleteFolderModalOpen.value = false
    } finally {
      savingFolder.value = false
    }
  }

  async function moveFolder(payload: any) {
    try {
      await $fetch<any, string & {}>(`/api/library/plan-folders/${payload.folderId}`, {
        method: 'PATCH',
        body: { ...payload, ownerScope: librarySource.value }
      })
      await refreshFolders()
    } catch (e) {
      toast.add({ title: tl.value('plans_toast_move_failed'), color: 'error' })
    }
  }

  function openMovePlansModal(ids: string[]) {
    movePlanIds.value = [...ids]
    movePlansTargetScope.value = 'all'
    isMovePlansModalOpen.value = true
  }

  async function moveSelectedPlans() {
    if (movePlansTargetScope.value === 'all') return
    movingPlans.value = true
    try {
      await $fetch<any, string & {}>('/api/library/plans/bulk-move', {
        method: 'POST',
        body: {
          planIds: movePlanIds.value,
          folderId: movePlansTargetScope.value === 'unfiled' ? null : movePlansTargetScope.value,
          ownerScope: librarySource.value
        }
      })
      selectedPlanIds.value = []
      isMovePlansModalOpen.value = false
      await Promise.all([refresh(), refreshFolders()])
    } finally {
      movingPlans.value = false
    }
  }

  async function dropPlansToFolder({ planIds, folderId }: any) {
    try {
      await $fetch<any, string & {}>('/api/library/plans/bulk-move', {
        method: 'POST',
        body: { planIds, folderId, ownerScope: librarySource.value }
      })
      await Promise.all([refresh(), refreshFolders()])
      toast.add({ title: tl.value('plans_toast_moved'), color: 'success' })
    } catch (e) {
      toast.add({ title: tl.value('plans_toast_move_failed'), color: 'error' })
    }
  }

  onMounted(() => {
    if (librarySource.value !== 'all') void ensureFoldersLoaded()
  })

  watch(librarySource, () => {
    selectedPlanIds.value = []
  })

  watch(selectedTab, () => {
    selectedPlanIds.value = []
  })
</script>
