<template>
  <UDashboardPanel id="coaching-calendar" :ui="{ body: 'p-0 sm:p-0 lg:p-0' }">
    <template #header>
      <UDashboardNavbar>
        <template #leading>
          <UDashboardSidebarCollapse />
        </template>
        <template #title>{{ $t({ key: 'navigation_coaching_calendar', ns: 'common' }) }}</template>
        <template #right>
          <LayoutPageNavbarActions :overflow-items="calendarOverflowItems">
            <UButton
              icon="i-ph-squares-four-bold"
              color="neutral"
              variant="outline"
              size="sm"
              class="hidden lg:inline-flex"
              @click="
                () => {
                  railCollapsed = !railCollapsed
                }
              "
            >
              {{
                railCollapsed
                  ? tr('calendar_show_roster', 'Show roster')
                  : tr('calendar_hide_roster', 'Hide roster')
              }}
            </UButton>
            <UButton
              icon="i-ph-squares-four-bold"
              color="neutral"
              variant="outline"
              size="sm"
              class="hidden lg:inline-flex"
              @click="
                () => {
                  void toggleLibraryPanel()
                }
              "
            >
              {{
                isLibraryPanelVisible
                  ? tr('calendar_hide_workouts', 'Hide workouts')
                  : tr('calendar_show_workouts', 'Show workouts')
              }}
            </UButton>
            <UButton
              icon="i-ph-stack-bold"
              color="neutral"
              variant="outline"
              size="sm"
              class="hidden lg:inline-flex"
              @click="
                () => {
                  void toggleDrawer()
                }
              "
            >
              {{
                isWorkoutDrawerVisible
                  ? tr('calendar_hide_drawer', 'Hide drawer')
                  : tr('calendar_show_drawer', 'Show drawer')
              }}
            </UButton>

            <template #mobile>
              <LayoutNavbarIconButton
                icon="i-ph-users-bold"
                :label="tr('calendar_roster', 'Roster')"
                @click="
                  () => {
                    openMobilePanel('roster')
                  }
                "
              />
            </template>
          </LayoutPageNavbarActions>
        </template>
      </UDashboardNavbar>
    </template>

    <template #body>
      <div class="flex h-full min-h-0">
        <aside
          class="hidden overflow-hidden border-r border-default bg-default transition-all duration-200 lg:block"
          :class="railCollapsed ? 'w-0 border-r-0 opacity-0' : 'w-80 opacity-100'"
        >
          <div class="p-3 space-y-3 h-full flex flex-col overflow-hidden">
            <div
              v-if="isLibraryDockedLeft"
              class="inline-flex w-full items-center rounded-xl border border-default bg-muted p-1 shrink-0"
            >
              <UButton
                size="sm"
                :color="leftRailTab === 'roster' ? 'primary' : 'neutral'"
                :variant="leftRailTab === 'roster' ? 'soft' : 'ghost'"
                :aria-pressed="leftRailTab === 'roster'"
                class="flex-1"
                @click="
                  () => {
                    leftRailTab = 'roster'
                  }
                "
              >
                {{ tr('calendar_roster', 'Roster') }}
              </UButton>
              <UButton
                size="sm"
                :color="leftRailTab === 'library' ? 'primary' : 'neutral'"
                :variant="leftRailTab === 'library' ? 'soft' : 'ghost'"
                :aria-pressed="leftRailTab === 'library'"
                class="flex-1"
                @click="
                  () => {
                    leftRailTab = 'library'
                  }
                "
              >
                {{ tr('calendar_workouts', 'Workouts') }}
              </UButton>
              <UButton
                size="sm"
                :color="leftRailTab === 'plans' ? 'primary' : 'neutral'"
                :variant="leftRailTab === 'plans' ? 'soft' : 'ghost'"
                :aria-pressed="leftRailTab === 'plans'"
                class="flex-1"
                @click="
                  () => {
                    leftRailTab = 'plans'
                  }
                "
              >
                {{ tr('calendar_plans', 'Plans') }}
              </UButton>
            </div>

            <div v-if="leftRailTab === 'roster'" class="space-y-1 shrink-0">
              <div class="text-xs font-medium text-muted">
                {{ t('calendar_athlete_roster') }}
              </div>
              <UInput
                v-model="athleteSearch"
                icon="i-ph-magnifying-glass-bold"
                :placeholder="t('calendar_search_athletes')"
                :aria-label="t('calendar_search_athletes')"
                size="sm"
              />
            </div>

            <div
              v-if="leftRailTab === 'roster'"
              class="space-y-2 overflow-y-auto flex-1 pr-1 no-scrollbar"
            >
              <div
                v-for="rel in filteredAthletes"
                :key="rel.athleteId"
                class="w-full rounded-lg cursor-pointer p-3 text-left transition-colors"
                data-mouse-shortcut
                :class="
                  (primaryAthleteId && primaryAthleteId === rel.athleteId) ||
                  isCompared(rel.athleteId)
                    ? 'bg-primary/10'
                    : 'hover:bg-muted'
                "
                @click="
                  () => {
                    void setPrimaryAthlete(rel.athleteId)
                  }
                "
              >
                <div class="flex items-center gap-3">
                  <UAvatar :src="rel.athlete.image" :alt="rel.athlete.name" size="md" />
                  <div class="min-w-0 flex-1">
                    <div class="truncate font-semibold text-highlighted">
                      {{ rel.athlete.name }}
                    </div>
                    <div class="text-xs text-muted">{{ rel.athlete.email }}</div>
                  </div>
                </div>

                <div class="mt-3 flex items-center gap-2">
                  <UButton
                    size="xs"
                    :color="primaryAthleteId === rel.athleteId ? 'primary' : 'neutral'"
                    :variant="primaryAthleteId === rel.athleteId ? 'solid' : 'soft'"
                    :aria-pressed="primaryAthleteId === rel.athleteId"
                    @click.stop="setPrimaryAthlete(rel.athleteId)"
                  >
                    {{ t('calendar_primary') }}
                  </UButton>
                  <UButton
                    size="xs"
                    :color="isCompared(rel.athleteId) ? 'primary' : 'neutral'"
                    :variant="isCompared(rel.athleteId) ? 'solid' : 'soft'"
                    :aria-pressed="isCompared(rel.athleteId)"
                    :disabled="primaryAthleteId === rel.athleteId"
                    @click.stop="toggleCompare(rel.athleteId)"
                  >
                    {{ t('calendar_compare') }}
                  </UButton>
                </div>
              </div>
            </div>

            <div v-else-if="leftRailTab === 'library'" class="flex-1 overflow-hidden">
              <PlanArchitectWorkoutDrawer
                surface="rail"
                :open="true"
                :templates="workoutTemplates || []"
                :loading="workoutTemplateStatus === 'pending'"
                :error="workoutTemplateStatus === 'error'"
                :library-source="workoutLibraryScope"
                :is-coaching-mode="true"
                allow-calendar-target
                :schedule-targets="workoutDrawerScheduleTargets"
                @created="refreshWorkoutTemplates"
                @update:library-source="workoutLibraryScope = $event"
                @open-calendar-picker="openTemplateCalendarPicker"
                @schedule-template="onQuickScheduleTemplate"
              />
            </div>

            <div v-else-if="leftRailTab === 'plans'" class="flex-1 overflow-hidden">
              <CoachingPlanSidebar
                v-model:tab="planTab"
                :templates="planTemplates || []"
                :loading="planTemplateStatus === 'pending'"
                :library-scope="planLibraryScope"
                :schedule-targets="workoutDrawerScheduleTargets"
                @schedule-template="onQuickScheduleTemplate"
                @update:library-scope="planLibraryScope = $event"
                @refresh="refreshPlanTemplates"
              />
            </div>
          </div>
        </aside>

        <div class="flex min-h-0 flex-1 flex-col">
          <div class="border-b border-default px-3 py-3 sm:px-4">
            <div class="flex flex-wrap items-center justify-between gap-2 sm:gap-3">
              <div class="flex w-full min-w-0 items-center gap-1 sm:w-auto sm:flex-1 sm:gap-2">
                <UButton
                  icon="i-ph-caret-left-bold"
                  color="neutral"
                  variant="outline"
                  size="sm"
                  class="shrink-0"
                  :aria-label="tr('calendar_previous', 'Previous')"
                  @click="
                    () => {
                      void movePanel('primary', -1)
                    }
                  "
                />
                <UButton
                  icon="i-ph-caret-right-bold"
                  color="neutral"
                  variant="outline"
                  size="sm"
                  class="shrink-0"
                  :aria-label="tr('calendar_next', 'Next')"
                  @click="
                    () => {
                      void movePanel('primary', 1)
                    }
                  "
                />
                <UButton
                  color="neutral"
                  variant="ghost"
                  size="sm"
                  class="shrink-0"
                  @click="
                    () => {
                      void goToToday()
                    }
                  "
                  >{{ t('calendar_today') }}</UButton
                >
                <span class="truncate text-sm font-semibold text-highlighted">{{
                  toolbarLabel
                }}</span>
              </div>

              <div class="flex shrink-0 items-center gap-2">
                <USelect
                  v-model="viewMode"
                  :aria-label="$t({ key: 'calendar_view', ns: 'a11y' })"
                  :items="calendarViewOptions"
                  size="sm"
                  class="w-36 lg:hidden"
                  color="neutral"
                  variant="outline"
                />

                <div
                  class="hidden items-center rounded-xl border border-default bg-muted p-1 lg:inline-flex"
                >
                  <UButton
                    size="sm"
                    :color="viewMode === 'week-board' ? 'primary' : 'neutral'"
                    :variant="viewMode === 'week-board' ? 'soft' : 'ghost'"
                    :aria-pressed="viewMode === 'week-board'"
                    icon="i-ph-calendar-dots-bold"
                    @click="
                      () => {
                        viewMode = 'week-board'
                      }
                    "
                  >
                    {{ t('calendar_view_week') }}
                  </UButton>
                  <UButton
                    size="sm"
                    :color="viewMode === 'month-grid' ? 'primary' : 'neutral'"
                    :variant="viewMode === 'month-grid' ? 'soft' : 'ghost'"
                    :aria-pressed="viewMode === 'month-grid'"
                    icon="i-ph-squares-four-bold"
                    @click="
                      () => {
                        viewMode = 'month-grid'
                      }
                    "
                  >
                    {{ t('calendar_view_month') }}
                  </UButton>
                </div>

                <UButton
                  :icon="isSplitView ? 'i-ph-squares-four-bold' : 'i-ph-stack-bold'"
                  color="neutral"
                  variant="outline"
                  size="sm"
                  class="hidden lg:inline-flex"
                  @click="
                    () => {
                      void toggleSplitView()
                    }
                  "
                >
                  {{ isSplitView ? t('calendar_split_on') : t('calendar_split_off') }}
                </UButton>

                <UButton
                  v-if="isSplitView"
                  :icon="isNavigationSynced ? 'i-ph-link-bold' : 'i-ph-link-break-bold'"
                  color="neutral"
                  variant="outline"
                  size="sm"
                  class="hidden lg:inline-flex"
                  @click="
                    () => {
                      isNavigationSynced = !isNavigationSynced
                    }
                  "
                >
                  {{ isNavigationSynced ? t('calendar_synced') : t('calendar_unlocked') }}
                </UButton>

                <UButton
                  v-if="isSplitView"
                  icon="i-ph-arrows-left-right-bold"
                  color="neutral"
                  variant="ghost"
                  size="sm"
                  class="hidden lg:inline-flex"
                  @click="
                    () => {
                      void swapAthletes()
                    }
                  "
                >
                  {{ t('calendar_swap') }}
                </UButton>
              </div>
            </div>
          </div>

          <div
            class="min-h-0 flex-1 p-4"
            :class="[calendarViewportClass, bottomLibrarySpacerClass]"
          >
            <div class="grid min-h-0 gap-4" :class="calendarGridClass">
              <CoachCalendarPanel
                :athlete="primaryAthlete"
                :athlete-options="athletePickerOptions"
                :selected-athlete-id="primaryAthleteId"
                :placeholder="t('calendar_choose_athlete')"
                :view-mode="viewMode"
                :current-date="panelDates.primary"
                :data="panelState.primary.data"
                :loading="panelState.primary.pending || loadingAthletes"
                :error="panelState.primary.error"
                @select-athlete="setPrimaryAthlete"
                @schedule-template="onScheduleTemplate"
                @move-planned-workout="onMovePlannedWorkout"
                @duplicate-planned-workout="onDuplicatePlannedWorkout"
                @activity-click="onActivityClick"
                @compare-activity="addWorkoutToComparison"
              />

              <CoachCalendarPanel
                v-if="isSplitView && isDesktopCalendar"
                :athlete="secondaryAthlete"
                :athlete-options="comparisonAthletePickerOptions"
                :copy-options="athletePickerOptions"
                :selected-athlete-id="secondaryAthleteId"
                :placeholder="t('calendar_choose_compare_athlete')"
                :show-date-label="!isNavigationSynced"
                :view-mode="viewMode"
                :current-date="panelDates.secondary"
                :data="panelState.secondary.data"
                :loading="panelState.secondary.pending || loadingAthletes"
                :error="panelState.secondary.error"
                @select-athlete="setSecondaryAthlete"
                @schedule-template="onScheduleTemplate"
                @move-planned-workout="onMovePlannedWorkout"
                @duplicate-planned-workout="onDuplicatePlannedWorkout"
                @activity-click="onActivityClick"
                @compare-activity="addWorkoutToComparison"
              />
            </div>

            <div v-if="showAddLaneButton" class="mt-6 flex justify-center">
              <UButton
                icon="i-ph-plus-bold"
                color="neutral"
                variant="outline"
                size="sm"
                @click="
                  () => {
                    void enableCompareLane()
                  }
                "
              >
                {{ t('calendar_add_lane') }}
              </UButton>
            </div>
          </div>
        </div>
      </div>

      <ClientOnly>
        <PlanArchitectWorkoutDrawer
          v-if="isWorkoutDrawerVisible"
          :open="isWorkoutDrawerOpen"
          :templates="workoutTemplates || []"
          :loading="workoutTemplateStatus === 'pending'"
          :error="workoutTemplateStatus === 'error'"
          :library-source="workoutLibraryScope"
          :is-coaching-mode="true"
          allow-calendar-target
          :schedule-targets="workoutDrawerScheduleTargets"
          class="z-[70]"
          @toggle="isWorkoutDrawerOpen = !isWorkoutDrawerOpen"
          @created="refreshWorkoutTemplates"
          @update:library-source="workoutLibraryScope = $event"
          @open-calendar-picker="openTemplateCalendarPicker"
          @schedule-template="onQuickScheduleTemplate"
        />
      </ClientOnly>

      <UModal
        v-model:open="showTemplateCalendarPicker"
        :title="t('calendar_schedule_title')"
        :description="t('calendar_schedule_desc')"
      >
        <template #body>
          <div class="space-y-4">
            <USelectMenu
              v-model="calendarPickerAthleteId"
              value-key="value"
              :items="athletePickerOptions"
              :placeholder="t('calendar_choose_athlete')"
              :aria-label="t('calendar_choose_athlete')"
            />
            <div class="flex justify-center">
              <UCalendar v-model="calendarPickerDate" />
            </div>
          </div>
        </template>
        <template #footer>
          <div class="flex w-full justify-end gap-2">
            <UButton
              color="neutral"
              variant="outline"
              @click="
                () => {
                  showTemplateCalendarPicker = false
                }
              "
            >
              {{ t('team_action_cancel') }}
            </UButton>
            <UButton
              color="primary"
              :loading="scheduling"
              :disabled="!calendarPickerTemplate || !calendarPickerDate || !calendarPickerAthleteId"
              @click="
                () => {
                  void confirmTemplateCalendarPicker()
                }
              "
            >
              {{ t('calendar_schedule') }}
            </UButton>
          </div>
        </template>
      </UModal>

      <PlannedWorkoutModal
        v-model="showPlannedWorkoutModal"
        :planned-workout="selectedPlannedWorkout"
        :endpoint-base="selectedPlannedWorkoutEndpointBase"
        :show-completion-actions="false"
        :show-structure-actions="false"
        :show-save-to-library="false"
        :show-view-details="false"
        @completed="refreshPanelOfPlannedWorkout"
        @deleted="handlePlannedWorkoutDeleted"
      />

      <UModal
        v-model:open="showWorkoutPreviewModal"
        :title="t('preview_title')"
        :description="t('preview_description')"
      >
        <template #body>
          <div v-if="selectedWorkout" class="space-y-4">
            <div>
              <div class="text-lg font-semibold">{{ selectedWorkout.title }}</div>
              <div class="text-xs text-muted">
                {{ activityTypeLabel(selectedWorkout.type) || t('preview_workout_fallback') }} •
                {{
                  formatDay(selectedWorkout.date, {
                    year: 'numeric',
                    timeZone: selectedWorkoutTimezone
                  })
                }}
              </div>
            </div>
            <div class="grid grid-cols-2 gap-3">
              <div class="rounded-xl border border-default p-3">
                <div class="text-xs font-medium text-muted">
                  {{ t('preview_duration') }}
                </div>
                <div class="mt-1 text-base font-semibold">
                  {{ formatDuration(selectedWorkout.durationSec) }}
                </div>
              </div>
              <div class="rounded-xl border border-default p-3">
                <div class="text-xs font-medium text-muted">
                  {{ getStressScoreUnit(selectedWorkout) }}
                </div>
                <div class="mt-1 text-base font-semibold">
                  {{
                    getEffectiveTss(selectedWorkout) == null
                      ? '—'
                      : Math.round(getEffectiveTss(selectedWorkout)!)
                  }}
                </div>
              </div>
              <div class="rounded-xl border border-default p-3">
                <div class="text-xs font-medium text-muted">
                  {{ t('preview_avg_hr') }}
                </div>
                <div class="mt-1 text-base font-semibold">
                  {{ selectedWorkout.averageHr || '–' }}
                </div>
              </div>
              <div class="rounded-xl border border-default p-3">
                <div class="text-xs font-medium text-muted">CTL / ATL</div>
                <div class="mt-1 text-base font-semibold">
                  {{ roundedLoad(selectedWorkout.ctl) }} / {{ roundedLoad(selectedWorkout.atl) }}
                </div>
              </div>
            </div>
          </div>
        </template>
      </UModal>

      <WorkoutsWorkoutComparisonDock />

      <USlideover
        v-model:open="mobilePanelOpen"
        :title="mobilePanelTitle"
        side="left"
        :ui="{
          content: 'max-w-[min(100vw,24rem)]',
          body: 'flex min-h-0 flex-col overflow-hidden p-0 sm:p-0'
        }"
      >
        <template #body>
          <div class="flex min-h-0 flex-1 flex-col overflow-hidden p-3">
            <div
              class="mb-3 inline-flex w-full shrink-0 items-center rounded-xl border border-default bg-muted p-1"
            >
              <UButton
                size="sm"
                :color="leftRailTab === 'roster' ? 'primary' : 'neutral'"
                :variant="leftRailTab === 'roster' ? 'soft' : 'ghost'"
                :aria-pressed="leftRailTab === 'roster'"
                class="flex-1"
                @click="
                  () => {
                    leftRailTab = 'roster'
                  }
                "
              >
                {{ tr('calendar_roster', 'Roster') }}
              </UButton>
              <UButton
                size="sm"
                :color="leftRailTab === 'library' ? 'primary' : 'neutral'"
                :variant="leftRailTab === 'library' ? 'soft' : 'ghost'"
                :aria-pressed="leftRailTab === 'library'"
                class="flex-1"
                @click="
                  () => {
                    leftRailTab = 'library'
                  }
                "
              >
                {{ tr('calendar_workouts', 'Workouts') }}
              </UButton>
              <UButton
                size="sm"
                :color="leftRailTab === 'plans' ? 'primary' : 'neutral'"
                :variant="leftRailTab === 'plans' ? 'soft' : 'ghost'"
                :aria-pressed="leftRailTab === 'plans'"
                class="flex-1"
                @click="
                  () => {
                    leftRailTab = 'plans'
                  }
                "
              >
                {{ tr('calendar_plans', 'Plans') }}
              </UButton>
            </div>

            <div
              v-if="leftRailTab === 'roster'"
              class="flex min-h-0 flex-1 flex-col gap-3 overflow-hidden"
            >
              <UInput
                v-model="athleteSearch"
                icon="i-ph-magnifying-glass-bold"
                :placeholder="t('calendar_search_athletes')"
                :aria-label="t('calendar_search_athletes')"
                size="sm"
              />
              <div class="min-h-0 flex-1 space-y-2 overflow-y-auto pr-1">
                <button
                  v-for="rel in filteredAthletes"
                  :key="rel.athleteId"
                  class="w-full rounded-lg p-3 text-left transition-colors"
                  :aria-pressed="primaryAthleteId === rel.athleteId"
                  :class="primaryAthleteId === rel.athleteId ? 'bg-primary/10' : 'hover:bg-muted'"
                  @click="
                    () => {
                      void setPrimaryAthlete(rel.athleteId)
                      mobilePanelOpen = false
                    }
                  "
                >
                  <div class="flex items-center gap-3">
                    <UAvatar :src="rel.athlete.image" :alt="rel.athlete.name" size="md" />
                    <div class="min-w-0 flex-1">
                      <div class="truncate font-semibold text-highlighted">
                        {{ rel.athlete.name }}
                      </div>
                      <div class="text-xs text-muted">{{ rel.athlete.email }}</div>
                    </div>
                  </div>
                </button>
              </div>
            </div>

            <div v-else-if="leftRailTab === 'library'" class="min-h-0 flex-1 overflow-hidden">
              <PlanArchitectWorkoutDrawer
                surface="rail"
                :open="true"
                :templates="workoutTemplates || []"
                :loading="workoutTemplateStatus === 'pending'"
                :error="workoutTemplateStatus === 'error'"
                :library-source="workoutLibraryScope"
                :is-coaching-mode="true"
                allow-calendar-target
                :schedule-targets="workoutDrawerScheduleTargets"
                @created="refreshWorkoutTemplates"
                @update:library-source="workoutLibraryScope = $event"
                @open-calendar-picker="openTemplateCalendarPicker"
                @schedule-template="onQuickScheduleTemplate"
              />
            </div>

            <div v-else class="min-h-0 flex-1 overflow-hidden">
              <CoachingPlanSidebar
                v-model:tab="planTab"
                :templates="planTemplates || []"
                :loading="planTemplateStatus === 'pending'"
                :library-scope="planLibraryScope"
                :schedule-targets="workoutDrawerScheduleTargets"
                @schedule-template="onQuickScheduleTemplate"
                @update:library-scope="planLibraryScope = $event"
                @refresh="refreshPlanTemplates"
              />
            </div>
          </div>
        </template>
      </USlideover>
    </template>
  </UDashboardPanel>
