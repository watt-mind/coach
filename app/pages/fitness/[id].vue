<template>
  <UDashboardPanel id="fitness-detail">
    <template #header>
      <UDashboardNavbar :title="navTitle">
        <template #leading>
          <UDashboardSidebarCollapse />
        </template>
        <template #right>
          <div class="flex items-center gap-2">
            <ClientOnly>
              <DashboardTriggerMonitorButton />
            </ClientOnly>

            <UButton
              :aria-label="t('detail_share')"
              icon="i-heroicons-share"
              color="neutral"
              variant="outline"
              size="sm"
              class="font-black uppercase tracking-widest text-[10px]"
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
              icon="i-heroicons-pencil-square"
              color="neutral"
              variant="outline"
              size="sm"
              class="font-black uppercase tracking-widest text-[10px]"
              @click="
                () => {
                  isEditModalOpen = true
                }
              "
            >
              <span class="hidden sm:inline">{{ t('detail_edit') }}</span>
            </UButton>

            <UButton
              icon="i-heroicons-chat-bubble-left-right"
              color="primary"
              variant="solid"
              size="sm"
              class="font-black uppercase tracking-widest text-[10px]"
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
      <div v-if="loading" class="flex items-center justify-center py-24">
        <UIcon name="i-heroicons-arrow-path" class="w-8 h-8 animate-spin text-primary-500" />
      </div>

      <div v-else-if="error" class="p-6 text-center">
        <div
          class="p-4 bg-error-50 dark:bg-error-950/20 rounded-xl border border-error-100 dark:border-error-900/50"
        >
          <p class="text-error-600 dark:text-error-400 font-bold">{{ error }}</p>
          <UButton color="neutral" variant="ghost" to="/fitness" class="mt-4">{{
            t('detail_back')
          }}</UButton>
        </div>
      </div>

      <div v-else-if="wellness" class="p-0 sm:p-6 space-y-4 sm:space-y-6 pb-24">
        <!-- Dashboard Branding -->
        <div class="px-4 sm:px-0">
          <div
            class="flex items-center gap-2 text-[10px] font-black uppercase tracking-[0.2em] text-gray-500 italic mb-1"
          >
            <UIcon name="i-heroicons-calendar" class="size-3" />
            {{ formatLongDate(wellness.date) }}
          </div>
          <h1 class="text-4xl font-black text-gray-900 dark:text-white uppercase tracking-tight">
            {{ t('detail_report_title') }}
          </h1>
          <p
            class="text-[10px] font-bold text-gray-500 dark:text-gray-400 uppercase tracking-[0.2em] mt-1 italic"
          >
            {{ t('detail_report_subtitle') }}
          </p>
        </div>

        <!-- 1. Key Metrics Summary Grid -->
        <div class="grid grid-cols-2 md:grid-cols-4 gap-4 px-4 sm:px-0">
          <!-- Recovery -->
          <div
            v-if="wellness.recoveryScore"
            class="bg-white dark:bg-gray-900 rounded-xl p-4 border border-gray-100 dark:border-gray-800 shadow-sm"
          >
            <div class="flex items-center justify-between mb-2">
              <span class="text-[10px] font-black uppercase tracking-widest text-gray-400">{{
                t('detail_recovery')
              }}</span>
              <UIcon name="i-heroicons-heart" class="size-3.5 text-green-500" />
            </div>
            <div class="text-3xl font-black text-gray-900 dark:text-white tracking-tighter">
              {{ wellness.recoveryScore }}%
            </div>
            <div v-if="getTrend('recoveryScore')" class="mt-1 flex items-center gap-1">
              <UIcon
                :name="getTrend('recoveryScore')!.icon"
                class="size-3"
                :class="
                  getTrend('recoveryScore')!.class.includes('green')
                    ? 'text-green-500'
                    : 'text-red-500'
                "
              />
              <span
                class="text-[10px] font-bold uppercase tracking-tighter"
                :class="
                  getTrend('recoveryScore')!.class.includes('green')
                    ? 'text-green-600'
                    : 'text-red-600'
                "
              >
                {{ t('detail_vs_baseline', { value: getTrend('recoveryScore')!.text }) }}
              </span>
            </div>
          </div>

          <!-- Readiness -->
          <div
            v-if="wellness.readiness"
            class="bg-white dark:bg-gray-900 rounded-xl p-4 border border-gray-100 dark:border-gray-800 shadow-sm"
          >
            <div class="flex items-center justify-between mb-2">
              <span class="text-[10px] font-black uppercase tracking-widest text-gray-400">{{
                t('detail_readiness')
              }}</span>
              <UIcon name="i-heroicons-bolt" class="size-3.5 text-blue-500" />
            </div>
            <div class="text-3xl font-black text-gray-900 dark:text-white tracking-tighter">
              {{ wellness.readiness }}{{ wellness.readiness > 10 ? '%' : '' }}
            </div>
            <div v-if="getTrend('readiness')" class="mt-1 flex items-center gap-1">
              <UIcon
                :name="getTrend('readiness')!.icon"
                class="size-3"
                :class="
                  getTrend('readiness')!.class.includes('green') ? 'text-green-500' : 'text-red-500'
                "
              />
              <span
                class="text-[10px] font-bold uppercase tracking-tighter"
                :class="
                  getTrend('readiness')!.class.includes('green') ? 'text-green-600' : 'text-red-600'
                "
              >
                {{ t('detail_vs_baseline', { value: getTrend('readiness')!.text }) }}
              </span>
            </div>
          </div>

          <!-- Sleep -->
          <div
            v-if="wellness.sleepHours"
            class="bg-white dark:bg-gray-900 rounded-xl p-4 border border-gray-100 dark:border-gray-800 shadow-sm"
          >
            <div class="flex items-center justify-between mb-2">
              <span class="text-[10px] font-black uppercase tracking-widest text-gray-400">{{
                t('detail_sleep')
              }}</span>
              <UIcon name="i-heroicons-moon" class="size-3.5 text-indigo-500" />
            </div>
            <div class="text-3xl font-black text-gray-900 dark:text-white tracking-tighter">
              {{ wellness.sleepHours.toFixed(1)
              }}<span class="text-xs ml-1 text-gray-400 font-bold uppercase tracking-widest"
                >h</span
              >
            </div>
            <div v-if="getTrend('sleepHours')" class="mt-1 flex items-center gap-1">
              <UIcon
                :name="getTrend('sleepHours')!.icon"
                class="size-3"
                :class="
                  getTrend('sleepHours')!.class.includes('green')
                    ? 'text-green-500'
                    : 'text-red-500'
                "
              />
              <span
                class="text-[10px] font-bold uppercase tracking-tighter"
                :class="
                  getTrend('sleepHours')!.class.includes('green')
                    ? 'text-green-600'
                    : 'text-red-600'
                "
              >
                {{ t('detail_vs_baseline', { value: getTrend('sleepHours')!.text }) }}
              </span>
            </div>
          </div>

          <!-- HRV -->
          <div
            v-if="wellness.hrv"
            class="bg-white dark:bg-gray-900 rounded-xl p-4 border border-gray-100 dark:border-gray-800 shadow-sm"
          >
            <div class="flex items-center justify-between mb-2">
              <span class="text-[10px] font-black uppercase tracking-widest text-gray-400"
                >HRV</span
              >
              <UIcon name="i-lucide-heart-pulse" class="size-3.5 text-purple-500" />
            </div>
            <div class="text-3xl font-black text-gray-900 dark:text-white tracking-tighter">
              {{ Math.round(wellness.hrv)
              }}<span class="text-xs ml-1 text-gray-400 font-bold uppercase tracking-widest"
                >ms</span
              >
            </div>
            <div v-if="getTrend('hrv')" class="mt-1 flex items-center gap-1">
              <UIcon
                :name="getTrend('hrv')!.icon"
                class="size-3"
                :class="
                  getTrend('hrv')!.class.includes('green') ? 'text-green-500' : 'text-red-500'
                "
              />
              <span
                class="text-[10px] font-bold uppercase tracking-tighter"
                :class="
                  getTrend('hrv')!.class.includes('green') ? 'text-green-600' : 'text-red-600'
                "
              >
                {{ t('detail_vs_baseline', { value: getTrend('hrv')!.text }) }}
              </span>
            </div>
          </div>
        </div>

        <!-- 2. AI Analysis Section -->
        <UCard
          :ui="{ root: 'rounded-none sm:rounded-lg shadow-none sm:shadow', body: 'p-4 sm:p-6' }"
        >
          <template #header>
            <div class="flex items-center justify-between">
              <div class="flex items-center gap-2">
                <UIcon name="i-heroicons-cpu-chip" class="size-4 text-primary-500" />
                <h2
                  class="text-base font-black uppercase tracking-widest text-gray-900 dark:text-white"
                >
                  {{ t('detail_ai_title') }}
                </h2>
              </div>
              <UButton
                v-if="!isProcessing"
                :icon="wellness.aiAnalysisJson ? 'i-heroicons-arrow-path' : 'i-heroicons-sparkles'"
                color="neutral"
                variant="ghost"
                size="xs"
                class="font-bold uppercase text-[10px] tracking-widest"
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
            <div
              class="p-5 bg-primary-50 dark:bg-primary-950/10 rounded-xl border border-primary-100 dark:border-primary-900/50"
            >
              <div class="flex items-center justify-between mb-2">
                <div class="flex items-center gap-2 text-primary-600 dark:text-primary-400">
                  <UIcon name="i-heroicons-light-bulb" class="size-5" />
                  <span class="text-xs font-black uppercase tracking-widest">{{
                    t('detail_executive_summary')
                  }}</span>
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
              <p class="text-sm leading-relaxed text-primary-900 dark:text-primary-100 font-medium">
                {{ wellness.aiAnalysisJson.executive_summary }}
              </p>
            </div>

            <!-- Recommendations -->
            <div v-if="wellness.aiAnalysisJson.recommendations?.length" class="space-y-3">
              <h3 class="text-[10px] font-black uppercase tracking-widest text-gray-400">
                {{ t('detail_recommendations') }}
              </h3>
              <div class="grid grid-cols-1 md:grid-cols-2 gap-3">
                <div
                  v-for="(rec, index) in wellness.aiAnalysisJson.recommendations"
                  :key="index"
                  class="p-4 rounded-xl border border-gray-100 dark:border-gray-800 bg-gray-50/30 dark:bg-gray-900/40 border-l-4"
                  :class="getPriorityBorderClass(rec.priority)"
                >
                  <div class="flex items-center justify-between mb-1">
                    <h4
                      class="text-xs font-black uppercase tracking-tight text-gray-900 dark:text-white"
                    >
                      {{ rec.title }}
                    </h4>
                    <span
                      v-if="rec.priority"
                      :class="getPriorityBadgeClass(rec.priority)"
                      class="text-[8px] font-black uppercase px-1.5 py-0.5 rounded-full"
                    >
                      {{ formatPriority(rec.priority) }}
                    </span>
                  </div>
                  <p class="text-xs text-gray-600 dark:text-gray-400 leading-normal">
                    {{ rec.description }}
                  </p>
                </div>
              </div>
            </div>

            <!-- Detailed Sections -->
            <div
              v-if="wellness.aiAnalysisJson.sections"
              class="grid grid-cols-1 md:grid-cols-2 gap-6 pt-4 border-t border-gray-100 dark:border-gray-800"
            >
              <div
                v-for="(section, index) in wellness.aiAnalysisJson.sections"
                :key="index"
                class="space-y-3"
              >
                <div class="flex items-center justify-between">
                  <h4 class="text-[10px] font-black uppercase tracking-widest text-gray-400">
                    {{ section.title }}
                  </h4>
                  <span
                    v-if="section.status || section.type"
                    :class="getStatusBadgeClass(section.status || section.type)"
                    class="text-[9px] font-bold uppercase tracking-tighter"
                  >
                    {{ formatStatus(section.status || section.type) }}
                  </span>
                </div>
                <div
                  class="p-4 bg-gray-50/50 dark:bg-gray-800/30 rounded-xl border border-gray-100 dark:border-gray-800/50"
                >
                  <ul v-if="section.analysis_points?.length" class="space-y-2">
                    <li
                      v-for="(point, pIndex) in section.analysis_points"
                      :key="pIndex"
                      class="flex items-start gap-2 text-xs text-gray-700 dark:text-gray-300 leading-normal"
                    >
                      <UIcon
                        name="i-heroicons-chevron-double-right"
                        class="size-3 mt-0.5 text-primary-500 shrink-0"
                      />
                      <span>{{ point }}</span>
                    </li>
                  </ul>
                  <p v-else class="text-xs text-gray-700 dark:text-gray-300 leading-relaxed">
                    {{ section.content }}
                  </p>
                </div>
              </div>
            </div>

            <!-- Footer -->
            <div
              v-if="wellness.aiAnalyzedAt"
              class="flex justify-between items-center pt-4 border-t border-gray-100 dark:border-gray-800"
            >
              <div class="text-[10px] font-bold uppercase text-gray-400 italic">
                {{ t('detail_generated_by', { date: formatLongDate(wellness.aiAnalyzedAt) }) }}
              </div>
            </div>
          </div>

          <div v-else-if="isProcessing" class="py-12 text-center">
            <UIcon
              name="i-heroicons-arrow-path"
              class="size-8 animate-spin text-primary-500 mb-4"
            />
            <p class="text-xs font-black uppercase tracking-widest text-gray-500">
              {{ t('detail_analyzing') }}
            </p>
          </div>

          <div v-else class="py-12 text-center flex flex-col items-center">
            <UIcon
              name="i-heroicons-sparkles"
              class="size-12 text-gray-200 dark:text-gray-800 mb-4"
            />
            <h3 class="text-sm font-black uppercase tracking-widest text-gray-400">
              {{
                wellness.aiAnalysisStatus === 'FAILED'
                  ? t('detail_analysis_failed_heading')
                  : t('detail_no_analysis')
              }}
            </h3>
            <p class="text-xs text-gray-500 mt-2 mb-6 max-w-xs mx-auto">
              {{
                wellness.aiAnalysisStatus === 'FAILED'
                  ? t('detail_retry_hint')
                  : t('detail_run_hint')
              }}
            </p>
            <UButton
              color="primary"
              variant="solid"
              class="font-black uppercase tracking-widest text-[10px] px-6"
              @click="
                () => {
                  void analyzeWellness()
                }
              "
              >{{ t('detail_analyze') }}</UButton
            >
          </div>
        </UCard>

        <!-- 3. Heart Rate & Vitals -->
        <UCard
          :ui="{ root: 'rounded-none sm:rounded-lg shadow-none sm:shadow', body: 'p-4 sm:p-6' }"
        >
          <template #header>
            <h3
              class="text-base font-black uppercase tracking-widest text-gray-900 dark:text-white"
            >
              {{ t('detail_vitals_title') }}
            </h3>
          </template>
          <div class="grid grid-cols-1 md:grid-cols-2 gap-x-8 gap-y-2">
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
              :value="`${Math.round(wellness.hrv)} ms`"
            />
            <WellnessMetricRow
              v-if="wellness.hrvSdnn"
              label="HRV SDNN"
              :value="`${Math.round(wellness.hrvSdnn)} ms`"
            />
            <WellnessMetricRow
              v-if="wellness.spO2"
              :label="t('detail_spo2')"
              :value="`${wellness.spO2.toFixed(1)}%`"
            />
            <WellnessMetricRow
              v-if="wellness.respiration"
              :label="t('detail_respiration_rate')"
              :value="`${wellness.respiration.toFixed(1)} br/min`"
            />
            <WellnessMetricRow
              v-if="wellness.systolic && wellness.diastolic"
              :label="t('detail_blood_pressure')"
              :value="`${wellness.systolic}/${wellness.diastolic} mmHg`"
            />
          </div>
        </UCard>

        <!-- 4. Sleep & Subjective -->
        <div class="grid grid-cols-1 lg:grid-cols-2 gap-4 sm:gap-6">
          <UCard :ui="{ root: 'rounded-none sm:rounded-lg shadow-none sm:shadow', body: 'p-0' }">
            <template #header>
              <div class="px-4 sm:px-6 py-4 flex items-center justify-between">
                <h3
                  class="text-base font-black uppercase tracking-widest text-gray-900 dark:text-white"
                >
                  {{ t('detail_sleep_quality') }}
                </h3>
                <span v-if="wellness.sleepScore" class="text-xl font-black text-indigo-500"
                  >{{ wellness.sleepScore }}%</span
                >
              </div>
            </template>
            <div class="p-4 sm:p-6 space-y-4">
              <WellnessMetricRow
                v-if="wellness.sleepHours"
                :label="t('detail_duration')"
                :value="`${wellness.sleepHours.toFixed(1)}h`"
              />
              <WellnessMetricRow
                v-if="wellness.sleepQuality"
                :label="t('detail_quality_score')"
                :value="`${wellness.sleepQuality}/10`"
              />
              <SleepAnalysis v-if="sleepData" :sleep="sleepData" class="mt-6" />
            </div>
          </UCard>

          <UCard
            :ui="{ root: 'rounded-none sm:rounded-lg shadow-none sm:shadow', body: 'p-4 sm:p-6' }"
          >
            <template #header>
              <h3
                class="text-base font-black uppercase tracking-widest text-gray-900 dark:text-white"
              >
                {{ t('detail_subjective_title') }}
              </h3>
            </template>
            <div class="space-y-4">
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

        <!-- 5. Physical Metrics -->
        <UCard
          :ui="{ root: 'rounded-none sm:rounded-lg shadow-none sm:shadow', body: 'p-4 sm:p-6' }"
        >
          <template #header>
            <h3
              class="text-base font-black uppercase tracking-widest text-gray-900 dark:text-white"
            >
              {{ t('detail_body_title') }}
            </h3>
          </template>
          <div class="grid grid-cols-1 md:grid-cols-2 gap-x-8 gap-y-2">
            <WellnessMetricRow
              v-if="wellness.weight"
              :label="t('detail_weight')"
              :value="formatWeight(wellness.weight)"
            />
            <WellnessMetricRow
              v-if="wellness.bodyFat"
              :label="t('detail_body_fat')"
              :value="`${wellness.bodyFat.toFixed(1)}%`"
            />
            <WellnessMetricRow
              v-if="wellness.abdomen"
              :label="t('detail_abdomen')"
              :value="`${wellness.abdomen} cm`"
            />
            <WellnessMetricRow
              v-if="wellness.vo2max"
              label="VO2 Max"
              :value="`${wellness.vo2max.toFixed(1)}`"
            />
            <WellnessMetricRow
              v-if="wellness.skinTemp"
              :label="t('detail_skin_temp')"
              :value="
                formatTemperature(
                  wellness.skinTemp,
                  userStore.profile?.temperatureUnits || 'Celsius'
                )
              "
            />
            <WellnessMetricRow
              v-if="wellness.menstrualPhase"
              :label="t('detail_cycle_phase')"
              :value="wellness.menstrualPhase"
              class="text-purple-500"
            />
          </div>
        </UCard>

        <!-- 6. Raw Technical Data -->
        <div class="space-y-4 px-4 sm:px-0">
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
          class="flex justify-end px-4 pt-6 sm:px-0 border-t border-gray-100 dark:border-gray-800"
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
        @copy="copyToClipboard"
      />
    </template>
    <template #footer>
      <UButton
        :label="t('detail_dismiss')"
        color="neutral"
        variant="ghost"
        block
        class="font-black uppercase tracking-widest text-[10px]"
        @click="
          () => {
            isShareModalOpen = false
          }
        "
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
  import { useTranslate } from '@tolgee/vue'
  import SleepAnalysis from '~/components/fitness/SleepAnalysis.vue'
  import JsonViewer from '~/components/JsonViewer.vue'
  import { formatHeight, formatTemperature } from '~/utils/metrics'
  import { normalizeStressScore } from '~/utils/wellness'
  import { isAnalysisProcessing } from '#shared/analysis-status'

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
  const wellness = ref<any>(null)
  const isProcessing = computed(() =>
    isAnalysisProcessing(wellness.value?.aiAnalysisStatus, wellness.value?.updatedAt)
  )
  const loading = ref(true)
  const error = ref<string | null>(null)

  // Feature states
  const analyzingWellness = ref(false)
  const isEditModalOpen = ref(false)
  const isShareModalOpen = ref(false)
  const shareExpiryValue = ref('2592000')

  const { shareLink, generatingShareLink, generateShareLink } = useResourceShare(
    'WELLNESS',
    computed(() => wellness.value?.id)
  )

  const { refresh: refreshRuns } = useUserRuns()
  const { onTaskCompleted, onTaskFailed } = useUserRunsState()

  onTaskCompleted('analyze-wellness', async () => {
    await fetchWellness()
    analyzingWellness.value = false
    toast.add({
      title: t.value('detail_toast_complete_title'),
      description: t.value('detail_toast_complete_description'),
      color: 'success',
      icon: 'i-heroicons-check-circle'
    })
  })

  onTaskFailed('analyze-wellness', async (run) => {
    analyzingWellness.value = false
    if (wellness.value) {
      wellness.value.aiAnalysisStatus = 'FAILED'
    }
    toast.add({
      title: t.value('detail_toast_failed_title'),
      description: run.error?.message || t.value('detail_toast_failed_description'),
      color: 'error',
      icon: 'i-heroicons-exclamation-circle'
    })
  })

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
      wellness.value?.sleepLightSecs ||
      wellness.value?.sleepAwakeSecs
    )

    // Fallback to generic fields
    if (wellness.value?.sleepSecs || hasStageBreakdown) {
      const computedAwake = hasStageBreakdown
        ? Math.max(
            0,
            (wellness.value.sleepSecs || 0) -
              ((wellness.value.sleepDeepSecs || 0) +
                (wellness.value.sleepRemSecs || 0) +
                (wellness.value.sleepLightSecs || 0))
          )
        : null
      return {
        totalSecs: wellness.value.sleepSecs,
        deepSecs: wellness.value.sleepDeepSecs,
        remSecs: wellness.value.sleepRemSecs,
        lightSecs: wellness.value.sleepLightSecs,
        awakeSecs: wellness.value.sleepAwakeSecs ?? computedAwake
      }
    }

    return null
  })

  // Fetch wellness data
  async function fetchWellness() {
    loading.value = true
    error.value = null

    try {
      const id = route.params.id as string
      wellness.value = await $fetch<any, string & {}>(`/api/wellness/${id}`)
    } catch (e: any) {
      console.error('Error fetching wellness:', e)
      error.value = e.data?.message || e.message || t.value('detail_load_failed')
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
          icon: 'i-heroicons-check-circle'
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
        icon: 'i-heroicons-sparkles'
      })
    } catch (e: any) {
      console.error('Error triggering wellness analysis:', e)
      analyzingWellness.value = false
      toast.add({
        title: t.value('detail_toast_failed_title'),
        description: e.data?.message || t.value('detail_toast_start_failed'),
        color: 'error',
        icon: 'i-heroicons-exclamation-circle'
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
    const baseClass = 'font-black uppercase text-[10px] px-2 py-0.5'
    const normalized = (status || '').toLowerCase()
    if (normalized === 'optimal' || normalized === 'ready')
      return `${baseClass} text-green-700 dark:text-green-400`
    if (normalized === 'good') return `${baseClass} text-blue-700 dark:text-blue-400`
    if (normalized === 'caution') return `${baseClass} text-yellow-700 dark:text-yellow-400`
    if (normalized === 'attention' || normalized === 'rest_required' || normalized === 'rest')
      return `${baseClass} text-red-700 dark:text-red-400`
    return `${baseClass} text-gray-700 dark:text-gray-400`
  }

  function getPriorityBorderClass(priority: string) {
    const p = (priority || '').toLowerCase()
    if (p === 'high' || p === 'critical') return 'border-red-500'
    if (p === 'medium') return 'border-yellow-500'
    if (p === 'low') return 'border-blue-500'
    return 'border-gray-200 dark:border-gray-800'
  }

  function getPriorityBadgeClass(priority: string) {
    const baseClass = 'text-white'
    const p = (priority || '').toLowerCase()
    if (p === 'high' || p === 'critical') return `${baseClass} bg-red-500`
    if (p === 'medium') return `${baseClass} bg-yellow-500`
    if (p === 'low') return `${baseClass} bg-blue-500`
    return `${baseClass} bg-gray-500`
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
  onMounted(() => {
    fetchWellness()
  })

  function getTrend(metric: string, inverse: boolean = false) {
    if (!wellness.value?.trends?.[metric]) return null

    const current = wellness.value[metric]
    const avg = wellness.value.trends[metric].avg7

    if (current === null || avg === null || avg === 0) return null

    const diff = current - avg
    const pct = (diff / avg) * 100
    const absPct = Math.abs(pct)

    // Don't show negligible trends
    if (absPct < 1) return null

    const isUp = diff > 0
    const isGood = inverse ? !isUp : isUp

    return {
      text: `${Math.round(absPct)}%`,
      icon: isUp ? 'i-heroicons-arrow-trending-up' : 'i-heroicons-arrow-trending-down',
      class: isGood
        ? 'text-green-700 dark:text-green-400 bg-green-50 dark:bg-green-900/30'
        : 'text-red-700 dark:text-red-400 bg-red-50 dark:bg-red-900/30'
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
