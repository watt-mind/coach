<template>
  <UDashboardPanel
    id="athlete-profile"
    class="athlete-profile-print-panel print:block print:min-h-0 print:w-full print:overflow-visible"
    :ui="{ body: 'print:block print:overflow-visible print:p-0' }"
  >
    <template #header>
      <UDashboardNavbar class="print:hidden" :ui="{ title: 'hidden!' }" :title="t('athlete_title')">
        <template #leading>
          <UiBackButton to="/dashboard" history />
        </template>
        <template #right>
          <div class="flex items-center gap-1 sm:gap-2">
            <ClientOnly>
              <DashboardTriggerMonitorButton />
            </ClientOnly>
            <UButton
              v-if="profile && profile.status === 'COMPLETED'"
              :aria-label="t('athlete_share')"
              color="neutral"
              variant="outline"
              icon="i-ph-share-network-bold"
              size="sm"
              @click="
                () => {
                  isShareModalOpen = true
                }
              "
            >
              <span class="hidden sm:inline">{{ t('athlete_share') }}</span>
            </UButton>

            <UPopover v-if="profile || isViewingHistorical">
              <UButton
                :aria-label="selectedDateLabel"
                color="neutral"
                variant="outline"
                icon="i-ph-calendar-blank-bold"
                size="sm"
              >
                <span class="hidden sm:inline">{{ selectedDateLabel }}</span>
              </UButton>

              <template #content>
                <div class="p-2">
                  <UCalendar
                    :model-value="selectedDate as any"
                    :max-value="today"
                    @update:model-value="(val) => handleDateChange(val as any)"
                  />
                  <div class="mt-2 pt-2 border-t flex justify-end">
                    <UButton
                      size="xs"
                      color="neutral"
                      variant="ghost"
                      @click="
                        () => {
                          void resetToLatest()
                        }
                      "
                    >
                      {{ t('athlete_view_latest') }}
                    </UButton>
                  </div>
                </div>
              </template>
            </UPopover>
          </div>
        </template>
      </UDashboardNavbar>
    </template>

    <template #body>
      <div class="w-full max-w-4xl mx-auto space-y-4 sm:space-y-6">
        <h1 class="text-2xl font-semibold tracking-tight text-highlighted">
          {{ t('athlete_title') }}
        </h1>

        <UiPageSkeleton v-if="pending" />

        <div v-else-if="profile" class="space-y-4 sm:space-y-6">
          <!-- Header -->
          <div class="mb-6">
            <div class="flex items-center justify-between mb-4">
              <div>
                <h2
                  v-if="profile.analysisJson?.title"
                  class="text-lg font-semibold text-highlighted"
                >
                  {{ profile.analysisJson.title }}
                </h2>
                <p class="text-toned mt-2">
                  {{ t('athlete_generated', { date: formatDate(profile.createdAt) }) }}
                </p>
              </div>
              <div class="flex items-center gap-2">
                <UBadge v-if="isViewingHistorical" color="info" size="lg">
                  <UIcon name="i-ph-clock-bold" class="w-4 h-4 mr-1" />
                  {{ t('athlete_historical_badge') }}
                </UBadge>
                <UBadge :color="statusColor as any" size="lg">
                  {{ formatProfileStatus(profile.status) }}
                </UBadge>
              </div>
            </div>
          </div>

          <!-- Historical View Alert -->
          <UAlert
            v-if="isViewingHistorical"
            color="info"
            icon="i-ph-info-bold"
            :title="t('athlete_historical_title')"
            :description="
              t('athlete_historical_description', { date: formatDate(profile.createdAt) })
            "
            class="mb-6 mx-4 sm:mx-0"
          />

          <!-- Status Alert -->
          <UAlert
            v-if="profile.status === 'PROCESSING'"
            color="info"
            icon="i-ph-arrows-clockwise-bold"
            :title="t('athlete_generating_title')"
            :description="t('athlete_generating_description')"
            class="mb-6"
          />

          <UAlert
            v-else-if="profile.status === 'FAILED'"
            color="error"
            icon="i-ph-warning-bold"
            :title="t('athlete_failed_title')"
            :description="t('athlete_failed_description')"
            class="mb-6"
          />

          <!-- Content - Structured Profile Display -->
          <div
            v-if="profile.status === 'COMPLETED' && profile.analysisJson"
            class="space-y-4 sm:space-y-6"
          >
            <!-- Executive Summary -->
            <UCard :ui="athleteProfileCardUi">
              <template #header>
                <h3 class="text-base font-semibold text-highlighted flex items-center gap-2">
                  <UIcon name="i-ph-user-circle-bold" class="w-6 h-6" />
                  {{ t('athlete_overview') }}
                </h3>
              </template>
              <p class="text-default leading-relaxed text-lg">
                {{ profile.analysisJson.executive_summary }}
              </p>
            </UCard>

            <!-- Current Fitness -->
            <UCard v-if="profile.analysisJson.current_fitness" :ui="athleteProfileCardUi">
              <template #header>
                <div class="flex items-center justify-between">
                  <h3 class="text-base font-semibold text-highlighted flex items-center gap-2">
                    <UIcon name="i-ph-chart-line-up-bold" class="w-6 h-6" />
                    {{ t('athlete_current_fitness') }}
                  </h3>
                  <UBadge
                    :color="getStatusBadgeColor(profile.analysisJson.current_fitness.status) as any"
                    size="lg"
                  >
                    {{ profile.analysisJson.current_fitness.status_label }}
                  </UBadge>
                </div>
              </template>

              <div class="space-y-3">
                <div
                  v-for="(point, idx) in profile.analysisJson.current_fitness.key_points"
                  :key="idx"
                  class="flex gap-3"
                >
                  <UIcon
                    name="i-ph-caret-right-bold"
                    class="w-5 h-5 text-primary mt-0.5 flex-shrink-0"
                  />
                  <p class="text-default">{{ point }}</p>
                </div>
              </div>
            </UCard>

            <!-- Training Characteristics -->
            <UCard v-if="profile.analysisJson.training_characteristics" :ui="athleteProfileCardUi">
              <template #header>
                <h3 class="text-base font-semibold text-highlighted flex items-center gap-2">
                  <UIcon name="i-ph-graduation-cap-bold" class="w-6 h-6" />
                  {{ t('athlete_training_characteristics') }}
                </h3>
              </template>

              <div class="space-y-4">
                <div>
                  <p class="text-default leading-relaxed">
                    {{ profile.analysisJson.training_characteristics.training_style }}
                  </p>
                </div>

                <div class="grid grid-cols-1 md:grid-cols-2 gap-4 pt-4">
                  <div class="bg-muted p-4 rounded-lg">
                    <h4 class="text-sm font-semibold text-success mb-2 flex items-center gap-2">
                      <UIcon name="i-ph-check-circle-bold" class="w-5 h-5" />
                      {{ t('athlete_strengths') }}
                    </h4>
                    <ul class="space-y-1">
                      <li
                        v-for="strength in profile.analysisJson.training_characteristics.strengths"
                        :key="strength"
                        class="text-sm text-success"
                      >
                        • {{ strength }}
                      </li>
                    </ul>
                  </div>

                  <div>
                    <h4 class="text-sm font-semibold text-default mb-2 flex items-center gap-2">
                      <UIcon name="i-ph-trend-up-bold" class="w-5 h-5" />
                      {{ t('athlete_development_areas') }}
                    </h4>
                    <ul class="space-y-1">
                      <li
                        v-for="area in profile.analysisJson.training_characteristics
                          .areas_for_development"
                        :key="area"
                        class="text-sm text-default"
                      >
                        • {{ area }}
                      </li>
                    </ul>
                  </div>
                </div>
              </div>
            </UCard>

            <!-- Recovery Profile -->
            <UCard v-if="profile.analysisJson.recovery_profile" :ui="athleteProfileCardUi">
              <template #header>
                <h3 class="text-base font-semibold text-highlighted flex items-center gap-2">
                  <UIcon name="i-ph-heart-bold" class="w-6 h-6" />
                  {{ t('athlete_recovery_profile') }}
                </h3>
              </template>

              <div class="space-y-4">
                <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div v-if="profile.analysisJson.recovery_profile.recovery_pattern">
                    <h4 class="text-sm font-semibold text-highlighted mb-1">
                      {{ t('athlete_recovery_pattern') }}
                    </h4>
                    <p class="text-highlighted">
                      {{ profile.analysisJson.recovery_profile.recovery_pattern }}
                    </p>
                  </div>

                  <div v-if="profile.analysisJson.recovery_profile.hrv_trend">
                    <h4 class="text-sm font-semibold text-highlighted mb-1">
                      {{ t('athlete_hrv_trend') }}
                    </h4>
                    <p class="text-highlighted">
                      {{ profile.analysisJson.recovery_profile.hrv_trend }}
                    </p>
                  </div>

                  <div
                    v-if="profile.analysisJson.recovery_profile.sleep_quality"
                    class="md:col-span-2"
                  >
                    <h4 class="text-sm font-semibold text-highlighted mb-1">
                      {{ t('athlete_sleep_quality') }}
                    </h4>
                    <p class="text-highlighted">
                      {{ profile.analysisJson.recovery_profile.sleep_quality }}
                    </p>
                  </div>
                </div>

                <div class="pt-3 border-t">
                  <h4 class="text-sm font-semibold text-highlighted mb-2">
                    {{ t('athlete_key_observations') }}
                  </h4>
                  <div class="space-y-2">
                    <div
                      v-for="(obs, idx) in profile.analysisJson.recovery_profile.key_observations"
                      :key="idx"
                      class="flex gap-3"
                    >
                      <UIcon
                        name="i-ph-caret-right-bold"
                        class="w-5 h-5 text-primary mt-0.5 flex-shrink-0"
                      />
                      <p class="text-default">{{ obs }}</p>
                    </div>
                  </div>
                </div>
              </div>
            </UCard>

            <!-- Nutrition Profile -->
            <UCard v-if="profile.analysisJson.nutrition_profile" :ui="athleteProfileCardUi">
              <template #header>
                <h3 class="text-base font-semibold text-highlighted flex items-center gap-2">
                  <UIcon name="i-ph-fork-knife-bold" class="w-6 h-6" />
                  {{ t('athlete_nutrition_profile') }}
                </h3>
              </template>

              <div class="space-y-4">
                <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div v-if="profile.analysisJson.nutrition_profile.nutrition_pattern">
                    <h4 class="text-sm font-semibold text-highlighted mb-1">
                      {{ t('athlete_nutrition_pattern') }}
                    </h4>
                    <p class="text-highlighted">
                      {{ profile.analysisJson.nutrition_profile.nutrition_pattern }}
                    </p>
                  </div>

                  <div v-if="profile.analysisJson.nutrition_profile.caloric_balance">
                    <h4 class="text-sm font-semibold text-highlighted mb-1">
                      {{ t('athlete_caloric_balance') }}
                    </h4>
                    <p class="text-highlighted">
                      {{ profile.analysisJson.nutrition_profile.caloric_balance }}
                    </p>
                  </div>

                  <div
                    v-if="profile.analysisJson.nutrition_profile.macro_distribution"
                    class="md:col-span-2"
                  >
                    <h4 class="text-sm font-semibold text-highlighted mb-1">
                      {{ t('athlete_macro_distribution') }}
                    </h4>
                    <p class="text-highlighted">
                      {{ profile.analysisJson.nutrition_profile.macro_distribution }}
                    </p>
                  </div>
                </div>

                <div
                  v-if="profile.analysisJson.nutrition_profile.key_observations?.length"
                  class="pt-3 border-t"
                >
                  <h4 class="text-sm font-semibold text-highlighted mb-2">
                    {{ t('athlete_key_observations') }}
                  </h4>
                  <div class="space-y-2">
                    <div
                      v-for="(obs, idx) in profile.analysisJson.nutrition_profile.key_observations"
                      :key="idx"
                      class="flex gap-3"
                    >
                      <UIcon
                        name="i-ph-caret-right-bold"
                        class="w-5 h-5 text-primary mt-0.5 flex-shrink-0"
                      />
                      <p class="text-default">{{ obs }}</p>
                    </div>
                  </div>
                </div>
              </div>
            </UCard>

            <!-- Recent Performance -->
            <UCard v-if="profile.analysisJson.recent_performance" :ui="athleteProfileCardUi">
              <template #header>
                <div class="flex items-center justify-between">
                  <h3 class="text-base font-semibold text-highlighted flex items-center gap-2">
                    <UIcon name="i-ph-chart-bar-bold" class="w-6 h-6" />
                    {{ t('athlete_recent_performance') }}
                  </h3>
                  <UBadge
                    :color="
                      getTrendBadgeColor(profile.analysisJson.recent_performance.trend) as any
                    "
                    size="lg"
                  >
                    {{ formatTrend(profile.analysisJson.recent_performance.trend) }}
                  </UBadge>
                </div>
              </template>

              <div class="space-y-4">
                <div
                  v-if="profile.analysisJson.recent_performance.notable_workouts?.length"
                  class="divide-y divide-default"
                >
                  <h4 class="text-sm font-semibold text-highlighted">
                    {{ t('athlete_notable_workouts') }}
                  </h4>
                  <div
                    v-for="workout in profile.analysisJson.recent_performance.notable_workouts"
                    :key="workout.date"
                    class="py-3 first:pt-0 last:pb-0"
                  >
                    <div class="flex justify-between items-start mb-1">
                      <span class="font-medium">{{ workout.title }}</span>
                      <span class="text-sm text-toned">{{ formatShortDate(workout.date) }}</span>
                    </div>
                    <p class="text-sm text-default">
                      {{ workout.key_insight }}
                    </p>
                  </div>
                </div>

                <div
                  v-if="profile.analysisJson.recent_performance.patterns?.length"
                  class="pt-3 border-t"
                >
                  <h4 class="text-sm font-semibold text-highlighted mb-2">
                    {{ t('athlete_performance_patterns') }}
                  </h4>
                  <div class="space-y-2">
                    <div
                      v-for="(pattern, idx) in profile.analysisJson.recent_performance.patterns"
                      :key="idx"
                      class="flex gap-3"
                    >
                      <UIcon
                        name="i-ph-caret-right-bold"
                        class="w-5 h-5 text-primary mt-0.5 flex-shrink-0"
                      />
                      <p class="text-default">{{ pattern }}</p>
                    </div>
                  </div>
                </div>
              </div>
            </UCard>

            <!-- Recommendations Summary -->
            <UCard v-if="profile.analysisJson.recommendations_summary" :ui="athleteProfileCardUi">
              <template #header>
                <h3 class="text-base font-semibold text-highlighted flex items-center gap-2">
                  <UIcon name="i-ph-lightbulb-bold" class="w-6 h-6" />
                  {{ t('athlete_coaching_insights') }}
                </h3>
              </template>

              <div class="space-y-4">
                <div v-if="profile.analysisJson.recommendations_summary.recurring_themes?.length">
                  <h4 class="text-sm font-semibold text-highlighted mb-2">
                    {{ t('athlete_recurring_themes') }}
                  </h4>
                  <div class="space-y-2">
                    <div
                      v-for="(theme, idx) in profile.analysisJson.recommendations_summary
                        .recurring_themes"
                      :key="idx"
                      class="flex gap-3"
                    >
                      <UIcon
                        name="i-ph-caret-right-bold"
                        class="w-5 h-5 text-primary mt-0.5 flex-shrink-0"
                      />
                      <p class="text-default">{{ theme }}</p>
                    </div>
                  </div>
                </div>

                <div
                  v-if="profile.analysisJson.recommendations_summary.action_items?.length"
                  class="pt-3 border-t"
                >
                  <h4 class="text-sm font-semibold text-highlighted mb-3">
                    {{ t('athlete_action_items') }}
                  </h4>
                  <div class="space-y-3">
                    <div
                      v-for="(item, idx) in profile.analysisJson.recommendations_summary
                        .action_items"
                      :key="idx"
                      class="flex items-start gap-3 p-3 rounded-lg"
                      :class="getPriorityBackgroundClass(item.priority)"
                    >
                      <UBadge :color="getPriorityBadgeColor(item.priority) as any" size="sm">
                        {{ formatPriority(item.priority) }}
                      </UBadge>
                      <p class="flex-1 text-default">{{ item.action }}</p>
                    </div>
                  </div>
                </div>
              </div>
            </UCard>

            <!-- Planning Context -->
            <UCard v-if="profile.analysisJson.planning_context" :ui="athleteProfileCardUi">
              <template #header>
                <h3 class="text-base font-semibold text-highlighted flex items-center gap-2">
                  <UIcon name="i-ph-calendar-blank-bold" class="w-6 h-6" />
                  {{ t('athlete_planning_context') }}
                </h3>
              </template>

              <div class="space-y-4">
                <div>
                  <h4 class="text-sm font-semibold text-default mb-2">
                    {{ t('athlete_current_focus') }}
                  </h4>
                  <p class="text-default">
                    {{ profile.analysisJson.planning_context.current_focus }}
                  </p>
                </div>

                <div
                  v-if="
                    profile.analysisJson.planning_context.limitations?.length ||
                    profile.analysisJson.planning_context.opportunities?.length
                  "
                  class="grid grid-cols-1 md:grid-cols-2 gap-4"
                >
                  <div v-if="profile.analysisJson.planning_context.limitations?.length">
                    <h4 class="text-sm font-semibold mb-2 text-warning">
                      ⚠️ {{ t('athlete_limitations') }}
                    </h4>
                    <ul class="space-y-1">
                      <li
                        v-for="limit in profile.analysisJson.planning_context.limitations"
                        :key="limit"
                        class="text-sm text-default"
                      >
                        • {{ limit }}
                      </li>
                    </ul>
                  </div>

                  <div v-if="profile.analysisJson.planning_context.opportunities?.length">
                    <h4 class="text-sm font-semibold mb-2 text-success">
                      ✨ {{ t('athlete_opportunities') }}
                    </h4>
                    <ul class="space-y-1">
                      <li
                        v-for="opp in profile.analysisJson.planning_context.opportunities"
                        :key="opp"
                        class="text-sm text-default"
                      >
                        • {{ opp }}
                      </li>
                    </ul>
                  </div>
                </div>
              </div>
            </UCard>
          </div>

          <!-- Actions -->
          <div class="actions mt-6 flex justify-between items-center">
            <div class="flex gap-4">
              <UButton
                color="neutral"
                variant="outline"
                @click="
                  () => {
                    void handlePrint()
                  }
                "
              >
                <UIcon name="i-ph-printer-bold" class="w-4 h-4 mr-2" />
                {{ t('athlete_print') }}
              </UButton>

              <UButton
                v-if="isViewingHistorical"
                color="primary"
                @click="
                  () => {
                    void resetToLatest()
                  }
                "
              >
                <UIcon name="i-ph-arrows-clockwise-bold" class="w-4 h-4 mr-2" />
                {{ t('athlete_view_latest_profile') }}
              </UButton>

              <UButton
                v-else
                color="primary"
                :loading="userStore.generating"
                :disabled="userStore.generating"
                @click="
                  () => {
                    void generateNewProfile()
                  }
                "
              >
                <UIcon name="i-ph-arrows-clockwise-bold" class="w-4 h-4 mr-2" />
                {{ userStore.generating ? t('athlete_generating') : t('athlete_regenerate') }}
              </UButton>
            </div>

            <AiFeedback
              v-if="profile.llmUsageId"
              :llm-usage-id="profile.llmUsageId"
              :initial-feedback="profile.feedback"
              :initial-feedback-text="profile.feedbackText"
            />
          </div>
        </div>

        <UiEmptyState
          v-else
          icon="i-ph-user-bold"
          :title="isViewingHistorical ? t('athlete_not_found_date') : t('athlete_not_found')"
          :description="isViewingHistorical ? undefined : t('athlete_empty_desc')"
        >
          <UButton
            v-if="isViewingHistorical"
            @click="
              () => {
                void resetToLatest()
              }
            "
            >{{ t('athlete_view_latest_profile') }}</UButton
          >
          <UButton
            v-else
            :loading="userStore.generating"
            @click="
              () => {
                void generateNewProfile()
              }
            "
            >{{ t('athlete_generate') }}</UButton
          >
        </UiEmptyState>
      </div>
    </template>

    <template #footer />
  </UDashboardPanel>

  <UModal
    v-model:open="isShareModalOpen"
    :title="t('athlete_share_title')"
    :description="t('athlete_share_description')"
  >
    <template #body>
      <div class="space-y-4">
        <div v-if="generatingShareLink" class="flex items-center justify-center py-8">
          <UIcon name="i-ph-circle-notch-bold" class="w-8 h-8 animate-spin text-primary" />
        </div>
        <div v-else-if="shareLink" class="space-y-4">
          <UFormField :label="t('athlete_share_link')">
            <div class="flex gap-2">
              <UInput v-model="shareLink" readonly class="flex-1" />
              <UButton
                icon="i-ph-clipboard-bold"
                color="neutral"
                variant="outline"
                @click="
                  () => {
                    void copyToClipboard()
                  }
                "
              >
                {{ t('athlete_copy') }}
              </UButton>
            </div>
          </UFormField>
          <p class="text-xs text-muted">
            {{ t('athlete_share_readonly') }}
          </p>
          <ShareStopButton @stop="stopSharing" />
        </div>
        <div v-else class="flex flex-col items-center justify-center py-8 text-center">
          <UIcon name="i-ph-link-bold" class="w-8 h-8 text-dimmed mb-2" />
          <p class="text-toned mb-4">{{ t('athlete_share_hint') }}</p>
          <UButton
            color="primary"
            :loading="generatingShareLink"
            @click="() => generateShareLink()"
          >
            {{ t('athlete_generate_link') }}
          </UButton>
        </div>
      </div>
    </template>
    <template #footer>
      <UButton
        :label="t('athlete_close')"
        color="neutral"
        variant="outline"
        @click="
          () => {
            isShareModalOpen = false
          }
        "
      />
    </template>
  </UModal>
