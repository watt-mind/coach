<template>
  <UDashboardPanel id="plan-library">
    <template #header>
      <UDashboardNavbar :ui="{ title: 'hidden!' }" :title="tl('plans_title')">
        <template #leading><UDashboardSidebarCollapse /></template>
        <template #right>
          <UButton
            color="primary"
            icon="i-ph-plus-bold"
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
      <div class="space-y-4 sm:space-y-6">
        <h1 class="text-2xl font-semibold tracking-tight text-highlighted">
          {{ $t({ key: 'navigation_library_plans', ns: 'common' }) }}
        </h1>

        <div class="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          <div class="-mx-4 overflow-x-auto px-4 no-scrollbar sm:mx-0 sm:px-0">
            <UTabs
              v-model="selectedTab"
              :content="false"
              :items="planTabs"
              class="w-max"
              :ui="{ trigger: 'whitespace-nowrap' }"
            />
          </div>

          <div class="flex items-center gap-2">
            <USelect
              v-if="isCoachingMode && selectedTab === 'my'"
              v-model="librarySource"
              :items="librarySourceOptions"
              :aria-label="tl('plans_library_source')"
              class="min-w-0 flex-1 lg:w-44 lg:flex-none"
            />
            <UButton
              v-if="showFolders"
              color="neutral"
              variant="outline"
              icon="i-ph-folder-open-bold"
              class="min-w-0 max-w-1/2 lg:hidden"
              @click="
                () => {
                  showFolderModal = true
                }
              "
            >
              <span class="truncate">{{ folderButtonLabel }}</span>
            </UButton>
            <UButton
              v-else-if="canOrganize && planItems.length"
              color="neutral"
              variant="ghost"
              icon="i-ph-folder-plus-bold"
              class="shrink-0 whitespace-nowrap"
              :aria-label="tl('plans_new_folder')"
              @click="
                () => {
                  openCreateFolder(null)
                }
              "
            >
              <span class="hidden sm:inline">{{ tl('plans_new_folder') }}</span>
            </UButton>
            <UInput
              v-model="searchQuery"
              :aria-label="tl('plans_search')"
              icon="i-ph-magnifying-glass-bold"
              :placeholder="tl('plans_search')"
              class="min-w-0 flex-1 lg:w-56 lg:flex-none"
            />
          </div>
        </div>

        <UAlert
          v-if="folderError"
          color="error"
          variant="soft"
          icon="i-ph-warning-circle-bold"
          :title="folderError"
          :actions="[{ label: t('retry'), onClick: refreshFolders }]"
        />

        <PastPlans v-if="selectedTab === 'past'" :search="searchQuery" />

        <div v-else :class="showFolders && 'grid gap-6 lg:grid-cols-[240px_minmax(0,1fr)]'">
          <aside v-if="showFolders" class="hidden lg:block">
            <TrainingPlanFolderSelector
              :title="tl('plans_my_folders')"
              :tree="folderTree"
              :counts="folderCounts"
              :selected-scope="selectedScope"
              :expanded-set="expandedSet"
              :dragged-item="draggedItem"
              allow-manage
              class="sticky top-4"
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
          </aside>

          <div class="min-w-0 space-y-4">
            <div
              v-if="selectedPlanIds.length"
              class="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-muted px-4 py-3"
            >
              <div class="text-sm font-medium text-highlighted">
                {{ tl('plans_selected', { count: selectedPlanIds.length }) }}
              </div>

              <div class="flex items-center gap-2">
                <UButton
                  size="sm"
                  color="neutral"
                  variant="outline"
                  icon="i-ph-folder-open-bold"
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
              v-if="status === 'error'"
              class="rounded-xl border border-default bg-default p-6 text-sm text-muted"
            >
              <p role="alert">{{ tl('plans_load_failed') }}</p>
              <UButton
                color="neutral"
                variant="outline"
                class="mt-3"
                icon="i-ph-arrows-clockwise-bold"
                @click="
                  () => {
                    void refresh()
                  }
                "
              >
                {{ $t({ key: 'retry', ns: 'common' }) }}
              </UButton>
            </div>

            <div
              v-if="loading && !planItems.length"
              class="grid grid-cols-1 gap-3 md:grid-cols-2 md:gap-4 xl:grid-cols-3"
            >
              <UCard v-for="i in 3" :key="i">
                <USkeleton class="h-5 w-3/4" />
                <USkeleton class="mt-3 h-4 w-1/2" />
                <USkeleton class="mt-4 h-10 w-full" />
              </UCard>
            </div>

            <UiEmptyState
              v-else-if="status !== 'error' && filteredPlans.length === 0"
              icon="i-ph-scroll-bold"
              :title="tl('plans_empty_title')"
              :description="emptyText"
            >
              <UButton
                v-if="selectedTab === 'my' && !searchQuery"
                :loading="isCreating"
                @click="
                  () => {
                    void createNewPlanTemplate()
                  }
                "
                >{{ tl('plans_new') }}</UButton
              >
              <UButton
                v-else-if="selectedTab !== 'public' && !searchQuery"
                color="neutral"
                variant="outline"
                @click="
                  () => {
                    selectedTab = 'public'
                  }
                "
                >{{ tl('plans_browse_public') }}</UButton
              >
            </UiEmptyState>

            <div v-else class="grid grid-cols-1 gap-3 md:grid-cols-2 md:gap-4 xl:grid-cols-3">
              <article
                v-for="plan in filteredPlans"
                :key="plan.id"
                data-mouse-shortcut
                class="group flex cursor-pointer flex-col rounded-xl border border-default bg-default p-4 transition-colors hover:border-accented"
                :draggable="showFolders"
                @click="
                  () => {
                    void editPlan(plan)
                  }
                "
                @dragstart="onPlanDragStart(plan)"
                @dragend="draggedItem = null"
              >
                <div class="flex items-start gap-2">
                  <UCheckbox
                    v-if="showFolders"
                    class="mt-1"
                    :aria-label="`${tl('plans_select')}: ${plan.name || tl('plans_untitled')}`"
                    :model-value="selectedPlanIds.includes(plan.id)"
                    @click.stop
                    @update:model-value="togglePlanSelection(plan.id)"
                  />
                  <h2 class="min-w-0 flex-1">
                    <button
                      type="button"
                      class="line-clamp-2 text-left text-base font-semibold text-highlighted group-hover:text-primary"
                    >
                      {{ plan.name || tl('plans_untitled') }}
                    </button>
                  </h2>
                  <div class="-mr-1.5 -mt-1 flex shrink-0 items-center">
                    <UButton
                      :aria-label="
                        plan.isFavorite
                          ? $t({ key: 'a11y_unfavorite', ns: 'common' })
                          : $t({ key: 'a11y_favorite', ns: 'common' })
                      "
                      :icon="plan.isFavorite ? 'i-ph-star-fill' : 'i-ph-star-bold'"
                      :color="plan.isFavorite ? 'warning' : 'neutral'"
                      variant="ghost"
                      size="sm"
                      :disabled="savingFavoriteIds.includes(plan.id)"
                      @click.stop="toggleFavorite(plan)"
                    />
                    <UDropdownMenu
                      v-if="canEditPlan(plan)"
                      :items="getPlanActions(plan)"
                      :content="{ align: 'end' }"
                    >
                      <UButton
                        :aria-label="$t({ key: 'a11y_more', ns: 'common' })"
                        size="sm"
                        color="neutral"
                        variant="ghost"
                        icon="i-ph-dots-three-bold"
                        @click.stop
                      />
                    </UDropdownMenu>
                  </div>
                </div>

                <p class="mt-1 text-sm text-toned">{{ planFacts(plan) }}</p>
                <p v-if="plan.description" class="mt-2 line-clamp-2 text-sm text-muted">
                  {{ plan.description }}
                </p>

                <div class="mt-auto flex items-center justify-between gap-3 pt-4">
                  <div class="flex min-w-0 flex-wrap items-center gap-1.5">
                    <UBadge
                      v-if="plan.ownerScope && isCoachingMode && librarySource === 'all'"
                      color="neutral"
                      variant="soft"
                      size="sm"
                    >
                      {{
                        plan.ownerScope === 'coach'
                          ? tl('plans_owner_coach')
                          : tl('plans_owner_athlete')
                      }}
                    </UBadge>
                    <UBadge v-if="plan.folder?.name" color="neutral" variant="soft" size="sm">
                      <span class="truncate">{{ plan.folder.name }}</span>
                    </UBadge>
                    <UBadge
                      v-if="plan.visibility === 'PUBLIC' && selectedTab !== 'public'"
                      color="neutral"
                      variant="soft"
                      size="sm"
                      icon="i-ph-globe-bold"
                    >
                      {{ tl('plans_public') }}
                    </UBadge>
                    <UBadge
                      v-else-if="plan.visibility === 'TEAM' && selectedTab !== 'team'"
                      color="neutral"
                      variant="soft"
                      size="sm"
                      icon="i-ph-users-bold"
                    >
                      {{ tl('plans_team') }}
                    </UBadge>
                  </div>

                  <UButton
                    v-if="canEditPlan(plan)"
                    size="sm"
                    color="neutral"
                    variant="outline"
                    class="shrink-0"
                    @click.stop="usePlan(plan)"
                  >
                    {{ tl('overview_use_plan') }}
                  </UButton>
                  <UButton
                    v-else
                    size="sm"
                    color="neutral"
                    variant="outline"
                    class="shrink-0"
                    @click.stop="editPlan(plan)"
                  >
                    {{ tl('overview_title') }}
                  </UButton>
                </div>
              </article>
            </div>
          </div>
        </div>
      </div>
    </template>
  </UDashboardPanel>

  <PlanUseModal v-model:open="isUseModalOpen" :plan="planToUse" />

  <UModal v-model:open="showFolderModal" :title="tl('plans_folders')">
    <template #body>
      <TrainingPlanFolderSelector
        :title="tl('plans_my_folders')"
        :tree="folderTree"
        :counts="folderCounts"
        :selected-scope="selectedScope"
        :expanded-set="expandedSet"
        :dragged-item="draggedItem"
        allow-manage
        @select-scope="selectFolderInModal"
        @toggle-folder="toggleExpanded"
        @create-folder="openCreateFolder"
        @rename-folder="openRenameFolder"
        @delete-folder="openDeleteFolder"
        @move-folder="moveFolder"
        @drop-plans="dropPlansToFolder"
        @drag-start="draggedItem = $event"
        @drag-end="draggedItem = null"
      />
    </template>
  </UModal>

  <UiSaveModal
    v-model:open="isFolderModalOpen"
    :saving="savingFolder"
    :title="folderModalMode === 'rename' ? tl('plans_rename_folder') : tl('plans_new_folder')"
  >
    <template #body>
      <div class="space-y-4">
        <UFormField :label="tl('plans_folder_name')">
          <UInput v-model="folderFormName" :placeholder="tl('plans_folder_placeholder')" />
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
  </UiSaveModal>

  <UiSaveModal
    v-model:open="isDeleteFolderModalOpen"
    :saving="savingFolder"
    :title="tl('plans_delete_folder')"
    :description="tl('plans_delete_folder_desc')"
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
  </UiSaveModal>

  <UiSaveModal
    v-model:open="isMovePlansModalOpen"
    :saving="movingPlans"
    :title="tl('plans_move_to_folder_title')"
  >
    <template #body>
      <div>
        <TrainingPlanFolderSelector
          :title="tl('plans_choose_destination')"
          :tree="moveFolders?.tree ?? folderTree"
          :counts="moveFolders?.counts ?? folderCounts"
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
          variant="outline"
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
  </UiSaveModal>

  <PlanShareModal v-model:open="isShareModalOpen" :plan="activePlan" @updated="refresh" />

  <UiSaveModal
    v-model:open="isDeletePlanModalOpen"
    :saving="deletingPlan"
    :title="t('library_plan_delete_title')"
    :description="deletePlanDescription"
  >
    <template #footer>
      <div class="flex w-full justify-end gap-3">
        <UButton
          color="neutral"
          variant="outline"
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
  </UiSaveModal>
