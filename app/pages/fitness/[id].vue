<template>
  <UDashboardPanel id="fitness-detail">
    <template #header>
      <UDashboardNavbar :ui="{ title: 'hidden!' }" :title="navTitle">
        <template #leading>
          <UiBackButton to="/fitness" history />
        </template>
        <template #right>
          <div class="flex items-center gap-2">
            <DashboardTriggerMonitorButton />

            <UButton
              :aria-label="t('detail_share')"
              icon="i-ph-share-network-bold"
              color="neutral"
              variant="outline"
              size="sm"
              @click="
                () => {
                  isShareModalOpen = true
                }
              "
            >
              <span class="hidden sm:inline">{{ t('detail_share') }}</span>
            </UButton>

            <UButton
              v-if="wellness"
              :aria-label="t('detail_edit')"
              icon="i-ph-note-pencil-bold"
              color="neutral"
              variant="outline"
              size="sm"
              @click="
                () => {
                  isEditModalOpen = true
                }
              "
            >
              <span class="hidden sm:inline">{{ t('detail_edit') }}</span>
            </UButton>

            <UButton
              :aria-label="t('detail_new_chat')"
              icon="i-ph-chat-circle-dots-bold"
              color="neutral"
              variant="outline"
              size="sm"
              @click="
                () => {
                  void chatAboutWellness()
                }
              "
            >
              <span class="hidden sm:inline">{{ t('detail_new_chat') }}</span>
              <span class="sm:hidden">{{ t('detail_chat') }}</span>
            </UButton>
          </div>
        </template>
      </UDashboardNavbar>
    </template>

    <template #body>
      <UiPageSkeleton v-if="loading" title />

      <div v-else-if="error" class="p-6 text-center">
        <div class="p-4 bg-error/5 rounded-xl">
          <p class="text-error font-semibold">{{ error }}</p>
          <UButton color="neutral" variant="ghost" to="/fitness" class="mt-4">{{
            t('detail_back')
          }}</UButton>
        </div>
      </div>

      <div v-else-if="wellness" class="space-y-4 sm:space-y-6 pb-24">
        <!-- Dashboard Branding -->
        <div>
          <div class="flex items-center gap-2 text-xs font-medium text-muted mb-1">
            <UIcon name="i-ph-calendar-blank-bold" class="size-3" />
            {{ formatLongDate(wellness.date) }}
          </div>
          <h1 class="text-2xl font-semibold tracking-tight text-highlighted">
            {{ t('detail_report_title') }}
          </h1>
          <UiGarminCredit />
        </div>

        <section
          v-if="summaryMetrics.length"
          class="grid grid-cols-2 gap-4 rounded-xl border border-default bg-default p-4 sm:p-5 md:grid-cols-4"
        >
          <UiStatCard
            v-for="metric in summaryMetrics"
            :key="metric.key"
            flat
            :label="metric.label"
            :value="metric.value"
            :unit="metric.unit"
          >
            <span v-if="metric.trend" class="flex items-center gap-1 text-muted">
              <UIcon :name="metric.trend.icon" class="size-3" />
              {{ t('detail_vs_baseline', { value: metric.trend.text }) }}
            </span>
          </UiStatCard>
        </section>

        <!-- 2. AI Analysis Section -->
        <UCard>
          <template #header>
            <div class="flex items-center justify-between">
              <div class="flex items-center gap-2">
                <UIcon name="i-ph-sparkle-bold" class="size-4 text-primary" />
                <h2 class="text-lg font-semibold text-highlighted">
                  {{ t('detail_ai_title') }}
                </h2>
              </div>
              <UButton
                v-if="!isProcessing && wellness.aiAnalysisJson"
                :icon="wellness.aiAnalysisJson ? 'i-ph-arrows-clockwise-bold' : 'i-ph-sparkle-bold'"
                color="neutral"
                variant="ghost"
                size="xs"
                :loading="analyzingWellness"
                @click="
                  () => {
                    void analyzeWellness()
                  }
                "
              >
                {{ wellness.aiAnalysisJson ? t('detail_reanalyze') : t('detail_analyze') }}
              </UButton>
            </div>
          </template>

          <div v-if="wellness.aiAnalysisJson" class="space-y-6">
            <!-- Executive Summary -->
            <div class="p-5 bg-muted rounded-xl">
              <div class="flex items-center justify-between mb-2">
                <div class="flex items-center gap-2 text-primary">
                  <UIcon name="i-ph-lightbulb-bold" class="size-5" />
                  <span class="text-xs font-semibold">{{ t('detail_executive_summary') }}</span>
                </div>
                <UBadge
                  v-if="wellness.aiAnalysisJson.status"
                  :class="getStatusBadgeClass(wellness.aiAnalysisJson.status)"
                  variant="soft"
                  size="sm"
                >
                  {{ formatStatus(wellness.aiAnalysisJson.status) }}
                </UBadge>
              </div>
              <p class="text-sm leading-relaxed text-default">
                {{ wellness.aiAnalysisJson.executive_summary }}
              </p>
            </div>

            <!-- Recommendations -->
            <div v-if="wellness.aiAnalysisJson.recommendations?.length" class="space-y-3">
              <h3 class="text-base font-semibold text-highlighted">
                {{ t('detail_recommendations') }}
              </h3>
              <div class="grid grid-cols-1 md:grid-cols-2 gap-3">
                <div
                  v-for="(rec, index) in wellness.aiAnalysisJson.recommendations"
                  :key="index"
                  class="border-l-4 pl-3"
                  :class="getPriorityBorderClass(rec.priority)"
                >
                  <div class="flex items-center justify-between mb-1">
                    <h4 class="text-sm font-semibold text-highlighted">
                      {{ rec.title }}
                    </h4>
                    <span
                      v-if="rec.priority"
                      :class="getPriorityBadgeClass(rec.priority)"
                      class="text-2xs font-semibold px-1.5 py-0.5 rounded-full"
                    >
                      {{ formatPriority(rec.priority) }}
                    </span>
                  </div>
                  <p class="text-xs text-toned leading-normal">
                    {{ rec.description }}
                  </p>
                </div>
              </div>
            </div>

            <!-- Detailed Sections -->
            <div
              v-if="wellness.aiAnalysisJson.sections"
              class="grid grid-cols-1 md:grid-cols-2 gap-6 pt-4 border-t border-default"
            >
              <div
                v-for="(section, index) in wellness.aiAnalysisJson.sections"
                :key="index"
                class="space-y-3"
              >
                <div class="flex items-center justify-between">
                  <h4 class="text-sm font-semibold text-highlighted">
                    {{ section.title }}
                  </h4>
                  <span
                    v-if="section.status || section.type"
                    :class="getStatusBadgeClass(section.status || section.type)"
                    class="text-xs font-semibold"
                  >
                    {{ formatStatus(section.status || section.type) }}
                  </span>
                </div>
                <div>
                  <ul v-if="section.analysis_points?.length" class="space-y-2">
                    <li
                      v-for="(point, pIndex) in section.analysis_points"
                      :key="pIndex"
                      class="flex items-start gap-2 text-xs text-default leading-normal"
                    >
                      <UIcon
                        name="i-ph-caret-double-right-bold"
                        class="size-3 mt-0.5 text-muted shrink-0"
                      />
                      <span>{{ point }}</span>
                    </li>
                  </ul>
                  <p v-else class="text-xs text-default leading-relaxed">
                    {{ section.content }}
                  </p>
                </div>
              </div>
            </div>

            <!-- Footer -->
            <div
              v-if="wellness.aiAnalyzedAt"
              class="flex justify-between items-center pt-4 border-t border-default"
            >
              <div class="text-xs font-medium text-muted">
                {{ t('detail_generated_by', { date: formatLongDate(wellness.aiAnalyzedAt) }) }}
              </div>
            </div>
          </div>

          <div v-else-if="isProcessing" class="py-6 text-center">
            <UIcon name="i-ph-circle-notch-bold" class="size-8 animate-spin text-muted mb-4" />
            <p class="text-xs font-medium text-muted">
              {{ t('detail_analyzing') }}
            </p>
          </div>

          <div v-else class="flex flex-wrap items-center justify-between gap-3">
            <div class="max-w-prose">
              <h3 class="text-base font-semibold text-highlighted">
                {{
                  wellness.aiAnalysisStatus === 'FAILED'
                    ? t('detail_analysis_failed_heading')
                    : t('detail_no_analysis')
                }}
              </h3>
              <p class="mt-1 text-sm text-muted">
                {{
                  wellness.aiAnalysisStatus === 'FAILED'
                    ? t('detail_retry_hint')
                    : t('detail_run_hint')
                }}
              </p>
            </div>
            <UButton color="primary" variant="solid" @click="analyzeWellness">{{
              t('detail_analyze')
            }}</UButton>
          </div>
        </UCard>

        <!-- 3. Sleep & Subjective -->
        <div class="grid grid-cols-1 gap-4 sm:gap-6 lg:grid-cols-2 lg:[&>:only-child]:col-span-2">
          <UCard v-if="hasSleep">
            <template #header>
              <div class="flex items-center justify-between">
                <h3 class="text-base font-semibold text-highlighted">
                  {{ t('detail_sleep_quality') }}
                </h3>
                <span v-if="wellness.sleepScore" class="text-xl font-semibold text-highlighted"
                  >{{ wellness.sleepScore }}%</span
                >
              </div>
            </template>
            <div>
              <WellnessMetricRow
                v-if="sleepHours != null"
                :label="t('detail_duration')"
                :value="`${formatNumber(sleepHours, 1)} h`"
              />
              <WellnessMetricRow
                v-if="wellness.sleepQuality"
                :label="t('detail_quality_score')"
                :value="formatSleepQuality(wellness.sleepQuality)"
              />
              <SleepAnalysis v-if="sleepData" :sleep="sleepData" class="mt-5" />
            </div>
          </UCard>

          <UCard v-if="hasSubjective">
            <template #header>
              <h3 class="text-base font-semibold text-highlighted">
                {{ t('detail_subjective_title') }}
              </h3>
            </template>
            <div>
              <WellnessMetricRow
                v-if="wellness.soreness"
                :label="t('detail_soreness')"
                :value="`${wellness.soreness}/10`"
                :sub-label="getSorenessLabel(wellness.soreness)"
              />
              <WellnessMetricRow
                v-if="wellness.fatigue"
                :label="t('detail_fatigue')"
                :value="`${wellness.fatigue}/10`"
                :sub-label="getFatigueLabel(wellness.fatigue)"
              />
              <WellnessMetricRow
                v-if="wellness.stress"
                :label="t('detail_stress')"
                :value="`${normalizedStress}/10`"
                :sub-label="getStressLabel(normalizedStress ?? 0)"
              />
              <WellnessMetricRow
                v-if="wellness.mood"
                :label="t('detail_mood')"
                :value="`${wellness.mood}/10`"
                :sub-label="getMoodLabel(wellness.mood)"
              />
              <WellnessMetricRow
                v-if="wellness.motivation"
                :label="t('detail_motivation')"
                :value="`${wellness.motivation}/10`"
                :sub-label="getMotivationLabel(wellness.motivation)"
              />
            </div>
          </UCard>
        </div>

        <section
          class="grid grid-cols-1 gap-x-10 gap-y-6 rounded-xl border border-default bg-default p-4 sm:p-5"
          :class="hasBodyMetrics && 'lg:grid-cols-2'"
        >
          <div>
            <h2 class="mb-2 text-base font-semibold text-highlighted">
              {{ t('detail_vitals_title') }}
            </h2>
            <WellnessMetricRow
              v-if="wellness.restingHr"
              :label="t('detail_resting_hr')"
              :value="`${wellness.restingHr} bpm`"
            />
            <WellnessMetricRow
              v-if="wellness.avgSleepingHr"
              :label="t('detail_sleeping_hr')"
              :value="`${wellness.avgSleepingHr} bpm`"
            />
            <WellnessMetricRow
              v-if="wellness.hrv"
              label="HRV (rMSSD)"
              :value="`${formatNumber(wellness.hrv)} ms`"
            />
            <WellnessMetricRow
              v-if="wellness.hrvSdnn"
              label="HRV SDNN"
              :value="`${formatNumber(wellness.hrvSdnn)} ms`"
            />
            <WellnessMetricRow
              v-if="wellness.spO2"
              :label="t('detail_spo2')"
              :value="`${formatNumber(wellness.spO2, 1)}%`"
            />
            <WellnessMetricRow
              v-if="wellness.respiration"
              :label="t('detail_respiration_rate')"
              :value="`${formatNumber(wellness.respiration, 1)} br/min`"
            />
            <WellnessMetricRow
              v-if="wellness.systolic && wellness.diastolic"
              :label="t('detail_blood_pressure')"
              :value="`${wellness.systolic}/${wellness.diastolic} mmHg`"
            />
          </div>
          <div v-if="hasBodyMetrics">
            <h2 class="mb-2 text-base font-semibold text-highlighted">
              {{ t('detail_body_title') }}
            </h2>
            <WellnessMetricRow
              v-if="wellness.weight"
              :label="t('detail_weight')"
              :value="formatWeight(wellness.weight)"
            />
            <WellnessMetricRow
              v-if="wellness.bodyFat"
              :label="t('detail_body_fat')"
              :value="`${formatNumber(wellness.bodyFat, 1)}%`"
            />
            <WellnessMetricRow
              v-if="wellness.abdomen"
              :label="t('detail_abdomen')"
              :value="`${formatNumber(bodyValue(wellness.abdomen, lengthUnit), 1, { trimZeros: true })} ${lengthUnit.label}`"
            />
            <WellnessMetricRow
              v-if="wellness.vo2max"
              label="VO2 Max"
              :value="formatNumber(wellness.vo2max, 1)"
            />
            <WellnessMetricRow
              v-if="wellness.skinTemp != null"
              :label="t('detail_skin_temp')"
              :value="
                formatSkinTemperature(
                  wellness.skinTemp,
                  userStore.profile?.temperatureUnits || 'Celsius'
                )
              "
            />
            <WellnessMetricRow
              v-if="wellness.menstrualPhase"
              :label="t('detail_cycle_phase')"
              :value="wellness.menstrualPhase"
              class="text-muted"
            />
          </div>
        </section>

        <section v-if="hasNotes" class="rounded-xl border border-default bg-default p-4 sm:p-5">
          <h2 class="mb-2 text-base font-semibold text-highlighted">
            {{ t('detail_notes_title') }}
          </h2>
          <WellnessMetricRow
            v-if="wellness.injury"
            :label="t('wellness_edit_injury')"
            :value="wellness.injury"
          />
          <WellnessMetricRow
            v-if="wellness.tags"
            :label="t('wellness_edit_tags')"
            :value="wellness.tags"
          />
          <div v-if="wellness.comments" class="py-2">
            <h3 class="text-xs font-medium text-muted">{{ t('wellness_edit_comments') }}</h3>
            <p class="mt-1 whitespace-pre-line text-sm text-default">{{ wellness.comments }}</p>
          </div>
        </section>

        <!-- 6. Raw Technical Data -->
        <div class="space-y-4">
          <JsonViewer
            v-if="wellness.rawJson"
            :title="t('detail_raw_data')"
            :data="wellness.rawJson"
            filename="wellness-raw.json"
          />
          <JsonViewer
            v-if="wellness.history"
            :title="t('detail_history')"
            :data="wellness.history"
            filename="wellness-history.json"
          />
        </div>

        <div
          v-if="wellness.llmUsageId"
          class="flex justify-end px-4 pt-6 sm:px-0 border-t border-default"
        >
          <AiFeedback
            :llm-usage-id="wellness.llmUsageId"
            :initial-feedback="wellness.feedback"
            :initial-feedback-text="wellness.feedbackText"
          />
        </div>
      </div>
    </template>
  </UDashboardPanel>

  <!-- Share Modal -->
  <UModal
    v-model:open="isShareModalOpen"
    :title="t('detail_share_title')"
    :description="t('detail_share_description')"
  >
    <template #body>
      <ShareAccessPanel
        :link="shareLink"
        :loading="generatingShareLink"
        :expiry-value="shareExpiryValue"
        resource-label="wellness insight"
        :share-title="t('detail_share_subject', { title: navTitle })"
        @update:expiry-value="shareExpiryValue = $event"
        @generate="generateShareLink"
        @stop="stopSharing"
        @copy="copyToClipboard"
      />
    </template>
  </UModal>

  <FitnessWellnessEditModal
    v-model:open="isEditModalOpen"
    :wellness="wellness"
    @updated="fetchWellness"
  />