</template>

<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'
  import { getStartOfLocalDateUTC } from '#shared/local-day'
  import { type DateValue, parseDate } from '@internationalized/date'
  import { athleteProfileCardUi } from '~/utils/mobile-surface-ui'

  definePageMeta({
    middleware: 'auth'
  })

  const { t } = useTranslate('profile')
  const toast = useToast()
  const { formatDate, formatDateUTC, formatShortDate, timezone } = useFormat()
  const { getTrendLabel } = useScoreColor()
  const { poll } = usePolling()

  const userStore = useUserStore()

  // Date selection state
  const { today: localDay } = useLocalDay()
  const today = computed(() => parseDate(localDay.value))
  const selectedDate = ref<DateValue | null>(null)

  // Computed label for the date picker button
  const selectedDateLabel = computed(() => {
    if (!selectedDate.value) {
      return t.value('athlete_latest')
    }
    return formatDateUTC(`${selectedDate.value.toString()}T00:00:00Z`)
  })

  // Build query parameters based on selected date
  const queryParams = computed(() => {
    const params: any = {
      type: 'ATHLETE_PROFILE',
      limit: 1
    }

    if (selectedDate.value) {
      // Find profile on or before the selected date, that day included
      const tomorrow = selectedDate.value.add({ days: 1 }).toString()
      const end = getStartOfLocalDateUTC(timezone.value, tomorrow).getTime() - 1
      params.beforeDate = new Date(end).toISOString()
    }

    return params
  })

  // Fetch athlete profile based on selected date
  const {
    data: profile,
    pending,
    refresh
  } = await useFetch('/api/reports', {
    query: queryParams,
    transform: (data: any) => (data && data.length > 0 ? data[0] : null),
    watch: [queryParams]
  })

  // Share state
  const isShareModalOpen = ref(false)

  const { shareLink, generatingShareLink, generateShareLink, stopSharing } = useResourceShare(
    'REPORT',
    computed(() => profile.value?.id)
  )

  const copyToClipboard = () => {
    if (!shareLink.value) return

    navigator.clipboard.writeText(shareLink.value)
    toast.add({
      title: t.value('athlete_toast_copied_title'),
      description: t.value('athlete_toast_copied_description'),
      color: 'success'
    })
  }

  // Watch for share modal opening to generate link if it doesn't exist
  watch(isShareModalOpen, (newValue) => {
    if (newValue && !shareLink.value) {
      generateShareLink()
    }
  })

  // Watch for profile changes to reset share link
  watch(
    () => profile.value?.id,
    () => {
      shareLink.value = ''
    }
  )

  // Check if viewing a historical profile (not the latest)
  const isViewingHistorical = computed(() => {
    return selectedDate.value !== null
  })

  // Date change handler
  const handleDateChange = async (date: DateValue | null | undefined) => {
    if (date) {
      selectedDate.value = date
    } else {
      selectedDate.value = null
    }
    // refresh will be triggered automatically by watch
  }

  // Reset to latest profile
  const resetToLatest = () => {
    selectedDate.value = null
    // refresh will be triggered automatically by watch
  }

  // Poll for updates while the profile is queued or being generated
  const isGenerating = (status?: string) =>
    ['PENDING', 'QUEUED', 'PROCESSING'].includes(status ?? '')

  const startPolling = () => {
    poll(
      async () => {
        await refresh()
        return profile.value
      },
      (data: any) => !isGenerating(data?.status),
      {
        interval: 5000,
        // As long as the generation task may run
        maxAttempts: 120
      }
    )
  }

  // On the way into generating only, so that a queued profile that starts has one poll
  watch(
    () => isGenerating(profile.value?.status),
    (generating) => {
      if (generating) startPolling()
    },
    { immediate: true }
  )

  const { onTaskCompleted, onTaskFailed } = useUserRunsState()
  onTaskCompleted('generate-athlete-profile', () => refresh())
  onTaskFailed('generate-athlete-profile', () => refresh(), { statuses: ['FAILED', 'CANCELED'] })

  const statusColor = computed(() => {
    if (!profile.value) return 'neutral'
    const colors: Record<string, string> = {
      PENDING: 'warning',
      PROCESSING: 'info',
      COMPLETED: 'success',
      FAILED: 'error'
    }
    return colors[profile.value.status] || 'neutral'
  })

  const getStatusBadgeColor = (status: string) => {
    const colors: Record<string, string> = {
      excellent: 'success',
      good: 'info',
      moderate: 'warning',
      developing: 'info',
      recovering: 'warning'
    }
    return colors[status] || 'neutral'
  }

  const getTrendBadgeColor = (trend: string) => {
    const colors: Record<string, string> = {
      improving: 'success',
      stable: 'info',
      declining: 'warning',
      variable: 'neutral'
    }
    return colors[trend] || 'neutral'
  }

  const getPriorityBadgeColor = (priority: string) => {
    const colors: Record<string, string> = {
      high: 'error',
      medium: 'warning',
      low: 'success'
    }
    return colors[priority] || 'neutral'
  }

  const getPriorityBackgroundClass = (priority: string) => {
    const classes: Record<string, string> = {
      high: 'bg-error/10',
      medium: 'bg-warning/10',
      low: 'bg-success/10'
    }
    return classes[priority] || 'bg-muted'
  }

  const formatTrend = (trend: string) => {
    return getTrendLabel(trend)
  }

  const formatProfileStatus = (status: string) =>
    ['PENDING', 'PROCESSING', 'COMPLETED', 'FAILED'].includes(status)
      ? t.value(`athlete_status_${status.toLowerCase()}`)
      : status

  const formatPriority = (priority: string) =>
    ['high', 'medium', 'low'].includes(priority)
      ? t.value(`athlete_priority_${priority}`)
      : priority

  const handlePrint = () => {
    window.print()
  }

  async function generateNewProfile() {
    await userStore.generateProfile()
    // Refresh local data after store action completes/updates
    await refresh()
  }

  useHead(() => ({
    title: t.value('athlete_title'),
    meta: [
      {
        name: 'description',
        content: t.value('athlete_meta_description')
      }
    ]
  }))
</script>

<style scoped>
  @media print {
    nav,
    .actions {
      display: none;
    }
  }
</style>
