<template>
  <UDashboardPanel id="workout-detail">
    <template #header>
      <UDashboardNavbar
        :ui="{ title: 'hidden!' }"
        :title="workout ? t('detail_page_title', { title: workout.title }) : t('details_title')"
      >
        <template #leading>
          <UiBackButton to="/workouts" history />
        </template>

        <template #right>
          <div class="flex items-center gap-2">
            <div class="hidden sm:block">
              <DashboardTriggerMonitorButton />
            </div>
            <UButton
              icon="i-ph-sliders-horizontal-bold"
              color="neutral"
              variant="ghost"
              size="sm"
              class="hidden sm:inline-flex"
              @click="
                () => {
                  isWorkoutSectionsModalOpen = true
                }
              "
            >
              <span>{{ t('controls_customize') }}</span>
            </UButton>
            <UButton
              icon="i-ph-share-network-bold"
              color="neutral"
              variant="ghost"
              size="sm"
              class="hidden sm:flex"
              @click="
                () => {
                  isShareModalOpen = true
                }
              "
            >
              <span>{{ t('controls_share') }}</span>
            </UButton>
            <UButton
              v-if="workout"
              :icon="isWorkoutInComparison(workout.id) ? 'i-ph-check-bold' : 'i-ph-git-diff-bold'"
              color="neutral"
              variant="ghost"
              size="sm"
              class="hidden 2xl:inline-flex"
              @click="
                () => {
                  void toggleWorkoutComparison()
                }
              "
            >
              <span>{{
                isWorkoutInComparison(workout.id)
                  ? t('detail_in_comparison')
                  : t('detail_add_to_comparison')
              }}</span>
            </UButton>
            <UButton
              v-if="workout"
              icon="i-ph-bookmark-simple-bold"
              color="neutral"
              variant="ghost"
              size="sm"
              class="hidden 2xl:inline-flex"
              :loading="savingToLibrary"
              @click="
                () => {
                  void saveToLibrary()
                }
              "
            >
              <span>{{ t('detail_save_to_library') }}</span>
            </UButton>
            <UDropdownMenu
              :items="[
                [
                  {
                    label: t('detail_save_to_library'),
                    icon: 'i-ph-bookmark-simple-bold',
                    inToolbar: showLibraryButton,
                    disabled: savingToLibrary,
                    onSelect: () => saveToLibrary()
                  },
                  {
                    label: t('controls_customize'),
                    icon: 'i-ph-sliders-horizontal-bold',
                    inToolbar: showToolbarActions,
                    onSelect: () => (isWorkoutSectionsModalOpen = true)
                  },
                  {
                    label:
                      workout && isWorkoutInComparison(workout.id)
                        ? t('detail_remove_from_comparison')
                        : t('detail_add_to_comparison'),
                    icon:
                      workout && isWorkoutInComparison(workout.id)
                        ? 'i-ph-check-bold'
                        : 'i-ph-git-diff-bold',
                    onSelect: () => toggleWorkoutComparison()
                  },
                  {
                    label: t('controls_edit'),
                    icon: 'i-ph-note-pencil-bold',
                    onSelect: () => (isEditModalOpen = true)
                  },
                  {
                    label: t('detail_debug_intervals'),
                    icon: 'i-ph-calculator-bold',
                    onSelect: () => navigateTo(`/workouts/${route.params.id}/intervals`)
                  },
                  {
                    label: t('controls_share'),
                    icon: 'i-ph-share-network-bold',
                    inToolbar: showToolbarActions,
                    onSelect: () => (isShareModalOpen = true)
                  }
                ].filter((item) => !item.inToolbar),
                [
                  {
                    label: t('controls_delete'),
                    icon: 'i-ph-trash-bold',
                    color: 'error',
                    onSelect: () => (isDeleteModalOpen = true)
                  }
                ]
              ]"
            >
              <UButton
                :aria-label="$t({ key: 'a11y_more', ns: 'common' })"
                icon="i-ph-dots-three-bold"
                color="neutral"
                variant="ghost"
                size="sm"
              />
            </UDropdownMenu>
            <UButton
              icon="i-ph-chat-circle-dots-bold"
              :color="isAnalyzed ? 'primary' : 'neutral'"
              :variant="isAnalyzed ? 'solid' : 'outline'"
              size="sm"
              :aria-label="t('controls_chat_about')"
              @click="
                () => {
                  void chatAboutWorkout()
                }
              "
            >
              <span class="hidden sm:inline">{{ t('controls_chat_about') }}</span>
              <span class="sm:hidden">{{ t('controls_chat') }}</span>
            </UButton>
          </div>
        </template>
      </UDashboardNavbar>

      <UDashboardToolbar>
        <nav
          class="-mx-1 flex gap-1 overflow-x-auto px-1 pb-1 [-ms-overflow-style:none] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
          :aria-label="t('details_title')"
        >
          <UButton
            v-for="section in mainNavSections"
            :key="section.key"
            variant="ghost"
            color="neutral"
            size="sm"
            class="shrink-0 whitespace-nowrap"
            @click="goToSection(section.key)"
          >
            {{ section.label }}
          </UButton>
          <UDropdownMenu v-if="moreNavItems.length" :items="moreNavItems">
            <UButton
              variant="ghost"
              color="neutral"
              size="sm"
              class="shrink-0 whitespace-nowrap"
              trailing-icon="i-ph-caret-down-bold"
            >
              {{ t('nav_more') }}
            </UButton>
          </UDropdownMenu>
        </nav>
      </UDashboardToolbar>
    </template>

    <template #body>
      <div class="mx-auto w-full max-w-6xl shrink-0 overflow-x-clip pt-3">
        <WorkoutDetailSkeleton v-if="loading" />

        <UAlert
          v-else-if="error"
          icon="i-ph-warning-bold"
          color="error"
          variant="soft"
          :title="t('error_data_title')"
          :description="error"
        />

        <div v-else-if="workout" class="flex flex-col gap-3 sm:gap-4">
          <header id="overview" class="scroll-mt-20 pb-1">
            <div class="flex items-start justify-between gap-6">
              <div class="min-w-0">
                <div class="flex flex-wrap items-center gap-x-2 text-sm text-muted">
                  <span> {{ formatLongDate(workout.date) }} · {{ formatTime(workout.date) }} </span>
                  <span class="flex items-center">
                    <UButton
                      :aria-label="$t({ key: 'a11y_previous', ns: 'common' })"
                      icon="i-ph-caret-left-bold"
                      color="neutral"
                      variant="ghost"
                      size="xs"
                      @click="navigateDate(-1)"
                    />
                    <UButton
                      :aria-label="$t({ key: 'a11y_next', ns: 'common' })"
                      icon="i-ph-caret-right-bold"
                      color="neutral"
                      variant="ghost"
                      size="xs"
                      @click="navigateDate(1)"
                    />
                  </span>
                </div>
                <h1 class="mt-1 text-2xl font-semibold tracking-tight text-highlighted lg:text-3xl">
                  {{ workout.title }}
                </h1>
                <div class="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-muted">
                  <UiSportIcon :type="workout.type" size="sm" />
                  <span>{{
                    workout.type ? activityTypeLabel(workout.type) : t('detail_activity')
                  }}</span>
                  <template v-if="workout.deviceName && workout.source !== 'garmin'">
                    <span aria-hidden="true">·</span>
                    <span class="max-w-60 truncate">{{ workout.deviceName }}</span>
                  </template>
                  <UButton
                    color="neutral"
                    variant="ghost"
                    size="xs"
                    icon="i-ph-tag-bold"
                    class="text-muted"
                    :aria-expanded="showTagEditor"
                    @click="showTagEditor = !showTagEditor"
                  >
                    {{
                      workout.tags?.length
                        ? t('detail_tags_count', { count: workout.tags.length })
                        : t('detail_add_tags')
                    }}
                  </UButton>
                  <UiDataAttribution
                    v-if="CREDITED_SOURCES.includes(workout.source)"
                    :provider="workout.source"
                    :device-name="workout.deviceName"
                    :fallback-label="getWorkoutSourceLabel(workout, t)"
                    mode="minimal"
                  />
                </div>
              </div>
              <NuxtLink
                v-if="workout.summaryPolyline && shouldShowMap(workout)"
                :to="`/workouts/${workout.id}/map`"
                :aria-label="t('map_analysis')"
                class="hidden h-24 w-28 shrink-0 overflow-hidden rounded-xl border border-default bg-muted hover:border-accented sm:block"
              >
                <UiWorkoutRoutePreview
                  :polyline="workout.summaryPolyline"
                  size="w-full h-full"
                  class="text-primary"
                />
              </NuxtLink>
              <!-- The map page needs the recorded points: without them there is only the outline. -->
              <div
                v-else-if="workout.summaryPolyline"
                class="hidden h-24 w-28 shrink-0 overflow-hidden rounded-xl border border-default bg-muted sm:block"
              >
                <UiWorkoutRoutePreview
                  :polyline="workout.summaryPolyline"
                  size="w-full h-full"
                  class="text-primary"
                />
              </div>
            </div>

            <div v-if="showTagEditor" class="mt-4 space-y-3 border-t border-default pt-4">
              <div class="flex flex-wrap items-end gap-2">
                <UFormField :label="t('detail_tags_local_title')" class="min-w-60 flex-1">
                  <UInputTags
                    v-model="localTagDraft"
                    :placeholder="t('detail_add_local_tags_ellipsis')"
                    class="w-full"
                  />
                </UFormField>
                <UButton
                  color="neutral"
                  variant="ghost"
                  :disabled="!hasLocalTagChanges || savingTags"
                  @click="syncLocalTagDraft"
                  >{{ t('detail_reset') }}</UButton
                >
                <UButton
                  color="neutral"
                  variant="outline"
                  :loading="savingTags"
                  :disabled="!hasLocalTagChanges"
                  @click="saveLocalTags"
                  >{{ t('detail_save') }}</UButton
                >
              </div>
              <div v-if="intervalsSourceTags.length" class="flex flex-wrap items-center gap-2">
                <span class="text-sm text-muted">{{ t('detail_intervals_sync') }}</span>
                <UBadge
                  v-for="tag in intervalsSourceTags"
                  :key="tag"
                  color="neutral"
                  variant="subtle"
                  size="sm"
                  >#{{ tag }}</UBadge
                >
              </div>
            </div>

            <button
              v-if="workout.description"
              type="button"
              class="mt-3 block max-w-prose whitespace-pre-wrap text-left text-sm leading-relaxed text-toned"
              :class="!isDescriptionOpen && 'line-clamp-2'"
              :aria-expanded="isDescriptionOpen"
              @click="isDescriptionOpen = !isDescriptionOpen"
            >
              {{ workoutDescriptionText(workout.description, t) }}
            </button>
          </header>

          <WorkoutVerdict
            v-if="isSectionEnabled('analysis')"
            id="analysis"
            ref="verdict"
            class="scroll-mt-20"
            :workout="workout"
            :numbers="resultNumbers"
            :analyzing="isAnalyzingWorkout"
            :comparing="analyzingAdherence"
            :unlinking="unlinkingPlannedWorkout"
            :publishing="publishingSummary"
            :can-publish="canPublishSummaryToIntervals"
            :can-analyze-again="canAnalyzeNowAfterQuotaReset"
            @analyze="analyzeWorkout"
            @compare="analyzeAdherence"
            @publish="publishSummaryToIntervals"
            @unlink="unlinkPlannedWorkout"
            @upgrade="openWorkoutQuotaUpgrade"
          />

          <WorkoutExecution
            v-if="executionMetric && isSectionEnabled('timeline')"
            id="timeline"
            class="scroll-mt-20"
            :workout-id="workout.id"
            :activity-type="workout.type"
            :recording="workout.streams"
            :metric="executionMetric"
            :planned-blocks="plannedBlocks"
            :intervals="intervalAnalysis?.intervals ?? []"
            :format-value="formatEffort"
          />

          <KeyNumbers :numbers="furtherNumbers" :personal-bests="achievements" />

          <UiFold
            v-if="isSectionEnabled('exercises')"
            v-bind="foldProps('exercises')"
            :summary="t('summary_exercises', { count: workout.exercises.length })"
            open
          >
            <WorkoutsExerciseList :exercises="workout.exercises" class="rounded-none! border-0!" />
          </UiFold>

          <UiFold
            v-if="isSectionEnabled('scores')"
            v-bind="foldProps('scores')"
            :summary="`${scoreRows[0]!.label} ${scoreRows[0]!.value}/10`"
          >
            <dl class="max-w-xl space-y-3">
              <div v-for="row in scoreRows" :key="row.label" class="flex items-center gap-4">
                <dt class="w-28 shrink-0 text-sm text-muted">{{ row.label }}</dt>
                <dd class="flex flex-1 items-center gap-4">
                  <div class="h-1.5 flex-1 overflow-hidden rounded-full bg-elevated">
                    <div
                      class="h-full rounded-full bg-primary"
                      :style="{ width: `${row.value * 10}%` }"
                    />
                  </div>
                  <span
                    class="w-6 text-right text-sm font-semibold tabular-nums text-highlighted"
                    >{{ row.value }}</span
                  >
                </dd>
              </div>
            </dl>
          </UiFold>

          <UiFold
            v-if="isSectionEnabled('training-impact')"
            v-bind="foldProps('training-impact')"
            :summary="trainingLoadSummary"
          >
            <ul class="max-w-xl divide-y divide-default">
              <li v-for="row in impactRows" :key="row.key">
                <UTooltip :text="row.help" :ui="{ content: 'h-auto max-w-72 whitespace-normal' }">
                  <button
                    type="button"
                    class="group flex min-h-11 w-full items-center justify-between text-left"
                    @click="handleOpenMetric({ key: row.key, value: row.metric })"
                  >
                    <span class="text-sm text-muted group-hover:text-highlighted">{{
                      row.label
                    }}</span>
                    <span class="text-base font-semibold tabular-nums text-highlighted">{{
                      row.value
                    }}</span>
                  </button>
                </UTooltip>
              </li>
            </ul>
          </UiFold>

          <UiFold
            v-if="isSectionEnabled('nutrition')"
            v-bind="foldProps('nutrition')"
            :summary="fuelingSummary"
          >
            <WorkoutFueling
              :workout="workout"
              :estimate="nutritionEstimate"
              :planned-kilojoules="plannedKilojoules"
              @rated="workout.customMetrics = { ...workout.customMetrics, stomachFeel: $event }"
            />
          </UiFold>

          <UiFold
            v-if="isSectionEnabled('power-curve')"
            v-bind="foldProps('power-curve')"
            :summary="powerCurveSummary"
          >
            <LazyPowerCurveChart
              :workout-id="workout.id"
              :recording-version="workout.streams?.updatedAt"
            />
            <UButton
              icon="i-ph-chart-bar-bold"
              size="sm"
              variant="outline"
              color="neutral"
              class="mt-4"
              :to="`/workouts/${workout.id}/map?tab=peaks`"
            >
              {{ t('section_analysis_peaks') }}
            </UButton>
          </UiFold>

          <UiFold
            v-if="isSectionEnabled('intervals')"
            v-bind="foldProps('intervals')"
            :summary="
              workIntervalCount ? t('summary_intervals', { count: workIntervalCount }) : undefined
            "
          >
            <IntervalsAnalysis
              :workout-id="workout.id"
              :analysis="intervalAnalysis"
              class="border-0! p-0!"
            />
            <UButton
              icon="i-ph-calculator-bold"
              size="sm"
              variant="outline"
              color="neutral"
              class="mt-4"
              :to="`/workouts/${workout.id}/intervals`"
            >
              {{ t('interval_audit') }}
            </UButton>
          </UiFold>

          <UiFold
            v-if="isSectionEnabled('advanced')"
            v-bind="foldProps('advanced')"
            :summary="decouplingSummary"
          >
            <AdvancedWorkoutMetrics
              :workout-id="workout.id"
              :activity-type="workout.type"
              :analysis="intervalAnalysis"
              class="border-0! p-0!"
              @open-metric="handleOpenMetric"
            />
          </UiFold>

          <UiFold
            v-if="isSectionEnabled('map')"
            v-bind="foldProps('map')"
            :summary="mapSummary"
            open
          >
            <UiWorkoutMap
              :coordinates="workout.streams.latlng"
              :streams="workout.streams"
              :workout-id="workout.id"
              :interactive="true"
              map-height="h-55 sm:h-96"
              :provider="workout.source"
              :provider-label="getWorkoutSourceLabel(workout, t)"
              :device-name="workout.deviceName"
            />
            <UButton
              icon="i-ph-arrows-out-bold"
              size="sm"
              variant="outline"
              color="neutral"
              class="mt-3"
              :to="`/workouts/${workout.id}/map`"
            >
              {{ t('map_analysis') }}
            </UButton>
          </UiFold>

          <UiFold
            v-if="isSectionEnabled('pacing')"
            v-bind="foldProps('pacing')"
            :summary="averageSpeedText"
          >
            <PacingAnalysis
              :workout-id="workout.id"
              :activity-type="workout.type"
              :stream-data="workout.streams"
              :moving-time-sec="workout.durationSec"
              :distance-meters="workout.distanceMeters"
              class="border-0! p-0!"
              @open-metric="handleOpenMetric"
            />
          </UiFold>

          <UiFold
            v-if="isSectionEnabled('zones')"
            v-bind="foldProps('zones')"
            :summary="zonesSummary"
            open="desktop"
          >
            <ZoneChart
              :workout-id="workout.id"
              :activity-type="workout.type"
              :stream-data="workout.streams"
              class="border-0! p-0!"
            />
          </UiFold>

          <UiFold
            v-if="isSectionEnabled('efficiency')"
            v-bind="foldProps('efficiency')"
            :summary="efficiencySummary"
          >
            <EfficiencyMetricsCard
              hide-title
              :metrics="{
                variabilityIndex: workout.variabilityIndex,
                efficiencyFactor: workout.efficiencyFactor,
                decoupling: workout.decoupling,
                powerHrRatio: workout.powerHrRatio,
                polarizationIndex: workout.polarizationIndex,
                lrBalance: workout.lrBalance
              }"
              class="border-0! p-0!"
              @open-metric="handleOpenMetric"
            />
          </UiFold>

          <UiFold
            v-if="isSectionEnabled('notes')"
            v-bind="foldProps('notes')"
            :open="hasUnsavedNotes()"
            :summary="notesSummary"
          >
            <LazyNotesEditor
              v-model="workout.notes"
              hide-title
              :notes-updated-at="workout.notesUpdatedAt"
              :api-endpoint="`/api/workouts/${workout.id}/notes`"
              class="border-0! p-0!"
              @update:notes-updated-at="onNotesSaved"
            />
          </UiFold>

          <UiFold
            v-if="isSectionEnabled('metrics')"
            v-bind="foldProps('metrics')"
            :summary="t('summary_metrics', { count: availableMetrics.length })"
          >
            <MetricList :metrics="availableMetrics" @open-metric="handleOpenMetric" />
            <AnalysisFacts
              v-if="workout.analysisFacts || workout.analysisFactsV2"
              :facts="workout.analysisFacts"
              :facts-v2="workout.analysisFactsV2"
              class="mt-5"
            />
          </UiFold>

          <UiFold
            v-if="isSectionEnabled('streams')"
            v-bind="foldProps('streams')"
            :summary="t('summary_streams', { count: availableStreams.length })"
          >
            <div class="flex flex-wrap gap-2">
              <UButton
                v-for="stream in availableStreams"
                :key="stream.key"
                color="neutral"
                variant="outline"
                size="sm"
                @click="openStreamModal(stream)"
              >
                {{ stream.label }}
              </UButton>
              <UButton
                v-if="hasExtrasMeta"
                icon="i-ph-code-block-bold"
                color="neutral"
                variant="outline"
                size="sm"
                @click="isExtrasMetaModalOpen = true"
              >
                {{ t('modal_extras_title') }}
              </UButton>
            </div>
          </UiFold>

          <UiFold
            v-if="isSectionEnabled('duplicates')"
            v-bind="foldProps('duplicates')"
            :summary="versionsSummary"
          >
            <WorkoutVersions
              :workout="workout"
              :unlinking-id="unlinkingDuplicateId"
              :promoting="promoting"
              @promote="isPromoteModalOpen = true"
              @unlink="openDuplicateUnlinkConfirm"
            />
          </UiFold>

          <UiFold v-if="isSectionEnabled('raw-data')" v-bind="foldProps('raw-data')" summary="JSON">
            <LazyJsonViewer
              :title="t('detail_raw_data_json')"
              :data="workout.rawJson"
              filename="workout-raw.json"
              class="*:border-0! *:ring-0!"
            />
          </UiFold>
        </div>
      </div>
    </template>
  </UDashboardPanel>

  <!-- Metric Detail Modal -->
  <LazyWorkoutsMetricDetailModal
    v-if="activeMetric && hasMetricModalOpened"
    v-model="isMetricModalOpen"
    :metric-key="activeMetric.key"
    :label="activeMetric.label"
    :value="activeMetric.value"
    :numeric-value="activeMetric.numericValue"
    :unit="activeMetric.unit"
    :rating="activeMetric.rating"
    :rating-color="activeMetric.ratingColor"
    :workout-id="workout?.id"
    :streams="workout?.streams"
    :activity-type="workout?.type"
  />

  <WorkoutsWorkoutSectionsSettingsModal
    v-model:open="isWorkoutSectionsModalOpen"
    :sections="workoutSectionsModalOptions"
  />

  <!-- Promote Workout Confirmation Modal -->
  <UModal
    v-model:open="isPromoteModalOpen"
    :title="t('modal_promote_title')"
    :description="t('modal_promote_desc')"
  >
    <template #body>
      <div class="space-y-4">
        <div class="bg-warning/5 p-4 rounded-lg">
          <div class="flex items-start gap-3">
            <UIcon name="i-ph-warning-bold" class="w-6 h-6 text-warning flex-shrink-0" />
            <div>
              <h3 class="text-base font-semibold text-warning">
                {{ t('modal_promote_sure') }}
              </h3>
              <p class="text-sm text-warning mt-1">
                {{ t('modal_promote_action_desc') }}
              </p>
            </div>
          </div>
        </div>
      </div>
    </template>
    <template #footer>
      <div class="flex justify-end gap-2">
        <UButton
          :label="$t({ key: 'common_cancel', ns: 'common' })"
          color="neutral"
          variant="outline"
          @click="
            () => {
              isPromoteModalOpen = false
            }
          "
        />
        <UButton
          :label="t('modal_promote_confirm')"
          color="warning"
          variant="solid"
          :loading="promoting"
          @click="
            () => {
              void confirmPromoteWorkout()
            }
          "
        />
      </div>
    </template>
  </UModal>

  <!-- Share Modal -->
  <UModal
    v-model:open="isShareModalOpen"
    :title="t('modal_share_title')"
    :description="t('modal_share_desc')"
  >
    <template #body>
      <ShareAccessPanel
        :link="shareLink"
        :loading="generatingShareLink"
        :expiry-value="shareExpiryValue"
        resource-label="workout"
        :share-title="
          workout?.title ? t('detail_page_title', { title: workout.title }) : t('detail_share_text')
        "
        @update:expiry-value="shareExpiryValue = $event"
        @generate="generateShareLink"
        @stop="stopSharing"
        @copy="copyToClipboard"
      />
    </template>
  </UModal>

  <!-- Stream Chart Modal -->
  <StreamChartModal
    v-if="selectedStream && hasStreamModalOpened"
    v-model:open="isStreamModalOpen"
    :workout-id="workout?.id"
    :stream-key="selectedStream.key"
    :title="selectedStream.label"
    :color="selectedStream.color"
    :unit="selectedStream.unit"
    :activity-type="workout?.type"
  />

  <!-- Extras Meta Modal -->
  <UModal
    v-model:open="isExtrasMetaModalOpen"
    :title="t('modal_extras_title')"
    :description="t('modal_extras_desc')"
    :ui="{ content: 'max-w-5xl' }"
  >
    <template #body>
      <LazyJsonViewer
        v-if="extrasMetaData && hasExtrasMetaModalOpened"
        :title="t('detail_fit_extras_title')"
        :data="extrasMetaData"
        :deep="2"
        :default-open="true"
        filename="fit-extras-meta.json"
      />
      <div v-else class="text-sm text-muted py-4">{{ t('modal_extras_empty') }}</div>
    </template>
  </UModal>

  <!-- Edit Workout Modal -->
  <LazyWorkoutsEditModal
    v-if="workout && hasEditModalOpened"
    v-model:open="isEditModalOpen"
    :workout="workout"
    @updated="fetchWorkout()"
    @delete="onDeleteRequested"
  />

  <!-- Delete Confirmation Modal -->
  <UiSaveModal
    v-model:open="isDeleteModalOpen"
    :saving="deleting"
    :title="t('modal_delete_title')"
    :description="t('modal_delete_desc')"
  >
    <template v-if="shouldShowSyncSourceNote(workout)" #body>
      <p class="text-sm text-muted">
        {{ t('modal_delete_sync_note_desc', { source: getWorkoutSourceLabel(workout, t) }) }}
      </p>
    </template>
    <template #footer>
      <div class="flex justify-end gap-2">
        <UButton
          :label="$t({ key: 'common_cancel', ns: 'common' })"
          color="neutral"
          variant="outline"
          @click="
            () => {
              isDeleteModalOpen = false
            }
          "
        />
        <UButton
          :label="t('controls_delete')"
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
  </UiSaveModal>

  <UModal
    v-model:open="isDuplicateUnlinkModalOpen"
    :title="t('detail_unlink_duplicate_title')"
    :description="
      duplicateUnlinkTargetName
        ? t('detail_unlink_duplicate_named', { name: duplicateUnlinkTargetName })
        : t('detail_unlink_duplicate_unnamed')
    "
  >
    <template #footer>
      <div class="flex justify-end gap-2">
        <UButton
          color="neutral"
          variant="outline"
          @click="
            () => {
              isDuplicateUnlinkModalOpen = false
            }
          "
        >
          {{ t('detail_cancel') }}
        </UButton>
        <UButton
          color="warning"
          :loading="Boolean(unlinkingDuplicateId)"
          @click="
            () => {
              void unlinkDuplicateWorkout()
            }
          "
        >
          {{ t('detail_unlink') }}
        </UButton>
      </div>
    </template>
  </UModal>

  <WorkoutsWorkoutComparisonDock />
