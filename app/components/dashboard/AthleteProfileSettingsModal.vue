<template>
  <UModal
    v-model:open="isOpen"
    :title="t('athlete_profile_customize_title')"
    :description="t('athlete_profile_customize_description')"
  >
    <template #content>
      <UCard :ui="{ body: 'p-0 sm:p-6' }">
        <template #header>
          <div class="flex items-center justify-between">
            <h3 class="text-base font-semibold leading-6 text-gray-900 dark:text-white">
              {{ t('athlete_profile_customize_title') }}
            </h3>
            <UButton
              :aria-label="$t({ key: 'a11y_close', ns: 'common' })"
              icon="i-heroicons-x-mark"
              color="neutral"
              variant="ghost"
              @click="
                () => {
                  isOpen = false
                }
              "
            />
          </div>
        </template>

        <div class="p-4 sm:p-0 space-y-6 overflow-y-auto max-h-[70vh]">
          <p class="text-sm text-muted">
            {{ t('athlete_profile_customize_help') }}
          </p>

          <div class="space-y-3">
            <h4 class="font-bold text-xs uppercase tracking-wider text-gray-500">
              {{ t('athlete_profile_sections') }}
            </h4>
            <div
              class="border rounded-lg border-gray-200 dark:border-gray-800 bg-white dark:bg-gray-900 overflow-hidden"
            >
              <div
                class="flex items-center justify-between p-3 hover:bg-gray-50 dark:hover:bg-gray-800/30 transition-colors"
              >
                <div class="flex items-center gap-3">
                  <UIcon name="i-tabler-droplet" class="w-4 h-4 text-blue-500" />
                  <div class="flex flex-col">
                    <span class="text-sm font-medium text-gray-900 dark:text-white">
                      {{ t('athlete_profile_hydration') }}
                    </span>
                    <span class="text-[10px] text-muted font-mono">
                      {{ t('athlete_profile_hydration_help') }}
                    </span>
                  </div>
                </div>
                <USwitch v-model="settings.hydration.enabled" />
              </div>
              <div
                class="flex items-center justify-between p-3 hover:bg-gray-50 dark:hover:bg-gray-800/30 transition-colors"
              >
                <div class="flex items-center gap-3">
                  <UIcon name="i-heroicons-calendar-days" class="w-4 h-4 text-cyan-500" />
                  <div class="flex flex-col">
                    <span class="text-sm font-medium text-gray-900 dark:text-white">
                      {{ t('athlete_profile_upcoming_events') }}
                    </span>
                    <span class="text-[10px] text-muted font-mono">
                      {{ t('athlete_profile_events_help') }}
                    </span>
                  </div>
                </div>
                <USwitch v-model="settings.upcomingEvents.enabled" />
              </div>
            </div>
          </div>

          <div v-for="section in sections" :key="section.key" class="space-y-3">
            <div class="flex items-center justify-between">
              <h4 class="font-bold text-xs uppercase tracking-wider text-gray-500">
                {{ section.label }}
              </h4>
            </div>

            <div
              class="border rounded-lg divide-y border-gray-200 dark:border-gray-800 bg-white dark:bg-gray-900 overflow-hidden"
            >
              <draggable
                v-model="settings[section.key].metrics"
                item-key="key"
                handle=".drag-handle"
                :animation="200"
                ghost-class="opacity-50"
              >
                <template #item="{ element: metric }">
                  <div
                    class="flex items-center justify-between p-3 hover:bg-gray-50 dark:hover:bg-gray-800/30 transition-colors"
                  >
                    <div class="flex items-center gap-3">
                      <UIcon
                        name="i-lucide-grip-vertical"
                        class="drag-handle w-4 h-4 text-gray-300 cursor-move"
                      />
                      <UIcon
                        v-if="metricConfigs[metric.key]"
                        :name="metricConfigs[metric.key].icon"
                        class="w-4 h-4"
                        :class="metricConfigs[metric.key].iconColor"
                      />
                      <div class="flex flex-col">
                        <span class="text-sm font-medium text-gray-900 dark:text-white">
                          {{ metricLabels[metric.key] || metric.label }}
                        </span>
                        <span class="text-[10px] text-muted font-mono">
                          {{
                            t('athlete_profile_current_value', {
                              value: getFormattedValue(metric.key)
                            })
                          }}
                        </span>
                      </div>
                    </div>
                    <USwitch v-model="metric.visible" />
                  </div>
                </template>
              </draggable>
            </div>
          </div>
        </div>

        <template #footer>
          <div class="flex justify-end gap-3">
            <UButton
              color="neutral"
              variant="ghost"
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
          </div>
        </template>
      </UCard>
    </template>
  </UModal>
</template>

