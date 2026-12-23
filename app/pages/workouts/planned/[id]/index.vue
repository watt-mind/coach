<template>
  <UDashboardPanel id="planned-workout-details">
    <template #header>
      <UDashboardNavbar>
        <template #title>
          <span class="hidden sm:inline">{{ workout?.title || 'Workout Details' }}</span>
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
            Back
          </UButton>
        </template>
        <template #right>
          <TriggerMonitorButton />

          <!-- Primary Actions -->
          <UButton
            v-if="workout"
            :aria-label="isLocalWorkout ? 'Publish' : 'Update'"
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
            <span class="hidden sm:inline">{{ isLocalWorkout ? 'Publish' : 'Update' }}</span>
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
            aria-label="Save to Library"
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
            <span class="hidden sm:inline">Save to Library</span>
          </UButton>

          <UButton
            v-if="workout"
            aria-label="Chat"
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
            <span class="hidden sm:inline">Chat</span>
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
            title="Sport settings have changed since this structure was built"
            :description="settingsStalenessMessage"
          />
          <UAlert
            v-if="workout.syncConflict"
            color="warning"
            icon="i-heroicons-exclamation-triangle"
            title="A newer remote workout version is waiting"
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
                  Keep local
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
                  Accept remote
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
                  Regenerate
                </UButton>
              </div>
            </template>
            <template #description>
              <div class="space-y-2">
                <p>
                  Your local structure is still shown. Choose which version to keep before the next
                  sync.
                </p>
                <p class="text-xs opacity-80">
                  Remote seen: {{ workout.lastRemoteStructureSeenAt || 'unknown' }} · Remote hash:
                  {{ workout.remoteStructureHash || 'unavailable' }}
                </p>
                <details v-if="structureConflictDiff?.steps.length" class="text-xs">
                  <summary class="cursor-pointer font-bold">
                    Compare steps ({{ structureConflictDiff.steps.length }} difference{{
                      structureConflictDiff.steps.length === 1 ? '' : 's'
                    }})
                  </summary>
                  <div
                    class="mt-2 overflow-x-auto rounded border border-black/10 dark:border-white/10"
                  >
                    <table class="min-w-full text-left text-[11px]">
                      <thead class="bg-black/5 dark:bg-white/5">
                        <tr>
                          <th class="px-2 py-1">#</th>
                          <th class="px-2 py-1">Step</th>
                          <th class="px-2 py-1">Duration</th>
                          <th class="px-2 py-1">Local target</th>
                          <th class="px-2 py-1">Remote target</th>
                          <th class="px-2 py-1">Changed</th>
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
                          <td class="px-2 py-1">{{ row.changedFields.join(', ') || '—' }}</td>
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
                    Local-only steps: {{ structureConflictDiff.localOnlyCount }} · Remote-only
                    steps:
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
                    {{ formatDateUTC(workout.date, 'EEEE') }}
                  </div>
                  <div
                    class="text-sm font-black text-gray-900 dark:text-white uppercase tracking-tight"
                  >
                    {{ formatDateUTC(workout.date, 'MMMM d, yyyy') }}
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
                    {{ workout.completed ? 'Completed' : 'Planned' }}
                  </UBadge>
                  <UBadge
                    color="neutral"
                    variant="subtle"
                    size="sm"
                    class="font-bold uppercase tracking-widest text-[10px]"
                  >
                    {{ formatDateUTC(workout.date, 'EEEE, MMMM d, yyyy') }}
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
                      {{ workout.startTime || 'Set Schedule' }}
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
                :label="showFullDescription ? 'Show less' : 'Show more'"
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
                  Mission Context
                </div>
                <UButton
                  color="neutral"
                  variant="ghost"
                  size="xs"
                  class="font-bold"
                  :label="showTrainingContextDetails ? 'Hide Details' : 'Show Details'"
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
                    Strategy
                  </div>
                  <div class="text-xs font-black text-gray-900 dark:text-white uppercase truncate">
                    {{
                      workout.trainingWeek.block.plan.goal?.title ||
                      workout.trainingWeek.block.plan.name ||
                      'General Plan'
                    }}
                  </div>
                </div>
                <div
                  class="p-3 rounded-xl bg-gray-50 dark:bg-gray-950 border border-gray-100 dark:border-gray-800"
                >
                  <div class="text-[9px] font-black uppercase tracking-widest text-gray-400 mb-1">
                    Block
                  </div>
                  <div class="text-xs font-black text-gray-900 dark:text-white uppercase truncate">
                    {{ workout.trainingWeek.block.name }}
                  </div>
                </div>
                <div
                  class="p-3 rounded-xl bg-gray-50 dark:bg-gray-950 border border-gray-100 dark:border-gray-800"
                >
                  <div class="text-[9px] font-black uppercase tracking-widest text-gray-400 mb-1">
                    Week
                  </div>
                  <div class="text-xs font-black text-gray-900 dark:text-white uppercase truncate">
                    W{{ workout.trainingWeek.weekNumber }}
                  </div>
                </div>
                <div
                  class="p-3 rounded-xl bg-gray-50 dark:bg-gray-950 border border-gray-100 dark:border-gray-800"
                >
                  <div class="text-[9px] font-black uppercase tracking-widest text-gray-400 mb-1">
                    Focus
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
                    Coach's Strategic Advice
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
              Execution Plan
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
                  Structure Pending
                </h3>
                <p class="text-sm text-gray-500 mb-8 max-w-xs mx-auto">
                  Detailed interval structure hasn't been generated for this session yet.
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
                  {{ generating ? 'Generating...' : 'Build Structure' }}
                </UButton>
              </div>
            </div>
          </div>

          <!-- Coaching Messages Timeline -->
          <div v-if="workout.structuredWorkout?.messages?.length" class="space-y-4">
            <h2 class="text-base font-black uppercase tracking-widest text-gray-400 px-4 sm:px-0">
              Coaching Cues
            </h2>
            <WorkoutMessagesTimeline
              :workout="workout.structuredWorkout"
              class="rounded-none sm:rounded-xl shadow-none sm:shadow border-y sm:border border-gray-100 dark:border-gray-800"
            />
          </div>

          <!-- Nutrition & Fueling Prep -->
          <div v-if="nutritionEnabled" class="space-y-4">
            <h2 class="text-base font-black uppercase tracking-widest text-gray-400 px-4 sm:px-0">
              Fueling Logistics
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
              Why This Structure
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
                        Target Policy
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
                        View Generation Details
                      </UButton>

                      <UButton
                        to="/profile/settings?tab=sports"
                        color="primary"
                        variant="solid"
                        icon="i-heroicons-arrow-top-right-on-square"
                        class="font-bold whitespace-nowrap"
                      >
                        Open Sport Settings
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
                ? 'Access Denied'
                : loadError?.statusCode === 404
                  ? 'Workout Not Found'
                  : loadError
                    ? 'Failed to Load Workout'
                    : 'Workout Not Found'
            }}
          </h3>
          <p class="text-muted mb-4">
            {{
              loadError?.statusCode === 403
                ? "You don't have permission to view this planned workout."
                : loadError?.statusCode === 404
                  ? "The planned workout you're looking for doesn't exist."
                  : loadError?.message || 'Something went wrong while loading this workout.'
            }}
          </p>
          <div class="flex items-center justify-center gap-3">
            <UButton
              v-if="loadError && loadError.statusCode !== 404"
              color="primary"
              @click="() => fetchWorkout()"
            >
              Retry
            </UButton>
            <UButton
              color="neutral"
              variant="outline"
              @click="
                () => {
                  void goBack()
                }
              "
              >Go Back</UButton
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
    title="Workout View"
    description="Preview the Intervals.icu description and inspect the raw planned workout JSON."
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
            >{{ intervalsPreviewText || 'No Intervals.icu description available.' }}</pre>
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
              Copy Text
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
              Copy JSON
            </UButton>
          </div>
        </div>
      </div>
    </template>
  </UModal>

  <UModal
    v-if="showAdjustModal"
    v-model:open="showAdjustModal"
    title="Adjust Workout"
    description="Modify parameters and give feedback to AI to redesign this session."
  >
    <template #body>
      <div class="p-6 flex flex-col gap-5">
        <div class="w-full">
          <label class="block text-sm font-medium mb-1.5 text-gray-700 dark:text-gray-200"
            >Duration (minutes)</label
          >
          <UInput
            v-model.number="adjustForm.durationMinutes"
            type="number"
            step="5"
            class="w-full"
          />
        </div>

        <div class="w-full">
          <label class="block text-sm font-medium mb-1.5 text-gray-700 dark:text-gray-200"
            >Intensity</label
          >
          <USelect
            v-model="adjustForm.intensity"
            :items="['recovery', 'easy', 'moderate', 'hard', 'very_hard']"
            class="w-full"
          />
        </div>

        <div class="w-full">
          <label class="block text-sm font-medium mb-1.5 text-gray-700 dark:text-gray-200"
            >Feedback / Instructions</label
          >
          <UTextarea
            v-model="adjustForm.feedback"
            placeholder="e.g. 'Make the intervals longer', 'I want more rest', 'Focus on cadence'"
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
            >Cancel</UButton
          >
          <UButton
            color="primary"
            :loading="adjusting"
            @click="
              () => {
                void submitAdjustment()
              }
            "
            >Apply Changes</UButton
          >
        </div>
      </div>
    </template>
  </UModal>

  <UModal
    v-if="showMessageModal"
    v-model:open="showMessageModal"
    title="Add Coaching Messages"
    description="Generate engaging text messages to display during your workout."
  >
    <template #body>
      <div class="p-6 flex flex-col gap-5">
        <div class="w-full">
          <label class="block text-sm font-medium mb-1.5 text-gray-700 dark:text-gray-200"
            >Coach Tone</label
          >
          <USelect
            v-model="messageForm.tone"
            :items="['Motivational', 'Drill Sergeant', 'Technical', 'Funny', 'Supportive', 'Stoic']"
            class="w-full"
          />
        </div>

        <div class="w-full">
          <label class="block text-sm font-medium mb-1.5 text-gray-700 dark:text-gray-200"
            >Additional Context</label
          >
          <UTextarea
            v-model="messageForm.context"
            placeholder="e.g. 'Emphasize high cadence', 'Remind me to drink', 'This is prep for a climbing race'"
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
            >Cancel</UButton
          >
          <UButton
            color="primary"
            :loading="generatingMessages"
            @click="
              () => {
                void submitMessages()
              }
            "
            >Generate Messages</UButton
          >
        </div>
      </div>
    </template>
  </UModal>

  <UModal
    v-if="showDownloadModal"
    v-model:open="showDownloadModal"
    title="Download Workout"
    description="Select a format to download this workout."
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
        label="Close"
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
        ? 'Choose where to send this planned workout.'
        : isLocalWorkout
          ? 'Sync this workout to your Intervals.icu calendar.'
          : 'Push local changes to Intervals.icu.'
    "
  >
    <template #body>
      <div class="space-y-4 p-6">
        <UAlert
          v-if="publishBlockedReason"
          color="warning"
          icon="i-heroicons-exclamation-triangle"
          title="Publishing is blocked"
          :description="publishBlockedReason"
        />
        <UAlert
          v-else-if="settingsStalenessMessage"
          color="info"
          icon="i-heroicons-information-circle"
          title="Sport settings have changed"
          :description="settingsStalenessMessage"
        />
        <p class="text-sm text-gray-600 dark:text-gray-300">
          This workout is scheduled for
          <strong>{{ formatDateUTC(workout.date, 'EEEE, MMMM d, yyyy') }}</strong
          >.
        </p>

        <!-- Stacked destinations stay fully visible when many integrations are connected. -->
        <div v-if="hasMultiplePublishDestinations" class="space-y-2">
          <p class="text-sm font-medium text-gray-900 dark:text-white">Send to</p>
          <UButton
            block
            :label="isLocalWorkout ? 'Intervals.icu' : 'Update on Intervals.icu'"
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
            Structured intervals, TSS/duration targets, and coaching messages are included where
            supported.
          </p>
        </div>

        <div v-else class="rounded-lg bg-gray-50 p-4 text-sm dark:bg-gray-900">
          <ul class="list-inside list-disc space-y-1 text-gray-600 dark:text-gray-400">
            <li>Structured intervals will be {{ isLocalWorkout ? 'included' : 'updated' }}</li>
            <li>TSS and duration targets will be synced</li>
            <li>Any coaching messages will be added</li>
          </ul>
        </div>
      </div>
    </template>
    <template #footer>
      <div class="flex w-full flex-wrap items-center justify-end gap-2">
        <UButton
          label="Cancel"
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
          :label="isLocalWorkout ? 'Publish Workout' : 'Update Workout'"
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
    title="Eject from Plan"
    description="Make this workout independent."
  >
    <template #body>
      <div class="p-6 space-y-4">
        <div class="bg-yellow-50 dark:bg-yellow-900/20 p-4 rounded-lg flex items-start gap-3">
          <UIcon
            name="i-heroicons-exclamation-triangle"
            class="w-5 h-5 text-yellow-600 flex-shrink-0"
          />
          <div class="text-sm text-yellow-800 dark:text-yellow-200">
            <p class="font-medium">You are about to unlink this workout from your training plan.</p>
            <p class="mt-1">
              It will become an "Independent Workout" and will no longer be counted towards the
              plan's weekly structure or stats unless you re-link it later.
            </p>
          </div>
        </div>
      </div>
    </template>
    <template #footer>
      <UButton
        label="Eject Workout"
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
    title="Delete Planned Workout"
    description="This action cannot be undone."
  >
    <template #body>
      <div class="p-6 space-y-4">
        <div class="bg-red-50 dark:bg-red-900/20 p-4 rounded-lg flex items-start gap-3">
          <UIcon
            name="i-heroicons-exclamation-triangle"
            class="w-5 h-5 text-red-600 flex-shrink-0"
          />
          <div class="text-red-800 dark:text-red-200">
            <p class="font-medium">Are you sure you want to delete this workout?</p>
            <p class="mt-1">
              This will permanently remove the planned workout from Coach Wattz. If it was synced to
              Intervals.icu, it will also be deleted from there.
            </p>
          </div>
        </div>
      </div>
    </template>
    <template #footer>
      <div class="flex justify-end gap-2">
        <UButton
          label="Cancel"
          color="neutral"
          variant="ghost"
          @click="
            () => {
              showDeleteModal = false
            }
          "
        />
        <UButton
          label="Delete Workout"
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
    title="Share Workout"
    description="Create a read-only link to this planned workout and share it directly to social platforms."
  >
    <template #body>
      <ShareAccessPanel
        :link="shareLink"
        :loading="generatingShareLink"
        :expiry-value="shareExpiryValue"
        resource-label="planned workout"
        :share-title="
          workout?.title
            ? `Planned Workout: ${workout.title}`
            : 'Planned workout shared from Coach Wattz'
        "
        @update:expiry-value="shareExpiryValue = $event"
        @generate="generateShareLink"
        @copy="copyToClipboard"
      />
    </template>
    <template #footer>
      <UButton
        label="Close"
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
    title="Set Schedule"
    description="Adjust the scheduled date and start time for this workout."
  >
    <template #body>
      <div class="p-6 flex flex-col gap-5">
        <div class="w-full">
          <label class="block text-sm font-medium mb-1.5 text-gray-700 dark:text-gray-200"
            >Scheduled Date</label
          >
          <UInput v-model="timeForm.date" type="date" class="w-full" />
        </div>

        <div class="w-full">
          <label class="block text-sm font-medium mb-1.5 text-gray-700 dark:text-gray-200"
            >Start Time</label
          >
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
            >Cancel</UButton
          >
          <UButton
            color="primary"
            :loading="updatingTime"
            @click="
              () => {
                void submitTime()
              }
            "
            >Update Schedule</UButton
          >
        </div>
      </div>
    </template>
  </UModal>

  <UModal
    v-if="showTssModal"
    v-model:open="showTssModal"
    title="Edit Planned TSS"
    description="Set a manual training stress score override for this planned workout."
  >
    <template #body>
      <div class="p-6 flex flex-col gap-5">
        <div class="w-full">
          <label class="block text-sm font-medium mb-1.5 text-gray-700 dark:text-gray-200"
            >Planned TSS</label
          >
          <UInput v-model.number="tssForm.tss" type="number" min="0" step="1" class="w-full" />
          <p class="mt-2 text-xs text-gray-500 dark:text-gray-400">
            Use this when you want the planned load to reflect your intent more accurately than the
            current automatic estimate.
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
            >Cancel</UButton
          >
          <UButton
            color="primary"
            :loading="updatingTss"
            @click="
              () => {
                void submitTss()
              }
            "
            >Update TSS</UButton
          >
        </div>
      </div>
    </template>
  </UModal>

  <UModal
    v-if="showStructureModal"
    v-model:open="showStructureModal"
    title="Edit Workout Structure"
    description="Modify the workout steps using Intervals.icu text format."
    :ui="{ content: 'sm:max-w-2xl' }"
  >
    <template #body>
      <div class="p-6 flex flex-col gap-4">
        <div
          class="bg-blue-50 dark:bg-blue-900/20 p-3 rounded-lg text-xs text-blue-800 dark:text-blue-200"
        >
          <p class="font-bold mb-1 uppercase tracking-wider">Format Tips:</p>
          <ul class="list-disc list-inside space-y-0.5 opacity-80">
            <li>- 10m 50% (Duration and intensity)</li>
            <li>- Interval 5m 100% 90rpm (Name and cadence)</li>
            <li>4x (Repeats, indent steps below)</li>
            <li>Use "m" for minutes, "s" for seconds, "%" for power, "% LTHR" for heart rate.</li>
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
            >Cancel</UButton
          >
          <UButton
            color="primary"
            :loading="isSavingStructure"
            @click="
              () => {
                void saveStructure()
              }
            "
            >Save Structure</UButton
          >
        </div>
      </div>
    </template>
  </UModal>

  <UModal
    v-model:open="showGenerationWarningModal"
    title="Check Target Settings"
    description="Your current sport settings may produce less reliable workout targets for this generation."
  >
    <template #body>
      <div class="p-6 space-y-4">
        <UAlert
          color="warning"
          variant="soft"
          icon="i-heroicons-exclamation-triangle"
          title="You can still continue"
          description="This is only a warning. Coach Watts can still generate or regenerate the structure, but some targets may be less accurate than expected."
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
          Go Back
        </UButton>
        <UButton
          to="/profile/settings?tab=sports"
          color="neutral"
          variant="soft"
          icon="i-heroicons-arrow-top-right-on-square"
        >
          Open Sport Settings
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
          {{ pendingStructureAction === 'adjust' ? 'Adjust Anyway' : 'Generate Anyway' }}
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
  import { ACTIVE_STATUSES } from '~/utils/user-runs-client'
  import { downloadFile } from '~/utils/download-file'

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

  const publishBlockedReason = computed(() => {
    if (!workout.value) return null
    if (workout.value.syncConflict) {
      return 'Resolve the sync conflict before publishing.'
    }
    if (structureGenerationInFlight.value) {
      return 'Structure generation is still running. Wait for it to finish before publishing.'
    }
    if (!workoutHasRenderableStructure.value) {
      return 'Workout structure is not ready yet. Build or generate structure first.'
    }
    return null
  })

  const canPublishWorkout = computed(() => !publishBlockedReason.value)

  const settingsStalenessMessage = computed(() => {
    if (!settingsStaleness.value?.stale) return ''
    const labels: Record<string, string> = {
      profile_changed: 'sport profile',
      ftp_changed: 'FTP',
      lthr_changed: 'LTHR',
      threshold_pace_changed: 'threshold pace',
      zones_changed: 'zone boundaries'
    }
    const changed = (settingsStaleness.value.reasons || [])
      .map((reason: string) => labels[reason] || reason)
      .join(', ')
    return changed
      ? `Your current ${changed} differ from when this structure was generated. Charts still use the original snapshot; re-exporting or publishing may use different absolute targets unless you regenerate.`
      : ''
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
    if (typeof err === 'string' && err.trim()) return err
    if (err?.message) return err.message
    if (run.status === 'TIMED_OUT') {
      return 'The structure job timed out before it could finish. Try again or simplify the workout.'
    }
    if (run.status === 'CANCELED') return 'Structure generation was canceled.'
    return 'Structure generation failed.'
  }

  function handleStructureRunFailure(run: {
    taskIdentifier?: string
    status?: string
    error?: any
  }) {
    if (run.taskIdentifier === 'adjust-structured-workout') {
      adjusting.value = false
      toast.add({
        title: 'Adjustment Failed',
        description: extractStructureRunErrorMessage(run),
        color: 'error'
      })
      return
    }

    generating.value = false
    toast.add({
      title: 'Generation Failed',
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
          title: 'Usage Limit Reached',
          featureTitle,
          featureDescription: error.data?.message || featureDescription,
          reason: 'quota_exceeded'
        })
      })()
      return true
    }

    if (error.statusCode === 403 || error.message?.toLowerCase().includes('upgrade to pro')) {
      upgradeModal.show({
        title: 'Pro Feature',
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
    if (garminConnected.value || rouvyConnected.value) return 'Publish Workout'
    return isLocalWorkout.value ? 'Publish to Intervals.icu' : 'Update on Intervals.icu'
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
  const viewTabs = [
    { label: 'Intervals.icu', value: 'intervals' },
    { label: 'Raw JSON', value: 'raw' }
  ]
  const plannedWorkoutRawJson = computed(() => JSON.stringify(workout.value || {}, null, 2))
  const generationWarningIssues = ref<string[]>([])
  const pendingStructureAction = ref<'generate' | 'adjust' | null>(null)

  const generationWarningTitle = computed(() => {
    const profileName =
      sportSettings.value?.name ||
      (Array.isArray(sportSettings.value?.types) && sportSettings.value.types.length > 0
        ? sportSettings.value.types.join(', ')
        : workout.value?.type || 'Sport Profile')

    return `${profileName} settings`
  })

  const secondaryMenuItems = computed(() => {
    const items = []

    // Edit Structure action
    if (workout.value) {
      items.push({
        label: 'Edit Structure',
        icon: 'i-heroicons-pencil',
        onSelect: () => {
          editStructure()
        }
      })
    }

    // Download action
    if (workout.value?.structuredWorkout) {
      items.push({
        label: 'Download',
        icon: 'i-heroicons-arrow-down-tray',
        onSelect: () => {
          showDownloadModal.value = true
        }
      })
    }

    // Eject action
    if (workout.value?.trainingWeekId) {
      items.push({
        label: 'Eject from Plan',
        icon: 'i-heroicons-link-slash',
        onSelect: () => {
          showEjectModal.value = true
        }
      })
    }

    // Share action
    if (workout.value) {
      items.push({
        label: 'Share Workout',
        icon: 'i-heroicons-share',
        onSelect: () => {
          isShareModalOpen.value = true
        }
      })
    }

    // Delete action (always last, potentially in a separate group if we wanted)
    if (workout.value) {
      items.push({
        label: 'Delete',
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
      title: 'Messages Ready',
      description: 'Coaching messages have been added to your workout.',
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
      title: 'Adjustment Complete',
      description: 'Your workout has been updated based on your feedback.',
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
        title: 'Generation Skipped',
        description:
          output?.message ||
          'Structured workout generation is limited to 4 weeks in advance on the free plan.',
        color: 'warning',
        icon: 'i-heroicons-exclamation-triangle'
      })
      return
    }
    if (output?.success === false) {
      if (output.reason === 'QUOTA_EXCEEDED') {
        handleQuotaError(
          { statusCode: 429, message: 'Quota exceeded' },
          'Structured Workout Generation',
          'You have reached your limit for structured workout generation.'
        )
      } else {
        toast.add({
          title: 'Generation Failed',
          description: output.error || 'The AI could not generate the structure.',
          color: 'error'
        })
      }
      return
    }

    toast.add({
      title: 'Structure Generated',
      description: 'Workout structure is ready.',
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

    const planLabel = week.block?.plan?.goal?.title || week.block?.plan?.name || 'General Plan'
    const blockLabel = week.block?.name || 'No block'
    const weekLabel = week.weekNumber ? `Week ${week.weekNumber}` : null
    const focusLabel = week.focus || week.block?.primaryFocus || 'No focus'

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
    if (taskIdentifier === 'adjust-structured-workout') return 'Structure update running'
    return 'Structure generation running'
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
        label: 'Duration',
        actual: formatDuration(displayDuration.value),
        unit: '',
        icon: 'i-heroicons-clock',
        iconColor: 'text-primary-500',
        status: getDurationBand(durationMin),
        statusColor: 'text-primary-500',
        detail: 'Planned session length'
      },
      {
        label: 'Stress',
        actual: tss,
        unit: '',
        icon: 'i-heroicons-bolt',
        iconColor: 'text-amber-500',
        status: getTssBand(tss),
        statusColor: getTssBandColor(tss),
        detail: 'Training stress score',
        editable: true,
        onEdit: openTssModal
      },
      {
        label: 'Intensity',
        actual: intensityPct,
        unit: '%',
        icon: 'i-heroicons-fire',
        iconColor: 'text-green-500',
        status: getIntensityBand(intensity),
        statusColor: getIntensityBandColor(intensity),
        detail: `Intensity factor ${intensity.toFixed(2)}`
      }
    ]
  })

  function formatMetricLabel(metric?: string | null) {
    switch (metric) {
      case 'heartRate':
        return 'Heart Rate First'
      case 'pace':
        return 'Pace First'
      case 'power':
        return 'Power First'
      case 'rpe':
        return 'RPE First'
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
        if (token === 'PACE') return 'Pace'
        if (token === 'POWER') return 'Power'
        if (token === 'RPE') return 'RPE'
        return token
      })
      .join(' -> ')
  }

  function formatOperationLabel(operation?: string | null) {
    if (operation === 'adjust') return 'AI Adjusted'
    if (operation === 'generate') return 'AI Generated'
    return 'Structured Workout'
  }

  function formatSportLabel(value?: string | null) {
    if (!value) return 'this sport'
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
    return date.toLocaleString(undefined, {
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

    if (generatedAt) details.push({ label: 'Last Build', value: generatedAt })
    if (goal) details.push({ label: 'Goal', value: goal })
    if (phase) details.push({ label: 'Phase', value: phase })
    if (focus) details.push({ label: 'Focus', value: focus })
    if (generatorMode === 'draft_json_v1') {
      details.push({ label: 'Build Path', value: 'Compact Draft + Compiler' })
    } else if (generatorMode === 'legacy_json') {
      details.push({ label: 'Build Path', value: 'Legacy JSON Generator' })
    }

    const operationLabel = formatOperationLabel(operation)
    const primaryMetricLabel = formatMetricLabel(primaryMetric)
    const loadPreferenceLabel = formatLoadPreferenceLabel(loadPreference)

    let summary = 'This structure was created from your workout context and current sport settings.'
    if (operation === 'adjust') {
      summary =
        'This version was rebuilt after an AI adjustment, so it reflects both the original workout intent and the follow-up change request.'
    } else if (operation === 'generate') {
      summary =
        'This version was generated from the workout brief, your sport-specific settings, and the surrounding training context available at the time.'
    }

    if (primaryMetricLabel && loadPreferenceLabel) {
      summary += ` Targets were prioritized as ${loadPreferenceLabel}, with ${primaryMetricLabel.toLowerCase()} guiding the structure first.`
    } else if (!context && !snapshot) {
      summary =
        'This structure is currently coming from the workout file that was imported or synced for this session, so there is no local AI generation snapshot attached to explain the original build.'
    }

    const settingsPrompt = primaryMetricLabel
      ? `Your ${sportLabel} target policy is currently steering this workout toward ${primaryMetricLabel.toLowerCase()}. If you want different cues or target behavior, update the sport-specific target policy in Settings.`
      : `This workout follows your current ${sportLabel} sport settings. If you want different cues or target behavior, update the sport-specific target policy in Settings.`

    let note = null
    if (feedback) {
      note = `Adjustment note: ${feedback}.`
    } else if (model) {
      note = `Generated with ${model}.`
    } else if (
      !context &&
      !snapshot &&
      plannedWorkout?.lastStructureEditSource === 'REMOTE_IMPORT'
    ) {
      note =
        'Imported workout: regenerate or adjust this workout locally if you want Coach Watts to rebuild it from your current target policy and sport settings.'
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
    if (minutes >= 180) return 'very long'
    if (minutes >= 120) return 'long'
    if (minutes >= 75) return 'medium'
    return 'short'
  }

  function getTssBand(tss: number) {
    if (tss >= 110) return 'very hard'
    if (tss >= 80) return 'hard'
    if (tss >= 50) return 'moderate'
    return 'easy'
  }

  function getTssBandColor(tss: number) {
    if (tss >= 110) return 'text-red-500'
    if (tss >= 80) return 'text-orange-500'
    if (tss >= 50) return 'text-amber-500'
    return 'text-green-500'
  }

  function getIntensityBand(intensity: number) {
    if (intensity >= 0.9) return 'very hard'
    if (intensity >= 0.8) return 'hard'
    if (intensity >= 0.65) return 'moderate'
    return 'easy'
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
        title: 'Workout Deleted',
        description: 'The planned workout has been removed.',
        color: 'success'
      })
      showDeleteModal.value = false
      router.push('/activities') // Or wherever appropriate
    } catch (error: any) {
      toast.add({
        title: 'Delete Failed',
        description: error.data?.message || 'Failed to delete workout',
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
          title: 'Published',
          description: publishToastDescription(
            response,
            'Workout published to Intervals.icu successfully.'
          ),
          color: response.warnings?.settings_staleness?.stale ? 'warning' : 'success'
        })
      }
    } catch (error: any) {
      console.error('Failed to publish workout:', error)
      toast.add({
        title: 'Publish Failed',
        description: error.data?.message || 'Failed to publish workout to Intervals.icu',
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
          title: 'Published',
          description: publishToastDescription(response, 'Workout published to ROUVY.'),
          color: response.warnings?.settings_staleness?.stale ? 'warning' : 'success'
        })
      }
    } catch (error: any) {
      console.error('Failed to publish workout to ROUVY:', error)
      toast.add({
        title: 'Publish Failed',
        description: error.data?.message || 'Failed to publish workout to ROUVY',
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
          title: 'Published',
          description: publishToastDescription(
            response,
            destination === 'training'
              ? 'Workout published to Garmin Training API successfully.'
              : 'Workout route published to Garmin Courses API successfully.'
          ),
          color: response.warnings?.settings_staleness?.stale ? 'warning' : 'success'
        })
      }
    } catch (error: any) {
      console.error('Failed to publish workout to Garmin:', error)
      toast.add({
        title: 'Publish Failed',
        description: error.data?.message || 'Failed to publish workout to Garmin',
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
        title: 'Workout Ejected',
        description: 'This workout is now independent of the training plan.',
        color: 'success'
      })
    } catch (error: any) {
      toast.add({
        title: 'Failed to eject',
        description: error.data?.message || 'Error ejecting workout',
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
        title: 'Download failed',
        description: error?.message || 'Could not download this workout',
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
        title: 'Preview Failed',
        description: error?.data?.message || 'Failed to load structured text preview',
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
        title: 'Structure Updated',
        description: 'The workout structure has been updated.',
        color: 'success'
      })
      showStructureModal.value = false
      // Refresh workout data
      await Promise.all([fetchWorkout(), fetchIntegrationStatus()])
    } catch (error: any) {
      toast.add({
        title: 'Update Failed',
        description: error.data?.message || 'Failed to update structure',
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
        title: 'Structure Updated',
        description: 'Your changes have been saved.',
        color: 'success'
      })
      activeStepsTab.value = 'view'
      await fetchWorkout()
    } catch (error: any) {
      toast.add({
        title: 'Save Failed',
        description: error.data?.message || 'Failed to save changes',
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
      title: 'Copied',
      description: 'Share link copied to clipboard.',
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
        title: resolution === 'regenerate' ? 'Regeneration started' : 'Conflict resolved',
        color: 'success'
      })
      await fetchWorkout()
    } catch (error: any) {
      toast.add({
        title: 'Could not resolve conflict',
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
      viewPreviewError.value = error?.data?.message || 'Failed to load Intervals.icu preview.'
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
        title: kind === 'intervals' ? 'Text Copied' : 'JSON Copied',
        description:
          kind === 'intervals'
            ? 'Intervals.icu description copied to clipboard.'
            : 'Raw planned workout JSON copied to clipboard.',
        color: 'success'
      })
    } catch {
      toast.add({
        title: 'Copy Failed',
        description: 'Unable to copy to clipboard.',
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
        title: 'Schedule Updated',
        description: 'The workout schedule has been updated.',
        color: 'success'
      })
      showTimeModal.value = false
    } catch (error: any) {
      toast.add({
        title: 'Update Failed',
        description: error.data?.message || 'Failed to update schedule',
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
        title: 'Invalid TSS',
        description: 'Please enter a training stress score of 0 or more.',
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
        title: 'TSS Updated',
        description: 'The planned workout stress score has been updated.',
        color: 'success'
      })
      showTssModal.value = false
    } catch (error: any) {
      toast.add({
        title: 'Update Failed',
        description: error.data?.message || 'Failed to update planned TSS',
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
        title: 'Writing Messages...',
        description: 'Coach is generating your cues. This may take a moment.',
        color: 'success'
      })

      showMessageModal.value = false
    } catch (error: any) {
      generatingMessages.value = false
      toast.add({
        title: 'Generation Failed',
        description: error.data?.message || 'Failed to generate messages',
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
      issues.push(
        'Primary target metric is pace, but threshold pace is missing. Pace-based targets may be inaccurate.'
      )
    }

    if (
      (primaryMetric === 'pace' || paceMode === 'zone' || paceMode === 'absolutePace') &&
      !hasThresholdPace
    ) {
      issues.push(
        'Pace targets are enabled, but threshold pace is not set. Add threshold pace if you want reliable pace prescriptions.'
      )
    }

    if ((primaryMetric === 'pace' || paceMode === 'zone') && !hasPaceZones) {
      issues.push(
        'Pace zones are missing. Zone-based pace targets may not behave as expected until pace zones are configured.'
      )
    }

    if (primaryMetric === 'power' && !hasFtp) {
      issues.push(
        'Primary target metric is power, but FTP is missing. Power-based workout targets will not be calibrated correctly.'
      )
    }

    if ((primaryMetric === 'power' || powerMode === 'zone') && !hasPowerZones) {
      issues.push(
        'Power zones are missing. If you use zone-based power targets, add FTP or power zones first.'
      )
    }

    if (primaryMetric === 'heartRate' && !hasLthr && !hasMaxHr) {
      issues.push(
        'Primary target metric is heart rate, but both LTHR and max HR are missing. Heart-rate targets will be fallback-based.'
      )
    }

    if (
      (primaryMetric === 'heartRate' || hrMode === 'zone') &&
      !hasHrZones &&
      !hasLthr &&
      !hasMaxHr
    ) {
      issues.push(
        'Heart-rate zones are missing. Add LTHR or max HR if you want more reliable HR-based targets.'
      )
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
        title: 'Generation Started',
        description: 'AI is generating the workout structure. This may take up to 2 minutes.',
        color: 'success'
      })
    } catch (error: any) {
      generating.value = false
      console.error('Error generating workout structure:', error)

      if (
        handleQuotaError(
          error,
          'Structured Workout Generation',
          'Upgrade to Pro for significantly higher generation limits.'
        )
      ) {
        return
      }

      toast.add({
        title: 'Generation Failed',
        description: error.data?.message || 'Failed to generate structure',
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
        title: 'Adjustment Started',
        description: 'AI is redesigning your workout. This may take a moment.',
        color: 'success'
      })

      showAdjustModal.value = false
    } catch (error: any) {
      adjusting.value = false
      toast.add({
        title: 'Adjustment Failed',
        description: error.data?.message || 'Failed to submit adjustment',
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
        title: 'Saved to Library',
        description: 'You can now reuse this session from your library.',
        color: 'success',
        actions: [
          {
            label: 'View Library',
            onClick: () => {
              navigateTo('/library/workouts')
            }
          }
        ]
      })
    } catch (error: any) {
      toast.add({
        title: 'Save Failed',
        description: error.data?.message || 'Failed to save to library',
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
        title: 'Strategy Updated',
        description: `Fueling set to ${strategy.replace('_', ' ')}. AI regenerated this day’s plan.`,
        color: 'success'
      })
    } catch (error: any) {
      toast.add({
        title: 'Update Failed',
        description: error?.data?.message || 'Failed to update strategy',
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
    title: workout.value ? `${workout.value.title} - Planned Workout` : 'Planned Workout'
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
