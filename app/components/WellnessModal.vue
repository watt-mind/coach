<template>
  <UModal
    v-model:open="isOpen"
    :ui="{ content: 'sm:max-w-2xl' }"
    :title="t('wellness_modal_title')"
    :description="formattedDate"
  >
    <template #body>
      <div
        v-if="isStale || isGarminConnected"
        class="mb-4 flex flex-wrap items-center justify-between gap-2"
      >
        <p v-if="isStale" class="flex items-center gap-1.5 text-xs font-medium text-warning">
          <UIcon name="i-ph-warning-bold" class="size-4 shrink-0" />
          {{ staleLabel }}
        </p>
        <div v-if="isGarminConnected" class="ms-auto flex items-center gap-1.5">
          <span class="text-xs font-medium text-muted">
            {{ t('wellness_modal_includes_data') }}
          </span>
          <img
            src="/images/logos/Garmin-Tag-black-high-res.png"
            class="h-4 w-auto dark:hidden"
            alt="Garmin"
          />
          <img
            src="/images/logos/Garmin-Tag-white-high-res.png"
            class="hidden h-4 w-auto dark:block"
            alt="Garmin"
          />
        </div>
      </div>

      <div v-if="loading" class="flex items-center justify-center py-12">
        <UIcon name="i-ph-circle-notch-bold" class="w-8 h-8 animate-spin text-muted" />
      </div>

      <div v-else-if="wellnessData" class="space-y-8">
        <!-- Key Metrics Grid -->
        <div class="grid grid-cols-2 md:grid-cols-4 gap-4">
          <!-- HRV -->
          <div v-if="wellnessData.hrv != null" class="p-4 bg-elevated rounded-xl">
            <div class="flex items-center gap-2 mb-2">
              <UIcon name="i-ph-heart-bold" class="w-4 h-4 text-muted" />
              <span class="text-xs font-semibold text-default">HRV (rMSSD)</span>
            </div>
            <div class="text-2xl font-semibold text-highlighted">
              {{ Math.round(wellnessData.hrv) }}
              <span class="text-xs font-medium text-muted">ms</span>
            </div>
            <div v-if="previousDays.some((d) => d.hrv != null)" class="mt-2">
              <TrendIndicator
                :current="wellnessData.hrv ?? 0"
                :previous="previousDays.map((d) => d.hrv).filter((v) => v != null)"
                type="higher-is-better"
                compact
                show-value
              />
            </div>
          </div>

          <!-- Sleep -->
          <div v-if="wellnessData.sleepHours != null" class="p-4 bg-elevated rounded-xl">
            <div class="flex items-center gap-2 mb-2">
              <UIcon name="i-ph-moon-bold" class="w-4 h-4 text-muted" />
              <span class="text-xs font-semibold text-default">{{
                t('athlete_profile_short_sleep')
              }}</span>
            </div>
            <div class="text-2xl font-semibold text-highlighted">
              {{ formatNumber(wellnessData.sleepHours, 1) }}
              <span class="text-xs font-medium text-muted">{{
                t('wellness_modal_hours_unit')
              }}</span>
            </div>
            <div v-if="previousDays.some((d) => d.sleepHours != null)" class="mt-2">
              <TrendIndicator
                :current="wellnessData.sleepHours ?? 0"
                :previous="previousDays.map((d) => d.sleepHours).filter((v) => v != null)"
                type="higher-is-better"
                compact
                show-value
              />
            </div>
          </div>

          <!-- Resting HR -->
          <div v-if="wellnessData.restingHr != null" class="p-4 bg-error/5 rounded-xl">
            <div class="flex items-center gap-2 mb-2">
              <UIcon name="i-ph-heart-bold" class="w-4 h-4 text-muted" />
              <span class="text-xs font-semibold text-error">RHR</span>
            </div>
            <div class="text-2xl font-semibold text-error">
              {{ wellnessData.restingHr }} <span class="text-xs font-medium text-muted">bpm</span>
            </div>
            <div v-if="previousDays.some((d) => d.restingHr != null)" class="mt-2">
              <TrendIndicator
                :current="wellnessData.restingHr ?? 0"
                :previous="previousDays.map((d) => d.restingHr).filter((v) => v != null)"
                type="lower-is-better"
                compact
                show-value
              />
            </div>
          </div>

          <!-- Recovery Score -->
          <div v-if="wellnessData.recoveryScore != null" class="p-4 bg-muted rounded-xl">
            <div class="flex items-center gap-2 mb-2">
              <UIcon name="i-ph-battery-charging-bold" class="w-4 h-4 text-muted" />
              <span class="text-xs font-semibold text-success">{{
                t('activity_card_recovery')
              }}</span>
            </div>
            <div class="text-2xl font-semibold text-success">{{ wellnessData.recoveryScore }}%</div>
            <div v-if="previousDays.some((d) => d.recoveryScore != null)" class="mt-2">
              <TrendIndicator
                :current="wellnessData.recoveryScore ?? 0"
                :previous="previousDays.map((d) => d.recoveryScore).filter((v) => v != null)"
                type="higher-is-better"
                compact
                show-value
              />
            </div>
          </div>

          <!-- Readiness -->
          <div v-if="wellnessData.readiness != null" class="p-4 bg-elevated rounded-xl">
            <div class="flex items-center gap-2 mb-2">
              <UIcon name="i-ph-gauge-bold" class="w-4 h-4 text-muted" />
              <span class="text-xs font-semibold text-default">{{
                t('athlete_profile_readiness')
              }}</span>
            </div>
            <div class="text-2xl font-semibold text-highlighted">
              {{ formatReadiness(wellnessData.readiness, wellnessData) }}
            </div>
            <div v-if="readinessTrend.length > 0" class="mt-2">
              <TrendIndicator
                :current="readinessPercent(wellnessData.readiness, wellnessData)"
                :previous="readinessTrend"
                type="higher-is-better"
                compact
                show-value
              />
            </div>
          </div>

          <!-- Weight -->
          <div v-if="wellnessData.weight != null" class="p-4 bg-muted rounded-xl">
            <div class="flex items-center gap-2 mb-2">
              <UIcon name="i-ph-scales-bold" class="w-4 h-4 text-toned" />
              <span class="text-xs font-semibold text-highlighted">{{
                t('athlete_profile_weight')
              }}</span>
            </div>
            <div class="text-2xl font-semibold text-highlighted">
              {{ formatWeight(wellnessData.weight) }}
            </div>
            <div v-if="previousDays.some((d) => d.weight != null)" class="mt-2">
              <TrendIndicator
                :current="wellnessData.weight ?? 0"
                :previous="previousDays.map((d) => d.weight).filter((v) => v != null)"
                type="neutral"
                compact
                show-value
              />
            </div>
          </div>

          <!-- SpO2 -->
          <div v-if="wellnessData.spO2 != null" class="p-4 bg-elevated rounded-xl">
            <div class="flex items-center gap-2 mb-2">
              <UIcon name="i-ph-cloud-bold" class="w-4 h-4 text-muted" />
              <span class="text-xs font-semibold text-default">SpO2</span>
            </div>
            <div class="text-2xl font-semibold text-highlighted">
              {{ formatNumber(wellnessData.spO2) }}
              <span class="text-xs font-medium text-muted">%</span>
            </div>
            <div v-if="previousDays.some((d) => d.spO2 != null)" class="mt-2">
              <TrendIndicator
                :current="wellnessData.spO2 ?? 0"
                :previous="previousDays.map((d) => d.spO2).filter((v) => v != null)"
                type="higher-is-better"
                compact
                show-value
              />
            </div>
          </div>

          <!-- Blood Pressure -->
          <div
            v-if="wellnessData.systolic != null && wellnessData.diastolic != null"
            class="p-4 bg-error/5 rounded-xl"
          >
            <div class="flex items-center gap-2 mb-2">
              <UIcon name="i-ph-pulse-bold" class="w-4 h-4 text-muted" />
              <span class="text-xs font-semibold text-error">{{
                t('athlete_profile_short_blood_pressure')
              }}</span>
            </div>
            <div class="text-2xl font-semibold text-error">
              {{ wellnessData.systolic }}/{{ wellnessData.diastolic }}
              <span class="text-xs font-medium text-muted">mmHg</span>
            </div>
            <div v-if="previousDays.some((d) => d.systolic != null)" class="mt-2">
              <TrendIndicator
                :current="wellnessData.systolic ?? 0"
                :previous="previousDays.map((d) => d.systolic).filter((v) => v != null)"
                type="lower-is-better"
                compact
                show-value
              />
            </div>
          </div>

          <!-- Stress -->
          <div v-if="wellnessData.stress != null" class="p-4 bg-warning/5 rounded-xl">
            <div class="flex items-center gap-2 mb-2">
              <UIcon name="i-ph-fire-bold" class="w-4 h-4 text-muted" />
              <span class="text-xs font-semibold text-warning">{{
                t('athlete_profile_metric_stress')
              }}</span>
            </div>
            <div class="text-2xl font-semibold text-warning">
              {{ normalizedStress }}/10
              <span class="text-xs font-medium text-muted block mt-0.5">{{
                stressLabel(normalizedStress ?? 0)
              }}</span>
            </div>
            <div v-if="normalizedStressTrend.length > 0" class="mt-2">
              <TrendIndicator
                :current="normalizedStress ?? 0"
                :previous="normalizedStressTrend"
                type="lower-is-better"
                compact
                show-value
              />
            </div>
          </div>

          <!-- Mood -->
          <div v-if="wellnessData.mood != null" class="p-4 bg-warning/5 rounded-xl">
            <div class="flex items-center gap-2 mb-2">
              <UIcon name="i-ph-smiley-bold" class="w-4 h-4 text-muted" />
              <span class="text-xs font-semibold text-warning">{{
                t('athlete_profile_metric_mood')
              }}</span>
            </div>
            <div class="text-2xl font-semibold text-warning">
              {{ wellnessData.mood }}/10
              <span class="text-xs font-medium text-muted block mt-0.5">{{
                moodLabel(wellnessData.mood)
              }}</span>
            </div>
            <div v-if="previousDays.some((d) => d.mood != null)" class="mt-2">
              <TrendIndicator
                :current="wellnessData.mood ?? 0"
                :previous="previousDays.map((d) => d.mood).filter((v) => v != null)"
                type="higher-is-better"
                compact
                show-value
              />
            </div>
          </div>
        </div>

        <!-- Metric Explanations -->
        <div class="space-y-4">
          <div class="flex items-center justify-between px-1">
            <h3 class="text-sm font-semibold text-highlighted">
              {{ t('wellness_modal_insights') }}
            </h3>
            <!-- AI Analyze Button (Only if NOT already analyzed) -->
            <UButton
              v-if="wellnessData.aiAnalysisJson && !isProcessing"
              color="neutral"
              variant="link"
              size="xs"
              class="p-0 text-muted hover:text-primary transition-colors"
              :loading="analyzingWellness"
              :disabled="analyzingWellness"
              @click="
                () => {
                  void analyzeWellness()
                }
              "
            >
              {{ t('wellness_modal_regenerate') }}
            </UButton>
            <UButton
              v-else-if="isProcessing"
              icon="i-ph-arrows-clockwise-bold"
              color="primary"
              variant="ghost"
              size="xs"
              loading
              disabled
            >
              {{ t('wellness_modal_analyzing') }}
            </UButton>
          </div>

          <!-- AI Analysis Content -->
          <div
            v-if="wellnessData.aiAnalysisJson"
            data-mouse-shortcut
            class="p-4 bg-elevated rounded-xl ring-1 ring-inset ring-default hover:bg-accented transition-colors group/ai-card cursor-pointer relative"
            @click="
              () => {
                void navigateTo(`/fitness/${wellnessData.id}`)
              }
            "
          >
            <div class="flex items-start gap-3">
              <UIcon name="i-ph-sparkle-bold" class="w-5 h-5 text-muted flex-shrink-0" />
              <div class="space-y-3 w-full">
                <div>
                  <div class="flex items-center justify-between">
                    <NuxtLink
                      :to="`/fitness/${wellnessData.id}`"
                      class="font-semibold text-default"
                      @click.stop
                      >{{ t('wellness_modal_ai_analysis') }}</NuxtLink
                    >
                    <div class="flex items-center gap-2" @click.stop>
                      <AiFeedback
                        v-if="wellnessData.llmUsageId"
                        :llm-usage-id="wellnessData.llmUsageId"
                        :initial-feedback="wellnessData.feedback"
                        :initial-feedback-text="wellnessData.feedbackText"
                        hide-usage-link
                      />
                      <span
                        v-if="wellnessData.aiAnalysisJson.status"
                        class="text-xs font-semibold px-1.5 py-0.5 rounded bg-default"
                      >
                        {{ formatStatus(wellnessData.aiAnalysisJson.status) }}
                      </span>
                    </div>
                  </div>
                  <p class="text-sm text-default mt-1 leading-relaxed">
                    {{ wellnessData.aiAnalysisJson.executive_summary }}
                  </p>
                  <div class="flex justify-end mt-2">
                    <span
                      class="text-xs font-semibold text-info flex items-center gap-1 group-hover/ai-card:underline"
                    >
                      {{ t('wellness_modal_view_details') }}
                      <UIcon name="i-ph-arrow-right-bold" class="w-3 h-3" />
                    </span>
                  </div>
                </div>
              </div>
            </div>
          </div>

          <!-- Analyze Action (Empty State) -->
          <button
            v-else-if="wellnessData.id"
            class="w-full text-left p-4 bg-muted rounded-xl ring-1 ring-inset ring-default hover:ring-primary hover:bg-elevated transition-all group flex items-start gap-3"
            :disabled="analyzingWellness || isProcessing"
            @click="
              () => {
                void analyzeWellness()
              }
            "
          >
            <UIcon
              :name="analyzingWellness ? 'i-ph-circle-notch-bold' : 'i-ph-sparkle-bold'"
              class="w-5 h-5 text-primary flex-shrink-0"
              :class="{ 'animate-spin': analyzingWellness }"
            />
            <div>
              <span class="font-semibold text-highlighted block">{{
                analyzingWellness || isProcessing
                  ? t('wellness_modal_analyzing')
                  : wellnessData.aiAnalysisStatus === 'FAILED'
                    ? t('wellness_modal_analysis_retry')
                    : t('wellness_modal_analyze')
              }}</span>
              <p class="text-xs text-muted mt-0.5">
                {{ t('wellness_modal_analyze_hint') }}
              </p>
            </div>
            <UIcon
              name="i-ph-arrow-right-bold"
              class="w-4 h-4 text-dimmed group-hover:text-primary ml-auto mt-1"
            />
          </button>
        </div>

        <!-- 7-Day Trends -->
        <div v-if="trendData && trendData.length > 1" class="space-y-4">
          <h3 class="text-sm font-semibold text-highlighted px-1">
            {{ t('wellness_modal_trends') }}
          </h3>

          <div class="grid md:grid-cols-2 gap-6">
            <!-- HRV Trend Chart -->
            <div v-if="trendData.some((d) => d.hrv != null)" class="space-y-3">
              <div class="flex items-center justify-between px-1">
                <span class="text-xs font-semibold text-default">{{
                  t('wellness_modal_hrv_history')
                }}</span>
              </div>
              <div class="space-y-2">
                <div class="h-32 flex items-end justify-between gap-1.5 p-4 bg-muted rounded-xl">
                  <div
                    v-for="(day, idx) in trendData"
                    :key="idx"
                    class="flex-1 bg-elevated rounded-lg hover:bg-data-blue transition-all duration-300 relative group"
                    :style="{
                      height: day.hrv ? `${Math.max((day.hrv / maxHRV) * 100, 10)}%` : '4px'
                    }"
                  >
                    <span
                      class="absolute -top-5 left-1/2 -translate-x-1/2 text-2xs font-semibold text-toned whitespace-nowrap"
                    >
                      {{ day.hrv ? formatNumber(day.hrv) + ' ms' : '—' }}
                    </span>
                    <div
                      class="absolute bottom-full mb-2 left-1/2 transform -translate-x-1/2 opacity-0 group-hover:opacity-100 transition-opacity bg-inverted text-inverted text-2xs font-semibold px-2 py-1 rounded shadow-xl whitespace-nowrap pointer-events-none z-10"
                    >
                      {{ formatShortDate(day.date) }}:
                      {{ day.hrv ? formatNumber(day.hrv) + ' ms' : '–' }}
                    </div>
                  </div>
                </div>
                <div class="flex items-center justify-between gap-1.5 px-4">
                  <div
                    v-for="(day, idx) in trendData"
                    :key="`hrv-date-${idx}`"
                    class="flex-1 text-center text-2xs font-medium text-muted"
                  >
                    {{ formatShortDate(day.date) }}
                  </div>
                </div>
              </div>
            </div>

            <!-- Sleep Trend Chart -->
            <div v-if="trendData.some((d) => d.sleepHours != null)" class="space-y-3">
              <div class="flex items-center justify-between px-1">
                <span class="text-xs font-semibold text-default">{{
                  t('wellness_modal_sleep_duration')
                }}</span>
              </div>
              <div class="space-y-2">
                <div class="h-32 flex items-end justify-between gap-1.5 p-4 bg-muted rounded-xl">
                  <div
                    v-for="(day, idx) in trendData"
                    :key="idx"
                    class="flex-1 bg-elevated rounded-lg hover:bg-data-purple transition-all duration-300 relative group"
                    :style="{
                      height: day.sleepHours
                        ? `${Math.max((day.sleepHours / maxSleep) * 100, 10)}%`
                        : '4px'
                    }"
                  >
                    <span
                      class="absolute -top-5 left-1/2 -translate-x-1/2 text-2xs font-semibold text-toned whitespace-nowrap"
                    >
                      {{ day.sleepHours != null ? formatNumber(day.sleepHours, 1) + ' h' : '—' }}
                    </span>
                    <div
                      class="absolute bottom-full mb-2 left-1/2 transform -translate-x-1/2 opacity-0 group-hover:opacity-100 transition-opacity bg-inverted text-inverted text-2xs font-semibold px-2 py-1 rounded shadow-xl whitespace-nowrap pointer-events-none z-10"
                    >
                      {{ formatShortDate(day.date) }}:
                      {{ day.sleepHours != null ? formatNumber(day.sleepHours, 1) + ' h' : '–' }}
                    </div>
                  </div>
                </div>
                <div class="flex items-center justify-between gap-1.5 px-4">
                  <div
                    v-for="(day, idx) in trendData"
                    :key="`sleep-date-${idx}`"
                    class="flex-1 text-center text-2xs font-medium text-muted"
                  >
                    {{ formatShortDate(day.date) }}
                  </div>
                </div>
              </div>
            </div>

            <!-- Resting HR Trend Chart -->
            <div v-if="trendData.some((d) => d.restingHr != null)" class="space-y-3">
              <div class="flex items-center justify-between px-1">
                <span class="text-xs font-semibold text-default">{{
                  t('athlete_profile_resting_hr')
                }}</span>
              </div>
              <div class="space-y-2">
                <div class="h-32 flex items-end justify-between gap-1.5 p-4 bg-muted rounded-xl">
                  <div
                    v-for="(day, idx) in trendData"
                    :key="idx"
                    class="flex-1 bg-error/10 rounded-lg hover:bg-data-red transition-all duration-300 relative group"
                    :style="{
                      height: day.restingHr
                        ? `${Math.max((day.restingHr / maxRHR) * 100, 10)}%`
                        : '4px'
                    }"
                  >
                    <span
                      class="absolute -top-5 left-1/2 -translate-x-1/2 text-2xs font-semibold text-toned whitespace-nowrap"
                    >
                      {{ day.restingHr ? day.restingHr + ' bpm' : '—' }}
                    </span>
                    <div
                      class="absolute bottom-full mb-2 left-1/2 transform -translate-x-1/2 opacity-0 group-hover:opacity-100 transition-opacity bg-inverted text-inverted text-2xs font-semibold px-2 py-1 rounded shadow-xl whitespace-nowrap pointer-events-none z-10"
                    >
                      {{ formatShortDate(day.date) }}:
                      {{ day.restingHr ? day.restingHr + ' bpm' : '–' }}
                    </div>
                  </div>
                </div>
                <div class="flex items-center justify-between gap-1.5 px-4">
                  <div
                    v-for="(day, idx) in trendData"
                    :key="`rhr-date-${idx}`"
                    class="flex-1 text-center text-2xs font-medium text-muted"
                  >
                    {{ formatShortDate(day.date) }}
                  </div>
                </div>
              </div>
            </div>

            <!-- Recovery Score Trend Chart -->
            <div v-if="trendData.some((d) => d.recoveryScore != null)" class="space-y-3">
              <div class="flex items-center justify-between px-1">
                <span class="text-xs font-semibold text-default">{{
                  t('wellness_modal_recovery_score')
                }}</span>
              </div>
              <div class="h-32 flex items-end justify-between gap-1.5 p-4 bg-muted rounded-xl">
                <div
                  v-for="(day, idx) in trendData"
                  :key="idx"
                  class="flex-1 bg-success/10 rounded-lg hover:bg-data-green transition-all duration-300 relative group"
                  :style="{
                    height:
                      day.recoveryScore != null ? `${Math.max(day.recoveryScore, 10)}%` : '4px'
                  }"
                >
                  <div
                    class="absolute bottom-full mb-2 left-1/2 transform -translate-x-1/2 opacity-0 group-hover:opacity-100 transition-opacity bg-inverted text-inverted text-2xs font-semibold px-2 py-1 rounded shadow-xl whitespace-nowrap pointer-events-none z-10"
                  >
                    {{ formatShortDate(day.date) }}:
                    {{ day.recoveryScore != null ? day.recoveryScore + '%' : '–' }}
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>

        <!-- Training Recommendations -->
        <div
          v-if="wellnessData.id"
          v-press
          class="p-4 bg-primary/10 rounded-xl ring-1 ring-inset ring-primary/25 hover:bg-primary/20 transition-colors group/rec-card cursor-pointer relative"
          @click="
            () => {
              void navigateTo(`/fitness/${wellnessData.id}`)
            }
          "
        >
          <div class="flex items-start gap-3">
            <UIcon name="i-ph-sparkle-bold" class="w-5 h-5 text-muted flex-shrink-0" />
            <div class="space-y-3 w-full">
              <div>
                <h3 class="text-sm font-semibold text-primary">
                  {{ t('wellness_modal_recommendation') }}
                </h3>

                <div
                  v-if="
                    wellnessData.aiAnalysisJson &&
                    wellnessData.aiAnalysisJson.recommendations?.length
                  "
                  class="mt-1"
                >
                  <div
                    v-for="(rec, index) in wellnessData.aiAnalysisJson.recommendations.slice(0, 1)"
                    :key="index"
                  >
                    <p class="text-sm font-semibold text-primary">
                      {{ rec.title }}
                    </p>
                    <p class="text-sm text-primary leading-relaxed mt-1">
                      {{ rec.description }}
                    </p>
                  </div>
                </div>

                <p v-else class="text-sm text-primary leading-relaxed font-medium mt-1">
                  {{ getTrainingRecommendation() }}
                </p>

                <div class="flex justify-end mt-2">
                  <span
                    class="text-xs font-semibold text-primary flex items-center gap-1 group-hover/rec-card:underline"
                  >
                    {{ t('wellness_modal_view_details') }}
                    <UIcon name="i-ph-arrow-right-bold" class="w-3 h-3" />
                  </span>
                </div>
              </div>
            </div>
          </div>
        </div>

        <!-- 4. Daily Logs & Custom Metrics -->
        <!-- The saved record replaces the form, so nothing is entered meanwhile. -->
        <fieldset
          v-if="wellnessData.id"
          :disabled="savingWellness"
          class="min-w-0 space-y-6 pt-6 border-t border-default"
        >
          <div>
            <h3 class="text-sm font-semibold text-highlighted px-1 mb-4">
              {{ t('wellness_modal_logs_title') }}
            </h3>

            <div class="grid grid-cols-1 md:grid-cols-2 gap-x-8 gap-y-6 px-1">
              <UFormField
                :label="t('athlete_profile_metric_mood')"
                :help="moodLabel(localWellness.mood)"
              >
                <div @pointerup="touched.add('mood')">
                  <USlider
                    v-model="localWellness.mood"
                    :min="1"
                    :max="10"
                    :step="1"
                    :disabled="savingWellness"
                    color="warning"
                    @change="touched.add('mood')"
                  />
                </div>
              </UFormField>

              <UFormField
                :label="t('athlete_profile_metric_stress')"
                :help="stressLabel(localWellness.stress)"
              >
                <div @pointerup="touched.add('stress')">
                  <USlider
                    v-model="localWellness.stress"
                    :min="1"
                    :max="10"
                    :step="1"
                    :disabled="savingWellness"
                    color="warning"
                    @change="touched.add('stress')"
                  />
                </div>
              </UFormField>

              <UFormField
                :label="t('athlete_profile_metric_fatigue')"
                :help="
                  localWellness.fatigue > 7
                    ? t('wellness_modal_very_tired')
                    : t('wellness_modal_normal_fatigue')
                "
              >
                <div @pointerup="touched.add('fatigue')">
                  <USlider
                    v-model="localWellness.fatigue"
                    :min="1"
                    :max="10"
                    :step="1"
                    :disabled="savingWellness"
                    color="neutral"
                    @change="touched.add('fatigue')"
                  />
                </div>
              </UFormField>

              <UFormField
                :label="t('wellness_modal_soreness')"
                :help="
                  localWellness.soreness > 7
                    ? t('wellness_modal_muscle_pain')
                    : t('wellness_modal_normal_recovery')
                "
              >
                <div @pointerup="touched.add('soreness')">
                  <USlider
                    v-model="localWellness.soreness"
                    :min="1"
                    :max="10"
                    :step="1"
                    :disabled="savingWellness"
                    color="error"
                    @change="touched.add('soreness')"
                  />
                </div>
              </UFormField>
            </div>
          </div>

          <!-- Dynamic Custom Metrics -->
          <div v-if="customFieldDefinitions.length > 0" class="space-y-4">
            <h4 class="text-xs font-medium text-muted px-1">
              {{ t('wellness_modal_custom_fields') }}
            </h4>
            <div class="grid grid-cols-1 md:grid-cols-2 gap-x-8 gap-y-4 px-1">
              <UFormField
                v-for="field in customFieldDefinitions"
                :key="field.id"
                :label="field.label"
                :help="field.unit ? t('wellness_modal_unit', { unit: field.unit }) : undefined"
              >
                <UInput
                  v-if="field.dataType === 'NUMBER'"
                  v-model.number="localWellness.customMetrics[field.fieldKey]"
                  type="number"
                  class="w-full"
                />
                <UInput
                  v-else-if="field.dataType === 'STRING'"
                  v-model="localWellness.customMetrics[field.fieldKey]"
                  class="w-full"
                />
                <UCheckbox
                  v-else-if="field.dataType === 'BOOLEAN'"
                  v-model="localWellness.customMetrics[field.fieldKey]"
                />
              </UFormField>
            </div>
          </div>

          <UFormField :label="t('wellness_modal_comments')">
            <UTextarea
              v-model="localWellness.comments"
              :placeholder="t('wellness_modal_comments_placeholder')"
              class="w-full"
              :rows="3"
            />
          </UFormField>
        </fieldset>
      </div>

      <div v-else-if="fetchError" class="py-12 text-center space-y-4">
        <UIcon name="i-ph-warning-circle-bold" class="w-12 h-12 text-error mx-auto" />
        <p class="text-default font-medium font-sans">{{ fetchError }}</p>
        <UButton
          v-if="props.date"
          color="neutral"
          variant="outline"
          icon="i-ph-arrows-clockwise-bold"
          @click="
            () => {
              void fetchWellnessData(props.date!)
            }
          "
        >
          {{ t('wellness_modal_retry') }}
        </UButton>
      </div>

      <div v-else class="py-12 text-center">
        <UIcon name="i-ph-calendar-dots-bold" class="w-12 h-12 text-dimmed mx-auto mb-4" />
        <p class="text-muted font-medium font-sans">
          {{ t('wellness_modal_no_data') }}
        </p>
      </div>
    </template>

    <template v-if="!loading && wellnessData?.id" #footer>
      <UButton
        color="primary"
        :label="t('wellness_modal_save_logs')"
        icon="i-ph-check-bold"
        :loading="savingWellness"
        :disabled="!hasChanges"
        @click="
          () => {
            void saveWellness()
          }
        "
      />
    </template>
  </UModal>
