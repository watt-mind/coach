<template>
  <UDashboardPanel id="report-detail">
    <template #header>
      <UDashboardNavbar>
        <template #leading>
          <UiBackButton to="/reports" :label="tr('back_aria', 'Back to reports')" />
        </template>
      </UDashboardNavbar>
    </template>

    <template #body>
      <div class="w-full max-w-4xl mx-auto space-y-4 sm:space-y-6">
        <div v-if="pending && !report" class="space-y-4 sm:space-y-6">
          <!-- Header Skeleton -->
          <div class="mb-6">
            <div class="space-y-2 mb-4">
              <USkeleton class="h-8 w-64" />
              <div class="flex items-center gap-2">
                <USkeleton class="h-4 w-48" />
                <USkeleton class="h-4 w-24 rounded-md" />
              </div>
            </div>
          </div>

          <!-- Cards Skeleton -->
          <UCard v-for="i in 3" :key="i" :ui="mobileListCardUi">
            <template #header>
              <div class="flex items-center justify-between">
                <USkeleton class="h-6 w-48" />
                <USkeleton class="h-6 w-24 rounded-full" />
              </div>
            </template>
            <div class="space-y-3">
              <USkeleton v-for="j in 3" :key="j" class="h-4 w-full" />
            </div>
          </UCard>
        </div>

        <div v-else-if="report" class="space-y-4 sm:space-y-6">
          <!-- Header -->
          <div class="mb-6">
            <div class="mb-4">
              <h1 class="text-2xl font-semibold tracking-tight text-highlighted">
                {{ reportTitle }}
              </h1>
              <UiGarminCredit />
              <!--
                Document metadata line: the date range the report covers, then the report's
                own lifecycle state (CW-442).

                Before this, the lifecycle state was a `UBadge` in the header's right-hand
                column: a `rounded-md` chip that rendered as the *sixth* `span[data-slot=base]`
                on the page, right-aligned in the same vertical run as the five analysis
                section grades below it. It differed from a grade only by being solid green
                instead of tinted, so it read as one -- and at 2.38:1 white-on-green it was
                also the loudest thing on the page.

                Four things now separate it from a grade: it sits inline in the metadata line
                under the title instead of in the grades' right-hand column; it is 11px
                uppercase against their 14px sentence case; it is icon-led where they carry no
                icon and ring-less where they carry a tinted `ring-inset`; and for COMPLETED --
                the only lifecycle state that ever shares the page with the grades -- it uses
                neutral zinc, so it is not on the severity ramp at all.
              -->
              <div
                class="mt-1 sm:mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs sm:text-sm text-toned"
              >
                <span>{{ formatDateRange(report) }}</span>
                <span aria-hidden="true" class="text-muted">&middot;</span>
                <span
                  aria-live="polite"
                  class="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-xs font-medium"
                  :class="statusChipClass"
                >
                  <UIcon :name="statusIcon" class="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                  <span class="sr-only">{{ tr('lifecycle_label', 'Report status') }}: </span>
                  {{ statusLabel }}
                </span>
              </div>
            </div>
          </div>

          <!-- Status Alert -->
          <UAlert
            v-if="report.status === 'PROCESSING'"
            color="info"
            icon="i-ph-arrows-clockwise-bold"
            :title="tr('generating_title', 'Generating Report')"
            :description="
              tr(
                'generating_desc',
                'Your AI coach is analyzing your training data. This may take a few moments...'
              )
            "
            class="mb-6 mx-4 sm:mx-0"
          />

          <UAlert
            v-else-if="report.status === 'FAILED'"
            color="error"
            icon="i-ph-warning-bold"
            :title="tr('failed_title', 'Report Generation Failed')"
            :description="tr('failed_desc', 'Unable to generate report. Please try again.')"
            class="mb-6 mx-4 sm:mx-0"
          />

          <!-- Content - Structured JSON Display -->
          <div
            v-if="report.status === 'COMPLETED' && report.analysisJson"
            class="space-y-4 sm:space-y-6"
          >
            <!-- Quick Take / Executive Summary -->
            <UCard :ui="mobileListCardUi">
              <template #header>
                <h2 class="text-base font-semibold text-highlighted">
                  {{ tr('quick_take', 'Quick Take') }}
                </h2>
              </template>
              <p class="text-default leading-relaxed">
                {{ report.analysisJson.executive_summary }}
              </p>
            </UCard>

            <UCard v-if="nutritionSummary.length" :ui="mobileListCardUi">
              <template #header>
                <h2 class="text-base font-semibold text-highlighted">
                  {{ tr('nutrition_averages', 'Daily nutrition averages') }}
                </h2>
              </template>
              <ul class="grid gap-2 sm:grid-cols-2 tabular-nums">
                <li v-for="line in nutritionSummary" :key="line">{{ line }}</li>
              </ul>
            </UCard>

            <!-- Athlete Profile Sections -->
            <template v-if="report.analysisJson.type === 'athlete_profile'">
              <!-- Current Fitness -->
              <UCard v-if="report.analysisJson.current_fitness" :ui="mobileListCardUi">
                <template #header>
                  <div class="flex items-center justify-between">
                    <h2 class="text-base font-semibold text-highlighted">
                      {{ tr('current_fitness', 'Current Fitness') }}
                    </h2>
                    <UBadge
                      v-if="report.analysisJson.current_fitness.status_label"
                      color="neutral"
                      :class="getStatusBadgeClass(report.analysisJson.current_fitness.status)"
                      variant="subtle"
                      size="lg"
                    >
                      {{ report.analysisJson.current_fitness.status_label }}
                    </UBadge>
                  </div>
                </template>

                <div class="space-y-3">
                  <div
                    v-for="(point, idx) in report.analysisJson.current_fitness.key_points"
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
              <UCard v-if="report.analysisJson.training_characteristics" :ui="mobileListCardUi">
                <template #header>
                  <h2 class="text-base font-semibold text-highlighted">
                    {{ tr('training_characteristics', 'Training Characteristics') }}
                  </h2>
                </template>

                <div class="space-y-4">
                  <div v-if="report.analysisJson.training_characteristics.training_style">
                    <h3 class="text-sm font-semibold text-highlighted mb-2">
                      {{ tr('training_style', 'Training Style') }}
                    </h3>
                    <p class="text-default">
                      {{ report.analysisJson.training_characteristics.training_style }}
                    </p>
                  </div>

                  <div v-if="report.analysisJson.training_characteristics.strengths?.length">
                    <h3 class="text-sm font-semibold text-highlighted mb-2">
                      {{ tr('strengths', 'Strengths') }}
                    </h3>
                    <div class="space-y-2">
                      <div
                        v-for="(strength, idx) in report.analysisJson.training_characteristics
                          .strengths"
                        :key="idx"
                        class="flex gap-3"
                      >
                        <UIcon
                          name="i-ph-check-circle-bold"
                          class="w-5 h-5 text-success mt-0.5 flex-shrink-0"
                        />
                        <p class="text-default">{{ strength }}</p>
                      </div>
                    </div>
                  </div>

                  <div
                    v-if="
                      report.analysisJson.training_characteristics.areas_for_development?.length
                    "
                  >
                    <h3 class="text-sm font-semibold text-highlighted mb-2">
                      {{ tr('areas_for_development', 'Areas for Development') }}
                    </h3>
                    <div class="space-y-2">
                      <div
                        v-for="(area, idx) in report.analysisJson.training_characteristics
                          .areas_for_development"
                        :key="idx"
                        class="flex gap-3"
                      >
                        <UIcon
                          name="i-ph-trend-up-bold"
                          class="w-5 h-5 text-info mt-0.5 flex-shrink-0"
                        />
                        <p class="text-default">{{ area }}</p>
                      </div>
                    </div>
                  </div>
                </div>
              </UCard>

              <!-- Recovery Profile -->
              <UCard v-if="report.analysisJson.recovery_profile" :ui="mobileListCardUi">
                <template #header>
                  <h2 class="text-base font-semibold text-highlighted">
                    {{ tr('recovery_profile', 'Recovery Profile') }}
                  </h2>
                </template>

                <div class="space-y-4">
                  <div v-if="report.analysisJson.recovery_profile.recovery_pattern">
                    <h3 class="text-sm font-semibold text-highlighted mb-2">
                      {{ tr('recovery_pattern', 'Recovery Pattern') }}
                    </h3>
                    <p class="text-default">
                      {{ report.analysisJson.recovery_profile.recovery_pattern }}
                    </p>
                  </div>

                  <div v-if="report.analysisJson.recovery_profile.hrv_trend">
                    <h3 class="text-sm font-semibold text-highlighted mb-2">
                      {{ tr('hrv_trend', 'HRV Trend') }}
                    </h3>
                    <p class="text-default">
                      {{ report.analysisJson.recovery_profile.hrv_trend }}
                    </p>
                  </div>

                  <div v-if="report.analysisJson.recovery_profile.sleep_quality">
                    <h3 class="text-sm font-semibold text-highlighted mb-2">
                      {{ tr('sleep_quality', 'Sleep Quality') }}
                    </h3>
                    <p class="text-default">
                      {{ report.analysisJson.recovery_profile.sleep_quality }}
                    </p>
                  </div>

                  <div v-if="report.analysisJson.recovery_profile.key_observations?.length">
                    <h3 class="text-sm font-semibold text-highlighted mb-2">
                      {{ tr('key_observations', 'Key Observations') }}
                    </h3>
                    <div class="space-y-2">
                      <div
                        v-for="(obs, idx) in report.analysisJson.recovery_profile.key_observations"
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
              <UCard v-if="report.analysisJson.nutrition_profile" :ui="mobileListCardUi">
                <template #header>
                  <h2 class="text-base font-semibold text-highlighted">
                    {{ tr('nutrition_profile', 'Nutrition Profile') }}
                  </h2>
                </template>

                <div class="space-y-4">
                  <div v-if="report.analysisJson.nutrition_profile.nutrition_pattern">
                    <h3 class="text-sm font-semibold text-highlighted mb-2">
                      {{ tr('nutrition_pattern', 'Nutrition Pattern') }}
                    </h3>
                    <p class="text-default">
                      {{ report.analysisJson.nutrition_profile.nutrition_pattern }}
                    </p>
                  </div>

                  <div v-if="report.analysisJson.nutrition_profile.caloric_balance">
                    <h3 class="text-sm font-semibold text-highlighted mb-2">
                      {{ tr('caloric_balance', 'Caloric Balance') }}
                    </h3>
                    <p class="text-default">
                      {{ report.analysisJson.nutrition_profile.caloric_balance }}
                    </p>
                  </div>

                  <div v-if="report.analysisJson.nutrition_profile.macro_distribution">
                    <h3 class="text-sm font-semibold text-highlighted mb-2">
                      {{ tr('macro_distribution', 'Macro Distribution') }}
                    </h3>
                    <p class="text-default">
                      {{ report.analysisJson.nutrition_profile.macro_distribution }}
                    </p>
                  </div>

                  <div v-if="report.analysisJson.nutrition_profile.key_observations?.length">
                    <h3 class="text-sm font-semibold text-highlighted mb-2">
                      {{ tr('key_observations', 'Key Observations') }}
                    </h3>
                    <div class="space-y-2">
                      <div
                        v-for="(obs, idx) in report.analysisJson.nutrition_profile.key_observations"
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
              <UCard v-if="report.analysisJson.recent_performance" :ui="mobileListCardUi">
                <template #header>
                  <div class="flex items-center justify-between">
                    <h2 class="text-base font-semibold text-highlighted">
                      {{ tr('recent_performance', 'Recent Performance') }}
                    </h2>
                    <UBadge
                      v-if="report.analysisJson.recent_performance.trend"
                      :color="
                        getTrendBadgeColor(report.analysisJson.recent_performance.trend) as any
                      "
                      size="lg"
                    >
                      {{ report.analysisJson.recent_performance.trend }}
                    </UBadge>
                  </div>
                </template>

                <div class="space-y-4">
                  <div v-if="report.analysisJson.recent_performance.patterns?.length">
                    <h3 class="text-sm font-semibold text-highlighted mb-2">
                      {{ tr('patterns', 'Patterns') }}
                    </h3>
                    <div class="space-y-2">
                      <div
                        v-for="(pattern, idx) in report.analysisJson.recent_performance.patterns"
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

                  <div v-if="report.analysisJson.recent_performance.notable_workouts?.length">
                    <h3 class="text-sm font-semibold text-highlighted mb-2">
                      {{ tr('notable_workouts', 'Notable Workouts') }}
                    </h3>
                    <div class="divide-y divide-default">
                      <div
                        v-for="(workout, idx) in report.analysisJson.recent_performance
                          .notable_workouts"
                        :key="idx"
                        class="py-3 first:pt-0 last:pb-0"
                      >
                        <div class="flex items-center justify-between mb-1">
                          <span class="font-medium text-highlighted">{{ workout.title }}</span>
                          <span class="text-sm text-toned">{{
                            formatWorkoutDateTime(workout.date)
                          }}</span>
                        </div>
                        <p class="text-sm text-default">
                          {{ workout.key_insight }}
                        </p>
                      </div>
                    </div>
                  </div>
                </div>
              </UCard>

              <!-- Planning Context -->
              <UCard v-if="report.analysisJson.planning_context" :ui="mobileListCardUi">
                <template #header>
                  <h2 class="text-base font-semibold text-highlighted">
                    {{ tr('planning_context', 'Planning Context') }}
                  </h2>
                </template>

                <div class="space-y-4">
                  <div v-if="report.analysisJson.planning_context.current_focus">
                    <h3 class="text-sm font-semibold text-highlighted mb-2">
                      {{ tr('current_focus', 'Current Focus') }}
                    </h3>
                    <p class="text-default">
                      {{ report.analysisJson.planning_context.current_focus }}
                    </p>
                  </div>

                  <div v-if="report.analysisJson.planning_context.limitations?.length">
                    <h3 class="text-sm font-semibold text-highlighted mb-2">
                      {{ tr('limitations', 'Limitations') }}
                    </h3>
                    <div class="space-y-2">
                      <div
                        v-for="(limitation, idx) in report.analysisJson.planning_context
                          .limitations"
                        :key="idx"
                        class="flex gap-3"
                      >
                        <UIcon
                          name="i-ph-warning-bold"
                          class="w-5 h-5 text-warning mt-0.5 flex-shrink-0"
                        />
                        <p class="text-default">{{ limitation }}</p>
                      </div>
                    </div>
                  </div>

                  <div v-if="report.analysisJson.planning_context.opportunities?.length">
                    <h3 class="text-sm font-semibold text-highlighted mb-2">
                      {{ tr('opportunities', 'Opportunities') }}
                    </h3>
                    <div class="space-y-2">
                      <div
                        v-for="(opp, idx) in report.analysisJson.planning_context.opportunities"
                        :key="idx"
                        class="flex gap-3"
                      >
                        <UIcon
                          name="i-ph-lightbulb-bold"
                          class="w-5 h-5 text-muted mt-0.5 flex-shrink-0"
                        />
                        <p class="text-default">{{ opp }}</p>
                      </div>
                    </div>
                  </div>
                </div>
              </UCard>

              <!-- Recommendations Summary (for athlete profile) -->
              <UCard v-if="report.analysisJson.recommendations_summary" :ui="mobileListCardUi">
                <template #header>
                  <h2 class="text-base font-semibold text-highlighted flex items-center gap-2">
                    <UIcon name="i-ph-lightbulb-bold" class="w-6 h-6" />
                    {{ tr('recommendations_summary', 'Recommendations Summary') }}
                  </h2>
                </template>

                <div class="space-y-4">
                  <div v-if="report.analysisJson.recommendations_summary.action_items?.length">
                    <h3 class="text-sm font-semibold text-highlighted mb-3">
                      {{ tr('action_items', 'Action Items') }}
                    </h3>
                    <div class="space-y-3">
                      <div
                        v-for="(item, idx) in report.analysisJson.recommendations_summary
                          .action_items"
                        :key="idx"
                        class="border-l-4 pl-4"
                        :class="getPriorityBorderClass(item.priority)"
                      >
                        <div class="flex items-start justify-between gap-4 mb-1">
                          <p class="text-highlighted">{{ item.action }}</p>
                          <UBadge :color="getPriorityBadgeColor(item.priority) as any">
                            {{ priorityLabel(item.priority) }}
                          </UBadge>
                        </div>
                      </div>
                    </div>
                  </div>

                  <div v-if="report.analysisJson.recommendations_summary.recurring_themes?.length">
                    <h3 class="text-sm font-semibold text-highlighted mb-2">
                      {{ tr('recurring_themes', 'Recurring Themes') }}
                    </h3>
                    <div class="space-y-2">
                      <div
                        v-for="(theme, idx) in report.analysisJson.recommendations_summary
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
                </div>
              </UCard>
            </template>

            <!-- Standard Report Sections (for non-athlete-profile reports) -->
            <template v-else>
              <UCard
                v-for="section in report.analysisJson.sections"
                :key="section.title"
                :ui="mobileListCardUi"
              >
                <template #header>
                  <div class="flex items-center justify-between">
                    <h2 class="text-base font-semibold text-highlighted">{{ section.title }}</h2>
                    <UBadge
                      v-if="section.status_label"
                      color="neutral"
                      :class="getStatusBadgeClass(section.status)"
                      variant="subtle"
                      size="lg"
                    >
                      {{ section.status_label }}
                    </UBadge>
                  </div>
                </template>

                <div class="space-y-3">
                  <div
                    v-for="(point, idx) in section.analysis_points"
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
            </template>

            <!-- Recommendations -->
            <UCard v-if="report.analysisJson.recommendations?.length" :ui="mobileListCardUi">
              <template #header>
                <h2 class="text-base font-semibold text-highlighted flex items-center gap-2">
                  <UIcon name="i-ph-lightbulb-bold" class="w-6 h-6" />
                  {{ tr('recommendations', 'Recommendations') }}
                </h2>
              </template>

              <div class="space-y-4">
                <div
                  v-for="rec in report.analysisJson.recommendations"
                  :key="rec.title"
                  class="border-l-4 pl-4"
                  :class="getPriorityBorderClass(rec.priority)"
                >
                  <div class="flex items-start justify-between gap-4 mb-2">
                    <h3 class="text-sm font-semibold text-highlighted">{{ rec.title }}</h3>
                    <UBadge :color="getPriorityBadgeColor(rec.priority) as any" variant="subtle">
                      {{
                        upperFirst(
                          tr('priority_badge', '{priority} priority', {
                            priority: priorityLabel(rec.priority)
                          })
                        )
                      }}
                    </UBadge>
                  </div>
                  <p class="text-default">{{ rec.description }}</p>
                </div>
              </div>
            </UCard>

            <!-- Metrics Summary -->
            <UCard v-if="report.analysisJson.metrics_summary" :ui="mobileListCardUi">
              <template #header>
                <h2 class="text-base font-semibold text-highlighted">
                  {{ tr('metrics_summary', 'Metrics Summary') }}
                </h2>
              </template>

              <div class="grid grid-cols-2 md:grid-cols-3 gap-4">
                <div
                  v-if="report.analysisJson.metrics_summary.total_duration_minutes"
                  class="text-center"
                >
                  <div class="text-2xl font-semibold text-primary">
                    {{ formatNumber(report.analysisJson.metrics_summary.total_duration_minutes) }}
                  </div>
                  <div class="text-sm text-toned mt-1">
                    {{ tr('minutes', 'Minutes') }}
                  </div>
                </div>

                <div
                  v-if="report.analysisJson.metrics_summary.total_tss != null"
                  class="text-center"
                >
                  <div class="text-2xl font-semibold text-primary">
                    {{ formatNumber(report.analysisJson.metrics_summary.total_tss) }}
                  </div>
                  <div class="text-sm text-toned mt-1">
                    {{ tr('total_tss', 'Total TSS') }}
                  </div>
                </div>

                <div v-if="report.analysisJson.metrics_summary.avg_power" class="text-center">
                  <div class="text-2xl font-semibold text-primary">
                    {{ Math.round(report.analysisJson.metrics_summary.avg_power) }} W
                  </div>
                  <div class="text-sm text-toned mt-1">
                    {{ tr('avg_power', 'Avg Power') }}
                  </div>
                </div>

                <div v-if="report.analysisJson.metrics_summary.avg_heart_rate" class="text-center">
                  <div class="text-2xl font-semibold text-primary">
                    {{ Math.round(report.analysisJson.metrics_summary.avg_heart_rate) }}
                  </div>
                  <div class="text-sm text-toned mt-1">
                    {{ tr('avg_hr', 'Avg HR') }}
                  </div>
                </div>

                <div
                  v-if="report.analysisJson.metrics_summary.total_distance_km"
                  class="text-center"
                >
                  <div class="text-2xl font-semibold text-primary">
                    {{
                      formatDistance(report.analysisJson.metrics_summary.total_distance_km * 1000)
                    }}
                  </div>
                  <div class="text-sm text-toned mt-1">
                    {{ tr('distance', 'Distance') }}
                  </div>
                </div>
              </div>
            </UCard>
          </div>

          <!-- Content - Markdown Fallback -->
          <UCard
            v-else-if="report.status === 'COMPLETED' && report.markdown"
            class="max-w-none"
            :ui="mobileListCardUi"
          >
            <MDC :value="report.markdown" :cache-key="`report-${report.id}`" :components="{}" />
          </UCard>

          <!-- Nutrition Analyzed -->
          <UCard
            v-if="report.nutrition && report.nutrition.length > 0"
            class="mt-6"
            :ui="mobileListCardUi"
          >
            <template #header>
              <h2 class="text-base font-semibold text-highlighted flex items-center gap-2">
                <UIcon name="i-ph-fork-knife-bold" class="w-6 h-6" />
                {{
                  tr('nutrition_days_analyzed', 'Nutrition Days Analyzed ({count})', {
                    count: report.nutrition.length
                  })
                }}
              </h2>
            </template>

            <div class="space-y-3">
              <div
                v-for="rn in report.nutrition"
                :key="rn.id"
                v-press
                class="flex items-center justify-between p-4 bg-muted rounded-lg hover:bg-elevated transition-colors cursor-pointer"
                @click="
                  () => {
                    void navigateTo(`/nutrition/${rn.nutrition.id}`)
                  }
                "
              >
                <div class="flex-1">
                  <div class="flex items-center gap-3 mb-2">
                    <span class="px-2 py-1 bg-success/10 text-success text-xs font-medium rounded">
                      {{ tr('nutrition_label', 'Nutrition') }}
                    </span>
                    <span class="text-sm text-toned">
                      {{ formatDateUTC(rn.nutrition.date) }}
                    </span>
                  </div>
                  <div class="grid grid-cols-2 md:grid-cols-4 gap-4 mt-2 text-sm text-toned">
                    <span v-if="rn.nutrition.calories">
                      {{
                        tr('nutrition_calories', '{value} cal', {
                          value: formatNumber(rn.nutrition.calories)
                        })
                      }}
                      <span v-if="rn.nutrition.caloriesGoal" class="text-xs">
                        ({{
                          Math.round((rn.nutrition.calories / rn.nutrition.caloriesGoal) * 100)
                        }}%)
                      </span>
                    </span>
                    <span v-if="rn.nutrition.protein">
                      {{
                        tr('nutrition_protein', '{value} g protein', {
                          value: formatNumber(rn.nutrition.protein, 1, { trimZeros: true })
                        })
                      }}
                      <span v-if="rn.nutrition.proteinGoal" class="text-xs">
                        ({{ Math.round((rn.nutrition.protein / rn.nutrition.proteinGoal) * 100) }}%)
                      </span>
                    </span>
                    <span v-if="rn.nutrition.carbs">
                      {{
                        tr('nutrition_carbs', '{value} g carbs', {
                          value: formatNumber(rn.nutrition.carbs, 1, { trimZeros: true })
                        })
                      }}
                    </span>
                    <span v-if="rn.nutrition.fat">
                      {{
                        tr('nutrition_fat', '{value} g fat', {
                          value: formatNumber(rn.nutrition.fat, 1, { trimZeros: true })
                        })
                      }}
                    </span>
                  </div>
                </div>
                <UIcon name="i-ph-caret-right-bold" class="w-5 h-5 text-dimmed" />
              </div>
            </div>
          </UCard>

          <!-- Workouts Analyzed -->
          <UCard
            v-if="report.workouts && report.workouts.length > 0"
            class="mt-6"
            :ui="mobileListCardUi"
          >
            <template #header>
              <h2 class="text-base font-semibold text-highlighted flex items-center gap-2">
                <UIcon name="i-ph-list-bullets-bold" class="w-6 h-6" />
                {{
                  tr('workouts_analyzed', 'Workouts Analyzed ({count})', {
                    count: report.workouts.length
                  })
                }}
              </h2>
            </template>

            <div class="space-y-3">
              <div
                v-for="rw in report.workouts"
                :key="rw.id"
                v-press
                class="flex items-center justify-between p-4 bg-muted rounded-lg hover:bg-elevated transition-colors cursor-pointer"
                @click="
                  () => {
                    void navigateTo(`/workouts/${rw.workout.id}`)
                  }
                "
              >
                <div class="flex-1">
                  <div class="flex items-center gap-3 mb-2">
                    <span class="px-2 py-1 bg-primary/10 text-primary text-xs font-medium rounded">
                      {{ activityTypeLabel(rw.workout.type) }}
                    </span>
                    <span class="text-sm text-toned">
                      {{ formatWorkoutDateTime(rw.workout.date) }}
                    </span>
                  </div>
                  <h3 class="text-sm font-semibold text-highlighted">{{ rw.workout.title }}</h3>
                  <div class="flex gap-4 mt-2 text-sm text-toned">
                    <span v-if="rw.workout.durationSec">
                      {{
                        tr('workout_minutes', '{value} min', {
                          value: Math.round(rw.workout.durationSec / 60)
                        })
                      }}
                    </span>
                    <span v-if="rw.workout.averageWatts">
                      {{
                        tr('workout_avg_watts', '{value} W avg', { value: rw.workout.averageWatts })
                      }}
                    </span>
                    <span v-if="formatStressScore(rw.workout)">
                      {{ formatStressScore(rw.workout) }}
                    </span>
                    <span v-if="rw.workout.distanceMeters">
                      {{ formatDistance(rw.workout.distanceMeters) }}
                    </span>
                  </div>
                </div>
                <UIcon name="i-ph-caret-right-bold" class="w-5 h-5 text-dimmed" />
              </div>
            </div>
          </UCard>

          <!-- Suggestions (for daily coach) -->
          <UCard v-if="report.suggestions" class="mt-6" :ui="mobileListCardUi">
            <template #header>
              <h2 class="text-base font-semibold text-highlighted flex items-center gap-2">
                <UIcon name="i-ph-lightbulb-bold" class="w-6 h-6" />
                {{ tr('coaching_suggestion', "Today's Coaching Suggestion") }}
              </h2>
            </template>

            <div class="space-y-4">
              <div>
                <p class="text-lg font-semibold mb-2">
                  {{ getActionText(report.suggestions.action) }}
                </p>
                <p class="text-default">{{ report.suggestions.reason }}</p>
              </div>

              <div v-if="report.suggestions.modification">
                <p class="text-sm font-medium text-default mb-1">
                  {{ tr('recommended_modification', 'Recommended Modification:') }}
                </p>
                <p class="text-default">
                  {{ report.suggestions.modification }}
                </p>
              </div>

              <div class="flex items-center justify-between text-sm text-toned">
                <span>{{
                  tr('confidence', 'Confidence: {value}%', {
                    value: formatNumber(report.suggestions.confidence * 100)
                  })
                }}</span>
                <span>{{ tr('model', 'Model: {version}', { version: report.modelVersion }) }}</span>
              </div>
            </div>
          </UCard>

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
                {{ tr('print_pdf', 'Print / Save as PDF') }}
              </UButton>
            </div>

            <AiFeedback
              v-if="report.llmUsageId"
              :llm-usage-id="report.llmUsageId"
              :initial-feedback="report.feedback"
              :initial-feedback-text="report.feedbackText"
            />
          </div>
        </div>

        <div v-else class="text-center py-20">
          <p class="text-toned">{{ tr('not_found', 'Report not found') }}</p>
          <UButton to="/reports" class="mt-4">{{
            tr('back_to_reports', 'Back to Reports')
          }}</UButton>
        </div>
      </div>
    </template>
  </UDashboardPanel>