<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'
  import { normalizeStressScore } from '~/utils/wellness'

  import draggable from 'vuedraggable'
  import { useDebounceFn } from '@vueuse/core'
  import { formatHeight } from '~/utils/metrics'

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

  const defaultSettings = {
    profileInfo: {
      metrics: [
        { key: 'maxHr', label: 'Max HR', visible: true },
        { key: 'restingHr', label: 'Resting HR', visible: true },
        { key: 'lthr', label: 'LTHR', visible: true },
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
        { key: 'ftp', label: 'Default FTP', visible: true },
        { key: 'rideFtp', label: 'Ride FTP', visible: false },
        { key: 'runFtp', label: 'Run FTP', visible: false },
        { key: 'swimFtp', label: 'Swim FTP', visible: false },
        { key: 'skiFtp', label: 'Ski FTP', visible: false },
        { key: 'weight', label: 'Weight', visible: true },
        { key: 'wKg', label: 'Default W/kg', visible: true },
        { key: 'wPrime', label: "W' (W-Prime)", visible: false },
        { key: 'thresholdPace', label: 'Threshold Pace', visible: false }
      ]
    },
    wellness: {
      metrics: [
        { key: 'sleep', label: 'Sleep', visible: true },
        { key: 'hrv', label: 'HRV', visible: true },
        { key: 'rhr', label: 'RHR', visible: true },
        { key: 'bodyFat', label: 'Body Fat %', visible: true },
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
      enabled: true
    },
    upcomingEvents: {
      enabled: true
    }
  }

  // Fetch PMC data for values
  const { data: pmcData } = (useFetch as any)('/api/performance/pmc', {
    query: computed(() => ({
      days: 1,
      displayMode: trainingLoadDisplayMode.value
    })),
    immediate: true,
    lazy: true,
    server: false,
    watch: [trainingLoadDisplayMode]
  })

  const metricConfigs: Record<string, any> = {
    // Profile Info
    maxHr: {
      icon: 'i-heroicons-heart-solid',
      iconColor: 'text-rose-500'
    },
    restingHr: {
      icon: 'i-heroicons-heart',
      iconColor: 'text-rose-500'
    },
    lthr: {
      icon: 'i-heroicons-fire',
      iconColor: 'text-rose-500'
    },
    age: {
      icon: 'i-heroicons-calendar',
      iconColor: 'text-rose-500'
    },
    height: {
      icon: 'i-heroicons-arrows-up-down',
      iconColor: 'text-rose-500'
    },
    // Training Load
    ctl: {
      icon: 'i-heroicons-presentation-chart-line',
      iconColor: 'text-purple-500'
    },
    atl: {
      icon: 'i-heroicons-bolt',
      iconColor: 'text-purple-500'
    },
    tsb: {
      icon: 'i-heroicons-chart-bar',
      iconColor: 'text-purple-500'
    },
    // Core Performance
    ftp: {
      icon: 'i-heroicons-bolt-solid',
      iconColor: 'text-amber-500'
    },
    rideFtp: {
      icon: 'i-lucide-bike',
      iconColor: 'text-amber-500'
    },
    runFtp: {
      icon: 'i-lucide-person-standing',
      iconColor: 'text-amber-500'
    },
    swimFtp: {
      icon: 'i-lucide-waves',
      iconColor: 'text-amber-500'
    },
    skiFtp: {
      icon: 'i-lucide-trees',
      iconColor: 'text-amber-500'
    },
    weight: {
      icon: 'i-heroicons-scale',
      iconColor: 'text-amber-500'
    },
    wKg: {
      icon: 'i-heroicons-chart-bar-square',
      iconColor: 'text-amber-500'
    },
    wPrime: {
      icon: 'i-heroicons-battery-100',
      iconColor: 'text-amber-500'
    },
    thresholdPace: {
      icon: 'i-lucide-activity',
      iconColor: 'text-amber-500'
    },
    // Wellness
    sleep: {
      icon: 'i-heroicons-moon',
      iconColor: 'text-indigo-500'
    },
    hrv: {
      icon: 'i-heroicons-heart',
      iconColor: 'text-indigo-500'
    },
    rhr: {
      icon: 'i-heroicons-heart',
      iconColor: 'text-indigo-500'
    },
    bodyFat: {
      icon: 'i-heroicons-scale',
      iconColor: 'text-indigo-500'
    },
    recovery: {
      icon: 'i-heroicons-bolt',
      iconColor: 'text-indigo-500'
    },
    readiness: {
      icon: 'i-lucide-activity',
      iconColor: 'text-indigo-500'
    },
    fatigue: {
      icon: 'i-lucide-frown',
      iconColor: 'text-indigo-500'
    },
    stress: {
      icon: 'i-heroicons-cloud',
      iconColor: 'text-indigo-500'
    },
    mood: {
      icon: 'i-lucide-smile',
      iconColor: 'text-indigo-500'
    },
    spO2: {
      icon: 'i-lucide-activity',
      iconColor: 'text-indigo-500'
    },
    bloodPressure: {
      icon: 'i-heroicons-heart-solid',
      iconColor: 'text-indigo-500'
    },
    respiration: {
      icon: 'i-lucide-wind',
      iconColor: 'text-indigo-500'
    },
    skinTemp: {
      icon: 'i-lucide-thermometer',
      iconColor: 'text-indigo-500'
    },
    vo2max: {
      icon: 'i-heroicons-chart-pie',
      iconColor: 'text-indigo-500'
    }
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
    if (key === 'ctl') return (pmcData.value?.summary?.currentCTL ?? 0).toFixed(0)
    if (key === 'atl') return (pmcData.value?.summary?.currentATL ?? 0).toFixed(0)
    if (key === 'tsb') return (pmcData.value?.summary?.currentTSB ?? 0).toFixed(0)

    // Core performance
    if (key === 'ftp') return (userStore.defaultProfileFtp || '?') + 'W'
    if (key === 'rideFtp') return (userStore.rideFtp || '?') + 'W'
    if (key === 'runFtp') return (userStore.runFtp || '?') + 'W'
    if (key === 'swimFtp') return (userStore.swimFtp || '?') + 'W'
    if (key === 'skiFtp') return (userStore.skiFtp || '?') + 'W'
    if (key === 'weight')
      return (userStore.displayWeight?.toFixed(1) || '?') + userStore.weightUnitLabel
    if (key === 'wKg') {
      if (!userStore.currentWkg) return '?'
      return userStore.currentWkg.toFixed(2)
    }
    if (key === 'wPrime')
      return userStore.currentWPrime ? (userStore.currentWPrime / 1000).toFixed(1) + 'kJ' : '?'
    if (key === 'thresholdPace') return userStore.currentThresholdPace || '?'

    // Wellness
    if (key === 'sleep')
      return userStore.profile.recentSleep ? userStore.profile.recentSleep.toFixed(1) + 'h' : '?'
    if (key === 'hrv')
      return userStore.profile.recentHRV ? Math.round(userStore.profile.recentHRV) + 'ms' : '?'
    if (key === 'rhr') return (userStore.profile.restingHr || '?') + ' bpm'
    if (key === 'bodyFat')
      return userStore.profile.recentBodyFat != null
        ? userStore.profile.recentBodyFat.toFixed(1) + '%'
        : '?'
    if (key === 'recovery') return (userStore.profile.recentRecoveryScore || '?') + '%'
    if (key === 'readiness') return userStore.profile.recentReadiness || '?'
    if (key === 'fatigue') return userStore.profile.recentFatigue || '?'
    if (key === 'stress') return normalizeStressScore(userStore.profile.recentStress) || '?'
    if (key === 'mood') return userStore.profile.recentMood || '?'
    if (key === 'spO2') return (userStore.profile.recentSpO2 || '?') + '%'
    if (key === 'bloodPressure')
      return userStore.profile.recentSystolic
        ? `${userStore.profile.recentSystolic}/${userStore.profile.recentDiastolic}`
        : '?'
    if (key === 'respiration') return (userStore.profile.recentRespiration || '?') + ' brpm'
    if (key === 'skinTemp') return (userStore.profile.recentSkinTemp || '?') + '°C'
    if (key === 'vo2max') return userStore.profile.recentVo2max || '?'

    return '?'
  }

  function buildSettings() {
    const current = userStore.user?.dashboardSettings?.athleteProfile || {}
    const merged = JSON.parse(JSON.stringify(defaultSettings))

    for (const sectionKey of Object.keys(merged)) {
      if (sectionKey === 'hydration') {
        merged.hydration.enabled = current?.hydration?.enabled ?? true
        continue
      }

      if (sectionKey === 'upcomingEvents') {
        merged.upcomingEvents.enabled = current?.upcomingEvents?.enabled ?? true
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

  // Update local state when modal opens
  watch(
    () => isOpen.value,
    (open) => {
      if (open) {
        settings.value = buildSettings()
      }
    }
  )

  function getSelectedCount(sectionKey: string) {
    return settings.value[sectionKey]?.metrics.filter((m: any) => m.visible).length || 0
  }

  // Auto-save changes
  const saveSettings = useDebounceFn(async () => {
    const currentDashboardSettings = userStore.user?.dashboardSettings || {}

    await userStore.updateDashboardSettings({
      ...currentDashboardSettings,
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
    settings.value = JSON.parse(JSON.stringify(defaultSettings))
  }
</script>
