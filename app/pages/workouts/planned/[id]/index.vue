<template>
  <UDashboardPanel id="planned-workout-details">
    <template #header>
      <UDashboardNavbar>
        <template #title>
          <span class="hidden sm:inline">{{ workout?.title || t('detail_title') }}</span>
        </template>
        <template #leading>
          <UButton
            color="neutral"
            variant="ghost"
            icon="i-heroicons-arrow-left"
            class="hidden sm:flex"
            @click="
              () => {
                void goBack()
              }
            "
          >
            {{ t('detail_back') }}
          </UButton>
        </template>
        <template #right>
          <TriggerMonitorButton />

          <!-- Primary Actions -->
          <UButton
            v-if="workout"
            :aria-label="isLocalWorkout ? t('detail_publish') : t('detail_update')"
            color="neutral"
            variant="outline"
            size="sm"
            class="font-bold"
            :icon="isLocalWorkout ? 'i-heroicons-cloud-arrow-up' : 'i-heroicons-arrow-path'"
            :disabled="!canPublishWorkout"
            :title="publishBlockedReason || undefined"
            @click="
              () => {
                void openPublishModal()
              }
            "
          >
            <span class="hidden sm:inline">{{
              isLocalWorkout ? t('detail_publish') : t('detail_update')
            }}</span>
          </UButton>

          <!-- Secondary Actions Dropdown -->
          <UDropdownMenu
            v-if="secondaryMenuItems[0]?.length"
            :items="secondaryMenuItems"
            :content="{ side: 'bottom', align: 'end' }"
          >
            <UButton
              :aria-label="$t({ key: 'a11y_more', ns: 'common' })"
              icon="i-heroicons-ellipsis-vertical"
              color="neutral"
              variant="outline"
              size="sm"
            />
          </UDropdownMenu>

          <UButton
            v-if="workout"
            :aria-label="t('detail_save_library')"
            icon="i-heroicons-bookmark"
            color="neutral"
            variant="outline"
            size="sm"
            class="font-bold"
            :loading="savingToLibrary"
            @click="
              () => {
                void saveToLibrary()
              }
            "
          >
            <span class="hidden sm:inline">{{ t('detail_save_library') }}</span>
          </UButton>

          <UButton
            v-if="workout"
            :aria-label="t('detail_chat')"
            icon="i-heroicons-chat-bubble-left-right"
            color="primary"
            variant="solid"
            size="sm"
            class="font-bold"
            @click="
              () => {
                void chatAboutWorkout()
              }
            "
          >
            <span class="hidden sm:inline">{{ t('detail_chat') }}</span>
          </UButton>
        </template>
      </UDashboardNavbar>
    </template>

    <template #body>
      <div class="max-w-5xl mx-auto w-full p-0 sm:p-6 space-y-4 sm:space-y-8 pb-24">
        <!-- Loading State -->
        <div v-if="loading" class="p-4 sm:p-0 space-y-6">
          <UCard :ui="{ root: 'rounded-none sm:rounded-xl shadow-none sm:shadow' }">
            <div class="flex items-center justify-between mb-4">
              <div class="space-y-2">
                <USkeleton class="h-8 w-64" />
                <USkeleton class="h-4 w-48" />
              </div>
            </div>
            <div class="grid grid-cols-2 sm:grid-cols-4 gap-3 mt-6">
              <USkeleton v-for="i in 4" :key="i" class="h-16 w-full rounded-lg" />
            </div>
          </UCard>
          <div class="grid grid-cols-1 md:grid-cols-3 gap-4">
            <USkeleton v-for="i in 3" :key="i" class="h-24 w-full rounded-xl" />
          </div>
          <USkeleton class="h-64 w-full rounded-xl" />
        </div>

        <!-- Workout Content -->
        <div v-else-if="workout" class="space-y-4 sm:space-y-8">
          <UAlert
            v-if="settingsStalenessMessage"
            color="info"
            icon="i-heroicons-information-circle"
            :title="t('detail_stale_title')"
            :description="settingsStalenessMessage"
          />
          <UAlert
            v-if="workout.syncConflict"
            color="warning"
            icon="i-heroicons-exclamation-triangle"
            :title="t('detail_conflict_title')"
          >
            <template #actions>
              <div class="flex flex-wrap gap-2">
                <UButton
                  size="xs"
                  color="neutral"
                  variant="soft"
                  @click="
                    () => {
                      void resolveStructureConflict('keep_local')
                    }
                  "
                >
                  {{ t('detail_keep_local') }}
                </UButton>
                <UButton
                  size="xs"
                  color="warning"
                  @click="
                    () => {
                      void resolveStructureConflict('accept_remote')
                    }
                  "
                >
                  {{ t('detail_accept_remote') }}
                </UButton>
                <UButton
                  size="xs"
                  color="neutral"
                  variant="ghost"
                  @click="
                    () => {
                      void resolveStructureConflict('regenerate')
                    }
                  "
                >
                  {{ t('detail_regenerate') }}
                </UButton>
              </div>
            </template>
            <template #description>
              <div class="space-y-2">
                <p>
                  {{ t('detail_conflict_desc') }}
                </p>
                <p class="text-xs opacity-80">
                  {{ t('detail_remote_seen') }}
                  {{ workout.lastRemoteStructureSeenAt || t('detail_unknown') }}
                  {{ t('detail_remote_hash') }}
                  {{ workout.remoteStructureHash || t('detail_unavailable') }}
                </p>
                <details v-if="structureConflictDiff?.steps.length" class="text-xs">
                  <summary class="cursor-pointer font-bold">
                    {{ t('detail_compare_steps', { count: structureConflictDiff.steps.length }) }}
                  </summary>
                  <div
                    class="mt-2 overflow-x-auto rounded border border-black/10 dark:border-white/10"
                  >
                    <table class="min-w-full text-left text-[11px]">
                      <thead class="bg-black/5 dark:bg-white/5">
                        <tr>
                          <th class="px-2 py-1">#</th>
                          <th class="px-2 py-1">{{ t('detail_col_step') }}</th>
                          <th class="px-2 py-1">{{ t('detail_col_duration') }}</th>
                          <th class="px-2 py-1">{{ t('detail_col_local_target') }}</th>
                          <th class="px-2 py-1">{{ t('detail_col_remote_target') }}</th>
                          <th class="px-2 py-1">{{ t('detail_col_changed') }}</th>
                        </tr>
                      </thead>
                      <tbody>
                        <tr
                          v-for="row in structureConflictDiff.steps"
                          :key="row.path"
                          class="border-t border-black/5 dark:border-white/5"
                        >
                          <td class="px-2 py-1">{{ row.index }}</td>
                          <td class="px-2 py-1">{{ row.name }}</td>
                          <td class="px-2 py-1">{{ formatConflictDuration(row.durationSec) }}</td>
                          <td class="px-2 py-1">{{ row.localTarget }}</td>
                          <td class="px-2 py-1">{{ row.remoteTarget }}</td>
                          <td class="px-2 py-1">
                            {{ row.changedFields.map(formatChangedField).join(', ') || '—' }}
                          </td>
                        </tr>
                      </tbody>
                    </table>
                  </div>
                  <p
                    v-if="
                      structureConflictDiff.remoteOnlyCount || structureConflictDiff.localOnlyCount
                    "
                    class="mt-2 opacity-80"
                  >
                    {{ t('detail_local_only') }} {{ structureConflictDiff.localOnlyCount }}
                    {{ t('detail_remote_only') }}
                    {{ structureConflictDiff.remoteOnlyCount }}
                  </p>
                </details>
              </div>
            </template>
          </UAlert>
          <!-- Header Card -->
          <div
            class="bg-white dark:bg-gray-900 rounded-none sm:rounded-xl shadow-none sm:shadow p-4 sm:p-6 border-x-0 sm:border-x border-y border-gray-100 dark:border-gray-800 overflow-hidden relative"
          >
            <div
              class="flex items-center justify-between mb-6 pb-4 border-b border-gray-100 dark:border-gray-800"
            >
              <div class="flex items-center gap-4">
                <UButton
                  :aria-label="$t({ key: 'a11y_previous', ns: 'common' })"
                  color="neutral"
                  variant="subtle"
                  size="sm"
                  icon="i-heroicons-chevron-left"
                  class="rounded-lg"
                  :disabled="!previousWorkout"
                  @click="
                    () => {
                      void navigateToNeighbor('previous')
                    }
                  "
                />
                <div class="flex flex-col">
                  <div class="text-[10px] font-black uppercase tracking-[0.2em] text-primary-500">
                    {{ formatLocalizedDate(workout.date, { weekday: 'long', timeZone: 'UTC' }) }}
                  </div>
                  <div
                    class="text-sm font-black text-gray-900 dark:text-white uppercase tracking-tight"
                  >
                    {{
                      formatLocalizedDate(workout.date, {
                        month: 'long',
                        day: 'numeric',
                        year: 'numeric',
                        timeZone: 'UTC'
                      })
                    }}
                  </div>
                </div>
                <UButton
                  :aria-label="$t({ key: 'a11y_next', ns: 'common' })"
                  color="neutral"
                  variant="subtle"
                  size="sm"
                  icon="i-heroicons-chevron-right"
                  class="rounded-lg"
                  :disabled="!nextWorkout"
                  @click="
                    () => {
                      void navigateToNeighbor('next')
                    }
                  "
                />
              </div>
            </div>

            <div class="mb-6">
              <div class="min-w-0">
                <h1 class="text-2xl sm:text-3xl font-black tracking-tight break-words uppercase">
                  {{ workout.title }}
                </h1>
                <div class="flex flex-wrap items-center gap-2 mt-2">
                  <UBadge
                    color="neutral"
                    variant="soft"
                    size="sm"
                    class="font-black uppercase tracking-widest text-[10px]"
                  >
                    {{ workout.type }}
                  </UBadge>
                  <UBadge
                    :color="workout.completed ? 'success' : 'warning'"
                    variant="soft"
                    size="sm"
                    class="font-black uppercase tracking-widest text-[10px]"
                  >
                    {{ workout.completed ? t('detail_completed') : t('detail_planned') }}
                  </UBadge>
                  <UBadge
                    color="neutral"
                    variant="subtle"
                    size="sm"
                    class="font-bold uppercase tracking-widest text-[10px]"
                  >
                    {{ formatScheduledDate(workout.date) }}
                  </UBadge>
                  <UBadge
                    v-if="structureJobStatusLabel"
                    color="primary"
                    variant="soft"
                    size="sm"
                    class="font-black uppercase tracking-widest text-[10px]"
                  >
                    {{ structureJobStatusLabel }}
                  </UBadge>
                  <UButton
                    color="neutral"
                    variant="ghost"
                    size="xs"
                    class="font-black uppercase tracking-widest text-[10px] py-0"
                    @click="
                      () => {
                        void openTimeModal()
                      }
                    "
                  >
                    <span class="inline-flex items-center gap-1">
                      <UIcon name="i-heroicons-clock" class="w-3.5 h-3.5" />
                      {{ workout.startTime || t('detail_set_schedule') }}
                      <UIcon name="i-heroicons-pencil-square" class="w-3 h-3 opacity-50" />
                    </span>
                  </UButton>
                </div>
              </div>
            </div>

            <div
              v-if="workout.description"
              class="mb-6 p-4 bg-gray-50 dark:bg-gray-950 rounded-xl border border-gray-100 dark:border-gray-800"
            >
              <p
                class="text-sm break-words whitespace-pre-wrap text-gray-700 dark:text-gray-300 leading-relaxed font-medium"
                :class="{ 'line-clamp-3': !showFullDescription }"
              >
                {{ workout.description }}
              </p>
              <UButton
                v-if="descriptionTooLong"
                color="neutral"
                variant="ghost"
                size="xs"
                class="mt-2 font-bold"
                :label="showFullDescription ? t('detail_show_less') : t('detail_show_more')"
                @click="
                  () => {
                    showFullDescription = !showFullDescription
                  }
                "
              />
            </div>

            <!-- Training Context -->
            <div
              v-if="workout.trainingWeek"
              class="pt-4 border-t border-gray-100 dark:border-gray-800"
            >
              <div class="flex items-center justify-between gap-3 mb-4">
                <div class="text-[10px] font-black uppercase tracking-widest text-gray-400">
                  {{ t('detail_mission_context') }}
                </div>
                <UButton
                  color="neutral"
                  variant="ghost"
                  size="xs"
                  class="font-bold"
                  :label="
                    showTrainingContextDetails ? t('detail_hide_details') : t('detail_show_details')
                  "
                  @click="
                    () => {
                      showTrainingContextDetails = !showTrainingContextDetails
                    }
                  "
                />
              </div>
              <p class="text-sm text-gray-600 dark:text-gray-400 font-medium">
                {{ trainingContextSummary }}
              </p>
              <div
                v-if="showTrainingContextDetails"
                class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 mt-4"
              >
                <div
                  class="p-3 rounded-xl bg-gray-50 dark:bg-gray-950 border border-gray-100 dark:border-gray-800"
                >
                  <div class="text-[9px] font-black uppercase tracking-widest text-gray-400 mb-1">
                    {{ t('detail_strategy') }}
                  </div>
                  <div class="text-xs font-black text-gray-900 dark:text-white uppercase truncate">
                    {{
                      workout.trainingWeek.block.plan.goal?.title ||
                      workout.trainingWeek.block.plan.name ||
                      t('detail_general_plan')
                    }}
                  </div>
                </div>
                <div
                  class="p-3 rounded-xl bg-gray-50 dark:bg-gray-950 border border-gray-100 dark:border-gray-800"
                >
                  <div class="text-[9px] font-black uppercase tracking-widest text-gray-400 mb-1">
                    {{ t('detail_block') }}
                  </div>
                  <div class="text-xs font-black text-gray-900 dark:text-white uppercase truncate">
                    {{ workout.trainingWeek.block.name }}
                  </div>
                </div>
                <div
                  class="p-3 rounded-xl bg-gray-50 dark:bg-gray-950 border border-gray-100 dark:border-gray-800"
                >
                  <div class="text-[9px] font-black uppercase tracking-widest text-gray-400 mb-1">
                    {{ t('detail_week') }}
                  </div>
                  <div class="text-xs font-black text-gray-900 dark:text-white uppercase truncate">
                    {{ t('detail_week_short', { week: workout.trainingWeek.weekNumber }) }}
                  </div>
                </div>
                <div
                  class="p-3 rounded-xl bg-gray-50 dark:bg-gray-950 border border-gray-100 dark:border-gray-800"
                >
                  <div class="text-[9px] font-black uppercase tracking-widest text-gray-400 mb-1">
                    {{ t('detail_focus') }}
                  </div>
                  <div class="text-xs font-black text-gray-900 dark:text-white uppercase truncate">
                    {{ workout.trainingWeek.focus || workout.trainingWeek.block.primaryFocus }}
                  </div>
                </div>
              </div>
            </div>
          </div>

          <!-- Extended Stats Grid -->
          <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-0 sm:gap-4">
            <div
              v-for="kpi in workoutKpis"
              :key="kpi.label"
              class="bg-white dark:bg-gray-900 p-5 rounded-none sm:rounded-xl border-x-0 sm:border-x border-y sm:border-y border-gray-100 dark:border-gray-800 shadow-none sm:shadow-sm overflow-hidden relative group hover:border-primary-300 dark:hover:border-primary-700 transition-all"
            >
              <div class="flex items-center justify-between mb-4">
                <div class="flex items-center gap-2">
                  <UIcon :name="kpi.icon" class="w-5 h-5" :class="kpi.iconColor" />
                  <span class="text-[10px] font-black uppercase text-gray-500 tracking-widest">{{
                    kpi.label
                  }}</span>
                </div>
                <div class="flex items-center gap-2">
                  <UButton
                    v-if="kpi.editable"
                    :aria-label="$t({ key: 'a11y_edit', ns: 'common' })"
                    color="neutral"
                    variant="ghost"
                    size="xs"
                    icon="i-heroicons-pencil-square"
                    class="rounded-full"
                    @click="
                      () => {
                        void kpi.onEdit?.()
                      }
                    "
                  />
                  <span
                    class="text-[9px] font-black uppercase tracking-widest px-2 py-0.5 rounded-full bg-gray-50 dark:bg-gray-950 border border-gray-100 dark:border-gray-800"
                    :class="kpi.statusColor"
                  >
                    {{ kpi.status }}
                  </span>
                </div>
              </div>

              <div class="flex items-baseline gap-1 mb-2">
                <span class="text-3xl font-black text-gray-900 dark:text-white tracking-tight">{{
                  kpi.actual
                }}</span>
                <span v-if="kpi.unit" class="text-xs font-bold text-gray-400 uppercase">{{
                  kpi.unit
                }}</span>
              </div>

              <div class="text-[10px] text-gray-400 font-bold uppercase tracking-widest">
                {{ kpi.detail }}
              </div>

              <div
                class="absolute bottom-0 left-0 h-0.5 bg-primary-500 w-full transform scale-x-0 group-hover:scale-x-100 transition-transform duration-300"
              />
            </div>
          </div>

          <div
            v-if="coachAdviceText"
            class="bg-blue-50 dark:bg-blue-900/20 rounded-none sm:rounded-xl p-6 border-y sm:border border-blue-100 dark:border-blue-800/50 shadow-none sm:shadow-sm"
          >
            <div class="flex flex-col gap-4">
              <div class="flex items-center justify-between gap-4">
                <div class="flex items-center gap-3">
                  <div class="p-2 bg-blue-100 dark:bg-blue-800 rounded-xl flex-shrink-0">
                    <UIcon
                      name="i-heroicons-chat-bubble-bottom-center-text"
                      class="w-6 h-6 text-blue-600 dark:text-blue-300"
                    />
                  </div>
                  <h3
                    class="text-[10px] font-black uppercase tracking-widest text-blue-900 dark:text-blue-100"
                  >
                    {{ t('detail_coach_advice') }}
                  </h3>
                </div>
              </div>

              <p
                class="text-base text-blue-800 dark:text-blue-200 italic break-words leading-relaxed font-medium whitespace-pre-wrap"
              >
                "{{ coachAdviceText }}"
              </p>
            </div>
          </div>

          <!-- Workout Visualization -->
          <div class="space-y-4">
            <h2 class="text-base font-black uppercase tracking-widest text-gray-400 px-4 sm:px-0">
              {{ t('detail_execution_plan') }}
            </h2>

            <component
              :is="getWorkoutComponent(workout.type)"
              v-if="workout.structuredWorkout"
              v-model:steps-tab="activeStepsTab"
              :workout="workout"
              :user-ftp="userFtp"
              :sport-settings="sportSettings"
              :generating="generating"
              :allow-edit="true"
              class="rounded-none sm:rounded-xl"
              @add-messages="openMessageModal"
              @view="openViewModal"
              @adjust="openAdjustModal"
              @save="handleSaveStructure"
              @regenerate="generateStructure"
            />

            <!-- No Structured Data -->
            <div
              v-else
              class="bg-white dark:bg-gray-900 rounded-none sm:rounded-xl shadow-none sm:shadow p-12 border-y sm:border border-gray-100 dark:border-gray-800"
            >
              <div class="text-center">
                <div
                  class="w-16 h-16 bg-gray-50 dark:bg-gray-800 rounded-full flex items-center justify-center mx-auto mb-4"
                >
                  <UIcon name="i-heroicons-chart-bar" class="w-8 h-8 text-gray-400" />
                </div>
                <h3 class="text-base font-black uppercase tracking-widest mb-2">
                  {{ t('detail_structure_pending') }}
                </h3>
                <p class="text-sm text-gray-500 mb-8 max-w-xs mx-auto">
                  {{ t('detail_structure_pending_desc') }}
                </p>
                <UButton
                  size="sm"
                  color="primary"
                  variant="solid"
                  class="font-black uppercase tracking-widest text-[10px]"
                  :loading="generating"
                  :disabled="generating"
                  @click="
                    () => {
                      void generateStructure()
                    }
                  "
                >
                  {{ generating ? t('detail_generating') : t('detail_build_structure') }}
                </UButton>
              </div>
            </div>
          </div>

          <!-- Coaching Messages Timeline -->
          <div v-if="workout.structuredWorkout?.messages?.length" class="space-y-4">
            <h2 class="text-base font-black uppercase tracking-widest text-gray-400 px-4 sm:px-0">
              {{ t('detail_coaching_cues') }}
            </h2>
            <WorkoutMessagesTimeline
              :workout="workout.structuredWorkout"
              class="rounded-none sm:rounded-xl shadow-none sm:shadow border-y sm:border border-gray-100 dark:border-gray-800"
            />
          </div>

          <!-- Nutrition & Fueling Prep -->
          <div v-if="nutritionEnabled" class="space-y-4">
            <h2 class="text-base font-black uppercase tracking-widest text-gray-400 px-4 sm:px-0">
              {{ t('detail_fueling_logistics') }}
            </h2>
            <NutritionPrepCard
              v-if="fuelingPlan"
              :fueling-plan="fuelingPlan"
              :fuel-state="fuelState"
              :is-gut-training="workout?.fuelingStrategy === 'HIGH_CARB_TEST' || fuelState === 3"
              :workout-intensity="workout?.workIntensity"
              :duration-sec="workout?.durationSec"
              :strategy-override="workout?.fuelingStrategy || null"
              :nutrition-settings="nutritionSettings"
              :can-edit-strategy="Boolean(workout?.id)"
              :updating-strategy="updatingFuelingStrategy"
              class="rounded-none sm:rounded-xl shadow-none sm:shadow border-y sm:border border-gray-100 dark:border-gray-800"
              @change-fueling-strategy="updateFuelingStrategy"
            />
          </div>

          <div v-if="generationExplanation" class="space-y-4">
            <h2 class="text-base font-black uppercase tracking-widest text-gray-400 px-4 sm:px-0">
              {{ t('detail_why_structure') }}
            </h2>
            <div
              class="bg-white dark:bg-gray-900 rounded-none sm:rounded-xl shadow-none sm:shadow p-6 border-y sm:border border-gray-100 dark:border-gray-800"
            >
              <div class="flex flex-col gap-4">
                <div class="flex flex-wrap items-center gap-2">
                  <UBadge
                    color="primary"
                    variant="soft"
                    size="sm"
                    class="font-black uppercase tracking-widest text-[10px]"
                  >
                    {{ generationExplanation.operationLabel }}
                  </UBadge>
                  <UBadge
                    v-if="generationExplanation.primaryMetricLabel"
                    color="neutral"
                    variant="soft"
                    size="sm"
                    class="font-black uppercase tracking-widest text-[10px]"
                  >
                    {{ generationExplanation.primaryMetricLabel }}
                  </UBadge>
                  <UBadge
                    v-if="generationExplanation.loadPreferenceLabel"
                    color="neutral"
                    variant="subtle"
                    size="sm"
                    class="font-black uppercase tracking-widest text-[10px]"
                  >
                    {{ generationExplanation.loadPreferenceLabel }}
                  </UBadge>
                </div>

                <p class="text-sm text-gray-700 dark:text-gray-300 leading-relaxed font-medium">
                  {{ generationExplanation.summary }}
                </p>

                <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div
                    v-for="item in generationExplanation.details"
                    :key="item.label"
                    class="p-3 rounded-xl bg-gray-50 dark:bg-gray-950 border border-gray-100 dark:border-gray-800"
                  >
                    <div class="text-[9px] font-black uppercase tracking-widest text-gray-400 mb-1">
                      {{ item.label }}
                    </div>
                    <div class="text-xs font-black text-gray-900 dark:text-white uppercase">
                      {{ item.value }}
                    </div>
                  </div>
                </div>

                <p
                  v-if="generationExplanation.note"
                  class="text-xs text-gray-500 dark:text-gray-400 leading-relaxed"
                >
                  {{ generationExplanation.note }}
                </p>

                <div
                  class="rounded-2xl border border-primary-200/70 dark:border-primary-900/70 bg-primary-50/80 dark:bg-primary-950/30 p-4"
                >
                  <div
                    class="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between sm:gap-6"
                  >
                    <div class="space-y-2">
                      <div
                        class="inline-flex items-center gap-2 text-[10px] font-black uppercase tracking-[0.2em] text-primary-600 dark:text-primary-400"
                      >
                        <UIcon name="i-heroicons-adjustments-horizontal" class="h-4 w-4" />
                        {{ t('detail_target_policy') }}
                      </div>
                      <p
                        class="text-sm font-medium leading-relaxed text-gray-700 dark:text-gray-300"
                      >
                        {{ generationExplanation.settingsPrompt }}
                      </p>
                    </div>

                    <div class="flex flex-col sm:flex-row gap-2 self-start">
                      <UButton
                        color="neutral"
                        variant="soft"
                        icon="i-heroicons-eye"
                        class="font-bold whitespace-nowrap"
                        @click="
                          () => {
                            void openViewModal()
                          }
                        "
                      >
                        {{ t('detail_view_generation') }}
                      </UButton>

                      <UButton
                        to="/profile/settings?tab=sports"
                        color="primary"
                        variant="solid"
                        icon="i-heroicons-arrow-top-right-on-square"
                        class="font-bold whitespace-nowrap"
                      >
                        {{ t('detail_open_sport_settings') }}
                      </UButton>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>

          <div
            v-if="llmUsageId"
            class="flex justify-end px-4 pt-6 sm:px-0 border-t border-gray-100 dark:border-gray-800"
          >
            <AiFeedback
              :llm-usage-id="llmUsageId"
              :initial-feedback="initialFeedback"
              :initial-feedback-text="initialFeedbackText"
            />
          </div>
        </div>

        <!-- Error State -->
        <div v-else class="text-center py-20">
          <UIcon
            name="i-heroicons-exclamation-circle"
            class="w-16 h-16 text-red-500 mx-auto mb-4"
          />
          <h3 class="text-xl font-semibold mb-2">
            {{
              loadError?.statusCode === 403
                ? t('detail_access_denied')
                : loadError?.statusCode === 404
                  ? t('detail_not_found')
                  : loadError
                    ? t('detail_load_failed')
                    : t('detail_not_found')
            }}
          </h3>
          <p class="text-muted mb-4">
            {{
              loadError?.statusCode === 403
                ? t('detail_no_permission')
                : loadError?.statusCode === 404
                  ? t('detail_missing')
                  : loadError?.message || t('detail_load_error')
            }}
          </p>
          <div class="flex items-center justify-center gap-3">
            <UButton
              v-if="loadError && loadError.statusCode !== 404"
              color="primary"
              @click="() => fetchWorkout()"
            >
              {{ t('detail_retry') }}
            </UButton>
            <UButton
              color="neutral"
              variant="outline"
              @click="
                () => {
                  void goBack()
                }
              "
              >{{ t('detail_go_back') }}</UButton
            >
          </div>
        </div>
      </div>
    </template>
  </UDashboardPanel>

  <!-- Modals -->
  <UModal
    v-if="showViewModal"
    v-model:open="showViewModal"
    :title="t('detail_view_title')"
    :description="t('detail_view_desc')"
  >
    <template #body>
      <div class="p-6 space-y-4">
        <UTabs v-model="viewTab" :items="viewTabs" />

        <div v-if="viewTab === 'intervals'" class="space-y-3">
          <div v-if="loadingViewPreview" class="space-y-2">
            <USkeleton class="h-4 w-full" />
            <USkeleton class="h-4 w-5/6" />
            <USkeleton class="h-4 w-2/3" />
          </div>
          <UAlert
            v-else-if="viewPreviewError"
            color="error"
            variant="soft"
            :title="viewPreviewError"
            icon="i-heroicons-exclamation-triangle"
          />
          <pre
            v-else
            class="text-xs whitespace-pre-wrap break-words max-h-[60vh] overflow-auto rounded-lg border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-900 p-3 text-gray-800 dark:text-gray-100"
            >{{ intervalsPreviewText || t('detail_no_description') }}</pre>
          <div class="flex justify-end">
            <UButton
              size="xs"
              color="neutral"
              variant="soft"
              icon="i-heroicons-clipboard-document"
              :disabled="!intervalsPreviewText"
              @click="
                () => {
                  void copyViewContent('intervals')
                }
              "
            >
              {{ t('detail_copy_text') }}
            </UButton>
          </div>
        </div>

        <div v-else class="space-y-3">
          <pre
            class="text-xs whitespace-pre-wrap break-words max-h-[60vh] overflow-auto rounded-lg border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-900 p-3 text-gray-800 dark:text-gray-100"
            >{{ plannedWorkoutRawJson }}</pre>
          <div class="flex justify-end">
            <UButton
              size="xs"
              color="neutral"
              variant="soft"
              icon="i-heroicons-clipboard-document"
              @click="
                () => {
                  void copyViewContent('raw')
                }
              "
            >
              {{ t('detail_copy_json') }}
            </UButton>
          </div>
        </div>
      </div>
    </template>
  </UModal>

  <UModal
    v-if="showAdjustModal"
    v-model:open="showAdjustModal"
    :title="t('detail_adjust_title')"
    :description="t('detail_adjust_desc')"
  >
    <template #body>
      <div class="p-6 flex flex-col gap-5">
        <div class="w-full">
          <label class="block text-sm font-medium mb-1.5 text-gray-700 dark:text-gray-200">{{
            t('detail_duration_minutes')
          }}</label>
          <UInput
            v-model.number="adjustForm.durationMinutes"
            type="number"
            step="5"
            class="w-full"
          />
        </div>

        <div class="w-full">
          <label class="block text-sm font-medium mb-1.5 text-gray-700 dark:text-gray-200">{{
            t('detail_intensity')
          }}</label>
          <USelect
            v-model="adjustForm.intensity"
            :items="['recovery', 'easy', 'moderate', 'hard', 'very_hard']"
            class="w-full"
          />
        </div>

        <div class="w-full">
          <label class="block text-sm font-medium mb-1.5 text-gray-700 dark:text-gray-200">{{
            t('detail_feedback')
          }}</label>
          <UTextarea
            v-model="adjustForm.feedback"
            :placeholder="t('detail_feedback_placeholder')"
            :rows="3"
            class="w-full"
          />
        </div>

        <div class="flex justify-end pt-2 gap-2">
          <UButton
            variant="ghost"
            @click="
              () => {
                showAdjustModal = false
              }
            "
            >{{ t('detail_cancel') }}</UButton
          >
          <UButton
            color="primary"
            :loading="adjusting"
            @click="
              () => {
                void submitAdjustment()
              }
            "
            >{{ t('detail_apply_changes') }}</UButton
          >
        </div>
      </div>
    </template>
  </UModal>

  <UModal
    v-if="showMessageModal"
    v-model:open="showMessageModal"
    :title="t('detail_messages_title')"
    :description="t('detail_messages_desc')"
  >
    <template #body>
      <div class="p-6 flex flex-col gap-5">
        <div class="w-full">
          <label class="block text-sm font-medium mb-1.5 text-gray-700 dark:text-gray-200">{{
            t('detail_coach_tone')
          }}</label>
          <USelect v-model="messageForm.tone" :items="toneOptions" class="w-full" />
        </div>

        <div class="w-full">
          <label class="block text-sm font-medium mb-1.5 text-gray-700 dark:text-gray-200">{{
            t('detail_additional_context')
          }}</label>
          <UTextarea
            v-model="messageForm.context"
            :placeholder="t('detail_context_placeholder')"
            :rows="3"
            class="w-full"
          />
        </div>

        <div class="flex justify-end pt-2 gap-2">
          <UButton
            variant="ghost"
            @click="
              () => {
                showMessageModal = false
              }
            "
            >{{ t('detail_cancel') }}</UButton
          >
          <UButton
            color="primary"
            :loading="generatingMessages"
            @click="
              () => {
                void submitMessages()
              }
            "
            >{{ t('detail_generate_messages') }}</UButton
          >
        </div>
      </div>
    </template>
  </UModal>

  <UModal
    v-if="showDownloadModal"
    v-model:open="showDownloadModal"
    :title="t('detail_download_title')"
    :description="t('detail_download_desc')"
  >
    <template #body>
      <div class="p-6 grid grid-cols-1 sm:grid-cols-2 gap-4">
        <UButton
          block
          color="primary"
          variant="soft"
          icon="i-heroicons-document-text"
          label="Zwift (.zwo)"
          @click="
            () => {
              void downloadWorkout('zwo')
            }
          "
        />
        <UButton
          block
          color="primary"
          variant="soft"
          icon="i-heroicons-cpu-chip"
          label="Garmin (.fit)"
          @click="
            () => {
              void downloadWorkout('fit')
            }
          "
        />
      </div>
    </template>
    <template #footer>
      <UButton
        :label="t('detail_close')"
        color="neutral"
        variant="ghost"
        @click="
          () => {
            showDownloadModal = false
          }
        "
      />
    </template>
  </UModal>

  <UModal
    v-if="showPublishModal"
    v-model:open="showPublishModal"
    :title="publishModalTitle"
    :description="
      hasMultiplePublishDestinations
        ? t('detail_publish_choose')
        : isLocalWorkout
          ? t('detail_publish_sync')
          : t('detail_publish_push')
    "
  >
    <template #body>
      <div class="space-y-4 p-6">
        <UAlert
          v-if="publishBlockedReason"
          color="warning"
          icon="i-heroicons-exclamation-triangle"
          :title="t('detail_publish_blocked')"
          :description="publishBlockedReason"
        />
        <UAlert
          v-else-if="settingsStalenessMessage"
          color="info"
          icon="i-heroicons-information-circle"
          :title="t('detail_settings_changed')"
          :description="settingsStalenessMessage"
        />
        <p class="text-sm text-gray-600 dark:text-gray-300">
          <template v-for="(part, index) in scheduledForParts" :key="index">
            <strong v-if="index === 1">{{ part }}</strong>
            <template v-else>{{ part }}</template>
          </template>
        </p>

        <!-- Stacked destinations stay fully visible when many integrations are connected. -->
        <div v-if="hasMultiplePublishDestinations" class="space-y-2">
          <p class="text-sm font-medium text-gray-900 dark:text-white">{{ t('detail_send_to') }}</p>
          <UButton
            block
            :label="isLocalWorkout ? 'Intervals.icu' : t('detail_update_intervals')"
            color="primary"
            :loading="publishing"
            :disabled="!canPublishWorkout"
            @click="
              () => {
                void publishWorkout()
              }
            "
          />
          <UButton
            v-if="rouvyConnected"
            block
            label="ROUVY"
            color="neutral"
            variant="outline"
            :loading="publishingRouvy"
            :disabled="!canPublishWorkout"
            @click="
              () => {
                void publishWorkoutToRouvy()
              }
            "
          />
          <UButton
            v-if="garminConnected"
            block
            label="Garmin Training"
            color="neutral"
            variant="outline"
            :loading="publishingGarminTraining"
            :disabled="!canPublishWorkout"
            @click="
              () => {
                void publishWorkoutToGarmin('training')
              }
            "
          />
          <p class="text-xs text-gray-500 dark:text-gray-400">
            {{ t('detail_publish_included') }}
          </p>
        </div>

        <div v-else class="rounded-lg bg-gray-50 p-4 text-sm dark:bg-gray-900">
          <ul class="list-inside list-disc space-y-1 text-gray-600 dark:text-gray-400">
            <li>
              {{ t(isLocalWorkout ? 'detail_intervals_included' : 'detail_intervals_updated') }}
            </li>
            <li>{{ t('detail_targets_synced') }}</li>
            <li>{{ t('detail_messages_added') }}</li>
          </ul>
        </div>
      </div>
    </template>
    <template #footer>
      <div class="flex w-full flex-wrap items-center justify-end gap-2">
        <UButton
          :label="t('detail_cancel')"
          color="neutral"
          variant="ghost"
          @click="
            () => {
              showPublishModal = false
            }
          "
        />
        <UButton
          v-if="!hasMultiplePublishDestinations"
          :label="isLocalWorkout ? t('detail_publish_workout') : t('detail_update_workout')"
          color="primary"
          :loading="publishing"
          :disabled="!canPublishWorkout"
          @click="
            () => {
              void publishWorkout()
            }
          "
        />
      </div>
    </template>
  </UModal>

  <UModal
    v-model:open="showEjectModal"
    :title="t('detail_eject_title')"
    :description="t('detail_eject_desc')"
  >
    <template #body>
      <div class="p-6 space-y-4">
        <div class="bg-yellow-50 dark:bg-yellow-900/20 p-4 rounded-lg flex items-start gap-3">
          <UIcon
            name="i-heroicons-exclamation-triangle"
            class="w-5 h-5 text-yellow-600 flex-shrink-0"
          />
          <div class="text-sm text-yellow-800 dark:text-yellow-200">
            <p class="font-medium">{{ t('detail_eject_warning') }}</p>
            <p class="mt-1">
              {{ t('detail_eject_explain') }}
            </p>
          </div>
        </div>
      </div>
    </template>
    <template #footer>
      <UButton
        :label="t('detail_eject_button')"
        color="error"
        :loading="ejecting"
        @click="
          () => {
            void ejectWorkout()
          }
        "
      />
    </template>
  </UModal>

  <UModal
    v-model:open="showDeleteModal"
    :title="t('detail_delete_title')"
    :description="t('detail_cannot_undo')"
  >
    <template #body>
      <div class="p-6 space-y-4">
        <div class="bg-red-50 dark:bg-red-900/20 p-4 rounded-lg flex items-start gap-3">
          <UIcon
            name="i-heroicons-exclamation-triangle"
            class="w-5 h-5 text-red-600 flex-shrink-0"
          />
          <div class="text-red-800 dark:text-red-200">
            <p class="font-medium">{{ t('detail_delete_confirm') }}</p>
            <p class="mt-1">
              {{ t('detail_delete_explain') }}
            </p>
          </div>
        </div>
      </div>
    </template>
    <template #footer>
      <div class="flex justify-end gap-2">
        <UButton
          :label="t('detail_cancel')"
          color="neutral"
          variant="ghost"
          @click="
            () => {
              showDeleteModal = false
            }
          "
        />
        <UButton
          :label="t('detail_delete_workout')"
          color="error"
          :loading="deleting"
          @click="
            () => {
              void deleteWorkout()
            }
          "
        />
      </div>
    </template>
  </UModal>

  <UModal
    v-model:open="isShareModalOpen"
    :title="t('detail_share_title')"
    :description="t('detail_share_desc')"
  >
    <template #body>
      <ShareAccessPanel
        :link="shareLink"
        :loading="generatingShareLink"
        :expiry-value="shareExpiryValue"
        :resource-label="t('detail_share_resource')"
        :share-title="
          workout?.title
            ? t('detail_share_text', { title: workout.title })
            : t('detail_share_fallback')
        "
        @update:expiry-value="shareExpiryValue = $event"
        @generate="generateShareLink"
        @copy="copyToClipboard"
      />
    </template>
    <template #footer>
      <UButton
        :label="t('detail_close')"
        color="neutral"
        variant="ghost"
        @click="
          () => {
            isShareModalOpen = false
          }
        "
      />
    </template>
  </UModal>

  <UModal
    v-if="showTimeModal"
    v-model:open="showTimeModal"
    :title="t('detail_set_schedule')"
    :description="t('detail_schedule_desc')"
  >
    <template #body>
      <div class="p-6 flex flex-col gap-5">
        <div class="w-full">
          <label class="block text-sm font-medium mb-1.5 text-gray-700 dark:text-gray-200">{{
            t('detail_scheduled_date')
          }}</label>
          <UInput v-model="timeForm.date" type="date" class="w-full" />
        </div>

        <div class="w-full">
          <label class="block text-sm font-medium mb-1.5 text-gray-700 dark:text-gray-200">{{
            t('detail_start_time')
          }}</label>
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
            >{{ t('detail_cancel') }}</UButton
          >
          <UButton
            color="primary"
            :loading="updatingTime"
            @click="
              () => {
                void submitTime()
              }
            "
            >{{ t('detail_update_schedule') }}</UButton
          >
        </div>
      </div>
    </template>
  </UModal>

  <UModal
    v-if="showTssModal"
    v-model:open="showTssModal"
    :title="t('detail_tss_title')"
    :description="t('detail_tss_desc')"
  >
    <template #body>
      <div class="p-6 flex flex-col gap-5">
        <div class="w-full">
          <label class="block text-sm font-medium mb-1.5 text-gray-700 dark:text-gray-200">{{
            t('detail_planned_tss')
          }}</label>
          <UInput v-model.number="tssForm.tss" type="number" min="0" step="1" class="w-full" />
          <p class="mt-2 text-xs text-gray-500 dark:text-gray-400">
            {{ t('detail_tss_help') }}
          </p>
        </div>

        <div class="flex justify-end pt-2 gap-2">
          <UButton
            variant="ghost"
            @click="
              () => {
                showTssModal = false
              }
            "
            >{{ t('detail_cancel') }}</UButton
          >
          <UButton
            color="primary"
            :loading="updatingTss"
            @click="
              () => {
                void submitTss()
              }
            "
            >{{ t('detail_update_tss') }}</UButton
          >
        </div>
      </div>
    </template>
  </UModal>

  <UModal
    v-if="showStructureModal"
    v-model:open="showStructureModal"
    :title="t('detail_structure_title')"
    :description="t('detail_structure_desc')"
    :ui="{ content: 'sm:max-w-2xl' }"
  >
    <template #body>
      <div class="p-6 flex flex-col gap-4">
        <div
          class="bg-blue-50 dark:bg-blue-900/20 p-3 rounded-lg text-xs text-blue-800 dark:text-blue-200"
        >
          <p class="font-bold mb-1 uppercase tracking-wider">{{ t('detail_format_tips') }}</p>
          <ul class="list-disc list-inside space-y-0.5 opacity-80">
            <li>{{ t('detail_tip_duration') }}</li>
            <li>{{ t('detail_tip_name') }}</li>
            <li>{{ t('detail_tip_repeats') }}</li>
            <li>{{ t('detail_tip_units') }}</li>
          </ul>
        </div>

        <UTextarea
          v-model="structureText"
          placeholder="- Warmup 10m 50%\n- 4x\n  - 1m 100%\n  - 1m 50%\n- Cooldown 5m 40%"
          :rows="12"
          autofocus
          class="font-mono text-sm"
        />

        <div class="flex justify-end pt-2 gap-2">
          <UButton
            variant="ghost"
            @click="
              () => {
                showStructureModal = false
              }
            "
            >{{ t('detail_cancel') }}</UButton
          >
          <UButton
            color="primary"
            :loading="isSavingStructure"
            @click="
              () => {
                void saveStructure()
              }
            "
            >{{ t('detail_save_structure') }}</UButton
          >
        </div>
      </div>
    </template>
  </UModal>

  <UModal
    v-model:open="showGenerationWarningModal"
    :title="t('detail_check_targets_title')"
    :description="t('detail_check_targets_desc')"
  >
    <template #body>
      <div class="p-6 space-y-4">
        <UAlert
          color="warning"
          variant="soft"
          icon="i-heroicons-exclamation-triangle"
          :title="t('detail_can_continue')"
          :description="t('detail_warning_only')"
        />

        <div class="rounded-xl border border-warning/30 bg-warning/5 p-4">
          <div class="text-sm font-semibold text-gray-900 dark:text-white">
            {{ generationWarningTitle }}
          </div>
          <div class="mt-3 space-y-2">
            <p
              v-for="issue in generationWarningIssues"
              :key="issue"
              class="text-sm leading-relaxed text-gray-700 dark:text-gray-300"
            >
              {{ issue }}
            </p>
          </div>
        </div>
      </div>
    </template>

    <template #footer>
      <div class="flex justify-end gap-2">
        <UButton
          color="neutral"
          variant="ghost"
          @click="
            () => {
              showGenerationWarningModal = false
            }
          "
        >
          {{ t('detail_go_back') }}
        </UButton>
        <UButton
          to="/profile/settings?tab=sports"
          color="neutral"
          variant="soft"
          icon="i-heroicons-arrow-top-right-on-square"
        >
          {{ t('detail_open_sport_settings') }}
        </UButton>
        <UButton
          color="warning"
          :loading="pendingStructureAction === 'adjust' ? adjusting : generating"
          @click="
            () => {
              void confirmStructureAction()
            }
          "
        >
          {{
            pendingStructureAction === 'adjust'
              ? t('detail_adjust_anyway')
              : t('detail_generate_anyway')
          }}
        </UButton>
      </div>
    </template>
  </UModal>
