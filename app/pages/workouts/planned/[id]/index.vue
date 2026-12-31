<template>
  <UDashboardPanel id="planned-workout-details">
    <template #header>
      <UDashboardNavbar :ui="{ title: 'hidden!' }">
        <template #leading>
          <UiBackButton to="/activities" history />
        </template>
        <template #right>
          <TriggerMonitorButton />

          <UButton
            v-if="workout && isLocalWorkout && !isNote"
            size="sm"
            icon="i-ph-upload-simple-bold"
            :disabled="!canPublishWorkout"
            :title="publishBlockedReason || undefined"
            @click="openPublishModal"
          >
            {{ t('detail_publish') }}
          </UButton>
          <UButton
            v-else-if="workout"
            size="sm"
            icon="i-ph-chat-circle-dots-bold"
            @click="chatAboutWorkout"
          >
            {{ t('detail_chat') }}
          </UButton>

          <UDropdownMenu
            v-if="workout"
            :items="secondaryMenuItems"
            :content="{ side: 'bottom', align: 'end' }"
          >
            <UButton
              :aria-label="$t({ key: 'a11y_more', ns: 'common' })"
              icon="i-ph-dots-three-bold"
              color="neutral"
              variant="ghost"
              size="sm"
              :loading="savingToLibrary"
            />
          </UDropdownMenu>
        </template>
      </UDashboardNavbar>
    </template>

    <template #body>
      <div class="max-w-5xl mx-auto w-full space-y-4 sm:space-y-6">
        <!-- Loading State -->
        <div v-if="loading" class="p-4 sm:p-0 space-y-6">
          <UCard :ui="{ root: 'rounded-xl ' }">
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
        <div v-else-if="workout" class="space-y-3 sm:space-y-4">
          <UAlert
            v-if="settingsStalenessMessage"
            color="info"
            icon="i-ph-info-bold"
            :title="t('detail_stale_title')"
            :description="settingsStalenessMessage"
          />
          <UAlert
            v-if="workout.syncConflict"
            color="warning"
            icon="i-ph-warning-bold"
            :title="t('detail_conflict_title')"
          >
            <template #actions>
              <div class="flex flex-wrap gap-2">
                <UButton
                  size="xs"
                  color="neutral"
                  variant="outline"
                  :disabled="resolvingConflict"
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
                  :disabled="resolvingConflict"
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
                  :disabled="resolvingConflict"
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
                  <summary class="cursor-pointer font-semibold">
                    {{ t('detail_compare_steps', { count: structureConflictDiff.steps.length }) }}
                  </summary>
                  <div
                    class="mt-2 overflow-x-auto rounded border border-black/10 dark:border-default"
                  >
                    <table class="min-w-full text-left text-2xs">
                      <thead class="bg-black/5 dark:bg-elevated">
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
                          class="border-t border-black/5 dark:border-default"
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
          <!-- What the session is, why, and how hard -->
          <section class="rounded-xl border border-default bg-default p-4 sm:p-5">
            <div class="flex items-center gap-1 text-sm text-muted">
              <UButton
                :aria-label="$t({ key: 'a11y_previous', ns: 'common' })"
                color="neutral"
                variant="ghost"
                size="xs"
                icon="i-ph-caret-left-bold"
                class="-ms-2"
                :disabled="!previousWorkout"
                @click="navigateToNeighbor('previous')"
              />
              <span>
                {{
                  formatLocalizedDate(workout.date, {
                    weekday: 'long',
                    month: 'long',
                    day: 'numeric',
                    year: 'numeric',
                    timeZone: 'UTC'
                  })
                }}
              </span>
              <UButton
                :aria-label="$t({ key: 'a11y_next', ns: 'common' })"
                color="neutral"
                variant="ghost"
                size="xs"
                icon="i-ph-caret-right-bold"
                :disabled="!nextWorkout"
                @click="navigateToNeighbor('next')"
              />
            </div>

            <h1 class="mt-1 text-2xl font-semibold tracking-tight text-highlighted break-words">
              {{ workout.title }}
            </h1>
            <div class="flex flex-wrap items-center gap-x-2 text-sm text-muted">
              <span>{{ activityTypeLabel(workout.type) }}</span>
              <template v-if="!isNote">
                <span aria-hidden="true">·</span>
                <span :class="workout.completed && 'text-success'">
                  {{
                    workout.completed
                      ? t('detail_completed')
                      : isSkipped
                        ? t('detail_skipped')
                        : t('detail_planned')
                  }}
                </span>
              </template>
              <span aria-hidden="true">·</span>
              <UButton
                color="neutral"
                variant="link"
                size="sm"
                class="p-0"
                icon="i-ph-clock-bold"
                @click="openTimeModal"
              >
                {{ workout.startTime || t('detail_set_schedule') }}
              </UButton>
              <UBadge v-if="structureJobStatusLabel" color="primary" variant="soft" size="sm">
                {{ structureJobStatusLabel }}
              </UBadge>
            </div>

            <div
              v-for="activity in linkedActivities"
              :key="activity.id"
              class="flex flex-wrap items-center gap-x-2 text-sm"
            >
              <UButton
                :to="`/workouts/${activity.id}`"
                color="neutral"
                variant="link"
                size="sm"
                class="p-0"
                icon="i-ph-link-bold"
                :label="activity.title || activityTypeLabel(activity.type)"
              />
              <UButton
                color="neutral"
                variant="ghost"
                size="xs"
                :label="tWorkout('quick_unlink')"
                @click="activityToUnlink = activity.id"
              />
            </div>

            <template v-if="workout.description">
              <p
                ref="descriptionElement"
                class="mt-3 max-w-prose text-base break-words whitespace-pre-wrap"
                :class="{ 'line-clamp-3': !showFullDescription && !isNote }"
              >
                {{ workout.description }}
              </p>
              <UButton
                v-if="descriptionTooLong && !isNote"
                color="neutral"
                variant="link"
                size="sm"
                class="p-0"
                :label="showFullDescription ? t('detail_show_less') : t('detail_show_more')"
                @click="showFullDescription = !showFullDescription"
              />
            </template>

            <dl v-if="!isNote" class="mt-4 grid grid-cols-3 gap-3 border-t border-default pt-4">
              <div v-for="kpi in workoutKpis" :key="kpi.label" class="min-w-0">
                <dt class="truncate text-sm text-muted">{{ kpi.label }}</dt>
                <dd class="flex items-baseline gap-1">
                  <span class="text-2xl font-semibold tabular-nums text-highlighted">{{
                    kpi.actual
                  }}</span>
                  <span v-if="kpi.unit" class="text-sm text-muted">{{ kpi.unit }}</span>
                  <UButton
                    v-if="kpi.editable"
                    :aria-label="$t({ key: 'a11y_edit', ns: 'common' })"
                    color="neutral"
                    variant="ghost"
                    size="xs"
                    icon="i-ph-note-pencil-bold"
                    class="self-center"
                    @click="kpi.onEdit?.()"
                  />
                </dd>
              </div>
            </dl>

            <div v-if="coachAdviceText" class="mt-4 border-t border-default pt-4">
              <h2 class="text-base font-semibold text-highlighted">
                {{ t('detail_coach_advice') }}
              </h2>
              <p class="mt-1 max-w-prose text-base break-words whitespace-pre-wrap">
                {{ coachAdviceText }}
              </p>
            </div>
          </section>

          <!-- An edit made while the structure saves would be lost with the reload -->
          <div v-if="!isNote" :inert="isSavingStructure">
            <component
              :is="workoutViewComponent"
              v-if="workout.structuredWorkout || isBuildingByHand"
              v-model:steps-tab="activeStepsTab"
              :workout="editedWorkout || workout"
              :user-ftp="userFtp"
              :sport-settings="sportSettings"
              :generating="generating"
              :saving="isSavingStructure"
              :allow-edit="true"
              class="rounded-xl"
              @add-messages="openMessageModal"
              @view="openViewModal"
              @adjust="openAdjustModal"
              @save="handleSaveStructure"
              @regenerate="generateStructure"
            />

            <!-- No Structured Data -->
            <div v-else class="bg-default rounded-xl p-12 border border-default">
              <div class="text-center">
                <div
                  class="w-16 h-16 bg-muted rounded-full flex items-center justify-center mx-auto mb-4"
                >
                  <UIcon name="i-ph-chart-bar-bold" class="w-8 h-8 text-dimmed" />
                </div>
                <h2 class="text-base font-semibold text-highlighted mb-2">
                  {{ t('detail_structure_pending') }}
                </h2>
                <p class="text-sm text-muted mb-8 max-w-xs mx-auto">
                  {{ t('detail_structure_pending_desc') }}
                </p>
                <UButton
                  size="sm"
                  color="primary"
                  variant="solid"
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
                <UButton
                  v-if="isStrengthWorkout"
                  class="ms-2"
                  size="sm"
                  color="neutral"
                  variant="outline"
                  :disabled="generating"
                  @click="
                    () => {
                      activeStepsTab = 'edit'
                    }
                  "
                >
                  {{ t('editor_add_exercise') }}
                </UButton>
              </div>
            </div>
          </div>

          <UiFold
            v-if="workout.structuredWorkout?.messages?.length"
            :title="t('detail_coaching_cues')"
            :summary="String(workout.structuredWorkout.messages.length)"
          >
            <WorkoutMessagesTimeline
              :workout="workout.structuredWorkout"
              :planned-workout="workout"
              :sport-settings="sportSettings"
              :user-ftp="userFtp"
              class="ring-0"
            />
          </UiFold>

          <UiFold
            v-if="nutritionEnabled && fuelingPlan"
            :title="t('detail_fueling_logistics')"
            open="desktop"
          >
            <NutritionPrepCard
              :fueling-plan="fuelingPlan"
              :fuel-state="fuelState"
              :is-gut-training="
                ['HIGH_CARB', 'HIGH_CARB_TEST'].includes(workout?.fuelingStrategy ?? '')
              "
              :workout-intensity="workout?.workIntensity"
              :duration-sec="workout?.durationSec"
              :strategy-override="workout?.fuelingStrategy || null"
              :nutrition-settings="nutritionSettings"
              :can-edit-strategy="Boolean(workout?.id)"
              :updating-strategy="updatingFuelingStrategy"
              @change-fueling-strategy="updateFuelingStrategy"
            />
          </UiFold>

          <UiFold
            v-if="workout.trainingWeek"
            :title="t('detail_mission_context')"
            :summary="trainingContextSummary"
          >
            <dl class="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <dt class="text-sm text-muted">{{ t('detail_strategy') }}</dt>
                <dd class="font-medium">
                  {{
                    workout.trainingWeek.block.plan.goal?.title ||
                    workout.trainingWeek.block.plan.name ||
                    t('detail_general_plan')
                  }}
                </dd>
              </div>
              <div>
                <dt class="text-sm text-muted">{{ t('detail_block') }}</dt>
                <dd class="font-medium">{{ workout.trainingWeek.block.name }}</dd>
              </div>
              <div>
                <dt class="text-sm text-muted">{{ t('detail_week') }}</dt>
                <dd class="font-medium">
                  {{ t('detail_week_short', { week: workout.trainingWeek.weekNumber }) }}
                </dd>
              </div>
              <div>
                <dt class="text-sm text-muted">{{ t('detail_focus') }}</dt>
                <dd class="font-medium">
                  {{ weekFocus(workout.trainingWeek) || workout.trainingWeek.block.primaryFocus }}
                </dd>
              </div>
            </dl>
          </UiFold>

          <UiFold
            v-if="generationExplanation"
            :title="t('detail_why_structure')"
            :summary="generationExplanation.operationLabel"
          >
            <div class="space-y-3">
              <p class="max-w-prose text-base">{{ generationExplanation.summary }}</p>
              <dl class="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div v-if="generationExplanation.primaryMetricLabel">
                  <dd class="font-medium">{{ generationExplanation.primaryMetricLabel }}</dd>
                </div>
                <div v-if="generationExplanation.loadPreferenceLabel">
                  <dd class="font-medium">{{ generationExplanation.loadPreferenceLabel }}</dd>
                </div>
                <div v-for="item in generationExplanation.details" :key="item.label">
                  <dt class="text-sm text-muted">{{ item.label }}</dt>
                  <dd class="font-medium">{{ item.value }}</dd>
                </div>
              </dl>
              <p v-if="generationExplanation.note" class="text-sm text-muted">
                {{ generationExplanation.note }}
              </p>
              <div class="border-t border-default pt-3">
                <h3 class="text-sm font-semibold text-highlighted">
                  {{ t('detail_target_policy') }}
                </h3>
                <p class="max-w-prose text-sm">{{ generationExplanation.settingsPrompt }}</p>
                <div class="mt-3 flex flex-wrap gap-2">
                  <UButton
                    color="neutral"
                    variant="outline"
                    icon="i-ph-eye-bold"
                    @click="openViewModal"
                  >
                    {{ t('detail_view_generation') }}
                  </UButton>
                  <UButton
                    to="/profile/settings?tab=sports"
                    color="neutral"
                    variant="outline"
                    icon="i-ph-arrow-square-out-bold"
                  >
                    {{ t('detail_open_sport_settings') }}
                  </UButton>
                </div>
              </div>
            </div>
          </UiFold>

          <div v-if="llmUsageId" class="flex justify-end px-4 pt-6 sm:px-0 border-t border-default">
            <AiFeedback
              :llm-usage-id="llmUsageId"
              :initial-feedback="initialFeedback"
              :initial-feedback-text="initialFeedbackText"
            />
          </div>
        </div>

        <!-- Error State -->
        <div v-else class="text-center py-20">
          <UIcon name="i-ph-warning-circle-bold" class="w-16 h-16 text-error mx-auto mb-4" />
          <h2 class="text-base font-semibold text-highlighted mb-2">
            {{
              loadError?.statusCode === 403
                ? t('detail_access_denied')
                : loadError?.statusCode === 404
                  ? t('detail_not_found')
                  : loadError
                    ? t('detail_load_failed')
                    : t('detail_not_found')
            }}
          </h2>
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
      <div class="space-y-4">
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
            icon="i-ph-warning-bold"
          />
          <pre
            v-else
            class="text-xs whitespace-pre-wrap break-words max-h-[60vh] overflow-auto rounded-lg border border-default bg-muted p-3 text-highlighted"
            >{{ intervalsPreviewText || t('detail_no_description') }}</pre>
          <div class="flex justify-end">
            <UButton
              size="xs"
              color="neutral"
              variant="outline"
              icon="i-ph-clipboard-bold"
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
            class="text-xs whitespace-pre-wrap break-words max-h-[60vh] overflow-auto rounded-lg border border-default bg-muted p-3 text-highlighted"
            >{{ plannedWorkoutRawJson }}</pre>
          <div class="flex justify-end">
            <UButton
              size="xs"
              color="neutral"
              variant="outline"
              icon="i-ph-clipboard-bold"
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
      <div class="flex flex-col gap-5">
        <div class="w-full">
          <label class="block text-sm font-medium mb-1.5 text-default">{{
            t('detail_duration_minutes')
          }}</label>
          <UInput
            v-model.number="adjustForm.durationMinutes"
            :aria-label="t('detail_duration_minutes')"
            type="number"
            step="5"
            class="w-full"
          />
        </div>

        <div class="w-full">
          <label class="block text-sm font-medium mb-1.5 text-default">{{
            t('detail_intensity')
          }}</label>
          <USelect
            v-model="adjustForm.intensity"
            :aria-label="t('detail_intensity')"
            :items="['recovery', 'easy', 'moderate', 'hard', 'very_hard']"
            class="w-full"
          />
        </div>

        <div class="w-full">
          <label class="block text-sm font-medium mb-1.5 text-default">{{
            t('detail_feedback')
          }}</label>
          <UTextarea
            v-model="adjustForm.feedback"
            :aria-label="t('detail_feedback')"
            :placeholder="t('detail_feedback_placeholder')"
            :rows="3"
            class="w-full"
          />
        </div>

        <div class="flex justify-end pt-2 gap-2">
          <UButton
            color="neutral"
            variant="outline"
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

  <UiSaveModal
    v-if="showMessageModal"
    v-model:open="showMessageModal"
    :saving="submittingMessages"
    :title="t('detail_messages_title')"
    :description="t('detail_messages_desc')"
  >
    <template #body>
      <div class="flex flex-col gap-5">
        <div class="w-full">
          <label class="block text-sm font-medium mb-1.5 text-default">{{
            t('detail_coach_tone')
          }}</label>
          <USelect
            v-model="messageForm.tone"
            :aria-label="t('detail_coach_tone')"
            :items="toneOptions"
            class="w-full"
          />
        </div>

        <div class="w-full">
          <label class="block text-sm font-medium mb-1.5 text-default">{{
            t('detail_additional_context')
          }}</label>
          <UTextarea
            v-model="messageForm.context"
            :aria-label="t('detail_additional_context')"
            :placeholder="t('detail_context_placeholder')"
            :rows="3"
            class="w-full"
          />
        </div>

        <div class="flex justify-end pt-2 gap-2">
          <UButton
            color="neutral"
            variant="outline"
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
  </UiSaveModal>

  <UModal
    v-if="showDownloadModal"
    v-model:open="showDownloadModal"
    :title="t('detail_download_title')"
    :description="t('detail_download_desc')"
  >
    <template #body>
      <div class="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <UButton
          v-if="canExport('zwo')"
          block
          color="neutral"
          variant="outline"
          icon="i-ph-file-text-bold"
          label="Zwift (.zwo)"
          @click="
            () => {
              void downloadWorkout('zwo')
            }
          "
        />
        <UButton
          v-if="canExport('fit')"
          block
          color="neutral"
          variant="outline"
          icon="i-ph-download-simple-bold"
          label="Garmin (.fit)"
          @click="
            () => {
              void downloadWorkout('fit')
            }
          "
        />
      </div>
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
      <div class="space-y-4">
        <UAlert
          v-if="publishBlockedReason"
          color="warning"
          icon="i-ph-warning-bold"
          :title="t('detail_publish_blocked')"
          :description="publishBlockedReason"
        />
        <UAlert
          v-else-if="settingsStalenessMessage"
          color="info"
          icon="i-ph-info-bold"
          :title="t('detail_settings_changed')"
          :description="settingsStalenessMessage"
        />
        <p class="text-sm text-toned">
          <template v-for="(part, index) in scheduledForParts" :key="index">
            <strong v-if="index === 1">{{ part }}</strong>
            <template v-else>{{ part }}</template>
          </template>
        </p>

        <p v-if="garminConnected && !garminOffered" class="text-sm text-muted">
          {{ t('detail_garmin_no_exercises') }}
        </p>

        <!-- Stacked destinations stay fully visible when many integrations are connected. -->
        <div v-if="hasMultiplePublishDestinations" class="space-y-2">
          <p class="text-sm font-medium text-highlighted">{{ t('detail_send_to') }}</p>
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
            v-if="rouvyOffered"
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
            v-if="garminOffered"
            block
            label="Garmin"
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
          <p class="text-xs text-muted">
            {{ t('detail_publish_included') }}
          </p>
        </div>

        <div v-else class="rounded-lg bg-muted p-4 text-sm">
          <ul class="list-inside list-disc space-y-1 text-toned">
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
          variant="outline"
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
      <div class="space-y-4">
        <div class="bg-warning/5 p-4 rounded-lg flex items-start gap-3">
          <UIcon name="i-ph-warning-bold" class="w-5 h-5 text-warning flex-shrink-0" />
          <div class="text-sm text-warning">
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
        :label="t('detail_cancel')"
        color="neutral"
        variant="outline"
        @click="
          () => {
            showEjectModal = false
          }
        "
      />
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
      <div class="space-y-4">
        <div class="bg-error/5 p-4 rounded-lg flex items-start gap-3">
          <UIcon name="i-ph-warning-bold" class="w-5 h-5 text-error flex-shrink-0" />
          <div class="text-error">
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
          variant="outline"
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
    :open="Boolean(activityToUnlink)"
    :title="tWorkout('quick_unlink_title')"
    :description="tWorkout('quick_unlink_description')"
    @update:open="(open: boolean) => !open && (activityToUnlink = null)"
  >
    <template #footer>
      <div class="flex w-full justify-end gap-2">
        <UButton
          :label="t('detail_cancel')"
          color="neutral"
          variant="outline"
          @click="activityToUnlink = null"
        />
        <UButton
          :label="tWorkout('quick_unlink')"
          color="error"
          :loading="unlinkingActivity"
          @click="unlinkActivity()"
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
        @stop="stopSharing"
        @copy="copyToClipboard"
      />
    </template>
  </UModal>

  <UiSaveModal
    v-if="showTimeModal"
    v-model:open="showTimeModal"
    :saving="updatingTime"
    :title="t('detail_set_schedule')"
    :description="t('detail_schedule_desc')"
  >
    <template #body>
      <div class="flex flex-col gap-5">
        <div class="w-full">
          <label class="block text-sm font-medium mb-1.5 text-default">{{
            t('detail_scheduled_date')
          }}</label>
          <UInput
            v-model="timeForm.date"
            :aria-label="t('detail_scheduled_date')"
            type="date"
            class="w-full"
          />
        </div>

        <div class="w-full">
          <label class="block text-sm font-medium mb-1.5 text-default">{{
            t('detail_start_time')
          }}</label>
          <UInput
            v-model="timeForm.startTime"
            :aria-label="t('detail_start_time')"
            type="time"
            class="w-full"
          />
        </div>

        <div class="flex justify-end pt-2 gap-2">
          <UButton
            color="neutral"
            variant="outline"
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
            :disabled="!timeForm.date"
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
  </UiSaveModal>

  <UiSaveModal
    v-if="showTssModal"
    v-model:open="showTssModal"
    :saving="updatingTss"
    :title="t('detail_tss_title')"
    :description="t('detail_tss_desc')"
  >
    <template #body>
      <div class="flex flex-col gap-5">
        <div class="w-full">
          <label class="block text-sm font-medium mb-1.5 text-default">{{
            t('detail_planned_tss')
          }}</label>
          <UInput
            v-model.number="tssForm.tss"
            :aria-label="t('detail_planned_tss')"
            type="number"
            min="0"
            step="1"
            class="w-full"
          />
          <p class="mt-2 text-xs text-muted">
            {{ t('detail_tss_help') }}
          </p>
        </div>

        <div class="flex justify-end pt-2 gap-2">
          <UButton
            color="neutral"
            variant="outline"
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
  </UiSaveModal>

  <UModal
    v-if="showStructureModal"
    v-model:open="showStructureModal"
    :dismissible="!isSavingStructure"
    :close="!isSavingStructure"
    :title="t('detail_structure_title')"
    :description="t('detail_structure_desc')"
    :ui="{ content: 'sm:max-w-2xl' }"
  >
    <template #body>
      <div class="flex flex-col gap-4">
        <div class="bg-elevated p-3 rounded-lg text-xs text-default">
          <p class="font-semibold mb-1">{{ t('detail_format_tips') }}</p>
          <ul class="list-disc list-inside space-y-0.5 opacity-80">
            <li>{{ t('detail_tip_duration') }}</li>
            <li>{{ t('detail_tip_name') }}</li>
            <li>{{ t('detail_tip_repeats') }}</li>
            <li>{{ t('detail_tip_units') }}</li>
          </ul>
        </div>

        <UTextarea
          v-model="structureText"
          :aria-label="t('detail_structure_title')"
          :placeholder="STRUCTURE_TEXT_EXAMPLE"
          :disabled="isLoadingStructureText || isSavingStructure"
          :rows="12"
          autofocus
          class="font-mono text-sm"
        />

        <div class="flex justify-end pt-2 gap-2">
          <UButton
            color="neutral"
            variant="outline"
            :disabled="isSavingStructure"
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
            :disabled="isLoadingStructureText || !structureText.trim()"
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
    v-model:open="showStructureChangedModal"
    :title="t('detail_structure_changed_title')"
    :description="t('detail_structure_changed_desc')"
  >
    <template #footer>
      <div class="flex w-full justify-end gap-2">
        <UButton
          color="neutral"
          variant="outline"
          @click="
            () => {
              showStructureChangedModal = false
            }
          "
          >{{ t('detail_structure_changed_keep') }}</UButton
        >
        <UButton
          color="primary"
          @click="
            () => {
              void reloadChangedStructure()
            }
          "
          >{{ t('detail_structure_changed_reload') }}</UButton
        >
      </div>
    </template>
  </UModal>

  <UModal
    :open="showGenerationWarningModal"
    :title="t('detail_check_targets_title')"
    :description="t('detail_check_targets_desc')"
    @update:open="(open: boolean) => !open && leaveGenerationWarning()"
  >
    <template #body>
      <div class="space-y-4">
        <UAlert
          color="warning"
          variant="soft"
          icon="i-ph-warning-bold"
          :title="t('detail_can_continue')"
          :description="t('detail_warning_only')"
        />

        <div class="rounded-xl bg-warning/5 p-4">
          <div class="text-sm font-semibold text-highlighted">
            {{ generationWarningTitle }}
          </div>
          <div class="mt-3 space-y-2">
            <p
              v-for="issue in generationWarningIssues"
              :key="issue"
              class="text-sm leading-relaxed text-default"
            >
              {{ issue }}
            </p>
          </div>
        </div>
      </div>
    </template>

    <template #footer>
      <div class="flex justify-end gap-2">
        <UButton color="neutral" variant="ghost" @click="leaveGenerationWarning()">
          {{ t('detail_go_back') }}
        </UButton>
        <UButton
          to="/profile/settings?tab=sports"
          color="neutral"
          variant="outline"
          icon="i-ph-arrow-square-out-bold"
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
  import { createWorkoutLibrarySaver } from '~/utils/workout-library-copy'
  import { useVisiblePolling } from '~/composables/useVisiblePolling'
  import { useEnumLabel } from '~/composables/useEnumLabel'
  import { weekFocus } from '~/utils/week-focus'
  import WorkoutChart from '~/components/workouts/WorkoutChart.vue'
  import WorkoutMessagesTimeline from '~/components/workouts/WorkoutMessagesTimeline.vue'
  import WorkoutStepsEditor from '~/components/workouts/planned/WorkoutStepsEditor.vue'
  import { useDebounceFn, useResizeObserver } from '@vueuse/core'
  import RideView from '~/components/workouts/planned/RideView.vue'
  import RunView from '~/components/workouts/planned/RunView.vue'
  import SwimView from '~/components/workouts/planned/SwimView.vue'
  import StrengthView from '~/components/workouts/planned/StrengthView.vue'
  import TriggerMonitorButton from '~/components/dashboard/TriggerMonitorButton.vue'
  import { compareStructuredWorkouts } from '#shared/workout-structure-diff'
  import { getStructuredWorkoutStepDurationSec } from '#shared/planned-step-scaling'
  import { useTranslate } from '@tolgee/vue'
  import { ACTIVE_STATUSES } from '~/utils/user-runs-client'
  import { downloadFile } from '~/utils/download-file'
  import {
    isRideOnlyExportType,
    validateCanonicalForDestination
  } from '#shared/workout-support-matrix'
  import { isSkippedWorkout } from '~/utils/today-answer'
  import { formatCompactDuration } from '~/utils/duration'
  import { plannedWorkoutView } from '~/utils/planned-workout-view'
  import { pendingSyncTextKey } from '~/utils/planned-workout-sync'
  import { confirmStructureDiscard, hasStructureDraft } from '~/utils/structure-draft'

  const { activityTypeLabel } = useEnumLabel()
  const { serverError, errorText, serverText } = useServerMessage()
  const { t: tCommon } = useTranslate('common')
  const { t: tWorkout } = useTranslate('workout')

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

  const loading = usePageLoading(`planned:${route.params.id}`)
  const fetchPage = usePageFetch()
  const generating = ref(false)
  const adjusting = ref(false)
  const generatingMessages = ref(false)
  /** Only while the request runs: the job behind it must not lock a dialog that is opened again. */
  const submittingMessages = ref(false)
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
  const activeStepsTab = ref<'view' | 'edit'>('view')
  const workoutView = computed(() =>
    plannedWorkoutView(workout.value?.type, workout.value?.structuredWorkout)
  )
  const isStrengthWorkout = computed(() => workoutView.value === 'strength')
  // The strength editor also starts from nothing.
  const isBuildingByHand = computed(
    () => isStrengthWorkout.value && activeStepsTab.value === 'edit'
  )
  const workoutViewComponent = computed(
    () =>
      ({ strength: StrengthView, run: RunView, swim: SwimView, ride: RideView })[workoutView.value]
  )
  const isNote = computed(() =>
    [workout.value?.type, workout.value?.category].some((kind) => kind === 'Note')
  )
  const isSkipped = computed(() => Boolean(workout.value && isSkippedWorkout(workout.value)))
  const linkedActivities = computed<any[]>(() => workout.value?.completedWorkouts || [])
  /**
   * The workout as it was when its editor opened. A refresh in the background must not replace the
   * athlete's edits, and the save has to name the revision those edits started from.
   */
  const editedWorkout = shallowRef<any>(null)
  const adjustForm = reactive({
    durationMinutes: 60,
    intensity: 'moderate',
    feedback: ''
  })
  const timeForm = reactive({
    date: '',
    startTime: ''
  })
  /** The schedule that the form was opened with. */
  const seenSchedule = { date: '', startTime: '' }
  const tssForm = reactive({
    tss: 0
  })
  const messageForm = reactive({
    tone: 'Motivational',
    context: ''
  })
  const workout = usePageState<any>(`planned:${route.params.id}:workout`, () => null)
  const { previousWorkout, nextWorkout, refreshNeighbors } = usePlannedWorkoutNeighbors(
    computed(() => workout.value?.id)
  )
  const loadError = ref<{ statusCode?: number; message?: string } | null>(null)
  const userFtp = usePageState<number | undefined>(
    `planned:${route.params.id}:userFtp`,
    () => undefined
  )
  const llmUsageId = usePageState<string | undefined>(
    `planned:${route.params.id}:llmUsageId`,
    () => undefined
  )
  const initialFeedback = usePageState<string | null>(
    `planned:${route.params.id}:initialFeedback`,
    () => null
  )
  const initialFeedbackText = usePageState<string | null>(
    `planned:${route.params.id}:initialFeedbackText`,
    () => null
  )
  const dayNutrition = usePageState<any>(`planned:${route.params.id}:dayNutrition`, () => null)
  const nutritionSettings = usePageState<any>(
    `planned:${route.params.id}:nutritionSettings`,
    () => null
  )
  /** `undefined` until the fueling endpoint has answered. */
  const workoutFuelingPlan = usePageState<any>(
    `planned:${route.params.id}:workoutFuelingPlan`,
    () => undefined
  )
  const sportSettings = usePageState<any>(`planned:${route.params.id}:sportSettings`, () => null)
  const settingsStaleness = usePageState<any>(
    `planned:${route.params.id}:settingsStaleness`,
    () => null
  )
  const structureGenerationInFlight = usePageState(
    `planned:${route.params.id}:structureGenerationInFlight`,
    () => false
  )
  const workoutHasRenderableStructure = usePageState(
    `planned:${route.params.id}:workoutHasRenderableStructure`,
    () => true
  )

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
      reps: 'detail_field_reps',
      missing_local: 'detail_field_missing_local',
      missing_remote: 'detail_field_missing_remote'
    }
    return keys[field] ? t.value(keys[field]) : field
  }

  const publishBlockedReason = computed(() => {
    if (!workout.value) return null
    if (workout.value.completionStatus === 'SKIPPED') {
      return t.value('detail_blocked_skipped')
    }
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

  const resolvingConflict = ref(false)
  const updatingFuelingStrategy = ref(false)
  const savingToLibrary = ref(false)

  const fuelingPlan = computed(() => {
    if (isSkipped.value || isNote.value) return null
    // The endpoint speaks for this session, also when it says that there is nothing to eat
    if (workoutFuelingPlan.value !== undefined) return workoutFuelingPlan.value

    const dayPlan = dayNutrition.value?.fuelingPlan
    if (!dayPlan) return null

    const workoutId = workout.value?.id
    const windows = Array.isArray(dayPlan.windows) ? dayPlan.windows : []

    // Pre/post windows can serve a whole block of back-to-back sessions, so match on the full id
    // list when the plan provides one. Matching only plannedWorkoutId drops the shared pre window
    // from every session in the block except the first.
    const matchedWindows = windows.filter((w: any) => {
      const ids = Array.isArray(w?.plannedWorkoutIds) ? w.plannedWorkoutIds : []
      return ids.includes(workoutId) || w?.plannedWorkoutId === workoutId
    })
    if (matchedWindows.length === 0) return null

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
  const structurePolling = useVisiblePolling()

  function isWaitingForStructure() {
    return Boolean(
      workout.value?.id &&
      (generating.value ||
        adjusting.value ||
        structureGenerationInFlight.value ||
        activeStructureRun.value)
    )
  }

  /** Shows what a structure job left behind, once it has ended. */
  async function refreshWorkoutAfterStructureJob() {
    structurePolling.stop()
    generating.value = false
    adjusting.value = false
    structureGenerationInFlight.value = false
    await fetchWorkout({ silent: true })
    // A newer job may have replaced the one that ended.
    showActiveStructureRun()
    await fetchWorkoutNutrition()
  }

  function startStructurePolling() {
    if (structurePolling.isActive() || !workout.value?.id) return

    let structurePollStartedAt = Date.now()
    structurePolling.start(async (resumed) => {
      if (!workout.value?.id) {
        structurePolling.stop()
        return
      }

      if (resumed) structurePollStartedAt = Date.now()
      if (Date.now() - structurePollStartedAt > STRUCTURE_POLL_TIMEOUT_MS) {
        generating.value = false
        adjusting.value = false
        structurePolling.stop()
        return
      }

      await fetchWorkout({ silent: true })

      // The old steps stay until the job has saved new ones, so they say nothing about its end.
      if (
        structurePolling.isActive() &&
        !structureGenerationInFlight.value &&
        !activeStructureRun.value
      ) {
        await refreshWorkoutAfterStructureJob()
      }
    }, STRUCTURE_POLL_INTERVAL_MS)
  }

  /** Goes on showing a generation that was already running when the workout was loaded. */
  function followStructureGeneration() {
    if (structureGenerationInFlight.value && !workout.value?.structuredWorkout) {
      generating.value = true
    }
    ensureStructurePolling()
  }

  function ensureStructurePolling() {
    if (isWaitingForStructure()) {
      startStructurePolling()
    }
  }

  function isRunForWorkout(run: { tags?: string[] }, workoutId?: string | null) {
    return (
      !!workoutId && Array.isArray(run.tags) && run.tags.includes(`planned-workout:${workoutId}`)
    )
  }

  function isStructureRunForWorkout(
    run: { taskIdentifier?: string; tags?: string[] },
    workoutId?: string | null
  ) {
    return (
      STRUCTURE_TASK_IDENTIFIERS.has(run.taskIdentifier || '') && isRunForWorkout(run, workoutId)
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
          reason: 'quota_exceeded'
        })
      })()
      return true
    }

    if (error.statusCode === 403 || error.message?.toLowerCase().includes('upgrade to pro')) {
      upgradeModal.show({
        title: t.value('detail_pro_feature'),
        featureTitle,
        featureDescription,
        recommendedTier: 'pro'
      })
      return true
    }
    return false
  }

  const userStore = useUserStore()
  const integrationStore = useIntegrationStore()
  const nutritionEnabled = computed(
    () =>
      userStore.profile?.nutritionTrackingEnabled !== false &&
      userStore.user?.nutritionTrackingEnabled !== false
  )

  // Share functionality
  const isShareModalOpen = ref(false)
  const shareExpiryValue = ref('2592000')

  const { shareLink, generatingShareLink, generateShareLink, stopSharing } = useResourceShare(
    'PLANNED_WORKOUT',
    computed(() => workout.value?.id)
  )
  const publishing = ref(false)
  const publishingGarminTraining = ref(false)
  const publishingGarminCourse = ref(false)
  const publishingRouvy = ref(false)
  const garminConnected = computed(() =>
    Boolean(
      integrationStore.integrationStatus?.integrations?.some(
        (integration: any) => integration.provider === 'garmin'
      )
    )
  )
  const rouvyConnected = computed(() =>
    Boolean(
      integrationStore.integrationStatus?.integrations?.some(
        (integration: any) => integration.provider === 'rouvy'
      )
    )
  )
  const isRideExport = computed(() => isRideOnlyExportType(workout.value?.type))
  /** Files and watches take steps only, so a list of exercises cannot go there. */
  function canExport(destination: 'zwo' | 'fit' | 'garmin' | 'rouvy') {
    if (['zwo', 'rouvy'].includes(destination) && !isRideExport.value) return false
    return !validateCanonicalForDestination(
      workout.value?.structuredWorkout || {},
      workout.value?.type,
      destination
    ).some(({ path }) => path === 'exercises' || path === 'blocks')
  }
  const garminOffered = computed(() => garminConnected.value && canExport('garmin'))
  const rouvyOffered = computed(() => rouvyConnected.value && canExport('rouvy'))
  const publishModalTitle = computed(() => {
    if (garminOffered.value || rouvyOffered.value) return t.value('detail_publish_workout')
    return isLocalWorkout.value
      ? t.value('detail_publish_intervals')
      : t.value('detail_update_intervals')
  })
  const hasMultiplePublishDestinations = computed(() => garminOffered.value || rouvyOffered.value)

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
  const STRUCTURE_TEXT_EXAMPLE =
    '- Warmup 10m 50%\n\n4x\n  - 1m 100%\n  - 1m 50%\n\n- Cooldown 5m 40%'
  const structureText = ref('')
  const structureTextRevision = ref<number>()
  const isLoadingStructureText = ref(false)
  let structureTextRequest = 0
  const showStructureChangedModal = ref(false)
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

    if (workout.value) {
      if (isLocalWorkout.value && !isNote.value) {
        items.push({
          label: t.value('detail_chat'),
          icon: 'i-ph-chat-circle-dots-bold',
          onSelect: () => {
            chatAboutWorkout()
          }
        })
      } else if (!isNote.value) {
        items.push({
          label: t.value('detail_update'),
          icon: 'i-ph-arrows-clockwise-bold',
          disabled: !canPublishWorkout.value,
          onSelect: () => {
            openPublishModal()
          }
        })
      }
      if (!isNote.value) {
        items.push({
          label: t.value('detail_save_library'),
          icon: 'i-ph-bookmark-simple-bold',
          disabled: savingToLibrary.value,
          onSelect: () => {
            saveToLibrary()
          }
        })
      }
    }

    if (workout.value?.completed && !linkedActivities.value.length) {
      items.push({
        label: t.value('modal_undo_done'),
        icon: 'i-ph-arrow-counter-clockwise-bold',
        onSelect: () => {
          void undoCompletion()
        }
      })
    }

    // Edit Structure action
    if (workout.value && !isNote.value) {
      items.push({
        label: t.value('detail_menu_edit_structure'),
        onSelect: () => {
          // The text editor writes intervals, which would replace the exercises.
          if (isStrengthWorkout.value) activeStepsTab.value = 'edit'
          else editStructure()
        }
      })
    }

    // Download action
    if (
      workout.value?.structuredWorkout &&
      !isNote.value &&
      (canExport('fit') || canExport('zwo'))
    ) {
      items.push({
        label: t.value('detail_menu_download'),
        onSelect: () => {
          showDownloadModal.value = true
        }
      })
    }

    // Eject action
    if (workout.value?.trainingWeekId) {
      items.push({
        label: t.value('detail_eject_title'),
        onSelect: () => {
          showEjectModal.value = true
        }
      })
    }

    // Share action
    if (workout.value) {
      items.push({
        label: t.value('detail_share_title'),
        onSelect: () => {
          isShareModalOpen.value = true
        }
      })
    }

    // Delete action (always last, potentially in a separate group if we wanted)
    if (workout.value) {
      items.push({
        label: t.value('detail_menu_delete'),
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
    if (!isRunForWorkout(run, workout.value?.id)) return

    await fetchWorkout({ silent: true })
    generatingMessages.value = false
    if (run.resultUnknown) return
    if (run.output?.success === false) {
      if (run.output.reason === 'QUOTA_EXCEEDED') await showMessagesPaywall()
      else showMessagesFailure()
      return
    }
    toast.add({
      title: t.value('detail_messages_ready'),
      description: t.value('detail_messages_ready_desc'),
      color: 'success',
      icon: 'i-ph-chat-dots-bold'
    })
  })

  onTaskFailed(
    'generate-workout-messages',
    (run) => {
      if (!isRunForWorkout(run, workout.value?.id)) return
      generatingMessages.value = false
      showMessagesFailure()
    },
    { statuses: [...STRUCTURE_TERMINAL_FAILURE_STATUSES] }
  )

  async function showMessagesPaywall() {
    const { showQuotaPaywall } = useQuotaPaywall()
    await showQuotaPaywall({ operation: 'generate_workout_messages', reason: 'quota_exceeded' })
  }

  function showMessagesFailure(description?: string) {
    toast.add({
      title: t.value('detail_generation_failed'),
      description: description || t.value('detail_toast_messages_failed'),
      color: 'error'
    })
  }

  /** A job can end normally without a new structure. Returns true, and says why, when it did. */
  function reportStructureJobWithoutResult(output: any, failedTitle: string) {
    if (output?.stale) {
      toast.add({
        title: t.value('detail_job_replaced'),
        description: t.value('detail_job_replaced_desc'),
        color: 'info'
      })
      return true
    }
    if (output?.skipped || output?.reason === 'FREE_TIER_LIMIT') {
      toast.add({
        title: t.value('detail_generation_skipped'),
        description:
          output.reason === 'FREE_TIER_LIMIT'
            ? t.value('detail_free_limit')
            : output.message || t.value('detail_free_limit'),
        color: 'warning',
        icon: 'i-ph-warning-bold'
      })
      return true
    }
    if (output?.success !== false) return false
    if (output.reason === 'QUOTA_EXCEEDED') {
      handleQuotaError(
        { statusCode: 429, message: t.value('detail_quota_exceeded') },
        t.value('detail_structured_generation'),
        t.value('detail_quota_desc')
      )
    } else {
      toast.add({
        title: failedTitle,
        description: output.error || t.value('detail_ai_failed'),
        color: 'error'
      })
    }
    return true
  }

  onTaskCompleted('adjust-structured-workout', async (run) => {
    if (!isStructureRunForWorkout(run, workout.value?.id)) return

    await refreshWorkoutAfterStructureJob()
    if (run.resultUnknown) return
    if (reportStructureJobWithoutResult(run.output, t.value('detail_adjust_failed'))) return
    toast.add({
      title: t.value('detail_adjust_complete'),
      description: t.value('detail_adjust_complete_desc'),
      color: 'success',
      icon: 'i-ph-check-circle-bold'
    })
  })

  onTaskCompleted('generate-structured-workout', async (run) => {
    if (!isStructureRunForWorkout(run, workout.value?.id)) return

    await refreshWorkoutAfterStructureJob()
    if (run.resultUnknown) return
    if (reportStructureJobWithoutResult(run.output, t.value('detail_generation_failed'))) return
    toast.add({
      title: t.value('detail_structure_generated'),
      description: t.value('detail_structure_ready'),
      color: 'success',
      icon: 'i-ph-check-circle-bold'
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

  watch(runs, (newRuns) => {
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
  })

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

  const descriptionElement = ref<HTMLElement | null>(null)
  const descriptionTooLong = ref(false)
  function measureDescription() {
    const element = descriptionElement.value
    // Without the clamp nothing is cut off, so the last answer stands.
    if (!element || showFullDescription.value) return
    descriptionTooLong.value = element.scrollHeight > element.clientHeight
  }
  useResizeObserver(descriptionElement, measureDescription)
  watch(
    [descriptionElement, showFullDescription, () => workout.value?.description],
    measureDescription,
    {
      flush: 'post'
    }
  )

  const trainingContextSummary = computed(() => {
    const week = workout.value?.trainingWeek
    if (!week) return ''

    const planLabel =
      week.block?.plan?.goal?.title || week.block?.plan?.name || t.value('detail_general_plan')
    const blockLabel = week.block?.name || t.value('detail_no_block')
    const weekLabel = week.weekNumber
      ? t.value('detail_week_number', { week: week.weekNumber })
      : null
    const focusLabel = weekFocus(week) || week.block?.primaryFocus || t.value('detail_no_focus')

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

  function showActiveStructureRun() {
    const run = activeStructureRun.value
    if (!run) return false
    adjusting.value = run.taskIdentifier === 'adjust-structured-workout'
    generating.value = !adjusting.value
    startStructurePolling()
    return true
  }

  watch(
    activeStructureRun,
    (_run, previousRun) => {
      if (showActiveStructureRun()) return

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
    return getStructuredWorkoutStepDurationSec(workout.value?.structuredWorkout) || 0
  })

  const displayTss = computed(() => {
    if (workout.value?.tss) return workout.value.tss
    // TSS calculation from structure is complex without user FTP, so we might just leave it 0 or try to estimate
    // For now, just return 0 if null
    return 0
  })

  const workoutKpis = computed(() => {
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
        unit: ''
      },
      {
        label: t.value('detail_kpi_stress'),
        actual: tss,
        unit: '',
        editable: true,
        onEdit: openTssModal
      },
      {
        label: t.value('detail_intensity'),
        actual: intensityPct,
        unit: '%'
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
    const { wasSkippedBeforeDone: _mark, ...generation } =
      workout.value?.lastGenerationContext ?? {}
    const context: any = Object.keys(generation).length > 0 ? generation : null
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

  async function deleteWorkout() {
    if (!workout.value?.id) return
    deleting.value = true
    try {
      const response: any = await ($fetch as any)(`/api/planned-workouts/${workout.value.id}`, {
        method: 'DELETE'
      })
      const pending = response?.syncStatus === 'pending'
      toast.add({
        title: t.value('detail_toast_deleted'),
        description: t.value(pending ? 'toast_removal_pending_desc' : 'detail_toast_deleted_desc'),
        color: pending ? 'warning' : 'success'
      })
      showDeleteModal.value = false
      hasStructureDraft.value = false
      router.push('/activities') // Or wherever appropriate
    } catch (error: any) {
      toast.add({
        title: t.value('detail_toast_delete_failed'),
        description: serverError(error) || t.value('detail_toast_delete_failed_desc'),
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
        // The answer is the bare record: keep the loaded plan and linked workouts
        Object.assign(workout.value, response.workout)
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
        description: serverError(error) || t.value('detail_toast_publish_intervals_failed'),
        color: 'error'
      })
    } finally {
      publishing.value = false
    }
  }

  async function fetchIntegrationStatus() {
    if (integrationStore.integrationStatus) return
    try {
      await integrationStore.fetchStatus()
    } catch (error) {
      console.error('Failed to fetch integration status', error)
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
        // The answer is the bare record: keep the loaded plan and linked workouts
        Object.assign(workout.value, response.workout)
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
        description: serverError(error) || t.value('detail_toast_publish_rouvy_failed'),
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
          description: response.warnings
            ? response.message
            : destination === 'training'
              ? t.value('detail_toast_published_garmin')
              : t.value('detail_toast_published_course'),
          color: response.warnings?.settings_staleness?.stale ? 'warning' : 'success'
        })
      }
    } catch (error: any) {
      console.error('Failed to publish workout to Garmin:', error)
      toast.add({
        title: t.value('detail_toast_publish_failed'),
        description: serverError(error) || t.value('detail_toast_publish_garmin_failed'),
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
        description: serverError(error) || t.value('detail_toast_eject_error'),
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
        description: serverText(error?.message || t.value('detail_toast_download_failed_desc')),
        color: 'error'
      })
    }
  }

  /** Asks what to do with edits of an outdated structure. False for any other error. */
  function askAboutChangedStructure(error: any) {
    if (error?.data?.data?.code !== 'structure_changed') return false
    showStructureChangedModal.value = true
    return true
  }

  async function reloadChangedStructure() {
    showStructureChangedModal.value = false
    if (showStructureModal.value) {
      await Promise.all([fetchWorkout({ silent: true }), editStructure()])
    } else {
      await fetchWorkout()
    }
  }

  /** Tells the server which description lines the athlete changed above the steps. */
  let openedStructureText = ''

  async function editStructure() {
    if (!workout.value) return
    const request = ++structureTextRequest
    structureText.value = ''
    structureTextRevision.value = undefined
    isLoadingStructureText.value = true
    showStructureModal.value = true
    try {
      const response = (await ($fetch as any)(
        `/api/workouts/planned/${workout.value.id}/intervals-preview`,
        { query: { for: 'editor' } }
      )) as { intervalsDescription: string; structureRevision?: number }
      if (request !== structureTextRequest) return
      structureText.value = response?.intervalsDescription || ''
      openedStructureText = structureText.value
      structureTextRevision.value = response?.structureRevision
      isLoadingStructureText.value = false
    } catch (error: any) {
      if (request !== structureTextRequest) return
      // An empty editor would replace the structure that could not be shown.
      showStructureModal.value = false
      toast.add({
        title: t.value('detail_toast_preview_failed'),
        description: serverError(error) || t.value('detail_toast_preview_failed_desc'),
        color: 'error'
      })
    }
  }

  /** A change can be saved here while Intervals.icu still has to get it. */
  function showSaved(response: any, titleKey: string, descriptionKey: string) {
    const pendingKey = pendingSyncTextKey(response)
    toast.add({
      title: t.value(titleKey),
      description: t.value(pendingKey ?? descriptionKey),
      color: pendingKey ? 'warning' : 'success'
    })
  }

  async function saveStructure() {
    if (!workout.value?.id || isSavingStructure.value) return
    isSavingStructure.value = true
    try {
      const response = await ($fetch as any)(
        `/api/workouts/planned/${workout.value.id}/structure`,
        {
          method: 'PATCH',
          // The dialog cannot be closed while it saves
          timeout: 60_000,
          body: {
            text: structureText.value,
            openedText: openedStructureText,
            structureRevision: structureTextRevision.value
          }
        }
      )
      showSaved(response, 'detail_toast_structure_updated', 'detail_toast_structure_updated_desc')
      showStructureModal.value = false
      // Refresh workout data
      await Promise.all([fetchWorkout(), fetchIntegrationStatus()])
    } catch (error: any) {
      if (askAboutChangedStructure(error)) return
      toast.add({
        title: t.value('detail_toast_update_failed'),
        description: serverError(error) || t.value('detail_toast_structure_update_failed'),
        color: 'error'
      })
    } finally {
      isSavingStructure.value = false
    }
  }

  watch(
    activeStepsTab,
    (tab) => {
      editedWorkout.value = tab === 'edit' ? workout.value : null
    },
    { flush: 'sync' }
  )

  async function handleSaveStructure(payload: any) {
    if (!workout.value?.id || isSavingStructure.value) return
    isSavingStructure.value = true
    try {
      const response = await ($fetch as any)(
        `/api/workouts/planned/${workout.value.id}/structure`,
        {
          method: 'PATCH',
          // The editor is locked while it saves
          timeout: 60_000,
          body: {
            ...(isStrengthWorkout.value ? payload : { steps: payload }),
            structureRevision: (editedWorkout.value || workout.value).structureRevision
          }
        }
      )
      showSaved(response, 'detail_toast_structure_updated', 'detail_toast_changes_saved')
      activeStepsTab.value = 'view'
      await fetchWorkout()
    } catch (error: any) {
      if (askAboutChangedStructure(error)) return
      toast.add({
        title: t.value('detail_toast_save_failed'),
        description: serverError(error) || t.value('detail_toast_save_failed_desc'),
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

  let latestWorkoutRequest = 0
  // Background loads share the request above, so their order is kept apart.
  let sentWorkoutFetches = 0
  let shownWorkoutFetch = 0
  let latestNutritionRequest = 0

  /** Nutrition for the workout date. */
  async function fetchWorkoutNutrition(
    requestId = latestWorkoutRequest,
    prefetched?: {
      settingsPromise?: Promise<any>
      fuelingPromise?: Promise<any>
    }
  ) {
    if (!nutritionEnabled.value || !workout.value?.date) return
    const nutritionRequest = ++latestNutritionRequest
    try {
      const dateStr = formatDateUTC(new Date(workout.value.date), 'yyyy-MM-dd')
      const [nData, sData, wFueling] = (await Promise.all([
        fetchPage(`/api/nutrition/${dateStr}`).catch(() => null),
        prefetched?.settingsPromise ?? fetchPage('/api/profile/nutrition').catch(() => null),
        prefetched?.fuelingPromise ??
          fetchPage(`/api/workouts/planned/${workout.value.id}/fueling`).catch(() => null)
      ])) as [any, any, any]

      if (requestId !== latestWorkoutRequest || nutritionRequest !== latestNutritionRequest) return

      if (nData) {
        dayNutrition.value = nData
      }
      if (sData) {
        nutritionSettings.value = sData.settings
      }
      // A failed request keeps what is shown
      if (wFueling) workoutFuelingPlan.value = wFueling.fuelingPlan || null
    } catch (e) {
      console.error('Failed to fetch nutrition or settings for workout date', e)
    }
  }

  /** After a change of the schedule, what is shown belongs to the old time. */
  function reloadWorkoutNutrition() {
    workoutFuelingPlan.value = undefined
    dayNutrition.value = null
    void fetchWorkoutNutrition()
  }

  async function fetchWorkout(options: { silent?: boolean } = {}) {
    const workoutId = route.params.id
    const requestId = options.silent ? latestWorkoutRequest : ++latestWorkoutRequest
    const sent = ++sentWorkoutFetches

    if (!options.silent) {
      loading.value = true
      loadError.value = null
      // Someone who comes back sees what was there until the new answers arrive
      if (workout.value?.id !== workoutId) {
        workoutFuelingPlan.value = undefined
        dayNutrition.value = null
        nutritionSettings.value = null
      }
    }

    // Start workout-independent nutrition/fueling lookups in parallel with the workout itself
    // without blocking the main page skeleton on them.
    const settingsPromise =
      !options.silent && nutritionEnabled.value
        ? fetchPage('/api/profile/nutrition').catch(() => null)
        : undefined
    const fuelingPromise =
      !options.silent && nutritionEnabled.value
        ? fetchPage(`/api/workouts/planned/${workoutId}/fueling`).catch(() => null)
        : undefined

    try {
      const data: any = await fetchPage(`/api/workouts/planned/${workoutId}`)
      // Also in the background: the page may show another workout by now.
      if (requestId !== latestWorkoutRequest) return
      // A slow answer can be older than what is already shown.
      const isOutdated = sent < shownWorkoutFetch
      if (isOutdated && options.silent) return
      if (!isOutdated) {
        shownWorkoutFetch = sent
        workout.value = data.workout
        userFtp.value = data.userFtp
        llmUsageId.value = data.llmUsageId
        initialFeedback.value = data.initialFeedback
        initialFeedbackText.value = data.initialFeedbackText
        sportSettings.value = data.sportSettings
        settingsStaleness.value = data.settingsStaleness
        structureGenerationInFlight.value = Boolean(data.structureGenerationInFlight)
        workoutHasRenderableStructure.value = data.hasRenderableStructure !== false
      }
      if (workout.value) loadError.value = null
      // The page was cleared for this load, so the editor starts again from the new workout.
      if (!options.silent && editedWorkout.value) editedWorkout.value = workout.value

      if (!options.silent) {
        const nutrition = fetchWorkoutNutrition(requestId, { settingsPromise, fuelingPromise })
        if (import.meta.server) await nutrition
        // Both at once when it answers soon, so nothing moves under the reader
        else await withinGrace(nutrition)
        if (requestId !== latestWorkoutRequest) return
      }

      if (!options.silent) showFullDescription.value = false

      if (import.meta.client) followStructureGeneration()
    } catch (error) {
      if (import.meta.server) throw error
      console.error('Failed to fetch workout', error)
      const statusCode = (error as any)?.statusCode || (error as any)?.data?.statusCode
      // A background load that fails keeps the page, unless the workout is gone.
      if (options.silent && workout.value && statusCode !== 404) return
      if (requestId !== latestWorkoutRequest || sent < shownWorkoutFetch) return
      // Gone for good: an earlier answer that is still on its way must not bring it back
      if (statusCode === 404) shownWorkoutFetch = sent
      workout.value = null
      const message = errorText(error)
      loadError.value = { statusCode, message }
    } finally {
      if (!options.silent && requestId === latestWorkoutRequest) {
        loading.value = false
      }
    }
  }

  // An import or a new plan saves many sessions one after the other, and each load is expensive
  const refreshWorkoutNutrition = useDebounceFn(
    // A page that is loading gets its fueling by itself
    () => (loading.value ? undefined : fetchWorkoutNutrition()),
    2000,
    { maxWait: 15000 }
  )

  /** Follows a change made elsewhere, such as a move on another device. */
  async function refreshChangedWorkout() {
    const before = workout.value
    if (!before) return
    await fetchWorkout({ silent: true })
    const after = workout.value
    if (!after || after.id !== before.id) return
    if (after.date === before.date && after.startTime === before.startTime) {
      // Duration, load or the other sessions of the day can have changed
      void refreshWorkoutNutrition()
      return
    }
    reloadWorkoutNutrition()
  }

  useActivityRealtime(refreshChangedWorkout, (event) => {
    if (event.entityType === 'planned_workout') return event.entityId === route.params.id
    return event.entityType !== 'calendar_note'
  })
  // Other planned sessions of the day share its fueling; bulk changes reload it above
  useActivityRealtime(
    async () => {
      await refreshWorkoutNutrition()
    },
    (event) => event.entityType === 'planned_workout' && event.entityId !== route.params.id
  )
  // A change of any other session can change which ones come before and after this one
  useActivityRealtime(
    refreshNeighbors,
    (event) => event.entityType === 'planned_workout' || event.entityType === 'bulk'
  )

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
    if (!workout.value?.id || resolvingConflict.value) return
    resolvingConflict.value = true
    try {
      const response = await $fetch<any, string & {}>(
        `/api/workouts/planned/${workout.value.id}/conflict`,
        {
          method: 'POST',
          body: {
            resolution,
            structureRevision: workout.value.structureRevision,
            remoteStructureHash: workout.value.remoteStructureHash
          }
        }
      )
      if (response?.success === false) {
        toast.add({
          title: t.value('detail_generation_failed'),
          description: t.value('detail_toast_generate_failed'),
          color: 'error'
        })
        return
      }
      toast.add({
        title:
          resolution === 'regenerate'
            ? t.value('detail_toast_regeneration_started')
            : t.value('detail_toast_conflict_resolved'),
        color: 'success'
      })
      await fetchWorkout()
    } catch (error: any) {
      const isOutdated = error?.data?.data?.code === 'structure_changed'
      toast.add({
        title: t.value('detail_toast_conflict_failed'),
        description: isOutdated
          ? t.value('detail_conflict_changed')
          : errorText(error) || tCommon.value('please_try_again'),
        color: 'error'
      })
      if (isOutdated) await fetchWorkout()
    } finally {
      resolvingConflict.value = false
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
      viewPreviewError.value = serverError(error) || t.value('detail_preview_load_failed')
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
    Object.assign(seenSchedule, timeForm)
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
        timeout: 60_000,
        body: {
          date: timeForm.date,
          startTime: timeForm.startTime,
          sourceDate: seenSchedule.date || undefined,
          sourceStartTime: seenSchedule.startTime
        }
      })) as { workout?: any; syncStatus?: string }
      workout.value.date = response?.workout?.date || workout.value.date
      workout.value.startTime = response?.workout?.startTime || timeForm.startTime
      reloadWorkoutNutrition()
      showSaved(response, 'detail_toast_schedule_updated', 'detail_toast_schedule_updated_desc')
      showTimeModal.value = false
      // The move can also change its week, its neighbours and its state.
      await Promise.all([fetchWorkout({ silent: true }), refreshNeighbors()])
    } catch (error: any) {
      toast.add({
        title: t.value('detail_toast_update_failed'),
        description: serverError(error) || t.value('detail_toast_schedule_failed'),
        color: 'error'
      })
      // The page is out of date, so another try from it would fail as well.
      if (error?.statusCode === 409) {
        showTimeModal.value = false
        await Promise.all([fetchWorkout({ silent: true }), refreshNeighbors()])
        reloadWorkoutNutrition()
      }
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
        timeout: 60_000,
        body: { tss: nextTss }
      })) as { workout?: any; syncStatus?: string }

      const { tss, syncStatus, syncError, syncConflict } = response?.workout || {}
      Object.assign(workout.value, {
        tss: tss ?? nextTss,
        ...(syncStatus && { syncStatus, syncError, syncConflict })
      })
      showSaved(response, 'detail_toast_tss_updated', 'detail_toast_tss_updated_desc')
      showTssModal.value = false
    } catch (error: any) {
      toast.add({
        title: t.value('detail_toast_update_failed'),
        description: serverError(error) || t.value('detail_toast_tss_failed'),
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
    submittingMessages.value = true
    try {
      await ($fetch as any)(`/api/workouts/planned/${route.params.id}/messages`, {
        method: 'POST',
        timeout: 60_000,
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
      if ((error?.statusCode ?? error?.status) === 429) {
        await showMessagesPaywall()
        return
      }
      showMessagesFailure(serverError(error))
    } finally {
      submittingMessages.value = false
    }
  }

  async function submitAdjustment() {
    const warnings = buildGenerationWarnings()
    generationWarningIssues.value = warnings

    if (warnings.length > 0) {
      pendingStructureAction.value = 'adjust'
      // Two dialogs at once: the later one would open behind the first.
      showAdjustModal.value = false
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

  function leaveGenerationWarning() {
    showGenerationWarningModal.value = false
    if (pendingStructureAction.value === 'adjust') showAdjustModal.value = true
    pendingStructureAction.value = null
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
        description: serverError(error) || t.value('detail_toast_generate_failed'),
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
      // After the warning it is closed, and the athlete's text is still in the form.
      showAdjustModal.value = true
      toast.add({
        title: t.value('detail_adjust_failed'),
        description: serverError(error) || t.value('detail_toast_adjust_submit_failed'),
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

  const saveLibraryCopy = createWorkoutLibrarySaver()

  async function saveToLibrary() {
    if (!workout.value || savingToLibrary.value) return

    savingToLibrary.value = true
    try {
      await saveLibraryCopy({
        plannedWorkoutId: workout.value.id,
        title: workout.value.title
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
        description: serverError(error) || t.value('detail_toast_save_library_failed'),
        color: 'error'
      })
    } finally {
      savingToLibrary.value = false
    }
  }

  const activityToUnlink = ref<string | null>(null)
  const unlinkingActivity = ref(false)

  async function unlinkActivity() {
    if (!activityToUnlink.value || unlinkingActivity.value) return
    unlinkingActivity.value = true
    try {
      await ($fetch as any)(`/api/workouts/${activityToUnlink.value}/unlink`, {
        method: 'POST',
        body: { plannedWorkoutId: workout.value?.id }
      })
      toast.add({
        title: tWorkout.value('quick_unlinked'),
        description: tWorkout.value('quick_unlinked_desc'),
        color: 'success'
      })
      activityToUnlink.value = null
      await fetchWorkout({ silent: true })
      await fetchWorkoutNutrition()
    } catch (error: any) {
      toast.add({
        title: tWorkout.value('quick_unlink_failed'),
        description: serverError(error) || tCommon.value('please_try_again'),
        color: 'error'
      })
      // The activity belongs to another planned workout by now
      if (error?.statusCode === 409) {
        activityToUnlink.value = null
        await fetchWorkout({ silent: true })
      }
    } finally {
      unlinkingActivity.value = false
    }
  }

  /** Takes back "Mark as done" of a workout without an activity. */
  async function undoCompletion() {
    if (!workout.value?.id) return
    try {
      await ($fetch as any)(`/api/planned-workouts/${workout.value.id}/reopen`, { method: 'POST' })
    } catch (error: any) {
      toast.add({
        title: t.value('modal_undo_done_failed'),
        description: serverError(error) || tCommon.value('please_try_again'),
        color: 'error'
      })
    }
    await fetchWorkout({ silent: true })
    await fetchWorkoutNutrition()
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
      await fetchWorkout({ silent: true })
      await fetchWorkoutNutrition()

      toast.add({
        title: t.value('detail_toast_strategy_updated'),
        description: t.value('detail_toast_fueling_set', { strategy: strategy.replace('_', ' ') }),
        color: 'success'
      })
    } catch (error: any) {
      toast.add({
        title: t.value('detail_toast_update_failed'),
        description: serverError(error) || t.value('detail_toast_strategy_failed'),
        color: 'error'
      })
    } finally {
      updatingFuelingStrategy.value = false
    }
  }

  function goBack() {
    void goBackOr('/activities')
  }

  onBeforeRouteLeave(() => confirmStructureDiscard())
  onBeforeRouteUpdate((to, from) => to.params.id === from.params.id || confirmStructureDiscard())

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
    if (seconds < 60) return formatCompactDuration(seconds)
    const hours = Math.floor(seconds / 3600)
    const mins = Math.floor((seconds % 3600) / 60)

    if (hours > 0) {
      return mins ? `${hours}h ${mins}m` : `${hours}h`
    }
    return `${mins}m`
  }

  useHead(() => ({
    title: workout.value
      ? t.value('detail_meta_title_named', { title: workout.value.title })
      : t.value('detail_meta_title')
  }))

  onMounted(() => {
    trackWorkoutViewDetail('planned')
    fetchIntegrationStatus()
    followStructureGeneration()
  })
  await usePageLoad(`planned:${route.params.id}`, fetchWorkout)

  watch(
    () => route.params.id,
    (newId, oldId) => {
      if (!newId || newId === oldId) return
      activeStepsTab.value = 'view'
      showStructureModal.value = false
      activityToUnlink.value = null
      structurePolling.stop()
      generating.value = false
      adjusting.value = false
      generatingMessages.value = false
      fetchWorkout()
      fetchIntegrationStatus()
    }
  )
</script>
