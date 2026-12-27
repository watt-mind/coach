<template>
  <UModal
    v-model:open="isOpen"
    :title="t('athlete_profile_customize_title')"
    :description="t('athlete_profile_customize_description')"
  >
    <template #body>
      <div class="space-y-6">
        <p class="text-sm text-muted">
          {{ t('athlete_profile_customize_help') }}
        </p>

        <div class="space-y-3">
          <h4 class="text-sm font-semibold text-highlighted">
            {{ t('athlete_profile_sections') }}
          </h4>
          <div class="divide-y divide-default">
            <div class="flex items-center justify-between gap-4 py-3">
              <div class="flex items-center gap-3">
                <UIcon name="i-ph-drop-bold" class="w-4 h-4 text-muted" />
                <div class="flex flex-col">
                  <span class="text-sm font-medium text-highlighted">
                    {{ t('athlete_profile_hydration') }}
                  </span>
                  <span class="text-xs text-muted">
                    {{ t('athlete_profile_hydration_help') }}
                  </span>
                </div>
              </div>
              <USwitch
                v-model="settings.hydration.enabled"
                :aria-label="t('athlete_profile_hydration')"
              />
            </div>
            <div class="flex items-center justify-between gap-4 py-3">
              <div class="flex items-center gap-3">
                <UIcon name="i-ph-calendar-dots-bold" class="w-4 h-4 text-muted" />
                <div class="flex flex-col">
                  <span class="text-sm font-medium text-highlighted">
                    {{ t('athlete_profile_upcoming_events') }}
                  </span>
                  <span class="text-xs text-muted">
                    {{ t('athlete_profile_events_help') }}
                  </span>
                </div>
              </div>
              <USwitch
                v-model="settings.upcomingEvents.enabled"
                :aria-label="t('athlete_profile_upcoming_events')"
              />
            </div>
          </div>
        </div>

        <div v-for="section in sections" :key="section.key" class="space-y-3">
          <div class="flex items-center justify-between">
            <h4 class="text-sm font-semibold text-highlighted">
              {{ section.label }}
            </h4>
          </div>

          <draggable
            v-model="settings[section.key].metrics"
            item-key="key"
            handle=".drag-handle"
            :animation="200"
            ghost-class="opacity-50"
            class="divide-y divide-default"
            data-reorder-list
          >
            <template #item="{ element: metric, index }">
              <div class="flex items-center justify-between gap-4 py-3">
                <div class="flex items-center gap-3">
                  <UIcon
                    name="i-ph-dots-six-vertical-bold"
                    class="drag-handle w-4 h-4 text-dimmed cursor-move"
                  />
                  <UIcon
                    v-if="metricConfigs[metric.key]"
                    :name="metricConfigs[metric.key].icon"
                    class="w-4 h-4"
                    :class="metricConfigs[metric.key].iconColor"
                  />
                  <div class="flex flex-col">
                    <span class="text-sm font-medium text-highlighted">
                      {{ metricLabels[metric.key] || metric.label }}
                    </span>
                    <span class="text-xs text-muted">
                      {{
                        t('athlete_profile_current_value', {
                          value: getFormattedValue(metric.key)
                        })
                      }}
                    </span>
                  </div>
                </div>
                <UiReorderButtons
                  class="ml-auto"
                  :index="index"
                  :length="settings[section.key].metrics.length"
                  :label="metricLabels[metric.key] || metric.label"
                  @move="
                    settings[section.key].metrics = moveItem(
                      settings[section.key].metrics,
                      index,
                      $event
                    )
                  "
                />
                <USwitch
                  v-model="metric.visible"
                  :aria-label="metricLabels[metric.key] || metric.label"
                />
              </div>
            </template>
          </draggable>
        </div>
      </div>
    </template>

    <template #footer>
      <UButton
        color="neutral"
        variant="ghost"
        class="me-auto"
        @click="
          () => {
            void resetDefaults()
          }
        "
      >
        {{ t('athlete_profile_reset_defaults') }}
      </UButton>
      <UButton
        color="primary"
        @click="
          () => {
            isOpen = false
          }
        "
      >
        {{ t('athlete_profile_done') }}
      </UButton>
    </template>
  </UModal>