</template>

<script setup lang="ts">
  import { formatReadiness } from '#shared/readiness'
  import { formatSleepQuality } from '#shared/sleep-quality'
  import { useTranslate } from '@tolgee/vue'
  import SleepAnalysis from '~/components/fitness/SleepAnalysis.vue'
  import JsonViewer from '~/components/JsonViewer.vue'
  import { formatHeight, formatSkinTemperature } from '~/utils/metrics'
  import { isRunForOtherWellness, normalizeStressScore } from '~/utils/wellness'
  import { isAnalysisProcessing } from '#shared/analysis-status'
  import { GENERATION_FAILURE_STATUSES } from '~/utils/generation-outcome'

  const { serverError, errorText } = useServerMessage()

  definePageMeta({
    middleware: 'auth',
    layout: 'default'
  })

  const route = useRoute()
  const toast = useToast()
  const { t } = useTranslate('fitness')
  const { formatLocalizedDate } = useLocalizedDate()
  const { formatDateUTC, formatWeight, timezone } = useFormat()
  const userStore = useUserStore()
  const wellness = usePageState<any>(`wellness-day:${route.params.id}:wellness`, () => null)
  const isProcessing = computed(() =>
    isAnalysisProcessing(wellness.value?.aiAnalysisStatus, wellness.value?.updatedAt)
  )
  const loading = usePageLoading(`wellness-day:${route.params.id}`)
  const fetchPage = usePageFetch()
  const error = ref<string | null>(null)

  // Feature states
  const analyzingWellness = ref(false)
  const isEditModalOpen = ref(false)
  const isShareModalOpen = ref(false)
  const shareExpiryValue = ref('2592000')

  const { shareLink, generatingShareLink, generateShareLink, stopSharing } = useResourceShare(
    'WELLNESS',
    computed(() => wellness.value?.id)
  )

  const { refresh: refreshRuns } = useUserRuns()
  const { onTaskCompleted, onTaskFailed } = useUserRunsState({ checkOutput: true })

  onTaskCompleted('analyze-wellness', async (run) => {
    if (isRunForOtherWellness(run, wellness.value?.id)) return
    await fetchWellness()
    analyzingWellness.value = false
    if (run.resultUnknown) return
    toast.add({
      title: t.value('detail_toast_complete_title'),
      description: t.value('detail_toast_complete_description'),
      color: 'success',
      icon: 'i-ph-check-circle-bold'
    })
  })

  onTaskFailed(
    'analyze-wellness',
    async (run) => {
      if (isRunForOtherWellness(run, wellness.value?.id)) return
      analyzingWellness.value = false
      if (wellness.value) {
        wellness.value.aiAnalysisStatus = 'FAILED'
      }
      if (run.status === 'CANCELED') return
      toast.add({
        title: t.value('detail_toast_failed_title'),
        description: run.error?.message || t.value('detail_toast_failed_description'),
        color: 'error',
        icon: 'i-ph-warning-circle-bold'
      })
    },
    { statuses: GENERATION_FAILURE_STATUSES }
  )

  // Computed
  const navTitle = computed(() => {
    if (!wellness.value) return t.value('detail_nav_fallback')
    return formatLocalizedDate(wellness.value.date, {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
      timeZone: 'UTC'
    })
  })
  const normalizedStress = computed(() => normalizeStressScore(wellness.value?.stress))

  const sleepData = computed(() => {
    if (wellness.value?.rawJson?.sleep?.score?.stage_summary) return wellness.value.rawJson.sleep

    const hasStageBreakdown = Boolean(
      wellness.value?.sleepDeepSecs ||
      wellness.value?.sleepRemSecs ||
      wellness.value?.sleepLightSecs
    )

    // Without stages there is nothing to show beside the duration.
    if (hasStageBreakdown) {
      return {
        totalSecs: wellness.value.sleepSecs,
        deepSecs: wellness.value.sleepDeepSecs,
        remSecs: wellness.value.sleepRemSecs,
        lightSecs: wellness.value.sleepLightSecs,
        awakeSecs: wellness.value.sleepAwakeSecs
      }
    }

    return null
  })

  const lengthUnit = computed(() => bodyLengthUnit(userStore.profile?.heightUnits))

  const sleepHours = computed(() => wellness.value?.sleepHours)

  const summaryMetrics = computed(() => {
    const w = wellness.value
    if (!w) return []
    return (
      [
        {
          key: 'recoveryScore',
          label: t.value('detail_recovery'),
          value: w.recoveryScore,
          unit: '%'
        },
        {
          key: 'readiness',
          label: t.value('detail_readiness'),
          value: w.readiness != null ? formatReadiness(w.readiness, w) : null,
          unit: ''
        },
        {
          key: 'sleepHours',
          label: t.value('detail_sleep'),
          value: formatNumber(w.sleepHours, 1),
          unit: 'h'
        },
        { key: 'hrv', label: 'HRV', value: w.hrv && Math.round(w.hrv), unit: 'ms' }
      ]
        // Only HRV uses zero for a missing reading. Zero hours can be an athlete's own entry.
        .filter((metric) => (metric.key === 'hrv' ? w.hrv : w[metric.key] != null))
        .map((metric) => ({ ...metric, trend: getTrend(metric.key) }))
    )
  })

  const hasAny = (keys: string[]) => keys.some((key) => wellness.value?.[key])
  const hasSleep = computed(
    () =>
      sleepData.value != null || sleepHours.value != null || hasAny(['sleepScore', 'sleepQuality'])
  )
  const hasSubjective = computed(() =>
    hasAny(['soreness', 'fatigue', 'stress', 'mood', 'motivation'])
  )
  const hasBodyMetrics = computed(() =>
    hasAny(['weight', 'bodyFat', 'abdomen', 'vo2max', 'skinTemp', 'menstrualPhase'])
  )

  const hasNotes = computed(() => hasAny(['injury', 'tags', 'comments']))

  // Fetch wellness data
  async function fetchWellness() {
    loading.value = true
    error.value = null

    try {
      const id = route.params.id as string
      wellness.value = await fetchPage(`/api/wellness/${id}`)
    } catch (e: any) {
      if (import.meta.server) throw e
      console.error('Error fetching wellness:', e)
      error.value = errorText(e) || t.value('detail_load_failed')
    } finally {
      loading.value = false
    }
  }

  // Share functionality
  const copyToClipboard = () => {
    if (!shareLink.value) return

    navigator.clipboard.writeText(shareLink.value)
    toast.add({
      title: t.value('detail_toast_copied_title'),
      description: t.value('detail_toast_copied_description'),
      color: 'success'
    })
  }

  watch(isShareModalOpen, (newValue) => {
    if (newValue && !shareLink.value) {
      generateShareLink()
    }
  })

  // Chat functionality
  function chatAboutWellness() {
    if (!wellness.value) return
    navigateTo({
      path: '/chat',
      query: { wellnessId: wellness.value.id }
    })
  }

  // AI Analysis functionality
  async function analyzeWellness() {
    if (!wellness.value) return

    analyzingWellness.value = true
    try {
      const result = (await $fetch<any, string & {}>('/api/wellness/analyze', {
        method: 'POST',
        body: {
          wellnessId: wellness.value.id
        }
      })) as any

      // If already completed, update immediately
      if (result.status === 'COMPLETED' && result.analysis) {
        wellness.value.aiAnalysisJson = result.analysis
        wellness.value.aiAnalyzedAt = result.analyzedAt
        wellness.value.aiAnalysisStatus = 'COMPLETED'
        wellness.value.llmUsageId = result.llmUsageId
        wellness.value.feedback = result.feedback
        wellness.value.feedbackText = result.feedbackText
        analyzingWellness.value = false

        toast.add({
          title: t.value('detail_toast_ready_title'),
          description: t.value('detail_toast_ready_description'),
          color: 'success',
          icon: 'i-ph-check-circle-bold'
        })
        return
      }

      // Update status and start polling
      wellness.value.aiAnalysisStatus = result.status || 'PROCESSING'
      wellness.value.updatedAt = new Date().toISOString()
      refreshRuns()

      toast.add({
        title: t.value('detail_toast_started_title'),
        description: t.value('detail_toast_started_description'),
        color: 'info',
        icon: 'i-ph-sparkle-bold'
      })
    } catch (e: any) {
      console.error('Error triggering wellness analysis:', e)
      analyzingWellness.value = false
      toast.add({
        title: t.value('detail_toast_failed_title'),
        description: serverError(e) || t.value('detail_toast_start_failed'),
        color: 'error',
        icon: 'i-ph-warning-circle-bold'
      })
    }
  }

  // Utility functions
  function formatLongDate(date: string | Date) {
    return formatLocalizedDate(date, {
      weekday: 'long',
      month: 'long',
      day: 'numeric',
      year: 'numeric',
      timeZone: 'UTC'
    })
  }

  function formatStatus(status: string) {
    if (!status) return ''
    return status.replace(/_/g, ' ').replace(/\b\w/g, (l) => l.toUpperCase())
  }

  function formatPriority(priority: string) {
    const p = String(priority).toLowerCase()
    return ['critical', 'high', 'medium', 'low'].includes(p)
      ? t.value(`detail_priority_${p}`)
      : priority
  }

  function getStatusBadgeClass(status: string) {
    const baseClass = 'font-semibold text-xs px-2 py-0.5'
    const normalized = (status || '').toLowerCase()
    if (normalized === 'optimal' || normalized === 'ready') return `${baseClass} text-success`
    if (normalized === 'good') return `${baseClass} text-info`
    if (normalized === 'caution') return `${baseClass} text-warning`
    if (normalized === 'attention' || normalized === 'rest_required' || normalized === 'rest')
      return `${baseClass} text-error`
    return `${baseClass} text-muted`
  }

  function getPriorityBorderClass(priority: string) {
    const p = (priority || '').toLowerCase()
    if (p === 'high' || p === 'critical') return 'border-error'
    if (p === 'medium') return 'border-warning'
    if (p === 'low') return 'border-info'
    return 'border-default'
  }

  function getPriorityBadgeClass(priority: string) {
    const p = (priority || '').toLowerCase()
    if (p === 'high' || p === 'critical') return 'bg-error/10 text-error'
    if (p === 'medium') return 'bg-warning/10 text-warning'
    if (p === 'low') return 'bg-info/10 text-info'
    return 'bg-muted text-muted'
  }

  useHead(() => {
    const dateStr = wellness.value ? formatLongDate(wellness.value.date) : ''
    return {
      title: wellness.value
        ? t.value('detail_meta_title', { date: dateStr })
        : t.value('detail_meta_title_fallback'),
      meta: [
        {
          name: 'description',
          content: wellness.value
            ? t.value('detail_meta_description', { date: dateStr })
            : t.value('detail_meta_description_fallback')
        }
      ]
    }
  })

  // Load data on mount
  await usePageLoad(`wellness-day:${route.params.id}`, fetchWellness)

  // Neutral on purpose: a day's difference from the week is neither good nor bad.
  function getTrend(metric: string) {
    const trend = wellness.value?.trends?.[metric]
    // The trend has readiness as a percentage, the record as it was stored.
    const current = metric === 'readiness' ? trend?.value : wellness.value?.[metric]
    const average = trend?.avg7
    if (current == null || !average) return null

    const percent = ((current - average) / average) * 100
    if (Math.abs(percent) < 1) return null

    return {
      text: `${Math.round(Math.abs(percent))}%`,
      icon: percent > 0 ? 'i-ph-trend-up-bold' : 'i-ph-trend-down-bold'
    }
  }

  function getSorenessLabel(val: number) {
    if (val <= 2) return t.value('detail_level_none')
    if (val <= 4) return t.value('detail_level_light')
    if (val <= 6) return t.value('detail_level_moderate')
    if (val <= 8) return t.value('detail_level_heavy')
    return t.value('detail_level_severe')
  }

  function getFatigueLabel(val: number) {
    if (val <= 2) return t.value('detail_level_fresh')
    if (val <= 4) return t.value('detail_level_stable')
    if (val <= 6) return t.value('detail_level_tired')
    if (val <= 8) return t.value('detail_level_strained')
    return t.value('detail_level_exhausted')
  }

  function getStressLabel(val: number) {
    val = normalizeStressScore(val) ?? 0
    if (val <= 2) return t.value('detail_level_calm')
    if (val <= 4) return t.value('detail_level_nominal')
    if (val <= 6) return t.value('detail_level_elevated')
    if (val <= 8) return t.value('detail_level_high')
    return t.value('detail_level_critical')
  }

  function getMoodLabel(val: number) {
    if (val >= 8) return t.value('detail_level_excellent')
    if (val >= 6) return t.value('detail_level_positive')
    if (val >= 4) return t.value('detail_level_neutral')
    if (val >= 2) return t.value('detail_level_low')
    return t.value('detail_level_depressed')
  }

  function getMotivationLabel(val: number) {
    if (val >= 8) return t.value('detail_level_peak')
    if (val >= 6) return t.value('detail_level_high')
    if (val >= 4) return t.value('detail_level_disciplined')
    if (val >= 2) return t.value('detail_level_low')
    return t.value('detail_level_apathetic')
  }
</script>