</template>

<script setup lang="ts">
  import WorkoutChart from '~/components/workouts/WorkoutChart.vue'
  import WorkoutMessagesTimeline from '~/components/workouts/WorkoutMessagesTimeline.vue'
  import WorkoutStepsEditor from '~/components/workouts/planned/WorkoutStepsEditor.vue'
  import RideView from '~/components/workouts/planned/RideView.vue'
  import RunView from '~/components/workouts/planned/RunView.vue'
  import SwimView from '~/components/workouts/planned/SwimView.vue'
  import StrengthView from '~/components/workouts/planned/StrengthView.vue'
  import TriggerMonitorButton from '~/components/dashboard/TriggerMonitorButton.vue'
  import { compareStructuredWorkouts } from '#shared/workout-structure-diff'
  import { useTranslate } from '@tolgee/vue'
  import { ACTIVE_STATUSES } from '~/utils/user-runs-client'
  import { downloadFile } from '~/utils/download-file'

  const { t } = useTranslate('planned-workout')
  const { formatLocalizedDate } = useLocalizedDate()

  definePageMeta({
    middleware: 'auth'
  })

  const route = useRoute()
  const router = useRouter()
  const toast = useToast()
  const { formatDateUTC, getUserLocalDate, timezone } = useFormat()
  const { trackWorkoutViewDetail } = useAnalytics()

  const loading = ref(true)
  const generating = ref(false)
  const adjusting = ref(false)
  const generatingMessages = ref(false)
  const showDeleteModal = ref(false)
  const deleting = ref(false)
  const showViewModal = ref(false)
  const showAdjustModal = ref(false)
  const showTimeModal = ref(false)
  const showTssModal = ref(false)
  const updatingTime = ref(false)
  const updatingTss = ref(false)
  const showMessageModal = ref(false)
  const showDownloadModal = ref(false)
  const showPublishModal = ref(false)
  const showFullDescription = ref(false)
  const showTrainingContextDetails = ref(false)
  const activeStepsTab = ref<'view' | 'edit'>('view')
  const adjustForm = reactive({
    durationMinutes: 60,
    intensity: 'moderate',
    feedback: ''
  })
  const timeForm = reactive({
    date: '',
    startTime: ''
  })
  const tssForm = reactive({
    tss: 0
  })
  const messageForm = reactive({
    tone: 'Motivational',
    context: ''
  })
  const workout = ref<any>(null)
  const { previousWorkout, nextWorkout } = usePlannedWorkoutNeighbors(
    computed(() => workout.value?.id)
  )
  const loadError = ref<{ statusCode?: number; message?: string } | null>(null)
  const userFtp = ref<number | undefined>(undefined)
  const llmUsageId = ref<string | undefined>(undefined)
  const initialFeedback = ref<string | null>(null)
  const initialFeedbackText = ref<string | null>(null)
  const dayNutrition = ref<any>(null)
  const nutritionSettings = ref<any>(null)
  const workoutFuelingPlan = ref<any>(null)
  const sportSettings = ref<any>(null)
  const settingsStaleness = ref<any>(null)
  const structureGenerationInFlight = ref(false)
  const workoutHasRenderableStructure = ref(true)

  const toneOptions = computed(() =>
    [
      ['Motivational', 'detail_tone_motivational'],
      ['Drill Sergeant', 'detail_tone_drill'],
      ['Technical', 'detail_tone_technical'],
      ['Funny', 'detail_tone_funny'],
      ['Supportive', 'detail_tone_supportive'],
      ['Stoic', 'detail_tone_stoic']
    ].map(([value, key]) => ({ value: value!, label: t.value(key!) }))
  )

  function formatScheduledDate(value: string | Date) {
    return formatLocalizedDate(value, {
      weekday: 'long',
      month: 'long',
      day: 'numeric',
      year: 'numeric',
      timeZone: 'UTC'
    })
  }

  // The translated sentence marks where the date is emphasised.
  const scheduledForParts = computed(() =>
    t
      .value('detail_scheduled_for', {
        date: workout.value?.date ? formatScheduledDate(workout.value.date) : ''
      })
      .split(/<\/?b>/)
  )

  function formatChangedField(field: string) {
    const keys: Record<string, string> = {
      name: 'detail_field_name',
      type: 'detail_field_type',
      duration: 'detail_field_duration',
      target: 'detail_field_target',
      missing_local: 'detail_field_missing_local',
      missing_remote: 'detail_field_missing_remote'
    }
    return keys[field] ? t.value(keys[field]) : field
  }

  const publishBlockedReason = computed(() => {
    if (!workout.value) return null
    if (workout.value.syncConflict) {
      return t.value('detail_blocked_conflict')
    }
    if (structureGenerationInFlight.value) {
      return t.value('detail_blocked_running')
    }
    if (!workoutHasRenderableStructure.value) {
      return t.value('detail_blocked_not_ready')
    }
    return null
  })

  const canPublishWorkout = computed(() => !publishBlockedReason.value)

  const settingsStalenessMessage = computed(() => {
    if (!settingsStaleness.value?.stale) return ''
    const labels: Record<string, string> = {
      profile_changed: t.value('detail_reason_profile'),
      ftp_changed: 'FTP',
      lthr_changed: 'LTHR',
      threshold_pace_changed: t.value('detail_reason_pace'),
      zones_changed: t.value('detail_reason_zones')
    }
    const changed = (settingsStaleness.value.reasons || [])
      .map((reason: string) => labels[reason] || reason)
      .join(', ')
    return changed ? t.value('detail_stale_message', { changed }) : ''
  })

  const structureConflictDiff = computed(() => {
    if (!workout.value?.syncConflict || !workout.value?.pendingRemoteStructuredWorkout) return null
    return compareStructuredWorkouts(
      workout.value.structuredWorkout,
      workout.value.pendingRemoteStructuredWorkout
    )
  })

  function formatConflictDuration(seconds: number) {
    if (!seconds) return '—'
    const m = Math.floor(seconds / 60)
    const s = seconds % 60
    return s ? `${m}m ${s}s` : `${m}m`
  }

  const updatingFuelingStrategy = ref(false)
  const savingToLibrary = ref(false)

  const fuelingPlan = computed(() => {
    if (workoutFuelingPlan.value?.windows?.length) return workoutFuelingPlan.value

    const dayPlan = dayNutrition.value?.fuelingPlan
    if (!dayPlan) return null

    const workoutId = workout.value?.id
    const windows = Array.isArray(dayPlan.windows) ? dayPlan.windows : []
    if (!workoutId || windows.length === 0) return dayPlan

    // Pre/post windows can serve a whole block of back-to-back sessions, so match on the full id
    // list when the plan provides one. Matching only plannedWorkoutId drops the shared pre window
    // from every session in the block except the first.
    const matchedWindows = windows.filter((w: any) => {
      const ids = Array.isArray(w?.plannedWorkoutIds) ? w.plannedWorkoutIds : []
      return ids.includes(workoutId) || w?.plannedWorkoutId === workoutId
    })
    if (matchedWindows.length === 0) return dayPlan

    return {
      ...dayPlan,
      windows: matchedWindows
    }
  })
  const fuelState = computed(() => {
    if (!fuelingPlan.value) return 1

    // The plan states this outright. Parsing it out of an intra-window description only worked
    // while every session had one; sessions that need no in-session carbs no longer do.
    const fromPlan = Number(
      fuelingPlan.value.dailyTotals?.fuelState ??
        dayNutrition.value?.fuelingPlan?.dailyTotals?.fuelState
    )
    if (Number.isFinite(fromPlan) && fromPlan >= 1) return fromPlan

    const intra = fuelingPlan.value.windows?.find((w: any) => w.type === 'INTRA_WORKOUT')
    if (intra?.description?.includes('State 3')) return 3
    if (intra?.description?.includes('State 2')) return 2
    return 1
  })

  // Background Task Monitoring
  const { refresh: refreshRuns } = useUserRuns()
  const { runs, onTaskCompleted, onTaskFailed } = useUserRunsState()
  const upgradeModal = useUpgradeModal()
  const STRUCTURE_TASK_IDENTIFIERS = new Set([
    'generate-structured-workout',
    'adjust-structured-workout'
  ])
  const STRUCTURE_TERMINAL_FAILURE_STATUSES = new Set([
    'FAILED',
    'TIMED_OUT',
    'CANCELED',
    'CRASHED',
    'SYSTEM_FAILURE'
  ])
  const structureFailureNotifiedIds = new Set<string>()
  const pageSetupTime = Date.now()
  const STRUCTURE_POLL_INTERVAL_MS = 3000
  const STRUCTURE_POLL_TIMEOUT_MS = 180_000
  let structurePollTimer: ReturnType<typeof setInterval> | null = null
  let structurePollStartedAt = 0

  function stopStructurePolling() {
    if (structurePollTimer) {
      clearInterval(structurePollTimer)
      structurePollTimer = null
    }
  }

  function isWaitingForStructure() {
    return Boolean(
      workout.value?.id &&
      !workout.value?.structuredWorkout &&
      (generating.value ||
        adjusting.value ||
        structureGenerationInFlight.value ||
        activeStructureRun.value)
    )
  }

  async function refreshWorkoutAfterStructureJob() {
    await fetchWorkout({ silent: true })
    generating.value = false
    adjusting.value = false
    stopStructurePolling()
  }

  function startStructurePolling() {
    if (structurePollTimer || !workout.value?.id) return

    structurePollStartedAt = Date.now()
    structurePollTimer = setInterval(async () => {
      if (!workout.value?.id) {
        stopStructurePolling()
        return
      }

      if (Date.now() - structurePollStartedAt > STRUCTURE_POLL_TIMEOUT_MS) {
        generating.value = false
        adjusting.value = false
        stopStructurePolling()
        return
      }

      await fetchWorkout({ silent: true })

      if (workout.value?.structuredWorkout) {
        generating.value = false
        adjusting.value = false
        stopStructurePolling()
        return
      }

      if (
        !structureGenerationInFlight.value &&
        !activeStructureRun.value &&
        (generating.value || adjusting.value)
      ) {
        generating.value = false
        adjusting.value = false
        stopStructurePolling()
      }
    }, STRUCTURE_POLL_INTERVAL_MS)
  }

  function ensureStructurePolling() {
    if (isWaitingForStructure()) {
      startStructurePolling()
    }
  }

  function isStructureRunForWorkout(
    run: { taskIdentifier?: string; tags?: string[] },
    workoutId?: string | null
  ) {
    if (!workoutId) return false
    return (
      STRUCTURE_TASK_IDENTIFIERS.has(run.taskIdentifier || '') &&
      Array.isArray(run.tags) &&
      run.tags.includes(`planned-workout:${workoutId}`)
    )
  }

  function extractStructureRunErrorMessage(run: { status?: string; error?: any }) {
    const err = run.error
    const message = typeof err === 'string' ? err.trim() : err?.message
    // The reasons of a rejected result are technical, and in English.
    if (/^Generated (structured )?workout /.test(message || '')) {
      return t.value('detail_generation_rejected')
    }
    if (message) return message
    if (run.status === 'TIMED_OUT') {
      return t.value('detail_toast_publish_timeout')
    }
    if (run.status === 'CANCELED') return t.value('detail_toast_canceled')
    return t.value('detail_toast_structure_failed')
  }

  function handleStructureRunFailure(run: {
    taskIdentifier?: string
    status?: string
    error?: any
  }) {
    if (run.taskIdentifier === 'adjust-structured-workout') {
      adjusting.value = false
      toast.add({
        title: t.value('detail_adjust_failed'),
        description: extractStructureRunErrorMessage(run),
        color: 'error'
      })
      return
    }

    generating.value = false
    toast.add({
      title: t.value('detail_generation_failed'),
      description: extractStructureRunErrorMessage(run),
      color: 'error'
    })
  }

  function handleQuotaError(
    error: any,
    featureTitle: string,
    featureDescription: string,
    operation: 'generate_structured_workout' = 'generate_structured_workout'
  ) {
    if (error.statusCode === 429 || error.message?.toLowerCase().includes('quota exceeded')) {
      void (async () => {
        const { showQuotaPaywall } = useQuotaPaywall()
        await showQuotaPaywall({
          operation,
          title: t.value('detail_usage_limit'),
          featureTitle,
          featureDescription: error.data?.message || featureDescription,
          reason: 'quota_exceeded'
        })
      })()
      return true
    }

    if (error.statusCode === 403 || error.message?.toLowerCase().includes('upgrade to pro')) {
      upgradeModal.show({
        title: t.value('detail_pro_feature'),
        featureTitle,
        featureDescription: error.data?.message || featureDescription,
        recommendedTier: 'pro'
      })
      return true
    }
    return false
  }

  const userStore = useUserStore()
  const nutritionEnabled = computed(
    () =>
      userStore.profile?.nutritionTrackingEnabled !== false &&
      userStore.user?.nutritionTrackingEnabled !== false
  )

  // Share functionality
  const isShareModalOpen = ref(false)
  const shareExpiryValue = ref('2592000')

  const { shareLink, generatingShareLink, generateShareLink } = useResourceShare(
    'PLANNED_WORKOUT',
    computed(() => workout.value?.id)
  )
  const publishing = ref(false)
  const publishingGarminTraining = ref(false)
  const publishingGarminCourse = ref(false)
  const publishingRouvy = ref(false)
  const garminConnected = ref(false)
  const rouvyConnected = ref(false)
  const publishModalTitle = computed(() => {
    if (garminConnected.value || rouvyConnected.value) return t.value('detail_publish_workout')
    return isLocalWorkout.value
      ? t.value('detail_publish_intervals')
      : t.value('detail_update_intervals')
  })
  const hasMultiplePublishDestinations = computed(
    () => garminConnected.value || rouvyConnected.value
  )

  function openPublishModal() {
    if (!canPublishWorkout.value) return
    showPublishModal.value = true
  }

  function publishToastDescription(response: any, fallback: string) {
    return response?.message || fallback
  }

  // Eject logic
  const showEjectModal = ref(false)
  const ejecting = ref(false)

  const showStructureModal = ref(false)
  const showGenerationWarningModal = ref(false)
  const structureText = ref('')
  const isSavingStructure = ref(false)
  const loadingViewPreview = ref(false)
  const intervalsPreviewText = ref('')
  const viewPreviewError = ref('')
  const viewTab = ref('intervals')
  const viewTabs = computed(() => [
    { label: 'Intervals.icu', value: 'intervals' },
    { label: t.value('detail_raw_json'), value: 'raw' }
  ])
  const plannedWorkoutRawJson = computed(() => JSON.stringify(workout.value || {}, null, 2))
  const generationWarningIssues = ref<string[]>([])
  const pendingStructureAction = ref<'generate' | 'adjust' | null>(null)

  const generationWarningTitle = computed(() => {
    const profileName =
      sportSettings.value?.name ||
      (Array.isArray(sportSettings.value?.types) && sportSettings.value.types.length > 0
        ? sportSettings.value.types.join(', ')
        : workout.value?.type || t.value('detail_sport_profile'))

    return t.value('detail_profile_settings', { name: profileName })
  })

  const secondaryMenuItems = computed(() => {
    const items = []

    // Edit Structure action
    if (workout.value) {
      items.push({
        label: t.value('detail_menu_edit_structure'),
        icon: 'i-heroicons-pencil',
        onSelect: () => {
          editStructure()
        }
      })
    }

    // Download action
    if (workout.value?.structuredWorkout) {
      items.push({
        label: t.value('detail_menu_download'),
        icon: 'i-heroicons-arrow-down-tray',
        onSelect: () => {
          showDownloadModal.value = true
        }
      })
    }

    // Eject action
    if (workout.value?.trainingWeekId) {
      items.push({
        label: t.value('detail_eject_title'),
        icon: 'i-heroicons-link-slash',
        onSelect: () => {
          showEjectModal.value = true
        }
      })
    }

    // Share action
    if (workout.value) {
      items.push({
        label: t.value('detail_share_title'),
        icon: 'i-heroicons-share',
        onSelect: () => {
          isShareModalOpen.value = true
        }
      })
    }

    // Delete action (always last, potentially in a separate group if we wanted)
    if (workout.value) {
      items.push({
        label: t.value('detail_menu_delete'),
        icon: 'i-heroicons-trash',
        color: 'error' as const,
        onSelect: () => {
          showDeleteModal.value = true
        }
      })
    }

    return [items]
  })

  // Listeners
  onTaskCompleted('generate-workout-messages', async (run) => {
    await fetchWorkout()
    generatingMessages.value = false
    toast.add({
      title: t.value('detail_messages_ready'),
      description: t.value('detail_messages_ready_desc'),
      color: 'success',
      icon: 'i-heroicons-chat-bubble-left-ellipsis'
    })
  })

  onTaskCompleted('adjust-structured-workout', async (run) => {
    if (!isStructureRunForWorkout(run, workout.value?.id)) return

    await fetchWorkout({ silent: true })
    adjusting.value = false
    stopStructurePolling()
    toast.add({
      title: t.value('detail_adjust_complete'),
      description: t.value('detail_adjust_complete_desc'),
      color: 'success',
      icon: 'i-heroicons-check-circle'
    })
  })

  onTaskCompleted('generate-structured-workout', async (run) => {
    if (!isStructureRunForWorkout(run, workout.value?.id)) return

    await fetchWorkout({ silent: true })
    generating.value = false
    stopStructurePolling()

    const output = run.output as any
    if (output?.skipped || output?.reason === 'FREE_TIER_LIMIT') {
      toast.add({
        title: t.value('detail_generation_skipped'),
        description: output?.message || t.value('detail_free_limit'),
        color: 'warning',
        icon: 'i-heroicons-exclamation-triangle'
      })
      return
    }
    if (output?.success === false) {
      if (output.reason === 'QUOTA_EXCEEDED') {
        handleQuotaError(
          { statusCode: 429, message: t.value('detail_quota_exceeded') },
          t.value('detail_structured_generation'),
          t.value('detail_quota_desc')
        )
      } else {
        toast.add({
          title: t.value('detail_generation_failed'),
          description: output.error || t.value('detail_ai_failed'),
          color: 'error'
        })
      }
      return
    }

    toast.add({
      title: t.value('detail_structure_generated'),
      description: t.value('detail_structure_ready'),
      color: 'success',
      icon: 'i-heroicons-check-circle'
    })
  })

  onTaskFailed('adjust-structured-workout', async (run) => {
    if (!isStructureRunForWorkout(run, workout.value?.id)) return
    handleStructureRunFailure(run)
  })

  onTaskFailed('generate-structured-workout', async (run) => {
    if (!isStructureRunForWorkout(run, workout.value?.id)) return
    handleStructureRunFailure(run)
  })

  watch(
    runs,
    (newRuns) => {
      const workoutId = workout.value?.id
      if (!workoutId) return

      for (const run of newRuns) {
        if (!isStructureRunForWorkout(run, workoutId)) continue
        if (run.status === 'FAILED') continue
        if (!STRUCTURE_TERMINAL_FAILURE_STATUSES.has(run.status)) continue
        if (structureFailureNotifiedIds.has(run.id)) continue

        const finishedTime = run.finishedAt ? new Date(run.finishedAt).getTime() : 0
        const isRecentFailure = finishedTime > pageSetupTime - 2000
        const isLoading = generating.value || adjusting.value
        if (!isRecentFailure && !isLoading) {
          structureFailureNotifiedIds.add(run.id)
          continue
        }

        structureFailureNotifiedIds.add(run.id)
        handleStructureRunFailure(run)
      }
    },
    { deep: true }
  )

  const isLocalWorkout = computed(() => {
    if (!workout.value) return false
    // Show publish if explicitly marked as LOCAL_ONLY, PENDING, FAILED
    // OR if externalId looks like a generated one (starts with ai_gen_ or ai-gen-)
    // OR if syncStatus is missing but externalId is generated
    return (
      workout.value.syncStatus !== 'SYNCED' ||
      (workout.value.externalId &&
        (workout.value.externalId.startsWith('ai_gen_') ||
          workout.value.externalId.startsWith('ai-gen-')))
    )
  })

  const descriptionTooLong = computed(() => {
    const description = workout.value?.description
    return typeof description === 'string' && description.length > 180
  })

  const trainingContextSummary = computed(() => {
    const week = workout.value?.trainingWeek
    if (!week) return ''

    const planLabel =
      week.block?.plan?.goal?.title || week.block?.plan?.name || t.value('detail_general_plan')
    const blockLabel = week.block?.name || t.value('detail_no_block')
    const weekLabel = week.weekNumber
      ? t.value('detail_week_number', { week: week.weekNumber })
      : null
    const focusLabel = week.focus || week.block?.primaryFocus || t.value('detail_no_focus')

    return [planLabel, blockLabel, weekLabel, focusLabel].filter(Boolean).join(' • ')
  })

  const coachAdviceText = computed(() => {
    const structuredAdvice = workout.value?.structuredWorkout?.coachInstructions
    if (typeof structuredAdvice === 'string' && structuredAdvice.trim().length) {
      return structuredAdvice.trim()
    }

    const topLevelAdvice = workout.value?.coachInstructions
    if (typeof topLevelAdvice === 'string' && topLevelAdvice.trim().length) {
      return topLevelAdvice.trim()
    }

    return ''
  })

  const activeStructureRun = computed(() => {
    const workoutId = workout.value?.id
    if (!workoutId) return null

    return (
      runs.value.find((run) => {
        return (
          STRUCTURE_TASK_IDENTIFIERS.has(run.taskIdentifier) &&
          ACTIVE_STATUSES.includes(run.status) &&
          Array.isArray(run.tags) &&
          run.tags.includes(`planned-workout:${workoutId}`)
        )
      }) || null
    )
  })

  watch(
    activeStructureRun,
    (run, previousRun) => {
      if (run) {
        if (run.taskIdentifier === 'adjust-structured-workout') {
          adjusting.value = true
          generating.value = false
        } else {
          generating.value = true
          adjusting.value = false
        }
        startStructurePolling()
        return
      }

      if (previousRun && (generating.value || adjusting.value)) {
        void refreshWorkoutAfterStructureJob()
      }
    },
    { immediate: true }
  )

  const structureJobStatusLabel = computed(() => {
    const taskIdentifier = activeStructureRun.value?.taskIdentifier
    if (!taskIdentifier) return null
    if (taskIdentifier === 'adjust-structured-workout')
      return t.value('detail_structure_update_running')
    return t.value('detail_structure_generation_running')
  })

  const displayDuration = computed(() => {
    if (workout.value?.durationSec) return workout.value.durationSec
    // Fallback to structured workout total duration if available
    if (workout.value?.structuredWorkout?.steps) {
      return workout.value.structuredWorkout.steps.reduce(
        (sum: number, step: any) => sum + (step.durationSeconds || step.duration || 0),
        0
      )
    }
    return 0
  })

  const displayTss = computed(() => {
    if (workout.value?.tss) return workout.value.tss
    // TSS calculation from structure is complex without user FTP, so we might just leave it 0 or try to estimate
    // For now, just return 0 if null
    return 0
  })

  const workoutKpis = computed(() => {
    const durationMin = Math.round(displayDuration.value / 60)
    const rawIntensity = workout.value?.workIntensity || 0
    const intensity = rawIntensity > 5 ? rawIntensity / 100 : rawIntensity
    const fallbackTssFromIntensity =
      displayDuration.value > 0 && intensity > 0
        ? (displayDuration.value * intensity * intensity * 100) / 3600
        : 0
    const tssValue = Number(displayTss.value || 0)
    const tss = Math.round(tssValue > 5000 ? fallbackTssFromIntensity : tssValue)
    const intensityPct = Math.round(intensity * 100)

    return [
      {
        label: t.value('detail_col_duration'),
        actual: formatDuration(displayDuration.value),
        unit: '',
        icon: 'i-heroicons-clock',
        iconColor: 'text-primary-500',
        status: getDurationBand(durationMin),
        statusColor: 'text-primary-500',
        detail: t.value('detail_kpi_session_length')
      },
      {
        label: t.value('detail_kpi_stress'),
        actual: tss,
        unit: '',
        icon: 'i-heroicons-bolt',
        iconColor: 'text-amber-500',
        status: getTssBand(tss),
        statusColor: getTssBandColor(tss),
        detail: t.value('detail_kpi_tss_detail'),
        editable: true,
        onEdit: openTssModal
      },
      {
        label: t.value('detail_intensity'),
        actual: intensityPct,
        unit: '%',
        icon: 'i-heroicons-fire',
        iconColor: 'text-green-500',
        status: getIntensityBand(intensity),
        statusColor: getIntensityBandColor(intensity),
        detail: t.value('detail_kpi_if', { value: intensity.toFixed(2) })
      }
    ]
  })

  function formatInlineMetricLabel(metric: string) {
    const keys: Record<string, string> = {
      heartRate: 'detail_metric_hr_inline',
      pace: 'detail_metric_pace_inline',
      power: 'detail_metric_power_inline',
      rpe: 'detail_metric_rpe_inline'
    }
    return keys[metric] ? t.value(keys[metric]) : metric
  }

  function formatMetricLabel(metric?: string | null) {
    switch (metric) {
      case 'heartRate':
        return t.value('detail_metric_hr_first')
      case 'pace':
        return t.value('detail_metric_pace_first')
      case 'power':
        return t.value('detail_metric_power_first')
      case 'rpe':
        return t.value('detail_metric_rpe_first')
      default:
        return null
    }
  }

  function formatLoadPreferenceLabel(loadPreference?: string | null) {
    if (!loadPreference) return null
    return String(loadPreference)
      .split('_')
      .map((token) => {
        if (token === 'HR') return 'HR'
        if (token === 'PACE') return t.value('detail_load_pace')
        if (token === 'POWER') return t.value('detail_load_power')
        if (token === 'RPE') return 'RPE'
        return token
      })
      .join(' -> ')
  }

  function formatOperationLabel(operation?: string | null) {
    if (operation === 'adjust') return t.value('detail_op_adjusted')
    if (operation === 'generate') return t.value('detail_op_generated')
    return t.value('detail_op_structured')
  }

  function formatSportLabel(value?: string | null) {
    if (!value) return t.value('detail_this_sport')
    const keys: Record<string, string> = {
      Ride: 'detail_sport_ride',
      VirtualRide: 'detail_sport_virtualride',
      Run: 'detail_sport_run',
      Swim: 'detail_sport_swim',
      Gym: 'detail_sport_gym',
      WeightTraining: 'detail_sport_weighttraining'
    }
    if (keys[value]) return t.value(keys[value])
    return String(value).replace(/[_-]+/g, ' ').trim().toLowerCase()
  }

  function formatContextValue(value?: string | null) {
    if (!value) return null
    return String(value).replace(/[_-]+/g, ' ').trim()
  }

  function formatGeneratedAt(value?: string | null) {
    if (!value) return null
    const date = new Date(value)
    if (Number.isNaN(date.getTime())) return null
    return formatLocalizedDate(date, {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit'
    })
  }

  const generationExplanation = computed(() => {
    const plannedWorkout = workout.value
    const context = workout.value?.lastGenerationContext
    const snapshot =
      workout.value?.lastGenerationSettingsSnapshot || workout.value?.createdFromSettingsSnapshot

    if (!plannedWorkout?.structuredWorkout && !context && !snapshot) return null

    const operation = context?.operation || null
    const primaryMetric =
      context?.targeting?.targetPolicy?.primaryMetric ||
      snapshot?.targetPolicy?.primaryMetric ||
      null
    const loadPreference = context?.targeting?.loadPreference || snapshot?.loadPreference || null
    const generatedAt = formatGeneratedAt(context?.generatedAt)
    const model = context?.model || null
    const generatorMode = context?.generatorMode || null
    const goal = formatContextValue(context?.context?.goal)
    const phase = formatContextValue(context?.context?.phase)
    const focus = formatContextValue(context?.context?.focus)
    const feedback = formatContextValue(context?.adjustments?.feedback)
    const sportLabel = formatSportLabel(plannedWorkout?.type)
    const details = []

    if (generatedAt) details.push({ label: t.value('detail_info_last_build'), value: generatedAt })
    if (goal) details.push({ label: t.value('detail_info_goal'), value: goal })
    if (phase) details.push({ label: t.value('detail_info_phase'), value: phase })
    if (focus) details.push({ label: t.value('detail_focus'), value: focus })
    if (generatorMode === 'draft_json_v1') {
      details.push({
        label: t.value('detail_info_build_path'),
        value: t.value('detail_path_compact')
      })
    } else if (generatorMode === 'legacy_json') {
      details.push({
        label: t.value('detail_info_build_path'),
        value: t.value('detail_path_legacy')
      })
    }

    const operationLabel = formatOperationLabel(operation)
    const primaryMetricLabel = formatMetricLabel(primaryMetric)
    const loadPreferenceLabel = formatLoadPreferenceLabel(loadPreference)

    let summary = t.value('detail_summary_default')
    if (operation === 'adjust') {
      summary = t.value('detail_summary_adjust')
    } else if (operation === 'generate') {
      summary = t.value('detail_summary_generate')
    }

    if (primaryMetricLabel && loadPreferenceLabel) {
      summary += t.value('detail_summary_targets', {
        priority: loadPreferenceLabel,
        metric: formatInlineMetricLabel(primaryMetric)
      })
    } else if (!context && !snapshot) {
      summary = t.value('detail_summary_imported')
    }

    const settingsPrompt = primaryMetricLabel
      ? t.value('detail_prompt_policy', {
          sport: sportLabel,
          metric: formatInlineMetricLabel(primaryMetric)
        })
      : t.value('detail_prompt_default', { sport: sportLabel })

    let note = null
    if (feedback) {
      note = t.value('detail_note_adjustment', { feedback })
    } else if (model) {
      note = t.value('detail_note_model', { model })
    } else if (
      !context &&
      !snapshot &&
      plannedWorkout?.lastStructureEditSource === 'REMOTE_IMPORT'
    ) {
      note = t.value('detail_note_imported')
    }

    return {
      operationLabel,
      primaryMetricLabel,
      loadPreferenceLabel,
      summary,
      details,
      note,
      settingsPrompt
    }
  })

  function getDurationBand(minutes: number) {
    if (minutes >= 180) return t.value('detail_band_very_long')
    if (minutes >= 120) return t.value('detail_band_long')
    if (minutes >= 75) return t.value('detail_band_medium')
    return t.value('detail_band_short')
  }

  function getTssBand(tss: number) {
    if (tss >= 110) return t.value('detail_band_very_hard')
    if (tss >= 80) return t.value('detail_band_hard')
    if (tss >= 50) return t.value('detail_band_moderate')
    return t.value('detail_band_easy')
  }

  function getTssBandColor(tss: number) {
    if (tss >= 110) return 'text-red-500'
    if (tss >= 80) return 'text-orange-500'
    if (tss >= 50) return 'text-amber-500'
    return 'text-green-500'
  }

  function getIntensityBand(intensity: number) {
    if (intensity >= 0.9) return t.value('detail_band_very_hard')
    if (intensity >= 0.8) return t.value('detail_band_hard')
    if (intensity >= 0.65) return t.value('detail_band_moderate')
    return t.value('detail_band_easy')
  }

  function getIntensityBandColor(intensity: number) {
    if (intensity >= 0.9) return 'text-red-500'
    if (intensity >= 0.8) return 'text-orange-500'
    if (intensity >= 0.65) return 'text-amber-500'
    return 'text-green-500'
  }

  async function deleteWorkout() {
    if (!workout.value?.id) return
    deleting.value = true
    try {
      await ($fetch as any)(`/api/planned-workouts/${workout.value.id}`, {
        method: 'DELETE'
      })
      toast.add({
        title: t.value('detail_toast_deleted'),
        description: t.value('detail_toast_deleted_desc'),
        color: 'success'
      })
      showDeleteModal.value = false
      router.push('/activities') // Or wherever appropriate
    } catch (error: any) {
      toast.add({
        title: t.value('detail_toast_delete_failed'),
        description: error.data?.message || t.value('detail_toast_delete_failed_desc'),
        color: 'error'
      })
    } finally {
      deleting.value = false
    }
  }

  async function publishWorkout() {
    if (!workout.value?.id || !canPublishWorkout.value) return

    publishing.value = true
    try {
      const response: any = await ($fetch as any)(
        `/api/workouts/planned/${workout.value.id}/publish`,
        {
          method: 'POST'
        }
      )

      // Update local state
      if (response.success && response.workout) {
        workout.value = response.workout
        showPublishModal.value = false

        toast.add({
          title: t.value('detail_toast_published'),
          description: publishToastDescription(
            response,
            t.value('detail_toast_published_intervals')
          ),
          color: response.warnings?.settings_staleness?.stale ? 'warning' : 'success'
        })
      }
    } catch (error: any) {
      console.error('Failed to publish workout:', error)
      toast.add({
        title: t.value('detail_toast_publish_failed'),
        description: error.data?.message || t.value('detail_toast_publish_intervals_failed'),
        color: 'error'
      })
    } finally {
      publishing.value = false
    }
  }

  async function fetchIntegrationStatus() {
    try {
      const data: any = await ($fetch as any)('/api/integrations/status')
      const integrations = Array.isArray(data?.integrations) ? data.integrations : []
      garminConnected.value = integrations.some(
        (integration: any) => integration.provider === 'garmin'
      )
      rouvyConnected.value = integrations.some(
        (integration: any) => integration.provider === 'rouvy'
      )
    } catch (error) {
      console.error('Failed to fetch integration status', error)
      garminConnected.value = false
      rouvyConnected.value = false
    }
  }

  async function publishWorkoutToRouvy() {
    if (!workout.value?.id || !rouvyConnected.value || !canPublishWorkout.value) return

    publishingRouvy.value = true
    try {
      const response: any = await ($fetch as any)(
        `/api/workouts/planned/${workout.value.id}/publish`,
        {
          method: 'POST',
          body: { provider: 'rouvy' }
        }
      )

      if (response.success && response.workout) {
        workout.value = response.workout
        showPublishModal.value = false

        toast.add({
          title: t.value('detail_toast_published'),
          description: publishToastDescription(response, t.value('detail_toast_published_rouvy')),
          color: response.warnings?.settings_staleness?.stale ? 'warning' : 'success'
        })
      }
    } catch (error: any) {
      console.error('Failed to publish workout to ROUVY:', error)
      toast.add({
        title: t.value('detail_toast_publish_failed'),
        description: error.data?.message || t.value('detail_toast_publish_rouvy_failed'),
        color: 'error'
      })
    } finally {
      publishingRouvy.value = false
    }
  }

  async function publishWorkoutToGarmin(destination: 'training' | 'course') {
    if (!workout.value?.id || !garminConnected.value || !canPublishWorkout.value) return

    const isTraining = destination === 'training'
    if (isTraining) publishingGarminTraining.value = true
    else publishingGarminCourse.value = true

    try {
      const response: any = await ($fetch as any)(
        `/api/workouts/planned/${workout.value.id}/publish-garmin`,
        {
          method: 'POST',
          body: { destination }
        }
      )

      if (response?.success) {
        showPublishModal.value = false
        toast.add({
          title: t.value('detail_toast_published'),
          description: publishToastDescription(
            response,
            destination === 'training'
              ? t.value('detail_toast_published_garmin')
              : t.value('detail_toast_published_course')
          ),
          color: response.warnings?.settings_staleness?.stale ? 'warning' : 'success'
        })
      }
    } catch (error: any) {
      console.error('Failed to publish workout to Garmin:', error)
      toast.add({
        title: t.value('detail_toast_publish_failed'),
        description: error.data?.message || t.value('detail_toast_publish_garmin_failed'),
        color: 'error'
      })
    } finally {
      if (isTraining) publishingGarminTraining.value = false
      else publishingGarminCourse.value = false
    }
  }

  async function ejectWorkout() {
    if (!workout.value?.id) return
    ejecting.value = true
    try {
      await ($fetch as any)(`/api/workouts/planned/${workout.value.id}/unlink`, {
        method: 'POST'
      })

      // Update local state
      workout.value.trainingWeekId = null
      workout.value.trainingWeek = null // Clear relationship data in UI

      showEjectModal.value = false
      toast.add({
        title: t.value('detail_toast_ejected'),
        description: t.value('detail_toast_ejected_desc'),
        color: 'success'
      })
    } catch (error: any) {
      toast.add({
        title: t.value('detail_toast_eject_failed'),
        description: error.data?.message || t.value('detail_toast_eject_error'),
        color: 'error'
      })
    } finally {
      ejecting.value = false
    }
  }

  async function downloadWorkout(format: string) {
    if (!workout.value?.id) return
    try {
      await downloadFile(`/api/workouts/planned/${workout.value.id}/download/${format}`)
    } catch (error: any) {
      toast.add({
        title: t.value('detail_toast_download_failed'),
        description: error?.message || t.value('detail_toast_download_failed_desc'),
        color: 'error'
      })
    }
  }

  async function editStructure() {
    if (!workout.value) return
    structureText.value = ''
    showStructureModal.value = true
    try {
      const response = (await ($fetch as any)(
        `/api/workouts/planned/${workout.value.id}/intervals-preview`
      )) as { intervalsDescription: string }
      structureText.value = response?.intervalsDescription || ''
    } catch (error: any) {
      toast.add({
        title: t.value('detail_toast_preview_failed'),
        description: error?.data?.message || t.value('detail_toast_preview_failed_desc'),
        color: 'error'
      })
      // Fallback to the existing structured text if preview fails
      structureText.value = ''
    }
  }

  async function saveStructure() {
    if (!workout.value?.id) return
    isSavingStructure.value = true
    try {
      await ($fetch as any)(`/api/workouts/planned/${workout.value.id}/structure`, {
        method: 'PATCH',
        body: { text: structureText.value }
      })
      toast.add({
        title: t.value('detail_toast_structure_updated'),
        description: t.value('detail_toast_structure_updated_desc'),
        color: 'success'
      })
      showStructureModal.value = false
      // Refresh workout data
      await Promise.all([fetchWorkout(), fetchIntegrationStatus()])
    } catch (error: any) {
      toast.add({
        title: t.value('detail_toast_update_failed'),
        description: error.data?.message || t.value('detail_toast_structure_update_failed'),
        color: 'error'
      })
    } finally {
      isSavingStructure.value = false
    }
  }

  async function handleSaveStructure(payload: any) {
    if (!workout.value?.id) return
    isSavingStructure.value = true
    try {
      const isStrength = ['Gym', 'WeightTraining'].includes(String(workout.value?.type || ''))
      await ($fetch as any)(`/api/workouts/planned/${workout.value.id}/structure`, {
        method: 'PATCH',
        body: isStrength ? payload : { steps: payload }
      })
      toast.add({
        title: t.value('detail_toast_structure_updated'),
        description: t.value('detail_toast_changes_saved'),
        color: 'success'
      })
      activeStepsTab.value = 'view'
      await fetchWorkout()
    } catch (error: any) {
      toast.add({
        title: t.value('detail_toast_save_failed'),
        description: error.data?.message || t.value('detail_toast_save_failed_desc'),
        color: 'error'
      })
    } finally {
      isSavingStructure.value = false
    }
  }

  const copyToClipboard = () => {
    if (!shareLink.value) return

    navigator.clipboard.writeText(shareLink.value)
    toast.add({
      title: t.value('detail_toast_copied'),
      description: t.value('detail_toast_share_copied'),
      color: 'success'
    })
  }

  watch(isShareModalOpen, (newValue) => {
    if (newValue && !shareLink.value) {
      generateShareLink()
    }
  })

  async function fetchWorkout(options: { silent?: boolean } = {}) {
    if (!options.silent) {
      loading.value = true
    }
    loadError.value = null
    if (!options.silent) {
      workoutFuelingPlan.value = null
      dayNutrition.value = null
      nutritionSettings.value = null
    }
    try {
      const data: any = await ($fetch as any)(`/api/workouts/planned/${route.params.id}`)
      workout.value = data.workout
      userFtp.value = data.userFtp
      llmUsageId.value = data.llmUsageId
      initialFeedback.value = data.initialFeedback
      initialFeedbackText.value = data.initialFeedbackText
      sportSettings.value = data.sportSettings
      settingsStaleness.value = data.settingsStaleness
      structureGenerationInFlight.value = Boolean(data.structureGenerationInFlight)
      workoutHasRenderableStructure.value = data.hasRenderableStructure !== false

      // Fetch nutrition for the workout date
      if (!options.silent && nutritionEnabled.value && workout.value?.date) {
        try {
          const dateStr = formatDateUTC(new Date(workout.value.date), 'yyyy-MM-dd')
          const [nData, sData, wFueling] = (await Promise.all([
            ($fetch as any)(`/api/nutrition/${dateStr}`),
            ($fetch as any)('/api/profile/nutrition'),
            ($fetch as any)(`/api/workouts/planned/${workout.value.id}/fueling`)
          ])) as [any, any, any]

          if (nData) {
            dayNutrition.value = nData
          }
          if (sData) {
            nutritionSettings.value = sData.settings
          }
          if (wFueling?.fuelingPlan) {
            workoutFuelingPlan.value = wFueling.fuelingPlan
          }
        } catch (e) {
          console.error('Failed to fetch nutrition or settings for workout date', e)
        }
      }

      // Init form
      if (!options.silent && workout.value) {
        showFullDescription.value = false
        showTrainingContextDetails.value = false
        adjustForm.durationMinutes = Math.round(workout.value.durationSec / 60)
        adjustForm.intensity =
          workout.value.workIntensity > 0.8
            ? 'hard'
            : workout.value.workIntensity > 0.6
              ? 'moderate'
              : 'easy'
      }

      if (structureGenerationInFlight.value && !workout.value?.structuredWorkout) {
        generating.value = true
      }

      ensureStructurePolling()
    } catch (error) {
      console.error('Failed to fetch workout', error)
      workout.value = null
      const statusCode = (error as any)?.statusCode || (error as any)?.data?.statusCode
      const message = (error as any)?.data?.message || (error as any)?.message
      loadError.value = { statusCode, message }
    } finally {
      if (!options.silent) {
        loading.value = false
      }
    }
  }

  function openAdjustModal() {
    adjustForm.feedback = ''
    if (workout.value) {
      adjustForm.durationMinutes = Math.round(workout.value.durationSec / 60)
      // approximate intensity mapping
      const i = workout.value.workIntensity || 0.7
      adjustForm.intensity =
        i > 0.9
          ? 'very_hard'
          : i > 0.8
            ? 'hard'
            : i > 0.6
              ? 'moderate'
              : i > 0.4
                ? 'easy'
                : 'recovery'
    }
    showAdjustModal.value = true
  }

  async function resolveStructureConflict(
    resolution: 'keep_local' | 'accept_remote' | 'regenerate'
  ) {
    if (!workout.value?.id) return
    try {
      await $fetch<any, string & {}>(`/api/workouts/planned/${workout.value.id}/conflict`, {
        method: 'POST',
        body: { resolution }
      })
      toast.add({
        title:
          resolution === 'regenerate'
            ? t.value('detail_toast_regeneration_started')
            : t.value('detail_toast_conflict_resolved'),
        color: 'success'
      })
      await fetchWorkout()
    } catch (error: any) {
      toast.add({
        title: t.value('detail_toast_conflict_failed'),
        description: error?.data?.message || error?.message,
        color: 'error'
      })
    }
  }

  async function openViewModal() {
    showViewModal.value = true
    viewTab.value = 'intervals'
    intervalsPreviewText.value = ''
    viewPreviewError.value = ''

    if (!workout.value?.id || !workout.value?.structuredWorkout) {
      intervalsPreviewText.value = ''
      return
    }

    loadingViewPreview.value = true
    try {
      const response = (await ($fetch as any)(
        `/api/workouts/planned/${workout.value.id}/intervals-preview`
      )) as { intervalsDescription: string }
      intervalsPreviewText.value = response?.intervalsDescription || ''
    } catch (error: any) {
      viewPreviewError.value = error?.data?.message || t.value('detail_preview_load_failed')
    } finally {
      loadingViewPreview.value = false
    }
  }

  async function copyViewContent(kind: 'intervals' | 'raw') {
    const text = kind === 'intervals' ? intervalsPreviewText.value : plannedWorkoutRawJson.value
    if (!text) return
    try {
      await navigator.clipboard.writeText(text)
      toast.add({
        title:
          kind === 'intervals'
            ? t.value('detail_toast_text_copied')
            : t.value('detail_toast_json_copied'),
        description:
          kind === 'intervals'
            ? t.value('detail_toast_text_copied_desc')
            : t.value('detail_toast_json_copied_desc'),
        color: 'success'
      })
    } catch {
      toast.add({
        title: t.value('detail_toast_copy_failed'),
        description: t.value('detail_toast_copy_failed_desc'),
        color: 'error'
      })
    }
  }

  function openTimeModal() {
    timeForm.date = workout.value?.date ? formatDateUTC(workout.value.date, 'yyyy-MM-dd') : ''
    timeForm.startTime = workout.value?.startTime || ''
    showTimeModal.value = true
  }

  function openTssModal() {
    tssForm.tss = Number(workout.value?.tss || 0)
    showTssModal.value = true
  }

  async function submitTime() {
    if (!workout.value?.id) return
    updatingTime.value = true
    try {
      const response = (await ($fetch as any)(`/api/planned-workouts/${workout.value.id}`, {
        method: 'PATCH',
        body: { date: timeForm.date, startTime: timeForm.startTime }
      })) as { workout?: any }
      workout.value.date = response?.workout?.date || workout.value.date
      workout.value.startTime = response?.workout?.startTime || timeForm.startTime
      toast.add({
        title: t.value('detail_toast_schedule_updated'),
        description: t.value('detail_toast_schedule_updated_desc'),
        color: 'success'
      })
      showTimeModal.value = false
    } catch (error: any) {
      toast.add({
        title: t.value('detail_toast_update_failed'),
        description: error.data?.message || t.value('detail_toast_schedule_failed'),
        color: 'error'
      })
    } finally {
      updatingTime.value = false
    }
  }

  async function submitTss() {
    if (!workout.value?.id) return

    const nextTss = Number(tssForm.tss)
    if (!Number.isFinite(nextTss) || nextTss < 0) {
      toast.add({
        title: t.value('detail_toast_invalid_tss'),
        description: t.value('detail_toast_invalid_tss_desc'),
        color: 'error'
      })
      return
    }

    updatingTss.value = true
    try {
      const response = (await ($fetch as any)(`/api/planned-workouts/${workout.value.id}`, {
        method: 'PATCH',
        body: { tss: nextTss }
      })) as { workout?: any }

      workout.value.tss = response?.workout?.tss ?? nextTss
      toast.add({
        title: t.value('detail_toast_tss_updated'),
        description: t.value('detail_toast_tss_updated_desc'),
        color: 'success'
      })
      showTssModal.value = false
    } catch (error: any) {
      toast.add({
        title: t.value('detail_toast_update_failed'),
        description: error.data?.message || t.value('detail_toast_tss_failed'),
        color: 'error'
      })
    } finally {
      updatingTss.value = false
    }
  }

  function openMessageModal() {
    messageForm.context = ''
    showMessageModal.value = true
  }

  async function submitMessages() {
    generatingMessages.value = true
    try {
      await ($fetch as any)(`/api/workouts/planned/${route.params.id}/messages`, {
        method: 'POST',
        body: messageForm
      })
      refreshRuns()

      toast.add({
        title: t.value('detail_toast_writing'),
        description: t.value('detail_toast_writing_desc'),
        color: 'success'
      })

      showMessageModal.value = false
    } catch (error: any) {
      generatingMessages.value = false
      toast.add({
        title: t.value('detail_generation_failed'),
        description: error.data?.message || t.value('detail_toast_messages_failed'),
        color: 'error'
      })
    }
  }

  async function submitAdjustment() {
    const warnings = buildGenerationWarnings()
    generationWarningIssues.value = warnings

    if (warnings.length > 0) {
      pendingStructureAction.value = 'adjust'
      showGenerationWarningModal.value = true
      return
    }

    await runSubmitAdjustment()
  }

  function buildGenerationWarnings() {
    const setting = sportSettings.value
    if (!setting) return []

    const issues: string[] = []
    const primaryMetric = setting?.targetPolicy?.primaryMetric || null
    const paceMode = setting?.targetFormatPolicy?.pace?.mode || null
    const hrMode = setting?.targetFormatPolicy?.heartRate?.mode || null
    const powerMode = setting?.targetFormatPolicy?.power?.mode || null
    const hasThresholdPace = Number(setting?.thresholdPace || 0) > 0
    const hasPaceZones = Array.isArray(setting?.paceZones) && setting.paceZones.length > 0
    const hasFtp = Number(setting?.ftp || 0) > 0
    const hasPowerZones = Array.isArray(setting?.powerZones) && setting.powerZones.length > 0
    const hasLthr = Number(setting?.lthr || 0) > 0
    const hasMaxHr = Number(setting?.maxHr || 0) > 0
    const hasHrZones = Array.isArray(setting?.hrZones) && setting.hrZones.length > 0

    if (primaryMetric === 'pace' && !hasThresholdPace) {
      issues.push(t.value('detail_issue_pace_primary'))
    }

    if (
      (primaryMetric === 'pace' || paceMode === 'zone' || paceMode === 'absolutePace') &&
      !hasThresholdPace
    ) {
      issues.push(t.value('detail_issue_pace_enabled'))
    }

    if ((primaryMetric === 'pace' || paceMode === 'zone') && !hasPaceZones) {
      issues.push(t.value('detail_issue_pace_zones'))
    }

    if (primaryMetric === 'power' && !hasFtp) {
      issues.push(t.value('detail_issue_power_primary'))
    }

    if ((primaryMetric === 'power' || powerMode === 'zone') && !hasPowerZones) {
      issues.push(t.value('detail_issue_power_zones'))
    }

    if (primaryMetric === 'heartRate' && !hasLthr && !hasMaxHr) {
      issues.push(t.value('detail_issue_hr_primary'))
    }

    if (
      (primaryMetric === 'heartRate' || hrMode === 'zone') &&
      !hasHrZones &&
      !hasLthr &&
      !hasMaxHr
    ) {
      issues.push(t.value('detail_issue_hr_zones'))
    }

    return issues
  }

  async function confirmStructureAction() {
    showGenerationWarningModal.value = false
    if (pendingStructureAction.value === 'adjust') {
      await runSubmitAdjustment()
      return
    }

    await runGenerateStructure()
  }

  async function runGenerateStructure() {
    pendingStructureAction.value = 'generate'
    generating.value = true
    try {
      await ($fetch as any)(`/api/workouts/planned/${route.params.id}/generate-structure`, {
        method: 'POST'
      })
      structureGenerationInFlight.value = true
      refreshRuns()
      startStructurePolling()

      toast.add({
        title: t.value('detail_toast_generation_started'),
        description: t.value('detail_toast_generation_started_desc'),
        color: 'success'
      })
    } catch (error: any) {
      generating.value = false
      console.error('Error generating workout structure:', error)

      if (
        handleQuotaError(
          error,
          t.value('detail_structured_generation'),
          t.value('detail_upgrade_limits')
        )
      ) {
        return
      }

      toast.add({
        title: t.value('detail_generation_failed'),
        description: error.data?.message || t.value('detail_toast_generate_failed'),
        color: 'error',
        duration: 6000
      })
    } finally {
      pendingStructureAction.value = null
    }
  }

  async function runSubmitAdjustment() {
    pendingStructureAction.value = 'adjust'
    adjusting.value = true
    try {
      await ($fetch as any)(`/api/workouts/planned/${route.params.id}/adjust`, {
        method: 'POST',
        body: adjustForm
      })
      structureGenerationInFlight.value = true
      refreshRuns()
      startStructurePolling()

      toast.add({
        title: t.value('detail_toast_adjust_started'),
        description: t.value('detail_toast_adjust_started_desc'),
        color: 'success'
      })

      showAdjustModal.value = false
    } catch (error: any) {
      adjusting.value = false
      toast.add({
        title: t.value('detail_adjust_failed'),
        description: error.data?.message || t.value('detail_toast_adjust_submit_failed'),
        color: 'error'
      })
    } finally {
      pendingStructureAction.value = null
    }
  }

  async function generateStructure() {
    const warnings = buildGenerationWarnings()
    generationWarningIssues.value = warnings

    if (warnings.length > 0) {
      pendingStructureAction.value = 'generate'
      showGenerationWarningModal.value = true
      return
    }

    await runGenerateStructure()
  }

  async function saveToLibrary() {
    if (!workout.value) return

    savingToLibrary.value = true
    try {
      await ($fetch as any)('/api/library/workouts/save', {
        method: 'POST',
        body: {
          plannedWorkoutId: workout.value.id,
          title: workout.value.title
        }
      })

      toast.add({
        title: t.value('detail_toast_saved_library'),
        description: t.value('detail_toast_saved_library_desc'),
        color: 'success',
        actions: [
          {
            label: t.value('detail_toast_view_library'),
            onClick: () => {
              navigateTo('/library/workouts')
            }
          }
        ]
      })
    } catch (error: any) {
      toast.add({
        title: t.value('detail_toast_save_failed'),
        description: error.data?.message || t.value('detail_toast_save_library_failed'),
        color: 'error'
      })
    } finally {
      savingToLibrary.value = false
    }
  }

  async function updateFuelingStrategy(strategy: string) {
    if (!workout.value?.id || !strategy || strategy === workout.value?.fuelingStrategy) return

    updatingFuelingStrategy.value = true
    try {
      await ($fetch as any)(`/api/planned-workouts/${workout.value.id}`, {
        method: 'PATCH',
        body: { fuelingStrategy: strategy }
      })

      workout.value.fuelingStrategy = strategy
      await fetchWorkout()

      toast.add({
        title: t.value('detail_toast_strategy_updated'),
        description: t.value('detail_toast_fueling_set', { strategy: strategy.replace('_', ' ') }),
        color: 'success'
      })
    } catch (error: any) {
      toast.add({
        title: t.value('detail_toast_update_failed'),
        description: error?.data?.message || t.value('detail_toast_strategy_failed'),
        color: 'error'
      })
    } finally {
      updatingFuelingStrategy.value = false
    }
  }

  function goBack() {
    router.back()
  }

  function navigateToNeighbor(direction: 'previous' | 'next') {
    const neighbor = direction === 'previous' ? previousWorkout.value : nextWorkout.value
    if (!neighbor?.id) return
    navigateTo(`/workouts/planned/${neighbor.id}`)
  }

  // Chat about workout
  function chatAboutWorkout() {
    if (!workout.value) return
    navigateTo({
      path: '/chat',
      query: { workoutId: workout.value.id, isPlanned: 'true' }
    })
  }

  function formatDuration(seconds: number | null | undefined) {
    if (!seconds) return '0m'
    const hours = Math.floor(seconds / 3600)
    const mins = Math.floor((seconds % 3600) / 60)

    if (hours > 0) {
      return `${hours}h ${mins}m`
    }
    return `${mins}m`
  }

  function getWorkoutComponent(type: string) {
    switch (type) {
      case 'Ride':
      case 'VirtualRide':
        return RideView
      case 'Run':
        return RunView
      case 'Swim':
        return SwimView
      case 'Gym':
      case 'WeightTraining':
        return StrengthView
      default:
        return RideView
    }
  }

  useHead(() => ({
    title: workout.value
      ? t.value('detail_meta_title_named', { title: workout.value.title })
      : t.value('detail_meta_title')
  }))

  onMounted(() => {
    trackWorkoutViewDetail('planned')
    fetchWorkout()
    fetchIntegrationStatus()
    refreshRuns()
  })

  onUnmounted(() => {
    stopStructurePolling()
  })

  watch(
    () => route.params.id,
    (newId, oldId) => {
      if (!newId || newId === oldId) return
      stopStructurePolling()
      generating.value = false
      adjusting.value = false
      generatingMessages.value = false
      fetchWorkout()
      fetchIntegrationStatus()
    }
  )
</script>
