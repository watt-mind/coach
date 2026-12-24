<template>
  <ClientOnly>
    <UDashboardPanel id="planned-workout-charts">
      <template #header>
        <UDashboardNavbar>
          <template #leading>
            <div class="flex items-center gap-2">
              <UButton
                color="neutral"
                variant="ghost"
                icon="i-heroicons-arrow-left"
                @click="
                  () => {
                    void navigateTo(`/workouts/planned/${route.params.id}`)
                  }
                "
              >
                {{ t('detail_back') }}
              </UButton>
            </div>
          </template>
          <template #title>
            <span>{{ workout?.title || t('charts_title') }}</span>
          </template>
          <template #right>
            <UButton
              v-if="workout"
              color="neutral"
              variant="outline"
              size="sm"
              icon="i-heroicons-eye"
              @click="
                () => {
                  void openViewModal()
                }
              "
            >
              {{ t('charts_view') }}
            </UButton>
          </template>
        </UDashboardNavbar>
      </template>

      <template #body>
        <div class="max-w-6xl mx-auto w-full p-4 sm:p-6 space-y-6">
          <div v-if="pending" class="space-y-4">
            <USkeleton class="h-10 w-64" />
            <USkeleton class="h-80 w-full rounded-xl" />
            <div class="grid grid-cols-1 md:grid-cols-3 gap-4">
              <USkeleton v-for="i in 3" :key="i" class="h-28 w-full rounded-xl" />
            </div>
          </div>

          <div v-else-if="loadError || !workout" class="text-center py-20 space-y-4">
            <UIcon name="i-heroicons-exclamation-circle" class="w-12 h-12 text-red-500 mx-auto" />
            <h3 class="text-base font-semibold text-highlighted">
              {{
                loadError?.statusCode === 404 || (!loadError && !workout)
                  ? t('charts_not_found')
                  : t('charts_load_failed')
              }}
            </h3>
            <p class="text-sm text-muted max-w-md mx-auto">
              {{
                loadError?.statusCode === 404 || (!loadError && !workout)
                  ? t('detail_missing')
                  : loadError?.message || t('detail_load_error')
              }}
            </p>
            <div class="flex items-center justify-center gap-3">
              <UButton
                v-if="loadError && loadError.statusCode !== 404"
                color="primary"
                @click="
                  () => {
                    void refreshWorkout()
                  }
                "
              >
                {{ t('detail_retry') }}
              </UButton>
              <UButton
                color="neutral"
                variant="outline"
                @click="
                  () => {
                    void navigateTo(`/workouts/planned/${route.params.id}`)
                  }
                "
              >
                {{ t('detail_go_back') }}
              </UButton>
            </div>
          </div>

          <div v-else class="space-y-6">
            <div class="rounded-xl border border-default bg-default p-5">
              <div class="flex items-center justify-between mb-6 pb-4 border-b border-default">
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
                  <div
                    class="px-3 py-2 rounded-lg bg-muted border border-default text-center min-w-[132px]"
                  >
                    <div class="text-xs font-semibold text-primary-500">
                      {{ formatLocalizedDate(workout.date, { weekday: 'long', timeZone: 'UTC' }) }}
                    </div>
                    <div class="text-sm font-semibold text-highlighted">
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

              <div class="flex flex-wrap items-center gap-2 mb-3">
                <UBadge color="neutral" variant="soft" class="font-semibold capitalize">
                  {{ workout.type }}
                </UBadge>
                <UBadge color="primary" variant="subtle" class="font-semibold">
                  {{ t('charts_preference') }} {{ t(`charts_pref_${preference}`) }}
                </UBadge>
                <UBadge color="neutral" variant="subtle" class="font-semibold">
                  {{
                    formatLocalizedDate(workout.date, {
                      weekday: 'long',
                      month: 'long',
                      day: 'numeric',
                      year: 'numeric',
                      timeZone: 'UTC'
                    })
                  }}
                </UBadge>
              </div>

              <h1 class="text-2xl font-bold tracking-tight text-highlighted">
                {{ workout.title }}
              </h1>
              <p v-if="workout.description" class="mt-2 whitespace-pre-wrap text-sm text-muted">
                {{ workout.description }}
              </p>
            </div>

            <div class="rounded-xl border border-default bg-default p-5">
              <div class="mb-4">
                <div class="text-xs font-medium text-muted">
                  {{ t('charts_mini') }}
                </div>
              </div>

              <div class="grid grid-cols-1 md:grid-cols-4 gap-4">
                <div class="rounded-lg border border-default bg-default overflow-hidden">
                  <div class="p-4 border-b border-default">
                    <div class="flex items-center gap-2">
                      <UIcon name="i-heroicons-light-bulb" class="w-5 h-5 text-primary-500" />
                      <div class="text-sm font-semibold">
                        {{ t('charts_recommendation') }}
                      </div>
                    </div>
                  </div>

                  <div class="p-4">
                    <div class="bg-muted/50 p-3 rounded-lg border border-default">
                      <div class="flex items-center justify-between mb-3">
                        <span class="text-xs font-medium text-muted">
                          {{ t('charts_todays_plan') }}
                        </span>
                        <UButton
                          size="xs"
                          color="neutral"
                          variant="ghost"
                          icon="i-heroicons-sparkles"
                          :label="t('charts_new')"
                          class="-my-1 h-6 text-2xs"
                          disabled
                        />
                      </div>

                      <div class="relative flex items-center justify-between gap-3 pt-0">
                        <div class="flex items-start gap-3 min-w-0 z-10">
                          <div
                            class="p-2 rounded-lg shrink-0 bg-primary-500/10 dark:bg-primary-500/20 text-primary-500"
                          >
                            <UIcon
                              :name="
                                workout?.type?.toLowerCase().includes('run')
                                  ? 'i-heroicons-fire'
                                  : 'i-heroicons-bolt'
                              "
                              class="w-5 h-5"
                            />
                          </div>
                          <div class="min-w-0 flex-1">
                            <div class="flex items-center gap-2">
                              <h4 class="text-sm font-semibold text-highlighted break-words">
                                {{ workout.title }}
                              </h4>
                            </div>
                            <div
                              class="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted mt-1"
                            >
                              <span v-if="workout.durationSec"
                                >{{ Math.round(workout.durationSec / 60) }}m</span
                              >
                              <span v-if="workout.tss"
                                ><span v-if="workout.durationSec">•</span>
                                {{ Math.round(workout.tss) }} TSS</span
                              >
                              <span>• {{ workout.type }}</span>
                            </div>
                          </div>
                        </div>

                        <UIcon
                          name="i-heroicons-chevron-right"
                          class="w-5 h-5 text-dimmed transition-colors shrink-0 z-10"
                        />

                        <div
                          class="absolute right-0 bottom-0 w-32 h-12 opacity-15 dark:opacity-25 pointer-events-none -mb-1 translate-y-1"
                        >
                          <MiniWorkoutChart
                            :workout="workout"
                            :sport-settings="effectiveSportSettings"
                            :preference="preference"
                          />
                        </div>
                      </div>
                    </div>
                  </div>
                </div>

                <div class="rounded-lg border border-default bg-muted p-4">
                  <div class="text-xs font-medium text-muted mb-3">
                    {{ t('charts_todays_plan') }}
                  </div>
                  <div
                    class="relative w-32 h-12 opacity-15 dark:opacity-25 pointer-events-none -mb-1 translate-y-1"
                  >
                    <MiniWorkoutChart
                      :workout="workout"
                      :sport-settings="effectiveSportSettings"
                      :preference="preference"
                    />
                  </div>
                </div>

                <div class="rounded-lg border border-default bg-muted p-4">
                  <div class="text-xs font-medium text-muted mb-3">
                    {{ t('charts_calendar_size') }}
                  </div>
                  <MiniWorkoutChart
                    :workout="workout"
                    :sport-settings="effectiveSportSettings"
                    :preference="preference"
                    class="w-full h-6 opacity-80"
                  />
                </div>

                <div class="rounded-lg border border-default bg-muted p-4">
                  <div class="text-xs font-medium text-muted mb-3">
                    {{ t('charts_card_size') }}
                  </div>
                  <MiniWorkoutChart
                    :workout="workout"
                    :sport-settings="effectiveSportSettings"
                    :preference="preference"
                    class="w-24 h-8 opacity-80"
                  />
                </div>

                <div class="rounded-lg border border-default bg-muted p-4 md:col-span-2">
                  <div class="text-xs font-medium text-muted mb-3">
                    {{ t('charts_wide') }}
                  </div>
                  <MiniWorkoutChart
                    :workout="workout"
                    :sport-settings="effectiveSportSettings"
                    :preference="preference"
                    class="w-full h-10 opacity-80"
                  />
                </div>
              </div>
            </div>

            <div class="rounded-xl border border-default bg-default p-5">
              <div class="mb-4">
                <div class="text-xs font-medium text-muted">
                  {{ t('charts_full') }}
                </div>
              </div>

              <WorkoutRunChart
                v-if="isRunWorkout"
                :workout="workout"
                :preference="preference"
                :sport-settings="effectiveSportSettings"
              />
              <WorkoutChart
                v-else
                :workout="workout"
                :user-ftp="effectiveSportSettings?.ftp"
                :sport-settings="effectiveSportSettings"
              />
            </div>
          </div>
        </div>
      </template>
    </UDashboardPanel>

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
              class="text-xs whitespace-pre-wrap break-words max-h-[60vh] overflow-auto rounded-lg border border-default bg-muted p-3 text-highlighted"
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
              class="text-xs whitespace-pre-wrap break-words max-h-[60vh] overflow-auto rounded-lg border border-default bg-muted p-3 text-highlighted"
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

    <template #fallback>
      <div class="max-w-6xl mx-auto w-full p-4 sm:p-6 space-y-4">
        <USkeleton class="h-10 w-64" />
        <USkeleton class="h-80 w-full rounded-xl" />
        <div class="grid grid-cols-1 md:grid-cols-4 gap-4">
          <USkeleton v-for="i in 5" :key="i" class="h-28 w-full rounded-xl" />
        </div>
      </div>
    </template>
  </ClientOnly>