</template>

<script setup lang="ts">
  import { getEffectiveTss, getStressScoreUnit } from '~~/shared/training-load'
  import { athleteLabels } from '~/utils/athlete-labels'
  import { useTranslate } from '@tolgee/vue'
  import { CalendarDate, getLocalTimeZone } from '@internationalized/date'
  import { useMediaQuery } from '@vueuse/core'
  import PlanArchitectWorkoutDrawer from '~/components/plans/PlanArchitectWorkoutDrawer.vue'
  import CoachingPlanSidebar from '~/components/coaching/CoachingPlanSidebar.vue'
  import CoachCalendarPanel from '~/components/coaching/CoachCalendarPanel.vue'
  import { useCoachCalendar } from '~/composables/useCoachCalendar'

  const { serverError } = useServerMessage()
  const { activityTypeLabel } = useEnumLabel()

  definePageMeta({
    middleware: 'auth'
  })

  const { formatDateUTC, getUserLocalDate } = useFormat()
  const toast = useToast()
  const { formatLocalizedDate, formatLocalizedDateRange } = useLocalizedDate()
  const { tr } = useCoachingI18n()
  const { t } = useTranslate('coaching')

  useHead({
    title: computed(() => tr('calendar_page_title', 'Coaching Calendar'))
  })

  const route = useRoute()
  const comparisonStore = useWorkoutComparisonStore()
  const athleteSearch = ref('')
  const railCollapsed = ref(true)
  const leftRailTab = ref<'roster' | 'library' | 'plans'>('roster')
  const isLibraryDockedLeft = ref(true)
  const mobilePanelOpen = ref(false)
  const isDesktopCalendar = useMediaQuery('(min-width: 1024px)')
  const showTemplateCalendarPicker = ref(false)
  const scheduling = ref(false)
  const pendingCreates = new Set<string>()
  const createWorkout = createRepeatable()
  const calendarPickerTemplate = ref<any | null>(null)
  const calendarPickerAthleteId = ref<string | null>(null)
  const calendarPickerDate = ref<any>(null)
  const showPlannedWorkoutModal = ref(false)
  const selectedPlannedWorkout = ref<any | null>(null)
  const selectedPlannedWorkoutAthleteId = ref<string | null>(null)
  const showWorkoutPreviewModal = ref(false)
  const selectedWorkout = ref<any | null>(null)
  const selectedWorkoutTimezone = ref('UTC')

  const athletes = ref<any[]>([])
  const loadingAthletes = ref(true)

  // Scopes
  const { source: workoutLibraryScope } = useLibrarySource('coaching-calendar-workouts', {
    itemLabel: 'workouts'
  })
  const planTab = ref<'all' | 'favorites' | 'team' | 'public'>('all')
  const { source: planLibraryScope } = useLibrarySource('coaching-calendar-plans', {
    itemLabel: 'plans'
  })

  const isWorkoutDrawerVisible = ref(false)
  const isWorkoutDrawerOpen = ref(false)

  const {
    primaryAthleteId,
    secondaryAthleteId,
    visibleAthleteIds,
    viewMode,
    isSplitView,
    isNavigationSynced,
    panelDates,
    setPrimaryAthlete,
    setSecondaryAthlete,
    toggleSplitView,
    swapAthletes,
    setPanelDate,
    movePanel,
    goToToday
  } = useCoachCalendar()

  const {
    data: workoutTemplates,
    status: workoutTemplateStatus,
    refresh: refreshWorkoutTemplates
  } = useAsyncData<any[]>(
    'coach-workout-templates',
    () =>
      ($fetch as any)('/api/library/workouts', {
        query: {
          scope: workoutLibraryScope.value
        }
      }),
    {
      server: false,
      default: () => [],
      watch: [workoutLibraryScope]
    }
  ) as any

  const {
    data: planTemplates,
    status: planTemplateStatus,
    refresh: refreshPlanTemplates
  } = useAsyncData<any[]>(
    'coach-plan-templates',
    () =>
      ($fetch as any)('/api/library/plans', {
        query: {
          scope: planLibraryScope.value,
          type: planTab.value === 'all' ? 'my' : planTab.value
        }
      }),
    {
      server: false,
      default: () => [],
      watch: [planLibraryScope, planTab]
    }
  ) as any

  const panelState = reactive({
    primary: {
      pending: false,
      error: null as any,
      data: null as any
    },
    secondary: {
      pending: false,
      error: null as any,
      data: null as any
    }
  })
  const panelFetchTokens = {
    primary: 0,
    secondary: 0
  }

  const primaryAthlete = computed(
    () => athletes.value.find((rel) => rel.athleteId === primaryAthleteId.value)?.athlete || null
  )
  const secondaryAthlete = computed(
    () => athletes.value.find((rel) => rel.athleteId === secondaryAthleteId.value)?.athlete || null
  )
  const filteredAthletes = computed(() => {
    const query = athleteSearch.value.trim().toLowerCase()
    if (!query) return athletes.value
    return athletes.value.filter((rel) =>
      `${rel.athlete.name || ''} ${rel.athlete.email || ''}`.toLowerCase().includes(query)
    )
  })
  const labels = computed(() =>
    athleteLabels(
      athletes.value.map((rel) => rel.athlete),
      t.value('team_role_athlete')
    )
  )
  const athletePickerOptions = computed(() =>
    athletes.value.map((rel) => {
      const label = labels.value.get(rel.athleteId)!
      return {
        label,
        value: rel.athleteId,
        avatar: rel.athlete.image ? { src: rel.athlete.image, alt: label } : undefined
      }
    })
  )
  const comparisonAthletePickerOptions = computed(() =>
    athletePickerOptions.value.filter((option) => option.value !== primaryAthleteId.value)
  )
  const selectedPlannedWorkoutEndpointBase = computed(() =>
    selectedPlannedWorkoutAthleteId.value
      ? `/api/coaching/athletes/${selectedPlannedWorkoutAthleteId.value}/planned-workouts`
      : '/api/planned-workouts'
  )
  const calendarViewportClass = computed(() =>
    viewMode.value === 'week-board' ? 'overflow-auto' : 'overflow-hidden'
  )
  const bottomLibrarySpacerClass = computed(() =>
    viewMode.value === 'week-board' && isWorkoutDrawerVisible.value && !isLibraryDockedLeft.value
      ? 'pb-[24rem] sm:pb-[28rem]'
      : ''
  )
  const isLibraryPanelVisible = computed(
    () =>
      !railCollapsed.value &&
      isLibraryDockedLeft.value &&
      (leftRailTab.value === 'library' || leftRailTab.value === 'plans')
  )
  const calendarGridClass = computed(() => {
    if (viewMode.value === 'week-board') return 'grid-cols-1 content-start'
    if (!isDesktopCalendar.value) return 'h-full grid-cols-1'
    return isSplitView.value ? 'h-full grid-cols-2' : 'h-full grid-cols-1'
  })
  const showAddLaneButton = computed(
    () =>
      isDesktopCalendar.value &&
      viewMode.value === 'week-board' &&
      !isSplitView.value &&
      athletes.value.length > 1
  )

  const calendarViewOptions = computed(() => [
    { label: tr('calendar_view_week', 'Week board'), value: 'week-board' },
    { label: tr('calendar_view_month', 'Month grid'), value: 'month-grid' }
  ])

  const mobilePanelTitle = computed(() => {
    if (leftRailTab.value === 'library') return tr('calendar_workouts', 'Workouts')
    if (leftRailTab.value === 'plans') return tr('calendar_plans', 'Plans')
    return tr('calendar_roster', 'Roster')
  })

  const calendarOverflowItems = computed(() => [
    [
      {
        label: tr('calendar_roster', 'Roster'),
        icon: 'i-ph-users-bold',
        onSelect: () => openMobilePanel('roster')
      },
      {
        label: tr('calendar_workouts', 'Workouts'),
        icon: 'i-ph-squares-four-bold',
        onSelect: () => openMobilePanel('library')
      },
      {
        label: tr('calendar_plans', 'Plans'),
        icon: 'i-ph-scroll-bold',
        onSelect: () => openMobilePanel('plans')
      },
      {
        label: isWorkoutDrawerVisible.value
          ? tr('calendar_hide_drawer', 'Hide drawer')
          : tr('calendar_show_drawer', 'Show drawer'),
        icon: 'i-ph-stack-bold',
        onSelect: () => toggleDrawer()
      }
    ]
  ])

  function openMobilePanel(tab: 'roster' | 'library' | 'plans') {
    leftRailTab.value = tab
    mobilePanelOpen.value = true
  }

  function formatDay(date: string | Date, extra: Intl.DateTimeFormatOptions = {}) {
    return formatLocalizedDate(date, { month: 'short', day: 'numeric', timeZone: 'UTC', ...extra })
  }

  const toolbarLabel = computed(() => {
    return viewMode.value === 'week-board'
      ? formatLocalizedDateRange(panelDates.value.primary, addDays(panelDates.value.primary, 6), {
          month: 'short',
          day: 'numeric',
          year: 'numeric',
          timeZone: 'UTC'
        })
      : formatLocalizedDate(panelDates.value.primary, {
          month: 'long',
          year: 'numeric',
          timeZone: 'UTC'
        })
  })

  function addDays(date: Date, days: number) {
    const next = new Date(date)
    next.setUTCDate(next.getUTCDate() + days)
    return next
  }

  function startOfMonthGrid(date: Date) {
    const monthStart = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1))
    const day = monthStart.getUTCDay()
    const diffToMonday = day === 0 ? -6 : 1 - day
    const gridStart = new Date(monthStart)
    gridStart.setUTCDate(monthStart.getUTCDate() + diffToMonday)
    const gridEnd = new Date(gridStart)
    gridEnd.setUTCDate(gridStart.getUTCDate() + 41)
    return { start: gridStart, end: gridEnd }
  }

  function getRangeForPanel(panel: 'primary' | 'secondary') {
    const base = panelDates.value[panel]
    if (viewMode.value === 'week-board') {
      return { start: base, end: addDays(base, 6) }
    }
    return startOfMonthGrid(base)
  }

  function toggleLibraryPanel() {
    isLibraryDockedLeft.value = true
    if (isLibraryPanelVisible.value) {
      railCollapsed.value = true
      return
    }
    railCollapsed.value = false
    if (leftRailTab.value === 'roster') {
      leftRailTab.value = 'library'
    }
  }

  async function fetchAthletes() {
    loadingAthletes.value = true
    try {
      athletes.value = (await ($fetch as any)('/api/coaching/athletes')) as any[]
      const requestedAthleteId =
        typeof route.query.athlete === 'string' ? route.query.athlete : null
      if (
        requestedAthleteId &&
        athletes.value.some((rel) => rel.athleteId === requestedAthleteId)
      ) {
        setPrimaryAthlete(requestedAthleteId)
        const { workout, completed } = route.query
        if (typeof workout === 'string') {
          void onActivityClick(requestedAthleteId, { source: 'planned', id: workout })
        } else if (typeof completed === 'string') {
          void onActivityClick(requestedAthleteId, { source: 'completed', id: completed })
        }
      }
      if (!primaryAthleteId.value && athletes.value[0]?.athleteId) {
        setPrimaryAthlete(athletes.value[0].athleteId)
      }
      if (!secondaryAthleteId.value && athletes.value[1]?.athleteId) {
        setSecondaryAthlete(athletes.value[1].athleteId)
      }
    } catch (error) {
      toast.add({ title: t.value('calendar_toast_athletes_failed'), color: 'error' })
    } finally {
      loadingAthletes.value = false
    }
  }

  function addWorkoutToComparison(athleteId: string, activity: any) {
    if (!activity?.id) return

    const changed = comparisonStore.toggleWorkout({
      id: activity.id,
      title: activity.title || t.value('preview_workout_fallback'),
      type: activity.type || null,
      date: activity.date || null,
      athleteName: labels.value.get(athleteId) || t.value('team_role_athlete')
    })
    if (!changed) return

    toast.add({
      title: comparisonStore.isSelected(activity.id)
        ? t.value('calendar_toast_compare_added')
        : t.value('calendar_toast_compare_removed'),
      color: 'success'
    })
  }

  // An athlete can be chosen for the second panel before it is open.
  function isCompared(athleteId: string) {
    return isSplitView.value && secondaryAthleteId.value === athleteId
  }

  function toggleCompare(athleteId: string) {
    if (isCompared(athleteId)) {
      toggleSplitView()
      return
    }
    if (!isSplitView.value) toggleSplitView()
    setSecondaryAthlete(athleteId)
  }

  function enableCompareLane() {
    if (!isSplitView.value) {
      toggleSplitView()
    }
    if (!secondaryAthleteId.value || secondaryAthleteId.value === primaryAthleteId.value) {
      const fallback =
        athletes.value.find((rel) => rel.athleteId !== primaryAthleteId.value)?.athleteId || null
      if (fallback) {
        setSecondaryAthlete(fallback)
      }
    }
    railCollapsed.value = false
  }

  async function fetchPanel(panel: 'primary' | 'secondary') {
    const athleteId = panel === 'primary' ? primaryAthleteId.value : secondaryAthleteId.value
    if (!athleteId || (panel === 'secondary' && !isSplitView.value)) {
      panelState[panel].data = null
      panelState[panel].error = null
      return
    }

    const fetchToken = ++panelFetchTokens[panel]
    panelState[panel].pending = true
    panelState[panel].error = null
    try {
      const range = getRangeForPanel(panel)
      const data = await $fetch<any, string & {}>(`/api/coaching/athletes/${athleteId}/calendar`, {
        query: {
          startDate: range.start.toISOString(),
          endDate: range.end.toISOString(),
          viewMode: viewMode.value
        }
      })
      if (fetchToken !== panelFetchTokens[panel]) return
      panelState[panel].data = data
      createWorkout.forgetShown(data?.activities)
    } catch (error: any) {
      if (fetchToken !== panelFetchTokens[panel]) return
      panelState[panel].error = error
      toast.add({
        title: tr('calendar_failed_load_lane', 'Failed to load calendar'),
        description:
          serverError(error) ||
          tr('calendar_failed_load_lane_desc', 'Could not load this athlete calendar.'),
        color: 'error'
      })
    } finally {
      if (fetchToken === panelFetchTokens[panel]) {
        panelState[panel].pending = false
      }
    }
  }

  async function refreshAffectedPanel(athleteId: string | null) {
    if (!athleteId) return
    if (primaryAthleteId.value === athleteId) {
      await fetchPanel('primary')
    }
    if (secondaryAthleteId.value === athleteId) {
      await fetchPanel('secondary')
    }
  }

  async function onScheduleTemplate({
    athleteId,
    template,
    date
  }: {
    athleteId: string
    template: any
    date: Date
  }) {
    if (!template?.title) {
      toast.add({
        title: t.value('calendar_toast_schedule_failed'),
        description: t.value('calendar_toast_missing_details'),
        color: 'error'
      })
      return
    }

    const day = formatDateUTC(date, 'yyyy-MM-dd')
    const key = JSON.stringify([athleteId, day, template.id ?? template])
    if (pendingCreates.has(key)) return
    pendingCreates.add(key)
    try {
      await createWorkout(key, (creationId) =>
        $fetch<any, string & {}>(`/api/coaching/athletes/${athleteId}/planned-workouts`, {
          method: 'POST',
          body: {
            creationId,
            date: day,
            startTime: template.startTime ?? undefined,
            fuelingStrategy: template.fuelingStrategy ?? undefined,
            title: template.title,
            description: template.description || '',
            type: template.type || template.category || 'Ride',
            category: template.category || 'Workout',
            durationSec: template.durationSec || 0,
            distanceMeters: template.distanceMeters,
            tss: template.tss ?? null,
            workIntensity: template.workIntensity ?? null,
            structuredWorkout: template.structuredWorkout ?? undefined,
            libraryTemplateId: template.id
          }
        })
      )

      await refreshAffectedPanel(athleteId)
      toast.add({
        title: t.value('calendar_toast_scheduled'),
        description: t.value('calendar_toast_scheduled_desc', {
          title: template.title,
          date: formatDay(date)
        }),
        color: 'success'
      })
      return true
    } catch (error: any) {
      toast.add({
        title: t.value('calendar_toast_schedule_failed'),
        description: serverError(error) || t.value('calendar_toast_schedule_failed_desc'),
        color: 'error'
      })
    } finally {
      pendingCreates.delete(key)
    }
  }

  async function onDuplicatePlannedWorkout({
    sourceAthleteId,
    targetAthleteId,
    workoutId,
    date
  }: {
    sourceAthleteId: string
    targetAthleteId: string
    workoutId: string
    date: Date
  }) {
    const day = formatDateUTC(date, 'yyyy-MM-dd')
    const key = JSON.stringify([targetAthleteId, day, sourceAthleteId, workoutId])
    if (pendingCreates.has(key)) return
    pendingCreates.add(key)
    try {
      const sourceWorkout = await $fetch<any, string & {}>(
        `/api/coaching/athletes/${sourceAthleteId}/planned-workouts/${workoutId}`
      )

      if (!sourceWorkout) {
        throw new Error('Source workout not found')
      }

      await createWorkout(key, (creationId) =>
        $fetch<any, string & {}>(`/api/coaching/athletes/${targetAthleteId}/planned-workouts`, {
          method: 'POST',
          body: {
            creationId,
            date: day,
            startTime: sourceWorkout.startTime ?? undefined,
            fuelingStrategy: sourceWorkout.fuelingStrategy ?? undefined,
            title: sourceWorkout.title,
            description: sourceWorkout.description || '',
            type: sourceWorkout.type || sourceWorkout.category || 'Ride',
            category: sourceWorkout.category || 'Workout',
            durationSec: sourceWorkout.durationSec || 0,
            distanceMeters: sourceWorkout.distanceMeters,
            tss: sourceWorkout.tss ?? null,
            workIntensity: sourceWorkout.workIntensity ?? null,
            structuredWorkout: sourceWorkout.structuredWorkout ?? undefined
          }
        })
      )

      await refreshAffectedPanel(targetAthleteId)
      toast.add({
        title: t.value('calendar_toast_copied'),
        description: t.value('calendar_toast_copied_desc', {
          title: sourceWorkout.title,
          date: formatDay(date)
        }),
        color: 'success'
      })
    } catch (error: any) {
      toast.add({
        title: t.value('calendar_toast_copy_failed'),
        description: serverError(error) || t.value('calendar_toast_copy_failed_desc'),
        color: 'error'
      })
    } finally {
      pendingCreates.delete(key)
    }
  }

  async function onMovePlannedWorkout({
    athleteId,
    workoutId,
    date,
    sourceDate,
    isNote
  }: {
    athleteId: string
    workoutId: string
    date: Date
    sourceDate?: string
    isNote?: boolean
  }) {
    try {
      await $fetch<any, string & {}>(
        `/api/coaching/athletes/${athleteId}/planned-workouts/${workoutId}/move`,
        {
          method: 'POST',
          body: {
            targetDate: date.toISOString(),
            sourceDate: sourceDate && new Date(sourceDate).toISOString()
          }
        }
      )
      await refreshAffectedPanel(athleteId)
      toast.add({
        title: t.value(isNote ? 'calendar_toast_note_moved' : 'calendar_toast_moved'),
        color: 'success'
      })
    } catch (error: any) {
      toast.add({
        title: t.value('calendar_toast_move_failed'),
        description: serverError(error) || t.value('calendar_toast_move_failed_desc'),
        color: 'error'
      })
      // It is on another day by now
      if (error?.statusCode === 409) await refreshAffectedPanel(athleteId)
    }
  }

  let latestActivityRequest: { athleteId: string } | null = null
  watch(visibleAthleteIds, (ids) => {
    if (latestActivityRequest && !ids.includes(latestActivityRequest.athleteId)) {
      latestActivityRequest = null
    }
  })

  // A slow change can finish after a workout of another athlete was opened
  const plannedWorkoutAthletes = new Map<string, string>()

  async function refreshPanelOfPlannedWorkout(plannedWorkoutId: string) {
    const athleteId = plannedWorkoutAthletes.get(plannedWorkoutId) ?? null
    await Promise.all([
      refreshAffectedPanel(athleteId),
      reloadSelectedPlannedWorkout(plannedWorkoutId, athleteId)
    ])
  }

  /** The open window shows the workout as it was loaded, so a change has to load it again. */
  async function reloadSelectedPlannedWorkout(plannedWorkoutId: string, athleteId: string | null) {
    const isOpen = () =>
      showPlannedWorkoutModal.value && selectedPlannedWorkout.value?.id === plannedWorkoutId
    if (!athleteId || !isOpen()) return
    try {
      const plannedWorkout = await $fetch<any, string & {}>(
        `/api/coaching/athletes/${athleteId}/planned-workouts/${plannedWorkoutId}`
      )
      if (isOpen()) selectedPlannedWorkout.value = plannedWorkout
    } catch (error) {
      console.error('Failed to reload the planned workout:', error)
    }
  }

  async function onActivityClick(athleteId: string, activity: any) {
    const request = { athleteId }
    latestActivityRequest = request
    try {
      if (activity.source === 'planned') {
        const plannedWorkout = await $fetch<any, string & {}>(
          `/api/coaching/athletes/${athleteId}/planned-workouts/${activity.id}`
        )
        if (request !== latestActivityRequest) return
        plannedWorkoutAthletes.set(plannedWorkout.id, athleteId)
        selectedPlannedWorkoutAthleteId.value = athleteId
        selectedPlannedWorkout.value = plannedWorkout
        showPlannedWorkoutModal.value = true
        return
      }

      if (activity.source === 'completed') {
        const workout = await $fetch<any, string & {}>(
          `/api/coaching/athletes/${athleteId}/workouts/${activity.id}`
        )
        if (request !== latestActivityRequest) return
        selectedWorkoutTimezone.value =
          athletes.value.find((rel) => rel.athleteId === athleteId)?.athlete.timezone || 'UTC'
        selectedWorkout.value = workout
        showWorkoutPreviewModal.value = true
      }
    } catch (error: any) {
      if (request !== latestActivityRequest) return
      console.error('Failed to load calendar activity:', error)
      toast.add({
        title: tr('calendar_failed_load_activity', 'Failed to load activity'),
        description:
          serverError(error) ||
          tr(
            'calendar_failed_load_activity_desc',
            'This activity may have been deleted or is no longer available.'
          ),
        color: 'error'
      })
    }
  }

  function handlePlannedWorkoutDeleted(plannedWorkoutId: string) {
    if (selectedPlannedWorkout.value?.id === plannedWorkoutId) {
      showPlannedWorkoutModal.value = false
    }
    void refreshPanelOfPlannedWorkout(plannedWorkoutId)
  }

  function toggleDrawer() {
    if (isWorkoutDrawerVisible.value) {
      isWorkoutDrawerVisible.value = false
      return
    }
    isWorkoutDrawerVisible.value = true
    isWorkoutDrawerOpen.value = true
  }

  function toCalendarDate(date: Date) {
    return new CalendarDate(date.getUTCFullYear(), date.getUTCMonth() + 1, date.getUTCDate())
  }

  function openTemplateCalendarPicker({ template }: { template: any }) {
    calendarPickerTemplate.value = template
    calendarPickerAthleteId.value = primaryAthleteId.value
    calendarPickerDate.value = toCalendarDate(getUserLocalDate())
    showTemplateCalendarPicker.value = true
  }

  async function confirmTemplateCalendarPicker() {
    if (
      scheduling.value ||
      !calendarPickerTemplate.value ||
      !calendarPickerDate.value ||
      !calendarPickerAthleteId.value
    ) {
      return
    }
    const selectedDate = (calendarPickerDate.value as any).toDate(getLocalTimeZone())
    const template = calendarPickerTemplate.value
    scheduling.value = true
    try {
      const scheduled = await onScheduleTemplate({
        athleteId: calendarPickerAthleteId.value,
        template,
        date: new Date(
          Date.UTC(selectedDate.getFullYear(), selectedDate.getMonth(), selectedDate.getDate())
        )
      })
      if (scheduled && calendarPickerTemplate.value === template)
        showTemplateCalendarPicker.value = false
    } finally {
      scheduling.value = false
    }
  }

  async function onQuickScheduleTemplate({
    template,
    date,
    athleteId
  }: {
    template: any
    date: string
    athleteId?: string
  }) {
    const resolvedAthleteId = athleteId || primaryAthleteId.value
    if (!resolvedAthleteId) return
    await onScheduleTemplate({
      athleteId: resolvedAthleteId,
      template,
      date: new Date(`${date}T00:00:00Z`)
    })
  }

  const workoutDrawerScheduleTargets = computed(() => {
    const targets: Array<{ label: string; date: string; athleteId?: string }> = []
    const visible = [
      { panel: 'primary' as const, athlete: primaryAthlete.value, date: panelDates.value.primary },
      {
        panel: 'secondary' as const,
        athlete: secondaryAthlete.value,
        date: panelDates.value.secondary
      }
    ].filter((entry) => entry.athlete && (entry.panel === 'primary' || isSplitView.value))

    for (const entry of visible) {
      const start = entry.date
      for (let index = 0; index < 7; index++) {
        const nextDate = addDays(start, index)
        targets.push({
          athleteId: entry.athlete.id,
          label: `${labels.value.get(entry.athlete.id)} • ${formatDay(nextDate, { weekday: 'short' })}`,
          date: formatDateUTC(nextDate, 'yyyy-MM-dd')
        })
      }
    }

    return targets
  })

  const roundedLoad = (value?: number | null) => (value == null ? '–' : formatNumber(value))

  function formatDuration(seconds: number) {
    if (!seconds) return '–'
    const hours = Math.floor(seconds / 3600)
    const minutes = Math.floor((seconds % 3600) / 60)
    if (!hours) return `${minutes}m`
    if (!minutes) return `${hours}h`
    return `${hours}h ${minutes}m`
  }

  watch(
    () => [primaryAthleteId.value, panelDates.value.primary.getTime(), viewMode.value],
    () => {
      void fetchPanel('primary')
    },
    { immediate: true }
  )

  watch(
    () => [
      secondaryAthleteId.value,
      panelDates.value.secondary.getTime(),
      viewMode.value,
      isSplitView.value
    ],
    () => {
      void fetchPanel('secondary')
    },
    { immediate: true }
  )

  watch(primaryAthleteId, (nextPrimary) => {
    if (!nextPrimary || secondaryAthleteId.value !== nextPrimary) return
    const fallback = athletes.value.find((rel) => rel.athleteId !== nextPrimary)?.athleteId || null
    secondaryAthleteId.value = fallback
  })

  watch(isDesktopCalendar, (desktop) => {
    if (desktop) return
    railCollapsed.value = true
    isWorkoutDrawerVisible.value = false
  })

  onMounted(() => {
    const requestedDate = new Date(`${route.query.date}T00:00:00Z`)
    if (Number.isNaN(requestedDate.getTime())) goToToday()
    else setPanelDate('primary', requestedDate)
    void fetchAthletes()
    if (!isDesktopCalendar.value) {
      railCollapsed.value = true
      isWorkoutDrawerVisible.value = false
    }
  })
</script>