</template>

<script setup lang="ts">
  import { createWorkoutLibrarySaver } from '~/utils/workout-library-copy'
  import { tagChanges } from '~/utils/tag-changes'
  import { formatCadenceWithUnit, resolveCadenceUnit, workoutCadence } from '#shared/cadence'
  import { readFitSession } from '~/utils/fit-session'
  import { hasIntervalSection, hasZoneSection } from '~/utils/workout-sections'
  import { formatStressScore, getStressScore, getStressScoreUnit } from '~~/shared/training-load'
  import { getExerciseCalories, readWorkoutEnergy } from '~~/shared/workout-energy'
  import { useEnumLabel } from '~/composables/useEnumLabel'
  import { chartColors, chartLineColor } from '~/utils/chart-colors'
  import { breakpointsTailwind, useBreakpoints, useIntervalFn, useNow } from '@vueuse/core'
  import { defineAsyncComponent, markRaw, nextTick } from 'vue'
  import { useTranslate } from '@tolgee/vue'
  import {
    isAnalysisInProgress,
    isAnalysisOutdated,
    STALE_PROCESSING_MS
  } from '#shared/analysis-status'
  import { hasFtpOfItsSport } from '#shared/workout-support-matrix'
  import { generationOutcome, GENERATION_FAILURE_STATUSES } from '~/utils/generation-outcome'
  import type { TriggerRun } from '~/utils/user-runs-client'
  import type { ChartMetric } from '#shared/workout-render-model'
  import { personalBestLabel, personalBestOrder, personalBestTime } from '~/utils/personal-bests'
  import AnalysisFacts from '~/components/workouts/detail/AnalysisFacts.vue'
  import KeyNumbers from '~/components/workouts/detail/KeyNumbers.vue'
  import MetricList from '~/components/workouts/detail/MetricList.vue'
  import WorkoutDetailSkeleton from '~/components/workouts/detail/WorkoutDetailSkeleton.vue'
  import WorkoutExecution from '~/components/workouts/detail/WorkoutExecution.vue'
  import WorkoutFueling from '~/components/workouts/detail/WorkoutFueling.vue'
  import WorkoutVerdict from '~/components/workouts/detail/WorkoutVerdict.vue'
  import WorkoutVersions from '~/components/workouts/detail/WorkoutVersions.vue'
  import { notesFirstLine } from '~/utils/publicRichText'
  import { unsavedNotes, unsavedNotesKey } from '~/utils/unsaved-notes'
  import { getWorkoutSourceLabel } from '~/utils/workout-source'
  import { workoutDescriptionText } from '~/utils/stored-texts'
  import { getSportSettingsForActivity } from '~/utils/sportSettings'
  import {
    getExecutionMetric,
    getPlannedBlocks,
    getPlannedKilojoules,
    getPlannedSeconds,
    getWorkIntervalRows,
    summarizeIntervalSet
  } from '~/utils/workout-execution'
  import {
    convertElevation,
    formatDistance as formatDist,
    formatElevation as formatElev,
    formatActivityPace,
    formatTemperature,
    formatVelocity,
    getElevationUnitLabel,
    getVelocityUnitLabel,
    isPaceSport as isPaceSportType,
    isRideWorkoutType
  } from '~/utils/metrics'

  const { activityTypeLabel } = useEnumLabel()
  const { serverError, errorText } = useServerMessage()

  const breakpoints = useBreakpoints(breakpointsTailwind)
  const showToolbarActions = breakpoints.greaterOrEqual('sm')
  const showLibraryButton = breakpoints.greaterOrEqual('2xl')

  const { t } = useTranslate('workout')
  const { t: tt } = useTranslate('workout-tooltips')
  const { t: tPerformance } = useTranslate('performance')
  const { t: tProfile } = useTranslate('profile')

  const { units, distanceValue, distanceUnit, distanceText, elevationValue, elevationUnit } =
    useDistanceUnits()
  const { formatTime, timezone } = useFormat()
  const { formatLocalizedDate } = useLocalizedDate()
  const { trackWorkoutViewDetail, trackWorkoutSectionView } = useAnalytics()
  const isPageActive = ref(true)

  type WorkoutSectionKey =
    | 'exercises'
    | 'scores'
    | 'training-impact'
    | 'nutrition'
    | 'analysis'
    | 'power-curve'
    | 'intervals'
    | 'advanced'
    | 'map'
    | 'pacing'
    | 'timeline'
    | 'zones'
    | 'efficiency'
    | 'notes'
    | 'metrics'
    | 'streams'
    | 'duplicates'
    | 'raw-data'

  interface WorkoutSectionSettings {
    [key: string]: {
      visible: boolean
      order: number
    }
  }

  const CREDITED_SOURCES = [
    'strava',
    'garmin',
    'zwift',
    'apple_health',
    'whoop',
    'intervals',
    'withings',
    'hevy',
    'wahoo',
    'rouvy',
    'fit_file'
  ]

  definePageMeta({
    middleware: 'auth'
  })

  const route = useRoute()
  const router = useRouter()
  const toast = useToast()
  const { showQuotaPaywall, getOperationQuota, isQuotaExhausted } = useQuotaPaywall()
  const workoutAnalysisQuota = ref<any>(null)
  const comparisonStore = useWorkoutComparisonStore()
  const userStore = useUserStore()
  const nutritionEnabled = computed(
    () =>
      userStore.profile?.nutritionTrackingEnabled !== false &&
      userStore.user?.nutritionTrackingEnabled !== false
  )

  const workout = ref<any>(null)
  const loading = ref(true)
  const error = ref<string | null>(null)
  const savingTags = ref(false)
  const showTagEditor = ref(false)
  const isDescriptionOpen = ref(false)
  const quotaClock = useNow({ interval: 30_000 })
  const canAnalyzeNowAfterQuotaReset = computed(() => {
    if (workout.value?.aiAnalysisStatus !== 'QUOTA_EXCEEDED') return false
    if (!workoutAnalysisQuota.value) return false
    return !isQuotaExhausted(workoutAnalysisQuota.value, quotaClock.value)
  })

  async function refreshWorkoutAnalysisQuota() {
    if (workout.value?.aiAnalysisStatus === 'QUOTA_EXCEEDED') {
      workoutAnalysisQuota.value = await getOperationQuota('workout_analysis')
    }
  }

  async function openWorkoutQuotaUpgrade() {
    await showQuotaPaywall({
      operation: 'workout_analysis',
      title: t.value('detail_unlock_analysis'),
      featureTitle: t.value('detail_workout_analysis'),
      reason: 'quota_skipped_workout',
      quota: workoutAnalysisQuota.value
    })
  }

  watch(
    () => workout.value?.aiAnalysisStatus,
    () => {
      void refreshWorkoutAnalysisQuota()
    },
    { immediate: true }
  )
  const analyzingWorkout = ref(false)
  const analyzingAdherence = ref(false)
  // The stored status also covers a run this page did not start. A PENDING workout stops counting
  // after 5 minutes, when the analyze endpoint accepts a new request for it.
  const isAnalyzingWorkout = computed(() => {
    const { aiAnalysisStatus: status, updatedAt } = workout.value || {}
    return (
      analyzingWorkout.value || isAnalysisInProgress(status, updatedAt, quotaClock.value.getTime())
    )
  })
  const unlinkingPlannedWorkout = ref(false)
  const promoting = ref(false)
  const deleting = ref(false)
  const publishingSummary = ref(false)
  const savingToLibrary = ref(false)
  const unlinkingDuplicateId = ref<string | null>(null)

  const isPromoteModalOpen = ref(false)
  const isShareModalOpen = ref(false)
  const StreamChartModal = defineAsyncComponent(
    () => import('~/components/charts/streams/StreamChartModal.vue')
  )
  const isExtrasMetaModalOpen = ref(false)
  const hasExtrasMetaModalOpened = useOpenedOnce(isExtrasMetaModalOpen)
  const isWorkoutSectionsModalOpen = ref(false)
  const isDuplicateUnlinkModalOpen = ref(false)
  const shareExpiryValue = ref('never')
  const duplicateUnlinkTargetId = ref<string | null>(null)
  const duplicateUnlinkTargetName = ref('')

  function isWorkoutInComparison(workoutId?: string | null) {
    return workoutId ? comparisonStore.isSelected(workoutId) : false
  }

  function toggleWorkoutComparison() {
    if (!workout.value?.id) return

    const changed = comparisonStore.toggleWorkout({
      id: workout.value.id,
      title: workout.value.title || 'Workout',
      type: workout.value.type || null,
      date: workout.value.date || null,
      athleteName: userStore.profile?.name || userStore.user?.email || 'Athlete'
    })
    if (!changed) return

    toast.add({
      title: comparisonStore.isSelected(workout.value.id)
        ? t.value('detail_added_to_comparison')
        : t.value('detail_removed_from_comparison'),
      color: 'success'
    })
  }

  const { shareLink, generatingShareLink, generateShareLink, stopSharing } = useResourceShare(
    'WORKOUT',
    computed(() => workout.value?.id)
  )

  const copyToClipboard = async () => {
    if (!shareLink.value) return
    if (import.meta.client) {
      try {
        await navigator.clipboard.writeText(shareLink.value)
      } catch {
        // Without permission or a secure page the browser refuses.
        toast.add({ title: t.value('detail_copy_failed'), color: 'error' })
        return
      }
      toast.add({
        title: t.value('detail_copied'),
        description: t.value('detail_link_copied'),
        color: 'success'
      })
    }
  }

  watch(isShareModalOpen, (newValue) => {
    if (newValue && !shareLink.value) {
      generateShareLink()
    }
  })

  const splitWorkoutTags = (tags: unknown) => {
    const values = Array.isArray(tags)
      ? tags.filter((tag): tag is string => typeof tag === 'string')
      : []

    return {
      intervals: values.filter((tag) => tag.startsWith('icu:')),
      local: values.filter((tag) => !tag.startsWith('icu:'))
    }
  }

  const localTagDraft = ref<string[]>([])

  const intervalsSourceTags = computed(() => splitWorkoutTags(workout.value?.tags).intervals)
  const localWorkoutTags = computed(() => splitWorkoutTags(workout.value?.tags).local)
  const normalizedLocalTagDraft = computed(() =>
    Array.from(
      new Set(
        localTagDraft.value
          .map((tag) => tag.trim().replace(/\s+/g, ' ').toLowerCase())
          .filter((tag) => tag.length > 0 && !tag.startsWith('icu:'))
      )
    )
  )
  const hasLocalTagChanges = computed(() => {
    if (normalizedLocalTagDraft.value.length !== localWorkoutTags.value.length) return true

    return normalizedLocalTagDraft.value.some((tag, index) => tag !== localWorkoutTags.value[index])
  })

  // The tags that the draft was filled from
  let openedLocalTags: string[] = []

  const syncLocalTagDraft = () => {
    openedLocalTags = [...localWorkoutTags.value]
    localTagDraft.value = [...localWorkoutTags.value]
  }

  const isSameTagList = (a: string[], b: string[]) => JSON.stringify(a) === JSON.stringify(b)

  watch(
    () => [workout.value?.id, workout.value?.tags],
    ([id], previous) => {
      // Tags the athlete typed and has not saved stay when the workout is loaded again
      const hasDraft = !isSameTagList(
        normalizedLocalTagDraft.value,
        splitWorkoutTags(previous?.[1] as string[] | undefined).local
      )
      if (id !== previous?.[0] || (!hasDraft && !savingTags.value)) syncLocalTagDraft()
    },
    // At once, so that a save still counts as running when its answer sets the tags
    { immediate: true, flush: 'sync' }
  )

  const isAnalyzed = computed(() =>
    Boolean(workout.value?.aiAnalysis || workout.value?.aiAnalysisJson)
  )

  const canPublishSummaryToIntervals = computed(() => {
    return (
      workout.value?.source === 'intervals' &&
      isAnalyzed.value &&
      !isAnalysisOutdated(workout.value)
    )
  })

  // Metric modal state
  const isMetricModalOpen = ref(false)
  const hasMetricModalOpened = useOpenedOnce(isMetricModalOpen)
  const activeMetric = ref<{
    key: string
    label?: string
    value: string | number
    numericValue?: number
    unit?: string
    rating?: string
    ratingColor?: 'success' | 'warning' | 'error' | 'neutral'
  } | null>(null)

  function handleOpenMetric(metric: any) {
    activeMetric.value = metric
    isMetricModalOpen.value = true
  }

  // Stream modal state
  const isStreamModalOpen = ref(false)
  const hasStreamModalOpened = useOpenedOnce(isStreamModalOpen)
  const selectedStream = ref<{
    key: string
    label: string
    color: string
    unit: string
  } | null>(null)

  function openStreamModal(stream: any) {
    selectedStream.value = stream
    isStreamModalOpen.value = true
  }

  // Personal Bests State
  const achievements = computed(() => {
    if (!workout.value || !workout.value.personalBests) return []
    return workout.value.personalBests
      .filter((pb: any) => pb && typeof pb.type === 'string' && pb.type.length > 0)
      .map((pb: any) => {
        const isTime = pb.unit === 's'
        return {
          type: pb.type as string,
          label: personalBestLabel(tProfile.value, pb.type),
          text: isTime
            ? personalBestTime(pb.value)
            : `${pb.unit === 'm' ? formatNumber(elevationValue(pb.value)) : formatNumber(pb.value)} ${
                pb.unit === 'm' ? elevationUnit.value : (pb.unit ?? '')
              }`.trim()
        }
      })
      .sort((a: any, b: any) => personalBestOrder(a.type) - personalBestOrder(b.type))
  })

  const isEditModalOpen = ref(false)
  const hasEditModalOpened = useOpenedOnce(isEditModalOpen)
  const isDeleteModalOpen = ref(false)

  const onDeleteRequested = () => {
    isEditModalOpen.value = false
    isDeleteModalOpen.value = true
  }

  const extrasMetaData = computed<Record<string, any> | null>(() => {
    const value = workout.value?.streams?.extrasMeta
    if (!value || typeof value !== 'object' || Array.isArray(value)) return null
    return value as Record<string, any>
  })

  const fitSessionSummary = computed(() => {
    return readFitSession(extrasMetaData.value)
  })

  const hasTss = computed(
    () => workout.value?.tss != null && formatStressScore(workout.value) !== null
  )

  // Available metrics computed property
  const availableMetrics = computed(() => {
    if (!workout.value) return []
    const metrics = []

    // Time & Distance
    if (workout.value.durationSec)
      metrics.push({
        key: 'duration',
        label: t.value('metrics_duration'),
        metricKey: 'Duration',
        value: formatDuration(workout.value.durationSec),
        numericValue: workout.value.durationSec
      })
    if (workout.value.distanceMeters)
      metrics.push({
        key: 'distance',
        label: t.value('metrics_distance'),
        metricKey: 'Distance',
        value: formatDistance(workout.value.distanceMeters),
        numericValue: workout.value.distanceMeters
      })

    // Intensity & Load
    if (hasTss.value)
      metrics.push({
        key: 'tss',
        label: t.value('metrics_tss'),
        metricKey: 'TSS (Load)',
        value: formatNumber(workout.value.tss, 1),
        numericValue: workout.value.tss
      })
    if (workout.value.intensity)
      metrics.push({
        key: 'intensity',
        label: t.value('detail_intensity_if'),
        metricKey: 'Intensity (IF)',
        value: formatNumber(workout.value.intensity, 2),
        numericValue: workout.value.intensity
      })
    if (workout.value.trainingLoad)
      metrics.push({
        key: 'load',
        label: t.value('detail_training_load'),
        metricKey: 'Training Load',
        value: formatNumber(workout.value.trainingLoad, 0),
        numericValue: workout.value.trainingLoad
      })

    // Heart Rate
    if (workout.value.averageHr)
      metrics.push({
        key: 'avgHr',
        label: t.value('metrics_avg_hr'),
        metricKey: 'Avg HR',
        value: `${workout.value.averageHr} bpm`,
        numericValue: workout.value.averageHr
      })
    if (workout.value.maxHr)
      metrics.push({
        key: 'maxHr',
        label: t.value('metrics_max_hr'),
        metricKey: 'Max HR',
        value: `${workout.value.maxHr} bpm`,
        numericValue: workout.value.maxHr
      })

    // Power
    if (workout.value.averageWatts)
      metrics.push({
        key: 'avgWatts',
        label: t.value('metrics_avg_power'),
        metricKey: 'Avg Power',
        value: `${workout.value.averageWatts} W`,
        numericValue: workout.value.averageWatts
      })
    if (workout.value.maxWatts)
      metrics.push({
        key: 'maxWatts',
        label: t.value('metrics_max_power'),
        metricKey: 'Max Power',
        value: `${workout.value.maxWatts} W`,
        numericValue: workout.value.maxWatts
      })
    if (workout.value.normalizedPower)
      metrics.push({
        key: 'np',
        label: t.value('metrics_np'),
        metricKey: 'Norm Power',
        value: `${workout.value.normalizedPower} W`,
        numericValue: workout.value.normalizedPower
      })
    if (workout.value.variabilityIndex)
      metrics.push({
        key: 'vi',
        label: t.value('detail_vi'),
        metricKey: 'Variability Index (VI)',
        value: formatNumber(workout.value.variabilityIndex, 2),
        numericValue: workout.value.variabilityIndex
      })
    if (workout.value.efficiencyFactor)
      metrics.push({
        key: 'ef',
        label: t.value('detail_ef'),
        metricKey: 'Efficiency Factor (EF)',
        value: formatNumber(workout.value.efficiencyFactor, 2),
        numericValue: workout.value.efficiencyFactor
      })

    // Others
    if (workout.value.averageCadence)
      metrics.push({
        key: 'cadence',
        label: t.value('metrics_avg_cadence'),
        metricKey: 'Avg Cadence',
        value: formatCadenceWithUnit(
          workoutCadence(workout.value, workout.value.averageCadence),
          workout.value.type
        )
      })
    const { calories, kilojoules } = readWorkoutEnergy(workout.value)
    if (calories)
      metrics.push({
        key: 'calories',
        label: t.value('metrics_calories'),
        metricKey: 'Calories',
        value: `${formatNumber(calories)} kcal`,
        numericValue: calories
      })
    if (workout.value.elevationGain)
      metrics.push({
        key: 'elevation',
        label: t.value('metrics_elevation'),
        metricKey: 'Elevation',
        value: formatElevation(workout.value.elevationGain),
        numericValue: workout.value.elevationGain
      })
    if (kilojoules)
      metrics.push({
        key: 'kj',
        label: t.value('detail_work_kj'),
        metricKey: 'Work (kJ)',
        value: `${formatNumber(kilojoules)} kJ`,
        numericValue: kilojoules
      })
    if (workout.value.strainScore)
      metrics.push({
        key: 'strain',
        label: t.value('detail_strain_score'),
        metricKey: 'Strain Score',
        value: formatNumber(workout.value.strainScore, 1),
        numericValue: workout.value.strainScore
      })
    if (workout.value.hrLoad)
      metrics.push({
        key: 'hrLoad',
        label: t.value('detail_hr_load'),
        metricKey: 'HR Load',
        value: formatNumber(workout.value.hrLoad, 0),
        numericValue: workout.value.hrLoad
      })
    if (workout.value.workAboveFtp)
      metrics.push({
        key: 'workAboveFtp',
        label: t.value('metrics_work') + ' > FTP',
        metricKey: 'Work > FTP',
        value: `${formatNumber(workout.value.workAboveFtp / 1000, 1)} kJ`,
        numericValue: workout.value.workAboveFtp
      })
    if (workout.value.wBalDepletion)
      metrics.push({
        key: 'wBal',
        label: t.value('detail_wbal_depletion'),
        metricKey: "W' Bal Depletion",
        value: `${formatNumber(workout.value.wBalDepletion / 1000, 1)} kJ`,
        numericValue: workout.value.wBalDepletion
      })
    if (workout.value.wPrime)
      metrics.push({
        key: 'wPrime',
        label: "W'",
        value: `${formatNumber(workout.value.wPrime / 1000, 1)} kJ`,
        numericValue: workout.value.wPrime
      })
    if (workout.value.carbsUsed)
      metrics.push({
        key: 'carbs',
        label: t.value('metrics_carbs'),
        metricKey: 'Carbs Used',
        value: `${formatNumber(workout.value.carbsUsed)} g`,
        numericValue: workout.value.carbsUsed
      })

    // Training status
    if (workout.value.ctl != null)
      metrics.push({
        key: 'ctl',
        label: t.value('detail_ctl_fitness'),
        metricKey: 'CTL (Fitness)',
        value: formatNumber(workout.value.ctl, 1),
        numericValue: workout.value.ctl
      })
    if (workout.value.atl != null)
      metrics.push({
        key: 'atl',
        label: t.value('detail_atl_fatigue'),
        metricKey: 'ATL (Fatigue)',
        value: formatNumber(workout.value.atl, 1),
        numericValue: workout.value.atl
      })
    if (workout.value.ftp && hasFtpOfItsSport(workout.value))
      metrics.push({
        key: 'ftp',
        label: t.value('detail_ftp_at_time'),
        metricKey: 'FTP at Time',
        value: `${workout.value.ftp} W`,
        numericValue: workout.value.ftp
      })

    // Subjective metrics
    if (workout.value.rpe)
      metrics.push({
        key: 'rpe',
        label: 'RPE',
        value: `${workout.value.rpe}/10`,
        numericValue: workout.value.rpe
      })
    if (workout.value.sessionRpe)
      metrics.push({
        key: 'srpe',
        label: t.value('detail_session_rpe'),
        metricKey: 'Session RPE',
        value: `${workout.value.sessionRpe}`,
        numericValue: workout.value.sessionRpe
      })
    // Standardized feel scale is 1-5 (1=Weak, 5=Strong)
    if (workout.value.feel)
      metrics.push({
        key: 'feel',
        label: t.value('detail_feel'),
        metricKey: 'Feel',
        value: `${workout.value.feel}/5`,
        numericValue: workout.value.feel
      })
    if (workout.value.trimp)
      metrics.push({
        key: 'trimp',
        label: 'TRIMP',
        value: `${workout.value.trimp}`,
        numericValue: workout.value.trimp
      })

    // Environment
    if (workout.value.avgTemp !== null && workout.value.avgTemp !== undefined)
      metrics.push({
        key: 'temp',
        label: t.value('metrics_temp'),
        metricKey: 'Avg Temp',
        value: formatTemperature(
          workout.value.avgTemp,
          userStore.profile?.temperatureUnits || 'Celsius'
        ),
        numericValue: workout.value.avgTemp
      })
    if (workout.value.trainer !== null && workout.value.trainer !== undefined)
      metrics.push({
        key: 'trainer',
        label: t.value('trainer_indoor'),
        metricKey: 'Indoor Trainer',
        value: workout.value.trainer ? t.value('trainer_yes') : t.value('trainer_no')
      })

    const sessionSummary = fitSessionSummary.value
    if (sessionSummary) {
      if (sessionSummary.totalElapsedTime !== null && sessionSummary.totalElapsedTime !== undefined)
        metrics.push({
          key: 'fitTotalElapsedTime',
          label: t.value('detail_elapsed_time'),
          metricKey: 'Elapsed Time',
          value: formatDuration(Math.round(sessionSummary.totalElapsedTime)),
          numericValue: sessionSummary.totalElapsedTime,
          source: 'fit'
        })

      if (sessionSummary.totalTimerTime !== null && sessionSummary.totalTimerTime !== undefined)
        metrics.push({
          key: 'fitTotalTimerTime',
          label: t.value('detail_timer_time'),
          metricKey: 'Timer Time',
          value: formatDuration(Math.round(sessionSummary.totalTimerTime)),
          numericValue: sessionSummary.totalTimerTime,
          source: 'fit'
        })

      if (
        !workout.value.distanceMeters &&
        sessionSummary.totalDistance !== null &&
        sessionSummary.totalDistance !== undefined
      )
        metrics.push({
          key: 'fitTotalDistance',
          label: t.value('metrics_distance'),
          metricKey: 'Distance',
          value: formatDistance(sessionSummary.totalDistance),
          numericValue: sessionSummary.totalDistance,
          source: 'fit'
        })

      if (sessionSummary.totalAscent !== null && sessionSummary.totalAscent !== undefined)
        metrics.push({
          key: 'fitTotalAscent',
          label: t.value('detail_total_ascent'),
          metricKey: 'Total Ascent',
          value: formatElevation(sessionSummary.totalAscent),
          numericValue: sessionSummary.totalAscent,
          source: 'fit'
        })

      if (sessionSummary.totalDescent !== null && sessionSummary.totalDescent !== undefined)
        metrics.push({
          key: 'fitTotalDescent',
          label: t.value('detail_total_descent'),
          metricKey: 'Total Descent',
          value: formatElevation(sessionSummary.totalDescent),
          numericValue: sessionSummary.totalDescent,
          source: 'fit'
        })

      if (
        !workout.value.calories &&
        // Calories the athlete cleared stay empty
        !workout.value.manuallyEditedFields?.includes('calories') &&
        sessionSummary.totalCalories !== null &&
        sessionSummary.totalCalories !== undefined
      )
        metrics.push({
          key: 'fitTotalCalories',
          label: t.value('metrics_calories'),
          metricKey: 'Calories',
          value: `${formatNumber(sessionSummary.totalCalories)} kcal`,
          source: 'fit'
        })

      if (
        (workout.value.averageWatts === null || workout.value.averageWatts === undefined) &&
        sessionSummary.avgPower !== null &&
        sessionSummary.avgPower !== undefined
      )
        metrics.push({
          key: 'fitAvgPower',
          label: t.value('metrics_avg_power'),
          metricKey: 'Avg Power',
          value: `${Math.round(sessionSummary.avgPower)} W`,
          source: 'fit'
        })

      if (
        (workout.value.maxWatts === null || workout.value.maxWatts === undefined) &&
        sessionSummary.maxPower !== null &&
        sessionSummary.maxPower !== undefined
      )
        metrics.push({
          key: 'fitMaxPower',
          label: t.value('metrics_max_power'),
          metricKey: 'Max Power',
          value: `${Math.round(sessionSummary.maxPower)} W`,
          source: 'fit'
        })

      if (
        (workout.value.maxHr === null || workout.value.maxHr === undefined) &&
        sessionSummary.maxHeartRate !== null &&
        sessionSummary.maxHeartRate !== undefined
      )
        metrics.push({
          key: 'fitMaxHr',
          label: t.value('metrics_max_hr'),
          metricKey: 'Max HR',
          value: `${Math.round(sessionSummary.maxHeartRate)} bpm`,
          source: 'fit'
        })

      if (
        !hasTss.value &&
        // A device writes 0 when it had nothing to work it out from
        sessionSummary.trainingStressScore > 0
      )
        metrics.push({
          key: 'fitTss',
          label: t.value('metrics_tss'),
          metricKey: 'TSS',
          value: formatNumber(sessionSummary.trainingStressScore, 1),
          source: 'fit'
        })
    }

    return metrics
  })

  // Available streams computed property
  const availableStreams = computed(() => {
    if (!workout.value || !workout.value.streams) return []
    const streams = []
    const isRideWorkout = isRideWorkoutType(workout.value.type)
    const velocityLabel = isRideWorkout ? t.value('detail_speed') : t.value('detail_velocity')
    const velocityUnit = isRideWorkout
      ? getVelocityUnitLabel(userStore.profile?.distanceUnits || 'Kilometers')
      : 'm/s'

    // Define stream metadata
    const streamMetadata: Record<string, { label: string; color: string; unit: string }> = {
      time: { label: t.value('detail_time'), color: chartColors.gray, unit: 's' },
      distance: {
        label: t.value('metrics_distance'),
        color: chartColors.gray,
        unit: userStore.distanceUnitLabel
      },
      velocity: { label: velocityLabel, color: chartColors.blue, unit: velocityUnit },
      heartrate: { label: t.value('detail_heart_rate'), color: chartColors.red, unit: 'bpm' },
      cadence: {
        label: t.value('detail_cadence'),
        color: chartLineColor('amber'),
        unit: resolveCadenceUnit(workout.value?.type)
      },
      watts: { label: t.value('metrics_avg_power'), color: chartColors.purple, unit: 'W' },
      altitude: {
        label: t.value('detail_altitude'),
        color: chartColors.green,
        unit: getElevationUnitLabel(userStore.profile?.distanceUnits || 'Kilometers')
      },
      latlng: { label: 'GPS', color: chartColors.indigo, unit: '' },
      grade: { label: t.value('detail_grade'), color: chartColors.cyan, unit: '%' },
      moving: { label: t.value('detail_moving'), color: chartColors.gray, unit: '' },
      torque: { label: t.value('detail_torque'), color: chartColors.orange, unit: 'N-m' },
      temp: {
        label: t.value('metrics_temp'),
        color: chartColors.cyan,
        unit: userStore.temperatureUnitLabel
      },
      respiration: { label: t.value('detail_respiration'), color: chartColors.pink, unit: 'brpm' },
      hrv: { label: 'HRV', color: chartColors.green, unit: 'ms' },
      leftRightBalance: {
        label: t.value('detail_fact_group_lr'),
        color: chartColors.purple,
        unit: '%'
      },
      targetPower: { label: t.value('detail_target_power'), color: chartColors.green, unit: 'W' }
    }

    const streamKeys = Object.keys(streamMetadata)

    for (const key of streamKeys) {
      if (
        workout.value.streams[key] &&
        Array.isArray(workout.value.streams[key]) &&
        workout.value.streams[key].length > 0
      ) {
        streams.push({
          key,
          ...streamMetadata[key]
        })
      }
    }
    return streams
  })

  const hasExtrasMeta = computed(() => {
    return Boolean(extrasMetaData.value && Object.keys(extrasMetaData.value).length > 0)
  })

  const workoutSectionAvailability = computed<Record<WorkoutSectionKey, boolean>>(() => {
    const currentWorkout = workout.value

    return {
      scores: scoreRows.value.length > 0,
      'training-impact': hasTrainingMetrics(currentWorkout),
      exercises: shouldShowExercises(currentWorkout),
      nutrition: Boolean(
        nutritionEnabled.value &&
        currentWorkout &&
        (getExerciseCalories(currentWorkout) > 0 || currentWorkout.plannedWorkout)
      ),
      analysis: Boolean(currentWorkout),
      'power-curve': Boolean(currentWorkout?.streams?.watts?.length),
      intervals: hasIntervalSection(currentWorkout),
      advanced: shouldShowDetailedPacing(currentWorkout),
      map: shouldShowMap(currentWorkout),
      // Without a recording, the splits of the provider are all there is to analyze
      pacing:
        shouldShowDetailedPacing(currentWorkout) ||
        (!currentWorkout?.streams && hasProviderSplits(currentWorkout)),
      timeline: executionMetric.value !== null,
      zones: hasZoneSection(currentWorkout),
      efficiency: hasEfficiencyMetrics(currentWorkout),
      notes: Boolean(currentWorkout),
      metrics: availableMetrics.value.length > 0,
      streams: availableStreams.value.length > 0 || hasExtrasMeta.value,
      duplicates: Boolean(
        currentWorkout?.isDuplicate ||
        currentWorkout?.duplicates?.length ||
        currentWorkout?.plannedWorkout
      ),
      'raw-data': Boolean(currentWorkout?.rawJson)
    }
  })

  const workoutSectionSettings = computed<WorkoutSectionSettings>(() => {
    const saved =
      (userStore.user?.dashboardSettings?.workoutDetailSections as
        Partial<WorkoutSectionSettings> | undefined) || {}

    return workoutSectionCatalog.value.reduce((acc, section) => {
      const fallback = workoutSectionDefaults.value[section.key] || { visible: true, order: 99 }
      const sectionSettings = saved[section.key]
      acc[section.key] = {
        visible: sectionSettings?.visible ?? fallback.visible,
        order: typeof sectionSettings?.order === 'number' ? sectionSettings.order : fallback.order
      }
      return acc
    }, {} as WorkoutSectionSettings)
  })

  const workoutSectionsModalOptions = computed(() =>
    workoutSectionCatalog.value.map((section) => ({
      key: section.key,
      label: section.label,
      icon: section.icon,
      available: workoutSectionAvailability.value[section.key],
      pinned: FIXED_SECTIONS.includes(section.key),
      defaultVisible: workoutSectionDefaults.value[section.key]?.visible ?? true
    }))
  )

  const workoutNavSections = computed(() =>
    workoutSectionCatalog.value
      .filter((section) => isSectionEnabled(section.key))
      .sort(
        (a, b) =>
          (workoutSectionSettings.value[a.key]?.order ?? 0) -
          (workoutSectionSettings.value[b.key]?.order ?? 0)
      )
  )

  // These stay above the key numbers, whatever order is saved.
  const FIXED_SECTIONS: WorkoutSectionKey[] = ['analysis', 'timeline']
  const MAIN_NAV: WorkoutSectionKey[] = ['intervals', 'analysis', 'map']

  const mainNavSections = computed(() => [
    { key: 'overview' as const, label: t.value('sections_overview') },
    ...MAIN_NAV.flatMap((key) => {
      const section = workoutNavSections.value.find((item) => item.key === key)
      if (!section) return []
      return key === 'analysis' ? [{ ...section, label: t.value('nav_analysis') }] : [section]
    })
  ])

  const moreNavItems = computed(() =>
    workoutNavSections.value
      .filter(({ key }) => !MAIN_NAV.includes(key))
      .map(({ key, label, icon }) => ({ label, icon, onSelect: () => goToSection(key) }))
  )

  function isSectionEnabled(sectionKey: WorkoutSectionKey) {
    return (
      (workoutSectionSettings.value[sectionKey]?.visible ?? true) &&
      workoutSectionAvailability.value[sectionKey]
    )
  }

  type Fold = { open: () => void }
  const folds = new Map<WorkoutSectionKey, Fold>()
  const verdict = ref<{ openDetails: () => void } | null>(null)

  function foldProps(key: WorkoutSectionKey) {
    return {
      ref: (element: unknown) => {
        if (element) folds.set(key, element as Fold)
        else folds.delete(key)
      },
      title: workoutSectionCatalog.value.find((section) => section.key === key)?.label ?? key,
      sectionId: key,
      style: { order: workoutSectionSettings.value[key]?.order ?? 0 }
    }
  }

  function goToSection(key: WorkoutSectionKey | 'overview') {
    trackWorkoutSectionView(key)
    if (key === 'analysis') verdict.value?.openDetails()
    if (key !== 'overview') folds.get(key)?.open()

    void nextTick(() => {
      document.getElementById(key)?.scrollIntoView({ behavior: 'smooth', block: 'start' })
    })
  }

  const sportSettings = computed(() => {
    const settings = getSportSettingsForActivity(
      userStore.profile?.sportSettings ?? [],
      workout.value?.type ?? ''
    )
    return { ...settings, ftp: workout.value?.ftp || settings?.ftp }
  })
  const getBlocks = (metric: ChartMetric) =>
    getPlannedBlocks(workout.value?.plannedWorkout, metric, sportSettings.value)

  const isPaceSport = computed(() => isPaceSportType(workout.value?.type))
  const executionMetric = computed(() =>
    getExecutionMetric(
      workout.value?.streams?.time?.length ? workout.value.streams : null,
      isPaceSport.value,
      (metric) => getBlocks(metric).length > 0
    )
  )
  const plannedBlocks = computed(() =>
    executionMetric.value ? getBlocks(executionMetric.value) : []
  )

  function formatEffort(value: number, metric: ChartMetric): string {
    if (metric === 'power') return `${Math.round(value)} W`
    if (metric === 'hr') return `${Math.round(value)} bpm`
    // Runs, walks and swims are read as pace, everything else as speed.
    if (!isPaceSport.value) return formatVelocity(value, units.value)
    return value > 0 ? formatActivityPace(1000 / value, units.value, workout.value?.type) : '–'
  }

  // Shared by the execution table, the interval section and the advanced section.
  const intervalAnalysis = ref<Record<string, any> | null>(null)
  const workIntervalCount = computed(
    () =>
      (intervalAnalysis.value?.intervals ?? []).filter(({ type }: any) => type === 'WORK').length
  )

  /** What the shown analysis was made from. */
  let analyzedInputs = ''

  function intervalInputs(current: any) {
    return JSON.stringify([
      ...['type', 'date', 'durationSec', 'ftp', 'maxHr', 'averageHr'].map((key) => current[key]),
      ...['averageWatts', 'normalizedPower', 'decoupling', 'wPrime'].map((key) => current[key]),
      current.streams?.updatedAt,
      current.plannedWorkout?.structuredWorkout,
      current.rawJson?.icu_intervals
    ])
  }

  async function fetchIntervalAnalysis(request: number) {
    const id = workout.value?.id
    if (!id || !shouldShowDetailedPacing(workout.value)) {
      intervalAnalysis.value = null
      return
    }
    const inputs = intervalInputs(workout.value)
    try {
      const result = await $fetch<any, string & {}>(`/api/workouts/${id}/intervals`, {
        query: { includeSeries: false }
      })
      if (!isPageActive.value || request !== latestRequest) return
      intervalAnalysis.value = result
      analyzedInputs = inputs
    } catch (e) {
      console.error('Error fetching interval analysis:', e)
      // An older analysis would show the values from before a change. Without one, the sections
      // load their own and tell when that fails.
      if (request === latestRequest && inputs !== analyzedInputs) intervalAnalysis.value = null
    }
  }

  // Only the answer to the latest request may be shown
  let latestRequest = 0
  let loadedRouteId: unknown = null

  /**
   * Loads the workout. A workout that is already shown stays on the page meanwhile, with the note
   * the athlete may be writing; `reload` starts over, for when its recording was replaced.
   */
  async function fetchWorkout({ reload = false, background = false } = {}) {
    if (!isPageActive.value) return
    const request = ++latestRequest
    const isCurrent = () => isPageActive.value && request === latestRequest
    const id = route.params.id
    const isRefresh = !reload && loadedRouteId === id
    if (!isRefresh) {
      loading.value = true
      intervalAnalysis.value = null
    }
    error.value = null
    try {
      const result = await $fetch<any, string & {}>(`/api/workouts/${id}`)
      if (!isCurrent()) return
      if (result?.streams) {
        result.streams = markRaw(result.streams)
      }
      workout.value = result
      loadedRouteId = id
      const analysis = fetchIntervalAnalysis(request)
      // Both at once when it answers soon, so the sections don't change under the reader
      if (!isRefresh) await withinGrace(analysis)
    } catch (e: any) {
      if (!isCurrent()) return
      console.error('Error fetching workout:', e)
      const message = errorText(e) || t.value('error_failed_to_load')
      // Deleted elsewhere: what is shown no longer exists
      const isGone = isRefresh && e?.statusCode === 404
      if (isGone) {
        workout.value = null
        loadedRouteId = null
      }
      if (!isRefresh || isGone) error.value = message
      else if (!background) toast.add({ title: message, color: 'error' })
    } finally {
      if (isCurrent()) loading.value = false
    }
  }

  // Follows edits and deletions made elsewhere
  useActivityRealtime(
    () => (deleting.value ? undefined : fetchWorkout({ background: true })),
    (event) => {
      if (event.entityType === 'bulk') return true
      if (event.entityType === 'planned_workout') {
        return Boolean(event.entityId) && event.entityId === workout.value?.plannedWorkoutId
      }
      return event.entityType === 'workout' && event.entityId === route.params.id
    }
  )

  function onNotesSaved(updatedAt: Date | string | null) {
    workout.value.notesUpdatedAt = updatedAt
    // The analysis may have been about the earlier note
    if (isAnalyzed.value) void fetchWorkout()
  }

  async function saveLocalTags() {
    if (!workout.value || savingTags.value || !hasLocalTagChanges.value) return

    savingTags.value = true
    const submittedTags = normalizedLocalTagDraft.value
    try {
      const response = (await ($fetch as any)(`/api/workouts/${workout.value.id}`, {
        method: 'PATCH',
        body: tagChanges(openedLocalTags, submittedTags)
      })) as { success: boolean; workout: any }

      // The answer holds no streams or other relations: take over only what was saved
      workout.value.tags = response.workout.tags
      if (isSameTagList(normalizedLocalTagDraft.value, submittedTags)) syncLocalTagDraft()
      else openedLocalTags = submittedTags

      toast.add({
        title: t.value('detail_tags_updated'),
        description: t.value('detail_tags_saved'),
        color: 'success',
        icon: 'i-ph-check-circle-bold'
      })
    } catch (e: any) {
      console.error('Error updating workout tags:', e)
      toast.add({
        title: t.value('detail_tags_failed'),
        description: errorText(e) || t.value('detail_tags_save_error'),
        color: 'error',
        icon: 'i-ph-warning-circle-bold'
      })
    } finally {
      savingTags.value = false
    }
  }

  // Background Task Monitoring
  const { refresh: refreshRuns } = useUserRuns()
  const { onTaskCompleted, onTaskFailed } = useUserRunsState({ checkOutput: true })

  // Analyze workout function
  async function analyzeWorkout() {
    if (!workout.value) return

    analyzingWorkout.value = true
    try {
      const result = (await $fetch<any, string & {}>(`/api/workouts/${workout.value.id}/analyze`, {
        method: 'POST'
      })) as any

      // If already completed, update immediately
      if (result.status === 'COMPLETED' && 'analysis' in result && result.analysis) {
        workout.value.aiAnalysis = result.analysis
        workout.value.aiAnalyzedAt = result.analyzedAt
        workout.value.aiAnalysisStatus = 'COMPLETED'
        analyzingWorkout.value = false

        toast.add({
          title: t.value('analyzing_ready_title'),
          description: t.value('analyzing_ready_desc'),
          color: 'success',
          icon: 'i-ph-check-circle-bold'
        })
        return
      }

      // From here on the status says whether the run is still expected
      workout.value.aiAnalysisStatus = result.status
      workout.value.updatedAt = new Date().toISOString()
      analyzingWorkout.value = false
      if (result.jobId) startedRunIds.add(result.jobId)
      refreshRuns()

      // Show processing message
      toast.add({
        title: t.value('analyzing_started_title'),
        description: t.value('analyzing_started_desc'),
        color: 'info',
        icon: 'i-ph-sparkle-bold'
      })
    } catch (e: any) {
      console.error('Error triggering workout analysis:', e)
      analyzingWorkout.value = false

      if (e.data?.statusCode === 429 || e.status === 429) {
        await showQuotaPaywall({
          operation: 'workout_analysis',
          title: t.value('detail_quota_momentum'),
          featureTitle: t.value('detail_workout_analysis'),
          reason: 'quota_exceeded'
        })
        return
      }

      toast.add({
        title: t.value('analyzing_failed_title'),
        description: errorText(e) || t.value('detail_start_analysis_failed'),
        color: 'error',
        icon: 'i-ph-warning-circle-bold'
      })
    }
  }

  // Analyze plan adherence
  async function analyzeAdherence() {
    if (!workout.value) return

    analyzingAdherence.value = true
    const before = { startedAt: Date.now(), updatedAt: workout.value.planAdherence?.updatedAt }
    try {
      const result = await $fetch<any, string & {}>(
        `/api/workouts/${workout.value.id}/analyze-adherence`,
        { method: 'POST' }
      )
      adherenceBefore = before
      if (result?.taskId) startedRunIds.add(result.taskId)
      refreshRuns()

      toast.add({
        title: t.value('analyzing_started_title'),
        description: t.value('analyzing_adherence_started'),
        color: 'info',
        icon: 'i-ph-sparkle-bold'
      })
    } catch (e: any) {
      console.error('Error triggering adherence analysis:', e)
      analyzingAdherence.value = false

      if (e.data?.statusCode === 429 || e.status === 429) {
        await showQuotaPaywall({
          operation: 'analyze_plan_adherence',
          title: t.value('detail_quota_reached'),
          featureTitle: t.value('detail_adherence_analysis'),
          reason: 'quota_exceeded'
        })
        return
      }

      toast.add({
        title: t.value('analyzing_failed_title'),
        description: errorText(e) || t.value('detail_start_adherence_failed'),
        color: 'error'
      })
    }
  }

  async function unlinkPlannedWorkout() {
    if (!workout.value?.id || unlinkingPlannedWorkout.value) return

    unlinkingPlannedWorkout.value = true
    try {
      await $fetch<any, string & {}>(`/api/workouts/${workout.value.id}/unlink`, {
        method: 'POST',
        body: { plannedWorkoutId: workout.value.plannedWorkoutId }
      })

      toast.add({
        title: t.value('detail_unlinked'),
        description: t.value('detail_unlinked_from_plan'),
        color: 'success',
        icon: 'i-ph-check-circle-bold'
      })

      await fetchWorkout()
    } catch (e: any) {
      console.error('Error unlinking workout from plan:', e)
      toast.add({
        title: t.value('detail_unlink_failed'),
        description: errorText(e) || t.value('detail_unlink_from_plan_failed'),
        color: 'error',
        icon: 'i-ph-warning-circle-bold'
      })
      // It is linked to another plan by now
      if (e?.statusCode === 409) await fetchWorkout()
    } finally {
      unlinkingPlannedWorkout.value = false
    }
  }

  async function publishSummaryToIntervals() {
    if (!workout.value || !canPublishSummaryToIntervals.value || publishingSummary.value) return

    publishingSummary.value = true
    try {
      await $fetch<any, string & {}>(`/api/workouts/${workout.value.id}/publish-summary`, {
        method: 'POST'
      })

      toast.add({
        title: t.value('analysis_button_publish'),
        description: t.value('publish_summary_success'),
        color: 'success',
        icon: 'i-ph-check-circle-bold'
      })

      await fetchWorkout()
    } catch (e: any) {
      console.error('Error publishing workout summary:', e)
      toast.add({
        title: t.value('detail_publish_failed'),
        description: errorText(e) || t.value('detail_publish_summary_failed'),
        color: 'error',
        icon: 'i-ph-warning-circle-bold'
      })
    } finally {
      publishingSummary.value = false
    }
  }

  let adherenceBefore: { startedAt: number; updatedAt?: string } | null = null

  // The message that a run has ended can get lost, so the stored state is looked up as well.
  useIntervalFn(async () => {
    if (document.hidden) return
    const { id, aiAnalysisStatus, updatedAt } = workout.value ?? {}
    const wasAnalyzing = isAnalysisInProgress(aiAnalysisStatus, updatedAt)
    if (!id || (!wasAnalyzing && !analyzingAdherence.value)) return
    if (
      analyzingAdherence.value &&
      adherenceBefore &&
      Date.now() - adherenceBefore.startedAt >= STALE_PROCESSING_MS
    ) {
      analyzingAdherence.value = false
    }
    const latest = await $fetch<any, string & {}>(`/api/workouts/${id}?includeStreams=false`).catch(
      () => null
    )
    if (!latest || !isPageActive.value || workout.value?.id !== id) return

    const { planAdherence: adherence } = latest
    const isAdherenceDone =
      analyzingAdherence.value &&
      adherenceBefore &&
      adherence &&
      adherence.updatedAt !== adherenceBefore.updatedAt &&
      !isAnalysisInProgress(adherence.analysisStatus, adherence.updatedAt)
    if (wasAnalyzing) {
      workout.value.aiAnalysisStatus = latest.aiAnalysisStatus
      workout.value.updatedAt = latest.updatedAt
    }
    const isAnalysisDone =
      wasAnalyzing && !isAnalysisInProgress(latest.aiAnalysisStatus, latest.updatedAt)

    if (isAdherenceDone) analyzingAdherence.value = false
    if (isAdherenceDone || isAnalysisDone) await fetchWorkout()
  }, 60_000)

  const startedRunIds = new Set<string>()
  const isRunOfThisWorkout = (run: TriggerRun) =>
    startedRunIds.has(run.id) || Boolean(run.tags?.includes(`workout:${workout.value?.id}`))

  /** The run ended without a new result, for example because the quota is used up. */
  function showNoResult(run: TriggerRun) {
    if (generationOutcome(run.output) !== 'failed') return
    toast.add({
      title: t.value('analyzing_failed_title'),
      description:
        run.output?.reason === 'QUOTA_EXCEEDED' ? t.value('analyze_all_quota_reached') : undefined,
      color: 'warning',
      icon: 'i-ph-warning-circle-bold'
    })
  }

  // Listen for completion
  onTaskCompleted('analyze-workout', async (run) => {
    if (!isPageActive.value || !isRunOfThisWorkout(run)) return
    try {
      await fetchWorkout()
      if (!isPageActive.value) return
      analyzingWorkout.value = false
      if (run.resultUnknown) return
      if (generationOutcome(run.output) !== 'success') return showNoResult(run)
      toast.add({
        title: t.value('analyzing_ready_title'),
        description: t.value('detail_analysis_generated'),
        color: 'success',
        icon: 'i-ph-check-circle-bold'
      })
    } catch (error) {
      console.error('[WorkoutDetail] analyze-workout completion handler failed:', error)
      if (isPageActive.value) {
        analyzingWorkout.value = false
      }
    }
  })

  onTaskCompleted('analyze-plan-adherence', async (run) => {
    if (!isPageActive.value || !isRunOfThisWorkout(run)) return
    try {
      await fetchWorkout()
      if (!isPageActive.value) return
      analyzingAdherence.value = false
      if (run.resultUnknown) return
      if (generationOutcome(run.output) !== 'success') return showNoResult(run)
      toast.add({
        title: t.value('detail_adherence_complete'),
        color: 'success',
        icon: 'i-ph-check-circle-bold'
      })
    } catch (error) {
      console.error('[WorkoutDetail] analyze-plan-adherence completion handler failed:', error)
      if (isPageActive.value) {
        analyzingAdherence.value = false
      }
    }
  })

  onTaskFailed(
    'analyze-workout',
    async (run) => {
      if (!isPageActive.value || !isRunOfThisWorkout(run)) return
      analyzingWorkout.value = false
      await fetchWorkout()
      if (run.status === 'CANCELED') return
      toast.add({
        title: t.value('analyzing_failed_title'),
        description: run.error?.message || t.value('detail_ai_analysis_failed'),
        color: 'error',
        icon: 'i-ph-warning-circle-bold'
      })
    },
    { statuses: GENERATION_FAILURE_STATUSES }
  )

  onTaskFailed(
    'analyze-plan-adherence',
    async (run) => {
      if (!isPageActive.value || !isRunOfThisWorkout(run)) return
      analyzingAdherence.value = false
      await fetchWorkout()
      if (run.status === 'CANCELED') return
      toast.add({
        title: t.value('detail_adherence_failed'),
        description: run.error?.message || t.value('detail_plan_adherence_failed'),
        color: 'error',
        icon: 'i-ph-warning-circle-bold'
      })
    },
    { statuses: GENERATION_FAILURE_STATUSES }
  )

  function openDuplicateUnlinkConfirm(workoutId: string, workoutTitle?: string | null) {
    duplicateUnlinkTargetId.value = workoutId
    duplicateUnlinkTargetName.value = workoutTitle || ''
    isDuplicateUnlinkModalOpen.value = true
  }

  async function unlinkDuplicateWorkout() {
    if (!duplicateUnlinkTargetId.value) return

    unlinkingDuplicateId.value = duplicateUnlinkTargetId.value
    try {
      await $fetch<any, string & {}>(
        `/api/workouts/${duplicateUnlinkTargetId.value}/unlink-duplicate`,
        {
          method: 'POST'
        }
      )

      toast.add({
        title: t.value('detail_workout_unlinked'),
        description: t.value('detail_no_longer_duplicates'),
        color: 'success',
        icon: 'i-ph-check-circle-bold'
      })

      isDuplicateUnlinkModalOpen.value = false
      duplicateUnlinkTargetId.value = null
      duplicateUnlinkTargetName.value = ''
      await fetchWorkout({ reload: true })
    } catch (e: any) {
      console.error('Failed to unlink duplicate workout:', e)
      toast.add({
        title: t.value('detail_unlink_workout_failed'),
        description: errorText(e) || t.value('detail_remove_duplicate_failed'),
        color: 'error',
        icon: 'i-ph-warning-circle-bold'
      })
    } finally {
      unlinkingDuplicateId.value = null
    }
  }

  async function confirmPromoteWorkout() {
    if (!workout.value) return

    promoting.value = true
    try {
      await $fetch<any, string & {}>(`/api/workouts/${workout.value.id}/promote`, {
        method: 'POST'
      })

      toast.add({
        title: t.value('detail_success'),
        description: t.value('promote_success'),
        color: 'success'
      })

      // Refresh to reflect changes
      await fetchWorkout({ reload: true })
      isPromoteModalOpen.value = false
    } catch (e: any) {
      console.error('Failed to promote workout:', e)
      toast.add({
        title: t.value('detail_error'),
        description: serverError(e) || t.value('detail_promote_failed'),
        color: 'error'
      })
    } finally {
      promoting.value = false
    }
  }

  async function deleteWorkout() {
    if (!workout.value || deleting.value) return

    deleting.value = true
    try {
      await $fetch<any, string & {}>(`/api/workouts/${workout.value.id}`, {
        method: 'DELETE',
        timeout: 60_000
      })

      isDeleteModalOpen.value = false
      toast.add({
        title: t.value('delete_success_title'),
        description: t.value('delete_success_desc'),
        color: 'success'
      })

      // Navigate back to activities/history
      // Awaited, so that the event about the deletion does not load the workout again
      await router.push('/activities')
    } catch (e: any) {
      console.error('Failed to delete workout:', e)
      toast.add({
        title: t.value('detail_error'),
        description: serverError(e) || t.value('detail_delete_failed'),
        color: 'error'
      })
    } finally {
      deleting.value = false
    }
  }

  // Utility functions
  /** Weekday and date in the order of the interface language. */
  function formatLongDate(date: string | Date) {
    if (!date) return ''
    return formatLocalizedDate(date, {
      weekday: 'long',
      year: 'numeric',
      month: 'long',
      day: 'numeric',
      timeZone: timezone.value
    })
  }

  function navigateDate(direction: number) {
    if (!workout.value) return
    const neighborId = direction > 0 ? workout.value.nextWorkoutId : workout.value.prevWorkoutId

    if (neighborId) {
      navigateTo(`/workouts/${neighborId}`)
    } else {
      // Fallback: if no neighbor, go to activities for that date range
      // The day before or after the athlete's own day; UTC keeps the calculation free of clock changes
      const targetDate = new Date(
        new Date(workout.value.date).toLocaleDateString('en-CA', { timeZone: timezone.value })
      )
      targetDate.setUTCDate(targetDate.getUTCDate() + direction)
      navigateTo({
        path: '/activities',
        query: { date: targetDate.toISOString().split('T')[0] }
      })
    }
  }

  function formatDuration(seconds: number) {
    const hours = Math.floor(seconds / 3600)
    const minutes = Math.floor((seconds % 3600) / 60)
    const secs = seconds % 60
    if (hours > 0) {
      return `${hours}h ${minutes}m ${secs}s`
    }
    if (minutes > 0) {
      return `${minutes}m ${secs}s`
    }
    return `${secs}s`
  }

  function formatDurationShort(seconds: number): string {
    const h = Math.floor(seconds / 3600)
    const m = Math.floor((seconds % 3600) / 60)
    const s = seconds % 60
    if (h > 0) return `${h}:${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`
    return `${m}:${s.toString().padStart(2, '0')}`
  }

  function formatDistance(meters: number) {
    return formatDist(meters, userStore.profile?.distanceUnits || 'Kilometers')
  }

  function formatElevation(meters: number) {
    return formatElev(meters, userStore.profile?.distanceUnits || 'Kilometers')
  }

  function shouldShowSyncSourceNote(workout: any) {
    if (!workout) return false
    if (workout.source === 'manual') return false
    if (workout.source === 'fit_file') return Boolean(workout.oauthAppId)
    return true
  }

  function shouldShowExercises(workout: any) {
    if (!workout) return false
    return workout.exercises && workout.exercises.length > 0
  }

  function shouldShowMap(workout: any) {
    if (!workout || !workout.streams) return false
    return (
      workout.streams.latlng &&
      Array.isArray(workout.streams.latlng) &&
      workout.streams.latlng.length > 0
    )
  }

  function shouldShowDetailedPacing(workout: any) {
    if (!workout || !workout.streams) return false
    // Detailed pacing needs raw time-series data
    return workout.streams.heartrate || workout.streams.watts || workout.streams.velocity
  }

  function hasProviderSplits(workout: any) {
    const splits = workout?.rawJson?.splits_metric || workout?.rawJson?.splits_standard
    return (
      Array.isArray(splits) &&
      splits.some((split) => split?.distance > 0 && (split.moving_time || split.elapsed_time) > 0)
    )
  }

  function hasEfficiencyMetrics(workout: any) {
    if (!workout) return false
    return (
      workout.variabilityIndex !== null ||
      workout.efficiencyFactor !== null ||
      workout.decoupling !== null ||
      workout.powerHrRatio !== null ||
      workout.polarizationIndex !== null ||
      workout.lrBalance !== null
    )
  }

  function hasTrainingMetrics(workout: any) {
    if (!workout) return false
    return getStressScore(workout) > 0 && (workout.ctl !== null || workout.atl !== null)
  }

  const averageSpeedText = computed(() => {
    const { distanceMeters, durationSec } = workout.value ?? {}
    if (!distanceMeters || !durationSec) return ''
    return isPaceSport.value
      ? formatActivityPace((durationSec / distanceMeters) * 1000, units.value, workout.value?.type)
      : formatVelocity(distanceMeters / durationSec, units.value)
  })

  const keyNumbers = computed(() => {
    const w = workout.value
    if (!w) return []
    const energy = readWorkoutEnergy(w)
    const [, speed, speedUnit] = averageSpeedText.value.match(/^([\d:.,]+|–)\s*(.*)$/) ?? []
    const speedNumber = speed && {
      key: 'speed',
      label: t.value(isPaceSport.value ? 'intervals_card_pace' : 'detail_speed'),
      value: speed,
      unit: speedUnit
    }
    return [
      { key: 'time', label: t.value('detail_time'), value: formatDurationShort(w.durationSec) },
      w.distanceMeters && {
        key: 'distance',
        label: t.value('metrics_distance'),
        value: distanceValue(w.distanceMeters),
        unit: distanceUnit.value
      },
      (getStressScore(w) > 0 || w.tss === 0) && {
        key: 'load',
        label: getStressScoreUnit(w) === 'TRIMP' ? 'TRIMP' : t.value('detail_tss_load'),
        value: formatNumber(getStressScore(w))
      },
      isPaceSport.value && speedNumber,
      w.averageWatts && {
        key: 'avgPower',
        label: t.value('metrics_avg_power'),
        value: w.averageWatts,
        unit: 'W'
      },
      w.normalizedPower && {
        key: 'np',
        label: t.value('metrics_np'),
        value: w.normalizedPower,
        unit: 'W'
      },
      w.averageHr && {
        key: 'avgHr',
        label: t.value('metrics_avg_hr'),
        value: w.averageHr,
        unit: 'bpm'
      },
      w.elevationGain && {
        key: 'gain',
        label: t.value('detail_gain'),
        value: formatNumber(convertElevation(w.elevationGain, units.value)),
        unit: getElevationUnitLabel(units.value)
      },
      !isPaceSport.value && speedNumber,
      w.intensity && {
        key: 'if',
        label: t.value('metrics_if'),
        value: formatNumber(w.intensity, 2)
      },
      w.maxWatts && {
        key: 'maxPower',
        label: t.value('metrics_max_power'),
        value: w.maxWatts,
        unit: 'W'
      },
      w.maxHr && { key: 'maxHr', label: t.value('metrics_max_hr'), value: w.maxHr, unit: 'bpm' },
      w.averageCadence && {
        key: 'cadence',
        label: t.value('metrics_avg_cadence'),
        value: workoutCadence(w, w.averageCadence),
        unit: resolveCadenceUnit(w.type)
      },
      energy.kilojoules && {
        key: 'work',
        label: t.value('metrics_work'),
        value: formatNumber(energy.kilojoules),
        unit: 'kJ'
      },
      energy.calories && {
        key: 'calories',
        label: t.value('metrics_calories'),
        value: formatNumber(energy.calories),
        unit: 'kcal'
      },
      w.rpe && { key: 'rpe', label: 'RPE', value: w.rpe, unit: '/10' }
    ].filter(Boolean) as { key: string; label: string; value: string | number; unit?: string }[]
  })

  const intervalSet = computed(() =>
    executionMetric.value
      ? summarizeIntervalSet(
          getWorkIntervalRows(
            intervalAnalysis.value?.intervals ?? [],
            plannedBlocks.value,
            executionMetric.value
          )
        )
      : null
  )

  /** The numbers that say how it went: each with what was planned for it. */
  const resultNumbers = computed(() => {
    const plan = workout.value?.plannedWorkout
    const planned = (value: string) => t.value('result_planned', { value })
    const comparisons: Record<string, string | undefined> = {
      time: plan?.durationSec && planned(formatDurationShort(plan.durationSec)),
      distance:
        plan?.distanceMeters &&
        planned(`${distanceValue(plan.distanceMeters)} ${distanceUnit.value}`),
      load:
        plan?.tss != null && getStressScoreUnit(workout.value) === 'TSS'
          ? planned(formatNumber(Math.round(plan.tss)))
          : undefined
    }
    const set = intervalSet.value
    const metric = executionMetric.value
    const numbers = keyNumbers.value
      .slice(0, set ? 3 : 4)
      .map((number) => ({ ...number, note: comparisons[number.key] || undefined }))
    if (!set || !metric) return numbers

    const [, value, unit] = formatEffort(set.average, metric).match(/^([\d:.,]+|–)\s*(.*)$/) ?? []
    return [
      ...numbers,
      {
        key: 'intervals',
        label: t.value('result_intervals', { count: set.count }),
        value: value ?? '',
        unit,
        note: t.value('result_target', { value: formatEffort(set.target, metric) })
      }
    ]
  })

  // What the first card shows is not repeated below it.
  const furtherNumbers = computed(() => {
    if (!isSectionEnabled('analysis')) return keyNumbers.value
    const shown = new Set<string>(resultNumbers.value.map(({ key }) => key))
    return keyNumbers.value.filter(({ key }) => !shown.has(key))
  })

  const scoreRows = computed(() => {
    const w = workout.value
    if (!w) return []
    return [
      { label: tPerformance.value('score_overall'), value: w.overallScore },
      { label: tPerformance.value('score_technical'), value: w.technicalScore },
      { label: tPerformance.value('score_effort'), value: w.effortScore },
      { label: tPerformance.value('score_pacing'), value: w.pacingScore },
      { label: tPerformance.value('score_execution'), value: w.executionScore }
    ].filter((row) => row.value != null)
  })

  const impactRows = computed(() => {
    const w = workout.value
    if (!w) return []
    const form = calculateForm(w)
    const load = Math.round(getStressScore(w))
    const isTrimp = getStressScoreUnit(w) === 'TRIMP'
    return [
      {
        key: 'Fitness (CTL)',
        label: t.value('detail_fitness_ctl'),
        help: tt.value('fitness_ctl'),
        metric: w.ctl != null ? Math.round(w.ctl) : '-',
        value: w.ctl != null ? Math.round(w.ctl) : '-'
      },
      {
        key: 'Fatigue (ATL)',
        label: t.value('detail_fatigue_atl'),
        help: tt.value('fatigue_atl'),
        metric: w.atl != null ? Math.round(w.atl) : '-',
        value: w.atl != null ? Math.round(w.atl) : '-'
      },
      {
        key: 'Form (TSB)',
        label: t.value('detail_form_tsb'),
        help: tt.value('form_tsb'),
        metric: form ?? '-',
        value: form === null ? '-' : `${form > 0 ? '+' : ''}${form}`
      },
      {
        key: isTrimp ? 'TRIMP' : 'TSS (Load)',
        label: isTrimp ? 'TRIMP' : t.value('detail_load_tss'),
        help: tt.value(isTrimp ? 'trimp' : 'tss_load'),
        metric: load,
        value: formatNumber(load)
      }
    ]
  })

  const joinSummary = (...parts: unknown[]) => parts.filter(Boolean).join(' · ')

  const trainingLoadSummary = computed(() => {
    const form = calculateForm(workout.value)
    return joinSummary(
      workout.value?.ctl != null && `${t.value('detail_fitness')} ${Math.round(workout.value.ctl)}`,
      form !== null && `${t.value('detail_form')} ${form > 0 ? '+' : ''}${form}`
    )
  })

  const fuelingSummary = computed(() => {
    const [calories, carbs] = nutritionEstimate.value ?? []
    return joinSummary(
      calories && `${formatNumber(calories.value)} ${calories.unit}`,
      carbs && `${carbs.label} ${carbs.value} ${carbs.unit}`
    )
  })

  const powerCurveSummary = computed(() =>
    joinSummary(
      ...((intervalAnalysis.value?.peaks?.power ?? []) as any[])
        .filter(({ duration }) => duration === 300 || duration === 1200)
        .map(({ duration_label: label, value }) => `${label} ${Math.round(value)} W`)
    )
  )

  const decouplingSummary = computed(() => {
    const decoupling = intervalAnalysis.value?.advanced?.decoupling
    return typeof decoupling === 'number'
      ? `${t.value('metrics_decoupling')} ${formatNumber(decoupling, 1)}%`
      : undefined
  })

  const mapSummary = computed(() =>
    joinSummary(
      workout.value?.distanceMeters && distanceText(workout.value.distanceMeters),
      workout.value?.elevationGain && formatElevation(workout.value.elevationGain)
    )
  )

  const zonesSummary = computed(() => {
    const { dominantPowerZone, dominantHrZone } =
      workout.value?.analysisFactsV2?.performanceSignals?.zones ?? {}
    if (dominantHrZone)
      return t.value('summary_hr_zone', { zone: dominantHrZone.replace('HRZ', 'Z') })
    return dominantPowerZone
      ? t.value('summary_power_zone', { zone: dominantPowerZone })
      : undefined
  })

  const efficiencySummary = computed(() => {
    const { variabilityIndex, efficiencyFactor } = workout.value ?? {}
    return joinSummary(
      variabilityIndex && `${t.value('metrics_vi')} ${formatNumber(variabilityIndex, 2)}`,
      efficiencyFactor && `${t.value('metrics_efficiency')} ${formatNumber(efficiencyFactor, 2)}`
    )
  })

  /** Notes that were being edited when the page reloaded its data stay in view. */
  const hasUnsavedNotes = () =>
    unsavedNotes.has(
      unsavedNotesKey(userStore.user?.id, `/api/workouts/${workout.value?.id}/notes`)
    )
  const notesSummary = computed(
    () => notesFirstLine(workout.value?.notes) || t.value('notes_empty_title')
  )

  const versionsSummary = computed(() =>
    joinSummary(
      workout.value?.duplicates?.length &&
        t.value('summary_versions', { count: workout.value.duplicates.length }),
      workout.value?.isDuplicate && t.value('summary_duplicate'),
      workout.value?.plannedWorkout && t.value('summary_plan')
    )
  )

  function calculateForm(workout: any) {
    if (workout?.ctl == null || workout.atl == null) return null
    return Math.round(workout.ctl - workout.atl)
  }

  const saveLibraryCopy = createWorkoutLibrarySaver()

  async function saveToLibrary() {
    if (!workout.value || savingToLibrary.value) return

    savingToLibrary.value = true
    try {
      await saveLibraryCopy({
        workoutId: workout.value.id,
        title: workout.value.title
      })

      toast.add({
        title: t.value('detail_saved_to_library'),
        description: t.value('detail_saved_to_library_desc'),
        color: 'success',
        actions: [
          {
            label: t.value('detail_view_library'),
            onClick: () => {
              navigateTo('/library/workouts')
            }
          }
        ]
      })
    } catch (error: any) {
      toast.add({
        title: t.value('detail_save_failed'),
        description: serverError(error) || t.value('detail_save_library_failed'),
        color: 'error'
      })
    } finally {
      savingToLibrary.value = false
    }
  }

  // Chat about workout
  function chatAboutWorkout() {
    if (!workout.value) return
    navigateTo({
      path: '/chat',
      query: { workoutId: workout.value.id }
    })
  }

  // In default order.
  const workoutSectionCatalog = computed(
    (): Array<{ key: WorkoutSectionKey; label: string; icon: string }> => [
      { key: 'analysis', label: t.value('verdict_title'), icon: 'i-ph-sparkle-bold' },
      { key: 'timeline', label: t.value('execution_title'), icon: 'i-ph-chart-line-up-bold' },
      { key: 'exercises', label: t.value('sections_exercises'), icon: 'i-ph-barbell-bold' },
      { key: 'scores', label: t.value('sections_scores'), icon: 'i-ph-star-bold' },
      { key: 'training-impact', label: t.value('impact_header'), icon: 'i-ph-trend-up-bold' },
      { key: 'nutrition', label: t.value('sections_fueling'), icon: 'i-ph-flask-bold' },
      { key: 'power-curve', label: t.value('sections_power_curve'), icon: 'i-ph-lightning-bold' },
      { key: 'intervals', label: t.value('sections_intervals'), icon: 'i-ph-timer-bold' },
      { key: 'advanced', label: t.value('sections_advanced'), icon: 'i-ph-microscope-bold' },
      { key: 'map', label: t.value('sections_map'), icon: 'i-ph-map-trifold-bold' },
      { key: 'pacing', label: t.value('sections_pacing'), icon: 'i-ph-pulse-bold' },
      { key: 'zones', label: t.value('sections_zones'), icon: 'i-ph-stack-bold' },
      { key: 'efficiency', label: t.value('sections_efficiency'), icon: 'i-ph-gauge-bold' },
      { key: 'notes', label: t.value('sections_notes'), icon: 'i-ph-notebook-bold' },
      { key: 'metrics', label: t.value('sections_metrics'), icon: 'i-ph-chart-bar-bold' },
      { key: 'streams', label: t.value('sections_streams'), icon: 'i-ph-broadcast-bold' },
      { key: 'duplicates', label: t.value('sections_duplicates'), icon: 'i-ph-copy-bold' },
      { key: 'raw-data', label: t.value('sections_raw_data'), icon: 'i-ph-code-bold' }
    ]
  )

  const workoutSectionDefaults = computed(() =>
    workoutSectionCatalog.value.reduce((acc, section, index) => {
      acc[section.key] = { visible: true, order: index }
      return acc
    }, {} as WorkoutSectionSettings)
  )

  const plannedKilojoules = computed(() => {
    const work = getPlannedKilojoules(
      getBlocks('power'),
      getPlannedSeconds(workout.value?.plannedWorkout)
    )
    if (work) return work
    const tss = workout.value?.plannedWorkout?.tss
    return tss ? Math.round(tss * 8.5) : null
  })

  const nutritionEstimate = computed(() => {
    const estimatedCalories = Math.round(getExerciseCalories(workout.value ?? {}))

    if (estimatedCalories <= 0) return null

    const reportedCarbs = Number(workout.value?.carbsUsed || 0)
    const estimatedCarbs = Math.round(
      reportedCarbs > 0 ? reportedCarbs : (estimatedCalories * 0.6) / 4
    )
    const nonCarbCalories = Math.max(estimatedCalories - estimatedCarbs * 4, 0)
    const estimatedFat = Math.round((nonCarbCalories * 0.8) / 9)
    const estimatedProtein = Math.round((nonCarbCalories * 0.2) / 4)

    return [
      {
        key: 'calories',
        label: t.value('detail_calories'),
        value: estimatedCalories,
        unit: 'kcal'
      },
      { key: 'carbs', label: t.value('detail_carbs'), value: estimatedCarbs, unit: 'g' },
      { key: 'fat', label: t.value('detail_fat'), value: estimatedFat, unit: 'g' },
      { key: 'protein', label: t.value('detail_protein'), value: estimatedProtein, unit: 'g' }
    ]
  })

  // Load data on mount
  onMounted(() => {
    trackWorkoutViewDetail('completed')

    if (route.query.share === 'true') {
      isShareModalOpen.value = true
    }
  })

  onBeforeUnmount(() => {
    isPageActive.value = false
  })

  watch(
    () => route.params.id,
    (newId, oldId) => {
      if (!newId || newId === oldId) return
      fetchWorkout()
    }
  )

  useHead(() => ({
    title: workout.value?.title || t.value('details_title')
  }))

  await useBrowserLoad(fetchWorkout)
</script>