</template>

<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'
  import MiniWorkoutChart from '~/components/workouts/MiniWorkoutChart.vue'
  import WorkoutChart from '~/components/workouts/WorkoutChart.vue'
  import WorkoutRunChart from '~/components/workouts/WorkoutRunChart.vue'
  import { getSportSettingsForActivity } from '~/utils/sportSettings'
  import {
    getStructuredWorkoutPayload,
    getWorkoutChartPreference,
    resolveWorkoutChartSportSettings
  } from '~/utils/workoutChartContext'

  const { t } = useTranslate('planned-workout')
  const { formatLocalizedDate } = useLocalizedDate()

  definePageMeta({
    middleware: 'auth',
    layout: 'default'
  })

  const route = useRoute()
  const toast = useToast()

  // Forwards the visitor's cookies during server rendering; plain $fetch does not (401 on reload).
  const requestFetch = useRequestFetch() as any
  const {
    data: workoutResponse,
    pending,
    error: workoutFetchError,
    refresh: refreshWorkout
  } = (await useAsyncData<any>(`planned-workout-charts-${route.params.id}`, () =>
    requestFetch(`/api/workouts/planned/${route.params.id}`)
  )) as any

  const loadError = computed(() => {
    if (!workoutFetchError.value) return null
    const err = workoutFetchError.value as any
    return {
      statusCode: err.statusCode || err.data?.statusCode,
      message: err.data?.message || err.message
    }
  })

  const { data: profile } = (await useAsyncData<any>('planned-workout-charts-profile', () =>
    requestFetch('/api/profile')
  )) as any

  const workout = computed(() => workoutResponse.value?.workout || null)

  useHead({ title: () => workout.value?.title || t.value('charts_meta_title') })

  const allSportSettings = computed(() => profile.value?.profile?.sportSettings || [])
  const { previousWorkout, nextWorkout } = usePlannedWorkoutNeighbors(
    computed(() => workout.value?.id)
  )
  const showViewModal = ref(false)
  const loadingViewPreview = ref(false)
  const intervalsPreviewText = ref('')
  const viewPreviewError = ref('')
  const viewTab = ref('intervals')
  const viewTabs = computed(() => [
    { label: 'Intervals.icu', value: 'intervals' },
    { label: t.value('detail_raw_json'), value: 'raw' }
  ])
  const plannedWorkoutRawJson = computed(() => JSON.stringify(workout.value || {}, null, 2))

  const applicableSettings = computed(() => {
    if (!workout.value) return workoutResponse.value?.sportSettings || null
    return (
      workoutResponse.value?.sportSettings ||
      getSportSettingsForActivity(allSportSettings.value, workout.value.type)
    )
  })

  const effectiveSportSettings = computed(() => {
    if (!workout.value) return applicableSettings.value
    return resolveWorkoutChartSportSettings(workout.value, applicableSettings.value)
  })

  const isRunWorkout = computed(() => workout.value?.type?.toLowerCase().includes('run'))

  const preference = computed<'hr' | 'power' | 'pace'>(() => {
    const workoutData = getStructuredWorkoutPayload(workout.value)
    if (!workoutData?.steps?.length) return 'power'

    return getWorkoutChartPreference(workout.value, applicableSettings.value, {
      hasHr: workoutData.steps.some((s: any) => s.heartRate),
      hasPower: workoutData.steps.some((s: any) => s.power),
      hasPace: workoutData.steps.some((s: any) => s.pace)
    })
  })

  function navigateToNeighbor(direction: 'previous' | 'next') {
    const neighbor = direction === 'previous' ? previousWorkout.value : nextWorkout.value
    if (!neighbor?.id) return
    navigateTo(`/workouts/planned/${neighbor.id}/charts`)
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
</script>