</template>

<script setup lang="ts">
  import { formatReadiness } from '#shared/readiness'
  import { useTranslate } from '@tolgee/vue'
  import { normalizeStressScore } from '~/utils/wellness'

  import draggable from 'vuedraggable'
  import UiReorderButtons from '~/components/ui/ReorderButtons.vue'
  import { moveItem } from '~/utils/reorder'
  import { useDebounceFn } from '@vueuse/core'
  import { formatHeight, formatPace, formatSkinTemperature } from '~/utils/metrics'

  const { t } = useTranslate('dashboard')
  const isOpen = defineModel<boolean>('open', { default: false })
  const userStore = useUserStore()
  const trainingLoadDisplayMode = computed(
    () => userStore.user?.dashboardSettings?.trainingLoad?.displayMode || 'adjusted'
  )

  const sections = computed(
    () =>
      [
        { key: 'profileInfo', label: t.value('athlete_profile_section_profile') },
        { key: 'trainingLoad', label: t.value('athlete_profile_training_load_form') },
        { key: 'corePerformance', label: t.value('athlete_profile_core_performance') },
        { key: 'wellness', label: t.value('athlete_profile_section_wellness') }
      ] as const
  )

  // Saved settings keep their English labels, so display names are looked up by key.
  const metricLabels = computed<Record<string, string>>(() => ({
    maxHr: t.value('athlete_profile_max_hr'),
    restingHr: t.value('athlete_profile_resting_hr'),
    lthr: t.value('athlete_profile_metric_lthr'),
    age: t.value('athlete_profile_age'),
    height: t.value('athlete_profile_height'),
    ctl: t.value('athlete_profile_metric_ctl'),
    atl: t.value('score_label_atl'),
    tsb: t.value('score_label_tsb'),
    ftp: t.value('athlete_profile_default_ftp'),
    rideFtp: t.value('athlete_profile_ride_ftp'),
    runFtp: t.value('athlete_profile_run_ftp'),
    swimFtp: t.value('athlete_profile_swim_ftp'),
    skiFtp: t.value('athlete_profile_ski_ftp'),
    weight: t.value('athlete_profile_weight'),
    wKg: t.value('athlete_profile_default_wkg'),
    wPrime: t.value('athlete_profile_metric_w_prime'),
    thresholdPace: t.value('athlete_profile_metric_threshold_pace'),
    sleep: t.value('athlete_profile_short_sleep'),
    hrv: t.value('athlete_profile_metric_hrv'),
    rhr: t.value('athlete_profile_metric_rhr'),
    bodyFat: t.value('athlete_profile_metric_body_fat'),
    recovery: t.value('athlete_profile_metric_recovery'),
    readiness: t.value('athlete_profile_readiness'),
    fatigue: t.value('athlete_profile_metric_fatigue'),
    stress: t.value('athlete_profile_metric_stress'),
    mood: t.value('athlete_profile_metric_mood'),
    spO2: t.value('athlete_profile_metric_spo2'),
    bloodPressure: t.value('athlete_profile_metric_blood_pressure'),
    respiration: t.value('athlete_profile_metric_respiration'),
    skinTemp: t.value('athlete_profile_metric_skin_temp'),
    vo2max: t.value('athlete_profile_metric_vo2max')
  }))

  const defaultSettings = computed(() => ({
    profileInfo: {
      metrics: [
        { key: 'maxHr', label: 'Max HR', visible: false },
        { key: 'restingHr', label: 'Resting HR', visible: false },
        { key: 'lthr', label: 'LTHR', visible: false },
        { key: 'age', label: 'Age', visible: false },
        { key: 'height', label: 'Height', visible: false }
      ]
    },
    trainingLoad: {
      metrics: [
        { key: 'ctl', label: 'CTL (Fitness)', visible: true },
        { key: 'atl', label: 'ATL (Fatigue)', visible: true },
        { key: 'tsb', label: 'TSB (Form)', visible: true }
      ]
    },
    corePerformance: {
      metrics: [
        { key: 'ftp', label: 'Default FTP', visible: userStore.usesPower },
        { key: 'rideFtp', label: 'Ride FTP', visible: false },
        { key: 'runFtp', label: 'Run FTP', visible: false },
        { key: 'swimFtp', label: 'Swim FTP', visible: false },
        { key: 'skiFtp', label: 'Ski FTP', visible: false },
        { key: 'weight', label: 'Weight', visible: true },
        { key: 'wKg', label: 'Default W/kg', visible: userStore.usesPower },
        { key: 'wPrime', label: "W' (W-Prime)", visible: false },
        { key: 'thresholdPace', label: 'Threshold Pace', visible: false }
      ]
    },
    wellness: {
      metrics: [
        { key: 'sleep', label: 'Sleep', visible: false },
        { key: 'hrv', label: 'HRV', visible: false },
        { key: 'rhr', label: 'RHR', visible: false },
        { key: 'bodyFat', label: 'Body Fat %', visible: false },
        { key: 'recovery', label: 'Recovery %', visible: false },
        { key: 'readiness', label: 'Readiness', visible: false },
        { key: 'fatigue', label: 'Fatigue', visible: false },
        { key: 'stress', label: 'Stress', visible: false },
        { key: 'mood', label: 'Mood', visible: false },
        { key: 'spO2', label: 'SpO2', visible: false },
        { key: 'bloodPressure', label: 'Blood Pressure', visible: false },
        { key: 'respiration', label: 'Respiration', visible: false },
        { key: 'skinTemp', label: 'Skin Temp', visible: false },
        { key: 'vo2max', label: 'VO2 Max', visible: false }
      ]
    },
    hydration: {
      enabled: false
    },
    upcomingEvents: {
      enabled: false
    }
  }))

  // Fetch PMC data for values only when the modal is open
  const { data: pmcData, execute: fetchPmcData } = (useFetch as any)('/api/performance/pmc', {
    query: computed(() => ({
      days: 1,
      displayMode: trainingLoadDisplayMode.value
    })),
    immediate: false,
    lazy: true,
    server: false,
    watch: false
  })

  watch(
    [isOpen, trainingLoadDisplayMode],
    ([open]) => {
      if (open) {
        void fetchPmcData()
      }
    },
    { immediate: true }
  )

  const metricConfigs: Record<string, any> = {
    // Profile Info
    maxHr: {
      icon: 'i-ph-heart-bold',
      iconColor: 'text-error'
    },
    restingHr: {
      icon: 'i-ph-heart-bold',
      iconColor: 'text-error'
    },
    lthr: {
      icon: 'i-ph-fire-bold',
      iconColor: 'text-error'
    },
    age: {
      icon: 'i-ph-calendar-blank-bold',
      iconColor: 'text-error'
    },
    height: {
      icon: 'i-ph-arrows-down-up-bold',
      iconColor: 'text-error'
    },
    // Training Load
    ctl: {
      icon: 'i-ph-chart-line-up-bold',
      iconColor: 'text-muted'
    },
    atl: {
      icon: 'i-ph-fire-bold',
      iconColor: 'text-muted'
    },
    tsb: {
      icon: 'i-ph-chart-bar-bold',
      iconColor: 'text-muted'
    },
    // Core Performance
    ftp: {
      icon: 'i-ph-lightning-bold',
      iconColor: 'text-warning'
    },
    rideFtp: {
      icon: 'i-ph-person-simple-bike-bold',
      iconColor: 'text-warning'
    },
    runFtp: {
      icon: 'i-ph-person-bold',
      iconColor: 'text-warning'
    },
    swimFtp: {
      icon: 'i-ph-waves-bold',
      iconColor: 'text-warning'
    },
    skiFtp: {
      icon: 'i-ph-tree-evergreen-bold',
      iconColor: 'text-warning'
    },
    weight: {
      icon: 'i-ph-scales-bold',
      iconColor: 'text-warning'
    },
    wKg: {
      icon: 'i-ph-chart-bar-bold',
      iconColor: 'text-warning'
    },
    wPrime: {
      icon: 'i-ph-battery-charging-bold',
      iconColor: 'text-warning'
    },
    thresholdPace: {
      icon: 'i-ph-pulse-bold',
      iconColor: 'text-warning'
    },
    // Wellness
    sleep: {
      icon: 'i-ph-moon-bold',
      iconColor: 'text-info'
    },
    hrv: {
      icon: 'i-ph-heart-bold',
      iconColor: 'text-info'
    },
    rhr: {
      icon: 'i-ph-heart-bold',
      iconColor: 'text-info'
    },
    bodyFat: {
      icon: 'i-ph-scales-bold',
      iconColor: 'text-info'
    },
    recovery: {
      icon: 'i-ph-battery-charging-bold',
      iconColor: 'text-info'
    },
    readiness: {
      icon: 'i-ph-gauge-bold',
      iconColor: 'text-info'
    },
    fatigue: {
      icon: 'i-ph-smiley-sad-bold',
      iconColor: 'text-info'
    },
    stress: {
      icon: 'i-ph-cloud-bold',
      iconColor: 'text-info'
    },
    mood: {
      icon: 'i-ph-smiley-bold',
      iconColor: 'text-info'
    },
    spO2: {
      icon: 'i-ph-pulse-bold',
      iconColor: 'text-info'
    },
    bloodPressure: {
      icon: 'i-ph-heart-bold',
      iconColor: 'text-info'
    },
    respiration: {
      icon: 'i-ph-wind-bold',
      iconColor: 'text-info'
    },
    skinTemp: {
      icon: 'i-ph-thermometer-bold',
      iconColor: 'text-info'
    },
    vo2max: {
      icon: 'i-ph-chart-pie-slice-bold',
      iconColor: 'text-info'
    }
  }

  function trainingLoad(key: 'currentCTL' | 'currentATL' | 'currentTSB') {
    const summary = pmcData.value?.summary
    // The server answers with zeros for an athlete without any training
    const isKnown = summary?.lastUpdated || summary?.currentCTL || summary?.currentATL
    return isKnown ? formatNumber(summary[key]) : '?'
  }

  function getFormattedValue(key: string) {
    if (!userStore.profile) return '...'

    // Profile info
    if (key === 'maxHr')
      return (userStore.currentMaxHr || userStore.profile.estimatedMaxHR || '?') + ' bpm'
    if (key === 'restingHr') return (userStore.profile.restingHr || '?') + ' bpm'
    if (key === 'lthr') return (userStore.currentLthr || '?') + ' bpm'
    if (key === 'age')
      return `${userStore.profile.age || '?'} ${t.value('athlete_profile_years_short')}`
    if (key === 'height')
      return formatHeight(userStore.profile.height, userStore.profile.heightUnits)

    // Training load
    if (key === 'ctl') return trainingLoad('currentCTL')
    if (key === 'atl') return trainingLoad('currentATL')
    if (key === 'tsb') return trainingLoad('currentTSB')

    // Core performance
    if (key === 'ftp') return (userStore.defaultProfileFtp || '?') + ' W'
    if (key === 'rideFtp') return (userStore.rideFtp || '?') + ' W'
    if (key === 'runFtp') return (userStore.runFtp || '?') + ' W'
    if (key === 'swimFtp') return (userStore.swimFtp || '?') + ' W'
    if (key === 'skiFtp') return (userStore.skiFtp || '?') + ' W'
    if (key === 'weight')
      return `${userStore.displayWeight == null ? '?' : formatNumber(userStore.displayWeight, 1)} ${userStore.weightUnitLabel}`
    if (key === 'wKg') {
      if (!userStore.currentWkg) return '?'
      return formatNumber(userStore.currentWkg, 2)
    }
    if (key === 'wPrime')
      return userStore.currentWPrime ? formatNumber(userStore.currentWPrime / 1000, 1) + ' kJ' : '?'
    if (key === 'thresholdPace')
      return userStore.currentThresholdPace
        ? formatPace(1000 / userStore.currentThresholdPace, userStore.profile.distanceUnits)
        : '?'

    // Wellness
    if (key === 'sleep')
      return userStore.profile.recentSleep
        ? formatNumber(userStore.profile.recentSleep, 1) + ' h'
        : '?'
    if (key === 'hrv')
      return userStore.profile.recentHRV ? formatNumber(userStore.profile.recentHRV) + ' ms' : '?'
    if (key === 'rhr') return (userStore.profile.restingHr || '?') + ' bpm'
    if (key === 'bodyFat')
      return userStore.profile.recentBodyFat != null
        ? formatNumber(userStore.profile.recentBodyFat, 1) + '%'
        : '?'
    if (key === 'recovery') return (userStore.profile.recentRecoveryScore ?? '?') + '%'
    if (key === 'readiness') {
      const readiness = userStore.profile.recentReadiness
      return readiness != null
        ? formatReadiness(readiness, {
            readinessOutOf: userStore.profile.recentReadinessOutOf
          })
        : '?'
    }
    if (key === 'fatigue') return userStore.profile.recentFatigue || '?'
    if (key === 'stress') return normalizeStressScore(userStore.profile.recentStress) || '?'
    if (key === 'mood') return userStore.profile.recentMood || '?'
    if (key === 'spO2') return (userStore.profile.recentSpO2 || '?') + '%'
    if (key === 'bloodPressure')
      return userStore.profile.recentSystolic
        ? `${userStore.profile.recentSystolic}/${userStore.profile.recentDiastolic}`
        : '?'
    if (key === 'respiration') return (userStore.profile.recentRespiration || '?') + ' brpm'
    if (key === 'skinTemp') {
      const { recentSkinTemp, temperatureUnits } = userStore.profile
      return recentSkinTemp == null
        ? '?'
        : formatSkinTemperature(recentSkinTemp, temperatureUnits || 'Celsius')
    }
    if (key === 'vo2max') return userStore.profile.recentVo2max || '?'

    return '?'
  }

  function buildSettings() {
    const current = userStore.user?.dashboardSettings?.athleteProfile || {}
    const merged = JSON.parse(JSON.stringify(defaultSettings.value))

    for (const sectionKey of Object.keys(merged)) {
      if (sectionKey === 'hydration') {
        merged.hydration.enabled = current?.hydration?.enabled ?? false
        continue
      }

      if (sectionKey === 'upcomingEvents') {
        merged.upcomingEvents.enabled = current?.upcomingEvents?.enabled ?? false
        continue
      }

      if (current[sectionKey]) {
        const userMetrics = current[sectionKey].metrics || []
        const mergedMetrics = []

        for (const userMetric of userMetrics) {
          const defaultMetric = merged[sectionKey].metrics.find(
            (m: any) => m.key === userMetric.key
          )
          if (defaultMetric) {
            mergedMetrics.push({ ...defaultMetric, ...userMetric })
          }
        }

        for (const defaultMetric of merged[sectionKey].metrics) {
          if (!mergedMetrics.find((m: any) => m.key === defaultMetric.key)) {
            mergedMetrics.push(defaultMetric)
          }
        }

        merged[sectionKey].metrics = mergedMetrics
      }
    }

    return merged
  }

  // Local state for the form, initialized from store
  const settings = ref(buildSettings())

  // Filling the form is no change to save, so only what differs from it is sent
  let saved = JSON.stringify(settings.value)

  // Update local state when modal opens
  watch(
    () => isOpen.value,
    (open) => {
      if (open) {
        settings.value = buildSettings()
        saved = JSON.stringify(settings.value)
      }
    },
    { immediate: true }
  )

  function getSelectedCount(sectionKey: string) {
    return settings.value[sectionKey]?.metrics.filter((m: any) => m.visible).length || 0
  }

  // Auto-save changes
  const saveSettings = useDebounceFn(async () => {
    const current = JSON.stringify(settings.value)
    if (current === saved) return
    saved = current
    await userStore.updateDashboardSettings({
      athleteProfile: settings.value
    })
  }, 500)

  watch(
    settings,
    () => {
      saveSettings()
    },
    { deep: true }
  )

  function resetDefaults() {
    settings.value = JSON.parse(JSON.stringify(defaultSettings.value))
  }
</script>