</template>

<script setup lang="ts">
  import { useEnumLabel } from '~/composables/useEnumLabel'
  import { useTranslate } from '@tolgee/vue'
  import { searchKey } from '~/utils/search-key'
  import TrainingPlanFolderSelector from '~/components/plans/library/TrainingPlanFolderSelector.vue'
  import PastPlans from '~/components/plans/library/PastPlans.vue'
  import PlanUseModal from '~/components/plans/library/PlanUseModal.vue'
  import PlanShareModal from '~/components/plans/library/PlanShareModal.vue'

  definePageMeta({ middleware: 'auth' })

  const { enumLabel, activityTypeLabel } = useEnumLabel()
  const { serverError } = useServerMessage()

  const toast = useToast()
  const { t } = useTranslate('common')
  const { t: tl } = useTranslate('library')
  useHead(computed(() => ({ title: tl.value('plans_meta_title') })))
  const isCoachingMode = computed(() => useCoachingStore().isCoachingMode)
  const { source: librarySource, options: librarySourceOptions } = useLibrarySource(
    'plan-library',
    { itemLabel: 'plans' }
  )

  const TABS = ['my', 'favorites', 'team', 'public', 'past'] as const
  type PlanTab = (typeof TABS)[number]

  const route = useRoute()
  const router = useRouter()
  /** Part of the address, so that a link or the way back opens the same list. */
  const selectedTab = computed<PlanTab>({
    get: () => TABS.find((tab) => tab === route.query.view) || 'my',
    set: (tab) => {
      void router.replace({
        query: { ...route.query, view: tab === 'my' ? undefined : tab }
      })
    }
  })
  const searchQuery = ref('')
  const isCreating = ref(false)
  const selectedPlanIds = ref<string[]>([])
  const showFolderModal = ref(false)
  const isUseModalOpen = ref(false)
  const planToUse = ref<any>(null)
  const draggedItem = ref<{ type: 'folder' | 'plans'; ids: string[] } | null>(null)

  const {
    tree: folderTree,
    flat: loadedFolders,
    error: folderError,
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

  const planTabs = computed(() =>
    TABS.map((value) => ({ label: tl.value(`plans_tab_${value}`), value }))
  )

  // Folders sort the plans of one library, so they need one and only one.
  const canOrganize = computed(() => selectedTab.value === 'my' && librarySource.value !== 'all')
  const showFolders = computed(() => canOrganize.value && folderTree.value.length > 0)

  // Forwards the visitor's cookies during server rendering; plain $fetch does not (401 on reload).
  const requestFetch = useRequestFetch() as any
  const {
    data: plans,
    refresh,
    status
  } = (await useAsyncData<any>(
    'library-plans',
    async () => {
      if (selectedTab.value === 'past') return []
      return requestFetch('/api/library/plans', {
        query: {
          scope: librarySource.value,
          type: selectedTab.value,
          folderId:
            canOrganize.value && selectedScope.value !== 'all' ? selectedScope.value : undefined
        }
      })
    },
    {
      // A server-side $fetch carries no session or act-as cookie, and the server does not
      // know the stored source and folder.
      server: false,
      watch: [librarySource, selectedTab, selectedScope]
    }
  )) as any

  // `idle` until the browser starts the first request.
  const loading = computed(() => status.value === 'idle' || status.value === 'pending')

  // A failed reload empties `plans`; the same list as loaded before stays on screen.
  const listKey = computed(() =>
    [librarySource.value, selectedTab.value, selectedScope.value].join()
  )
  const lastLoaded = ref<{ key: string; plans: any } | null>(null)
  watch(
    plans,
    (value) => {
      if (value) lastLoaded.value = { key: listKey.value, plans: value }
    },
    { immediate: true, flush: 'sync' }
  )

  const planItems = computed(() => {
    const list =
      lastLoaded.value?.key === listKey.value ? lastLoaded.value.plans : (plans.value ?? [])
    if (Array.isArray(list)) return list
    return [...(list.coach || []), ...(list.athlete || [])]
  })

  const filteredPlans = computed(() => {
    let result = planItems.value
    const query = searchKey(searchQuery.value.trim())
    if (query) {
      result = result.filter(
        (p: any) =>
          searchKey(p.name).includes(query) ||
          searchKey(p.description).includes(query) ||
          searchKey(p.goal?.title).includes(query)
      )
    }
    return result
  })

  const emptyText = computed(() => {
    if (searchQuery.value) return tl.value('plans_empty_search')
    if (selectedTab.value === 'my') return tl.value('plans_empty_new')
    return tl.value(`plans_empty_${selectedTab.value}`)
  })

  const folderButtonLabel = computed(() => {
    if (selectedScope.value === 'all') return tl.value('plans_folders')
    return selectedFolderLabel.value
  })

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

  const createPlanOnce = createRepeatable()
  watch(plans, (loaded) => createPlanOnce.forgetShown(loaded))

  async function createNewPlanTemplate() {
    if (isCreating.value) return
    isCreating.value = true
    try {
      const body = {
        name: tl.value('plans_default_blueprint_name'),
        description: tl.value('plans_default_blueprint_description'),
        ownerScope: librarySource.value === 'all' ? undefined : librarySource.value,
        folderId:
          canOrganize.value && selectedScope.value !== 'all' && selectedScope.value !== 'unfiled'
            ? selectedScope.value
            : null
      }
      const newPlan: any = await createPlanOnce(`plan:${JSON.stringify(body)}`, (creationId) =>
        $fetch<any, string & {}>('/api/library/plans', {
          method: 'POST',
          body: { ...body, creationId }
        })
      )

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

  function editPlan(plan: any) {
    navigateTo(`/library/plans/${plan.id}/overview`)
  }

  function usePlan(plan: any) {
    planToUse.value = plan
    isUseModalOpen.value = true
  }

  function selectFolderInModal(scope: string) {
    setSelectedScope(scope)
    showFolderModal.value = false
  }

  /** Length, sport and method in one line: "12 weeks · Cycling · Linear". */
  function planFacts(plan: any) {
    const weeks = getTotalWeeks(plan)
    return [
      weeks ? tl.value('plans_weeks', { count: weeks }) : '',
      plan.primarySport ? activityTypeLabel(plan.primarySport) : '',
      plan.strategy ? enumLabel(plan.strategy) : ''
    ]
      .filter(Boolean)
      .join(' · ')
  }

  const savingFavoriteIds = ref<string[]>([])

  async function toggleFavorite(plan: any) {
    // One change at a time, so that the answers cannot overtake each other
    if (savingFavoriteIds.value.includes(plan.id)) return
    savingFavoriteIds.value = [...savingFavoriteIds.value, plan.id]
    const next = !plan.isFavorite
    plan.isFavorite = next
    try {
      await $fetch<any, string & {}>('/api/library/plans/favorite', {
        method: 'POST',
        body: { planId: plan.id, isFavorite: next }
      })
      if (!next && selectedTab.value === 'favorites' && Array.isArray(plans.value)) {
        plans.value = plans.value.filter((entry: any) => entry.id !== plan.id)
      }
    } catch (e) {
      plan.isFavorite = !next
      toast.add({ title: tl.value('plans_toast_update_failed'), color: 'error' })
    } finally {
      savingFavoriteIds.value = savingFavoriteIds.value.filter((id) => id !== plan.id)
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
    if (!canEditPlan(plan)) return []

    return [
      [
        {
          label: tl.value('overview_edit_structure'),
          icon: 'i-ph-note-pencil-bold',
          onSelect: () => void navigateTo(`/library/plans/${plan.id}/architect`)
        },
        {
          label: tl.value('plans_menu_copy_link'),
          icon: 'i-ph-link-bold',
          onSelect: () => sharePlan(plan)
        },
        {
          label: tl.value('plans_menu_share'),
          icon: 'i-ph-share-network-bold',
          onSelect: () => {
            activePlan.value = plan
            isShareModalOpen.value = true
          }
        },
        {
          label: tl.value('plans_move_to_folder_button'),
          icon: 'i-ph-folder-open-bold',
          onSelect: () => openMovePlansModal([plan.id]),
          disabled: selectedTab.value !== 'my'
        }
      ],
      [
        {
          label: t.value('library_plan_delete_title'),
          icon: 'i-ph-trash-bold',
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
      await $fetch<any, string & {}>(`/api/plans/${id}`, { timeout: 60_000, method: 'DELETE' })
      selectedPlanIds.value = selectedPlanIds.value.filter((selected) => selected !== id)
      isDeletePlanModalOpen.value = false
      toast.add({ title: t.value('library_plan_deleted'), color: 'success' })
      void refresh()
      void refreshFolders()
    } catch (error: any) {
      toast.add({
        title: t.value('library_plan_delete_failed'),
        description: serverError(error),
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
    showFolderModal.value = false
    folderModalMode.value = 'create'
    folderParentId.value = parentId
    folderFormName.value = ''
    isFolderModalOpen.value = true
  }

  function openRenameFolder(folder: any) {
    showFolderModal.value = false
    folderModalMode.value = 'rename'
    activeFolder.value = folder
    folderFormName.value = folder.name
    isFolderModalOpen.value = true
  }

  function openDeleteFolder(folder: any) {
    showFolderModal.value = false
    activeFolder.value = folder
    isDeleteFolderModalOpen.value = true
  }

  const createFolderOnce = createRepeatable()
  watch(loadedFolders, (loaded) => createFolderOnce.forgetShown(loaded))

  async function submitFolderForm() {
    if (savingFolder.value || !folderFormName.value.trim()) return
    savingFolder.value = true
    try {
      if (folderModalMode.value === 'create') {
        const body = {
          name: folderFormName.value.trim(),
          parentId: folderParentId.value,
          ownerScope: librarySource.value
        }
        await createFolderOnce(`folder:${JSON.stringify(body)}`, (creationId) =>
          $fetch<any, string & {}>('/api/library/plan-folders', {
            method: 'POST',
            timeout: 60_000,
            body: { ...body, creationId }
          })
        )
      } else {
        await $fetch<any, string & {}>(`/api/library/plan-folders/${activeFolder.value.id}`, {
          method: 'PATCH',
          timeout: 60_000,
          body: { name: folderFormName.value.trim(), ownerScope: librarySource.value }
        })
      }
      // The plan cards name their folder.
      void refresh()
      void refreshFolders()
      isFolderModalOpen.value = false
    } catch (error) {
      console.error('Failed to save folder:', error)
      toast.add({ title: tl.value('plans_toast_folder_save_failed'), color: 'error' })
    } finally {
      savingFolder.value = false
    }
  }

  async function deleteFolder() {
    if (savingFolder.value) return
    if (!activeFolder.value) return
    savingFolder.value = true
    try {
      await $fetch<any, string & {}>(`/api/library/plan-folders/${activeFolder.value.id}`, {
        timeout: 60_000,
        method: 'DELETE',
        query: { scope: librarySource.value }
      })
      void refresh()
      void refreshFolders()
      isDeleteFolderModalOpen.value = false
    } catch (error) {
      console.error('Failed to delete folder:', error)
      toast.add({ title: tl.value('plans_toast_folder_save_failed'), color: 'error' })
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
      await Promise.all([refresh(), refreshFolders()])
    } catch (e) {
      toast.add({ title: tl.value('plans_toast_move_failed'), color: 'error' })
    }
  }

  const moveOwner = ref<'coach' | 'athlete'>('athlete')
  const moveFolders = ref<any>(null)
  function planOwner(ids: string[]) {
    if (librarySource.value !== 'all') return librarySource.value
    const owners = new Set(
      ids.map((id) => planItems.value.find((plan: any) => plan.id === id)?.ownerScope)
    )
    const [owner] = owners
    if (owners.size !== 1 || (owner !== 'coach' && owner !== 'athlete'))
      throw new Error('Invalid plan selection')
    return owner
  }

  async function openMovePlansModal(ids: string[]) {
    try {
      moveOwner.value = planOwner(ids)
      moveFolders.value =
        librarySource.value === 'all'
          ? await $fetch<any, string & {}>('/api/library/plan-folders', {
              query: { scope: moveOwner.value }
            })
          : null
    } catch {
      toast.add({ title: tl.value('plans_toast_move_failed'), color: 'error' })
      return
    }
    movePlanIds.value = [...ids]
    movePlansTargetScope.value = 'all'
    isMovePlansModalOpen.value = true
  }

  async function moveSelectedPlans() {
    if (movingPlans.value) return
    if (movePlansTargetScope.value === 'all') return
    movingPlans.value = true
    try {
      await $fetch<any, string & {}>('/api/library/plans/bulk-move', {
        timeout: 60_000,
        method: 'POST',
        body: {
          planIds: movePlanIds.value,
          folderId: movePlansTargetScope.value === 'unfiled' ? null : movePlansTargetScope.value,
          ownerScope: moveOwner.value
        }
      })
      selectedPlanIds.value = []
      isMovePlansModalOpen.value = false
      void refresh()
      void refreshFolders()
    } catch (error) {
      console.error('Failed to move plans:', error)
      toast.add({ title: tl.value('plans_toast_move_failed'), color: 'error' })
    } finally {
      movingPlans.value = false
    }
  }

  async function dropPlansToFolder({ planIds, folderId }: any) {
    try {
      await $fetch<any, string & {}>('/api/library/plans/bulk-move', {
        method: 'POST',
        body: { planIds, folderId, ownerScope: planOwner(planIds) }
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