</template>

<script setup lang="ts">
  import { formatReadiness, readinessPercent } from '#shared/readiness'
  import { useTranslate } from '@tolgee/vue'
  import { format as formatDateFns } from 'date-fns'
  import {
    getMoodLabel,
    getStressLabel,
    normalizeStressScore,
    withSleepHours,
    isRunForOtherWellness
  } from '~/utils/wellness'
  import { isAnalysisProcessing } from '#shared/analysis-status'
  import { GENERATION_FAILURE_STATUSES } from '~/utils/generation-outcome'

  const { serverError, errorText } = useServerMessage()

  const props = defineProps<{
    open: boolean
    date: Date | null
  }>()

  const emit = defineEmits<{
    'update:open': [value: boolean]
    saved: []
  }>()

  const { t } = useTranslate('dashboard')
  const { formatDate, formatDateUTC, formatWeight, timezone } = useFormat()
  const { formatLocalizedDate } = useLocalizedDate()
  const formatShortDate = (date: Date) =>
    formatLocalizedDate(date, { month: 'short', day: 'numeric', timeZone: 'UTC' })
  const toast = useToast()
  const { checkWellnessStale } = useDataStatus()
  const integrationStore = useIntegrationStore()

  const isOpen = computed({
    get: () => props.open,
    set: (value) => emit('update:open', value)
  })

  const wellnessStatus = computed(() => {
    if (!props.date) return { isStale: false, label: '' }
    const dateStr = formatDateUTC(props.date, 'yyyy-MM-dd')
    return checkWellnessStale(dateStr)
  })
  const isStale = computed(() => wellnessStatus.value.isStale)
  const staleLabel = computed(() => wellnessStatus.value.label)
  const isGarminConnected = computed(() => {
    return (
      integrationStore.integrationStatus?.integrations?.some((i: any) => i.provider === 'garmin') ??
      false
    )
  })

  const formattedDate = computed(() => {
    return props.date
      ? formatLocalizedDate(props.date, {
          weekday: 'long',
          month: 'long',
          day: 'numeric',
          year: 'numeric',
          timeZone: 'UTC'
        })
      : ''
  })

  const loading = ref(false)
  const fetchError = ref<string | null>(null)
  const wellnessData = ref<any>(null)
  const isProcessing = computed(() =>
    isAnalysisProcessing(wellnessData.value?.aiAnalysisStatus, wellnessData.value?.updatedAt)
  )
  const trendData = ref<any[]>([])
  /** The days before the shown one, which its readings are compared with. */
  const previousDays = computed(() => {
    const day = props.date ? formatDateUTC(props.date, 'yyyy-MM-dd') : ''
    return trendData.value.filter((d) => formatDateUTC(d.date, 'yyyy-MM-dd') < day)
  })
  const analyzingWellness = ref(false)
  const savingWellness = ref(false)

  /** What the form shows for a stored record; missing scores start in the middle. */
  const toForm = (stored?: any) => ({
    mood: stored?.mood || 5,
    stress: stored?.stress || 5,
    fatigue: stored?.fatigue || 5,
    soreness: stored?.soreness || 5,
    comments: stored?.comments || '',
    customMetrics: { ...stored?.customMetrics } as Record<string, any>
  })
  const localWellness = ref(toForm())
  /** Scores the athlete clicked: with these, the middle of an empty score is meant as entered. */
  const touched = ref(new Set<string>())

  const customFieldDefinitions = ref<any[]>([])

  /** Only these are saved: a score the athlete did not touch must not count as entered. */
  const changedValues = computed(() => {
    const filledWith: Record<string, any> = toForm(wellnessData.value)
    const changed: Record<string, unknown> = Object.fromEntries(
      Object.entries(localWellness.value).filter(
        ([field, value]) =>
          JSON.stringify(value) !== JSON.stringify(filledWith[field]) ||
          (touched.value.has(field) && !wellnessData.value?.[field])
      )
    )
    // Custom metrics are sent one by one, so that another device's edits to the rest stay
    if (changed.customMetrics) {
      changed.customMetrics = Object.fromEntries(
        Object.entries(localWellness.value.customMetrics).filter(
          ([key, value]) => JSON.stringify(value) !== JSON.stringify(filledWith.customMetrics[key])
        )
      )
    }
    return changed
  })
  /** The stored record, with what the athlete changed and has not saved yet on top. */
  function withUnsavedEdits(stored: any) {
    const { customMetrics: editedMetrics, ...edited } = changedValues.value as any
    const form = { ...toForm(stored), ...edited }
    Object.assign(form.customMetrics, editedMetrics)
    return form
  }

  const hasChanges = computed(
    () => Boolean(wellnessData.value) && Object.keys(changedValues.value).length > 0
  )

  const normalizedStress = computed(() => normalizeStressScore(wellnessData.value?.stress))
  const normalizedStressTrend = computed(() =>
    previousDays.value.map((d) => normalizeStressScore(d.stress)).filter((v) => v != null)
  )

  // Devices store readiness out of 10 and the edit form out of 100, so compare percentages.
  const readinessTrend = computed(() =>
    previousDays.value
      .filter((d) => d.readiness != null)
      .map((d) => readinessPercent(d.readiness, d))
  )

  // Background Task Monitoring
  const { refresh: refreshRuns } = useUserRuns()
  const { onTaskCompleted, onTaskFailed } = useUserRunsState({ checkOutput: true })

  // Listeners
  onTaskCompleted('analyze-wellness', async (run) => {
    if (isRunForOtherWellness(run, wellnessData.value?.id)) return
    if (props.date) {
      await fetchWellnessData(props.date, { background: true })
    }
    analyzingWellness.value = false
    if (run.resultUnknown) return
    toast.add({
      title: t.value('wellness_modal_analysis_complete'),
      color: 'success',
      icon: 'i-ph-check-circle-bold'
    })
  })

  onTaskFailed(
    'analyze-wellness',
    async (run) => {
      if (isRunForOtherWellness(run, wellnessData.value?.id)) return
      if (props.date) {
        await fetchWellnessData(props.date, { background: true })
      }
      analyzingWellness.value = false
    },
    { statuses: GENERATION_FAILURE_STATUSES }
  )

  let latestFetch = 0
  let finishedSaves = 0

  // Watch for date changes to fetch data
  watch(
    () => props.date,
    async (newDate) => {
      if (newDate && props.open) {
        await fetchWellnessData(newDate)
      }
    },
    { immediate: true }
  )

  watch(
    () => props.open,
    async (isOpen) => {
      if (isOpen && props.date) {
        await fetchWellnessData(props.date)
      }
    }
  )

  // Only the answer asked for last may fill the modal

  /** A background reload of the open day keeps what is shown and what the athlete is editing. */
  async function fetchWellnessData(date: Date, { background = false } = {}) {
    if (import.meta.server) return
    // While a day is loading, what is shown belongs to the day before it
    const refreshing = background && Boolean(wellnessData.value) && !loading.value
    const request = ++latestFetch
    const savesBefore = finishedSaves
    if (!refreshing) loading.value = true
    fetchError.value = null

    try {
      const dateStr = formatDateUTC(date, 'yyyy-MM-dd')

      // Fetch wellness data for the specific date
      const response = await $fetch<any, string & {}>(`/api/wellness/${dateStr}`)
      if (request !== latestFetch) return
      // This answer may be older than what was saved in the meantime
      if (refreshing && savesBefore !== finishedSaves) {
        await fetchWellnessData(date, { background: true })
        return
      }
      // Initialize local state
      if (response) {
        localWellness.value = refreshing ? withUnsavedEdits(response) : toForm(response)
        if (!refreshing) touched.value.clear()
      }
      wellnessData.value = response && withSleepHours(response)

      // The record can be edited without what follows, so each of these may fail on its own
      // Fetch 7-day trend data
      // The day is a UTC calendar date; local date arithmetic gains a day across a clock change.
      const startDate = formatDateUTC(new Date(date.getTime() - 6 * 86_400_000), 'yyyy-MM-dd')
      const endDate = dateStr
      try {
        const trendResponse = (await ($fetch as any)(
          `/api/wellness/trend?startDate=${startDate}&endDate=${endDate}`
        )) as any[]
        if (request !== latestFetch) return
        trendData.value = trendResponse.map((d: any) => ({
          ...withSleepHours(d),
          date: new Date(d.date)
        }))
      } catch (error) {
        if (request !== latestFetch) return
        console.error('Error fetching the wellness trend:', error)
        if (!refreshing) trendData.value = []
      }

      // Fetch Custom Field Definitions
      try {
        const fieldsData = await $fetch<any[], string & {}>('/api/analytics/fields/definitions')
        if (request !== latestFetch) return
        customFieldDefinitions.value = fieldsData.filter((f) => f.entityType === 'WELLNESS')
      } catch (error) {
        if (request !== latestFetch) return
        console.error('Error fetching custom wellness fields:', error)
      }
    } catch (error: any) {
      if (request !== latestFetch) return
      console.error('Error fetching wellness data:', error)
      if (refreshing) return
      fetchError.value = errorText(error) || t.value('wellness_modal_load_failed')
      wellnessData.value = null
      trendData.value = []
    } finally {
      if (request === latestFetch) loading.value = false
    }
  }

  async function saveWellness() {
    const id = wellnessData.value?.id
    if (!id) return
    savingWellness.value = true
    try {
      const response = await $fetch<any, string & {}>(`/api/wellness/${id}`, {
        method: 'PATCH',
        body: changedValues.value
      })
      finishedSaves++
      emit('saved')
      if (wellnessData.value?.id === id) {
        const record = { ...wellnessData.value, ...withSleepHours(response.wellness) }
        // The editor moves on to the saved record, else it would send its old values back
        localWellness.value = toForm(record)
        wellnessData.value = record
      }
      toast.add({ title: t.value('wellness_modal_logs_saved'), color: 'success' })
    } catch (e) {
      toast.add({ title: t.value('wellness_modal_logs_save_failed'), color: 'error' })
    } finally {
      savingWellness.value = false
    }
  }

  // AI Analysis Logic
  async function analyzeWellness() {
    if (!wellnessData.value?.id) return

    analyzingWellness.value = true
    try {
      const result = await $fetch<any, string & {}>('/api/wellness/analyze', {
        method: 'POST',
        body: {
          wellnessId: wellnessData.value.id
        }
      })

      // If already completed, update immediately
      if (result.status === 'COMPLETED' && result.analysis) {
        wellnessData.value.aiAnalysisJson = result.analysis
        wellnessData.value.aiAnalyzedAt = result.analyzedAt
        wellnessData.value.aiAnalysisStatus = 'COMPLETED'
        wellnessData.value.llmUsageId = result.llmUsageId
        wellnessData.value.feedback = result.feedback
        wellnessData.value.feedbackText = result.feedbackText
        analyzingWellness.value = false

        toast.add({
          title: t.value('wellness_modal_analysis_ready'),
          description: t.value('wellness_modal_analysis_ready_desc'),
          color: 'success',
          icon: 'i-ph-check-circle-bold'
        })
        return
      }

      // Update status and start polling
      if (wellnessData.value) {
        wellnessData.value.aiAnalysisStatus = result.status || 'PROCESSING'
        wellnessData.value.updatedAt = new Date().toISOString()
      }
      refreshRuns()

      toast.add({
        title: t.value('wellness_modal_analysis_started'),
        description: t.value('wellness_modal_analysis_started_desc'),
        color: 'info',
        icon: 'i-ph-sparkle-bold'
      })
    } catch (e: any) {
      console.error('Error triggering wellness analysis:', e)
      analyzingWellness.value = false

      if (e.statusCode === 429 || e.status === 429) {
        const { showQuotaPaywall } = useQuotaPaywall()
        await showQuotaPaywall({
          operation: 'wellness_analysis',
          featureTitle: t.value('wellness_modal_feature_title')
        })
        return
      }

      toast.add({
        title: t.value('wellness_modal_analysis_failed'),
        description: serverError(e) || t.value('wellness_modal_analysis_start_failed'),
        color: 'error',
        icon: 'i-ph-warning-circle-bold'
      })
    }
  }

  const { calculateTrend } = useTrend()

  // Computed properties for trends
  const maxHRV = computed(() => {
    const values = trendData.value.filter((d) => d.hrv != null).map((d) => d.hrv)
    return values.length > 0 ? Math.max(...values) * 1.2 : 100
  })

  // A full bar is 12 hours, or the longest night where one is longer.
  const maxSleep = computed(() => Math.max(12, ...trendData.value.map((d) => d.sleepHours ?? 0)))

  const maxRHR = computed(() => {
    const values = trendData.value.filter((d) => d.restingHr != null).map((d) => d.restingHr)
    return values.length > 0 ? Math.max(...values) * 1.2 : 100
  })

  function moodLabel(score: number) {
    const labels: Record<string, string> = {
      Great: t.value('wellness_modal_mood_great'),
      Good: t.value('wellness_modal_mood_good'),
      OK: t.value('wellness_modal_mood_ok'),
      Grumpy: t.value('wellness_modal_mood_grumpy')
    }
    const label = getMoodLabel(score)
    return labels[label] || label
  }

  function stressLabel(score: number) {
    const labels: Record<string, string> = {
      Extreme: t.value('wellness_modal_stress_extreme'),
      High: t.value('wellness_modal_stress_high'),
      Average: t.value('wellness_modal_stress_average'),
      Low: t.value('wellness_modal_stress_low')
    }
    const label = getStressLabel(score)
    return labels[label] || label
  }

  function formatStatus(status: string) {
    if (!status) return ''
    return status.replace(/_/g, ' ').replace(/\b\w/g, (l) => l.toUpperCase())
  }

  function getHRVInterpretation(hrv: number): string {
    if (hrv >= 70) return t.value('wellness_modal_hrv_excellent')
    if (hrv >= 50) return t.value('wellness_modal_hrv_good')
    if (hrv >= 30) return t.value('wellness_modal_hrv_moderate')
    return t.value('wellness_modal_hrv_low')
  }

  function getSleepInterpretation(hours: number): string {
    if (hours >= 8) return t.value('wellness_modal_sleep_excellent')
    if (hours >= 7) return t.value('wellness_modal_sleep_good')
    if (hours >= 6) return t.value('wellness_modal_sleep_below')
    return t.value('wellness_modal_sleep_insufficient')
  }

  function getTrainingRecommendation(): string {
    if (!wellnessData.value) return t.value('wellness_modal_rec_no_data')

    const recovery = wellnessData.value.recoveryScore
    const hrv = wellnessData.value.hrv
    const sleep = wellnessData.value.sleepHours
    const restingHr = wellnessData.value.restingHr

    // A recovery score decides on its own: a good HRV or night does not lift a low one
    if (recovery != null) {
      if (recovery >= 67) return t.value('wellness_modal_rec_recovered')
      return t.value(recovery >= 34 ? 'wellness_modal_rec_moderate' : 'wellness_modal_rec_low')
    }

    // Check HRV and sleep
    if (hrv && hrv >= 60 && sleep && sleep >= 7.5) {
      return t.value('wellness_modal_rec_good')
    }

    // Moderate recovery
    if (hrv && hrv >= 40) {
      return t.value('wellness_modal_rec_moderate')
    }

    // Low recovery indicators
    if ((hrv && hrv < 40) || (sleep && sleep < 6.5)) {
      return t.value('wellness_modal_rec_low')
    }

    // Elevated resting HR
    if (restingHr && previousDays.value.some((d) => d.restingHr != null)) {
      const rhrTrend = calculateTrend(
        restingHr,
        previousDays.value.map((d) => d.restingHr).filter((v) => v != null),
        'lower-is-better',
        3 // 3% threshold
      )

      if (rhrTrend.direction === 'up') {
        // Up is bad for 'lower-is-better' (e.g. Elevated)
        return t.value('wellness_modal_rec_rhr')
      }
    }

    return t.value('wellness_modal_rec_default')
  }
</script>