</template>

<script setup lang="ts">
  import { formatStressScore } from '~~/shared/training-load'
  import { useEnumLabel } from '~/composables/useEnumLabel'
  import { formatDistance as formatDist } from '~/utils/metrics'
  import { mobileListCardUi } from '~/utils/mobile-surface-ui'
  import { getAnalysisStatusClass } from '~/utils/analysis-status'

  const { activityTypeLabel } = useEnumLabel()

  const route = useRoute()
  const { formatDate: baseFormatDate, formatDateUTC, formatDateTime, formatShortDate } = useFormat()
  const userStore = useUserStore()
  const { tr } = useReportI18n()
  const reportId = computed(() => String(route.params.id || ''))

  function formatDistance(meters: number): string {
    return formatDist(meters, userStore.profile?.distanceUnits || 'Kilometers')
  }

  function formatWorkoutDateTime(date: string | Date) {
    return formatDateTime(date, 'MMM d, yyyy h:mm a')
  }

  interface Report {
    id: string
    type: string
    status: string
    dateRangeStart: string
    dateRangeEnd: string
    template?: { name: string } | null
    analysisJson?: any
    markdown?: string
    nutrition?: any[]
    workouts?: any[]
    suggestions?: any
    modelVersion?: string
    llmUsageId?: string
    feedback?: string
    feedbackText?: string
  }

  // Forwards the visitor's cookies during server rendering; plain $fetch does not (401 on reload).
  const requestFetch = useRequestFetch() as any
  const { data: report, pending } = (await useAsyncData<Report>(
    () => `report-${reportId.value}`,
    () => requestFetch(`/api/reports/${reportId.value}`),
    { watch: [reportId] }
  )) as any

  const isUnfinished = computed(() =>
    ['QUEUED', 'PENDING', 'PROCESSING'].includes(report.value?.status)
  )
  let pollInterval: ReturnType<typeof setInterval> | undefined

  async function pollReport() {
    const id = reportId.value
    try {
      // Not the refresh above: when that fails, the report disappears from the page
      const latest = await requestFetch(`/api/reports/${id}`)
      if (id === reportId.value) report.value = latest
    } catch (error) {
      console.error('Failed to check the report, trying again:', error)
    }
  }

  onMounted(() => {
    watch(
      isUnfinished,
      (unfinished) => {
        clearInterval(pollInterval)
        if (unfinished) pollInterval = setInterval(pollReport, 3000)
      },
      { immediate: true }
    )
  })

  onUnmounted(() => clearInterval(pollInterval))

  definePageMeta({
    middleware: 'auth'
  })

  const nutritionSummary = computed(() => {
    const summary = report.value?.analysisJson?.nutrition_summary
    if (!summary) return []
    const fields = [
      ['avg_calories', 'nutrition_calories', '{value} cal'],
      ['avg_protein', 'nutrition_protein', '{value} g protein'],
      ['avg_carbs', 'nutrition_carbs', '{value} g carbs'],
      ['avg_fat', 'nutrition_fat', '{value} g fat'],
      ['avg_fiber', 'nutrition_fiber', '{value} g fiber'],
      ['calories_vs_goal_pct', 'nutrition_calorie_goal', '{value}% of calorie goal'],
      ['protein_vs_goal_pct', 'nutrition_protein_goal', '{value}% of protein goal'],
      ['consistency_score', 'nutrition_consistency', 'Consistency score: {value}']
    ] as const
    return fields
      .filter(([field]) => Number.isFinite(summary[field]))
      .map(([field, key, label]) =>
        tr(key, label, { value: formatNumber(summary[field], 1, { trimZeros: true }) })
      )
  })

  const reportTitle = computed(() => {
    if (!report.value) return ''
    if (report.value.template?.name) return report.value.template.name
    const titles: Record<string, string> = {
      WEEKLY_ANALYSIS: tr('type_weekly_analysis', 'Weekly Training Analysis'),
      LAST_3_WORKOUTS: tr('type_last_3_workouts', 'Last 3 Workouts Analysis'),
      LAST_3_NUTRITION: tr('type_last_3_nutrition', 'Last 3 Days Nutrition Analysis'),
      LAST_7_NUTRITION: tr('type_last_7_nutrition', 'Weekly Nutrition Analysis'),
      RACE_PREP: tr('type_race_prep', 'Race Preparation Report'),
      DAILY_SUGGESTION: tr('type_daily_suggestion', 'Daily Coaching Brief'),
      ATHLETE_PROFILE: tr('type_athlete_profile', 'Athlete profile'),
      CUSTOM: tr('type_custom', 'Custom Report')
    }
    return titles[report.value.type] || tr('default_title', 'Report')
  })

  /**
   * The report's own lifecycle state (PENDING/PROCESSING/COMPLETED/FAILED).
   *
   * CW-442: this used to be a solid `UBadge` -- white on the base 500 token, which
   * measured 2.38:1 in light mode for the green COMPLETED case, below AA at any size.
   * It is now a tinted chip with an explicit light/dark text pair, the same mechanism
   * CW-424 used for the section grades (`getStatusBadgeClass` below). Nuxt UI's
   * `subtle` variant is *not* used: it resolves the label to the base 500 token in both
   * themes and only flips the backdrop, which is why it measured worse than the solid
   * badges it replaced when CW-424 tried it.
   *
   * COMPLETED deliberately leaves the severity ramp for neutral zinc. The analysis
   * grades only render once the report is COMPLETED, so COMPLETED is the one lifecycle
   * state that ever shares the page with them -- a green pill there competed with the
   * green `excellent`/`good` grades and read as a severity judgement about the report.
   * The states that never coexist with a grade keep their colour, because there the
   * colour is the whole signal.
   */
  const LIFECYCLE_CHIP_CLASSES: Readonly<Record<string, string>> = Object.freeze({
    QUEUED: 'bg-warning/10 text-warning',
    PENDING: 'bg-warning/10 text-warning',
    PROCESSING: 'bg-elevated text-default',
    COMPLETED: 'bg-elevated text-default',
    FAILED: 'bg-error/10 text-error'
  })

  const LIFECYCLE_CHIP_FALLBACK_CLASS = 'bg-elevated text-default'

  const LIFECYCLE_ICONS: Readonly<Record<string, string>> = Object.freeze({
    QUEUED: 'i-ph-clock-bold',
    PENDING: 'i-ph-clock-bold',
    PROCESSING: 'i-ph-arrows-clockwise-bold',
    COMPLETED: 'i-ph-check-circle-bold',
    FAILED: 'i-ph-warning-bold'
  })

  const statusChipClass = computed(
    () => LIFECYCLE_CHIP_CLASSES[report.value?.status ?? ''] ?? LIFECYCLE_CHIP_FALLBACK_CLASS
  )

  const statusIcon = computed(
    () => LIFECYCLE_ICONS[report.value?.status ?? ''] ?? 'i-ph-file-text-bold'
  )

  const statusLabel = computed(() => {
    const status = report.value?.status
    if (!status) return ''
    const labels: Record<string, string> = {
      QUEUED: tr('lifecycle_pending', 'Pending'),
      PENDING: tr('lifecycle_pending', 'Pending'),
      PROCESSING: tr('lifecycle_processing', 'Processing'),
      COMPLETED: tr('lifecycle_completed', 'Completed'),
      FAILED: tr('lifecycle_failed', 'Failed')
    }
    return labels[status] ?? status
  })

  const getStatusBadgeClass = (status?: string | null) => getAnalysisStatusClass(status)

  const priorityLabel = (priority: string) => {
    const labels: Record<string, string> = {
      high: tr('priority_high', 'high'),
      medium: tr('priority_medium', 'medium'),
      low: tr('priority_low', 'low')
    }
    return labels[priority] || priority
  }

  const getPriorityBadgeColor = (priority: string) => {
    const colors: Record<string, string> = {
      high: 'error',
      medium: 'warning',
      low: 'success'
    }
    return colors[priority] || 'neutral'
  }

  const getPriorityBorderClass = (priority: string) => {
    const classes: Record<string, string> = {
      high: 'border-error',
      medium: 'border-warning',
      low: 'border-success'
    }
    return classes[priority] || 'border-accented'
  }
  const getTrendBadgeColor = (trend: string) => {
    const colors: Record<string, string> = {
      improving: 'success',
      stable: 'info',
      declining: 'error',
      variable: 'warning'
    }
    return colors[trend] || 'neutral'
  }

  const formatDateRange = (report: any) => {
    // Calendar days stay as they are; the stored instants are read in the athlete's zone
    const format = report.coveredFrom ? formatDateUTC : baseFormatDate
    const startDate = format(report.coveredFrom || report.dateRangeStart, 'MMM d')
    const endDate = format(report.coveredTo || report.dateRangeEnd)
    return `${startDate} - ${endDate}`
  }

  const getActionText = (action: string) => {
    const texts: Record<string, string> = {
      proceed: tr('action_proceed', '✅ Proceed as Planned'),
      modify: tr('action_modify', '🔄 Modify Workout'),
      reduce_intensity: tr('action_reduce_intensity', '📉 Reduce Intensity'),
      rest: tr('action_rest', '🛌 Rest Day Recommended')
    }
    return texts[action] || action
  }

  const handlePrint = () => {
    window.print()
  }

  useHead(() => {
    const title = reportTitle.value || tr('default_title', 'Report')
    return {
      title,
      meta: [
        {
          name: 'description',
          content: tr(
            'meta_description',
            'Detailed training analysis and coaching insights for {title}.',
            {
              title
            }
          )
        }
      ]
    }
  })
</script>

<style scoped>
  /* Print styles */
  @media print {
    nav,
    .actions {
      display: none;
    }
  }
</style>
