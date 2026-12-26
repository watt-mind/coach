<template>
  <div class="space-y-6">
    <div v-if="pending" class="grid grid-cols-1 md:grid-cols-3 gap-4">
      <USkeleton class="h-32 w-full" />
      <USkeleton class="h-32 w-full" />
      <USkeleton class="h-32 w-full" />
    </div>

    <UAlert
      v-else-if="error"
      color="error"
      icon="i-ph-warning-bold"
      :title="t('nutrition_error_title')"
      :description="serverError(error) || t('nutrition_error_desc')"
    />

    <p v-else-if="nutrition && !nutrition.nutritionTrackingEnabled" class="text-sm text-muted">
      {{ t('nutrition_tracking_off') }}
    </p>

    <template v-else-if="nutrition?.targets">
      <UCard :ui="mobileListCardUi">
        <dl class="grid grid-cols-2 gap-4 md:grid-cols-4">
          <div>
            <dt class="text-xs font-medium text-muted">{{ t('nutrition_goal_profile') }}</dt>
            <dd class="text-2xl font-semibold capitalize">
              {{ formatGoalProfile(nutrition.targets.goalProfile) }}
            </dd>
          </div>
          <div>
            <dt class="text-xs font-medium text-muted">{{ t('nutrition_carb_target') }}</dt>
            <dd class="text-2xl font-semibold tabular-nums">
              {{ nutrition.targets.currentCarbMaxPerHour ?? '–' }}
              <span class="text-sm font-normal text-muted">
                {{
                  t('nutrition_goal_value', {
                    value: nutrition.targets.ultimateCarbGoalPerHour ?? '–'
                  })
                }}
              </span>
            </dd>
          </div>
          <div>
            <dt class="text-xs font-medium text-muted">{{ t('nutrition_sodium_target') }}</dt>
            <dd class="text-2xl font-semibold tabular-nums">
              {{ nutrition.targets.sodiumTargetMgPerLiter ?? '–' }}
            </dd>
          </div>
          <div>
            <dt class="text-xs font-medium text-muted">{{ t('nutrition_protein_fat') }}</dt>
            <dd class="text-2xl font-semibold tabular-nums">
              {{ nutrition.targets.proteinPerKg ?? '–' }} /
              {{ nutrition.targets.fatPerKg ?? '–' }}
              <span class="text-sm font-normal text-muted">g/kg</span>
            </dd>
          </div>
        </dl>
      </UCard>

      <UCard :ui="mobileListCardUi">
        <template #header>
          <div>
            <h2 class="text-base font-semibold text-highlighted">
              {{ t('nutrition_plan_title') }}
            </h2>
            <p class="text-xs text-muted">
              {{ t('nutrition_plan_desc', { count: nutrition.upcomingFuelingPlan.length }) }}
            </p>
          </div>
        </template>

        <div
          v-if="nutrition.upcomingFuelingPlan?.length"
          class="divide-y divide-default sm:grid sm:grid-cols-7 sm:gap-2 sm:divide-y-0"
        >
          <!-- One row per day on phones, seven columns from there on. -->
          <div
            v-for="day in nutrition.upcomingFuelingPlan"
            :key="day.date"
            class="flex items-center gap-3 py-2 first:pt-0 last:pb-0 sm:block sm:py-0 sm:text-center"
          >
            <p class="w-10 text-xs font-medium text-muted sm:w-auto">
              {{ formatDayShort(day.date) }}
            </p>
            <UBadge
              :color="getFuelStateColor(day.state)"
              variant="subtle"
              class="font-semibold sm:mt-1"
            >
              {{ fuelLabel(day.label) }}
            </UBadge>
            <div class="ml-auto text-right sm:ml-0 sm:mt-2 sm:text-center">
              <p class="text-lg font-semibold tabular-nums">
                {{ day.carbsTarget ?? '–' }}
                <span class="text-xs font-normal text-muted">{{ t('nutrition_g_carbs') }}</span>
              </p>
              <p v-if="day.isRest" class="text-xs text-muted">
                {{ t('nutrition_rest_day') }}
              </p>
            </div>
          </div>
        </div>
        <div v-else class="text-sm text-muted">
          {{ t('nutrition_no_plan') }}
        </div>
      </UCard>
    </template>
  </div>
</template>

<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'
  import { mobileListCardUi } from '~/utils/mobile-surface-ui'

  interface NutritionSummary {
    athleteId: string
    timezone: string
    nutritionTrackingEnabled: boolean
    targets: {
      goalProfile: string | null
      targetAdjustmentPercent: number | null
      carbsPerHour: { low: number | null; medium: number | null; high: number | null }
      currentCarbMaxPerHour: number | null
      ultimateCarbGoalPerHour: number | null
      sodiumTargetMgPerLiter: number | null
      proteinPerKg: number | null
      fatPerKg: number | null
      preWorkoutWindowMinutes: number | null
      postWorkoutWindowMinutes: number | null
    } | null
    upcomingFuelingPlan: Array<{
      date: string
      state: number
      label: string
      carbsTarget: number | null
      isRest: boolean
    }>
  }

  const props = defineProps<{
    athleteId: string
  }>()

  const { formatLocalizedDate } = useLocalizedDate()
  const { t } = useTranslate('coaching')
  const { serverError } = useServerMessage()

  // Forwards the visitor's cookies during server rendering; plain $fetch does not (401 on reload).
  const requestFetch = useRequestFetch() as any
  const {
    data: nutrition,
    pending,
    error
  } = useAsyncData<NutritionSummary>(
    `athlete-nutrition-${props.athleteId}`,
    () => requestFetch(`/api/coaching/athletes/${props.athleteId}/nutrition`),
    { lazy: true }
  ) as any

  function formatDayShort(date: string) {
    return formatLocalizedDate(date, { weekday: 'short', timeZone: 'UTC' })
  }

  function formatGoalProfile(profile: string | null) {
    if (!profile) return '–'
    const key = GOAL_PROFILE_KEYS[profile]
    return key ? t.value(key) : profile.toLowerCase().replace(/_/g, ' ')
  }

  const GOAL_PROFILE_KEYS: Record<string, string> = {
    LOSE: 'nutrition_profile_lose',
    MAINTAIN: 'nutrition_profile_maintain',
    GAIN: 'nutrition_profile_gain'
  }

  const FUEL_LABEL_KEYS: Record<string, string> = {
    Performance: 'nutrition_fuel_performance',
    Steady: 'nutrition_fuel_steady',
    Eco: 'nutrition_fuel_eco'
  }

  function fuelLabel(label: string) {
    const key = FUEL_LABEL_KEYS[label]
    return key ? t.value(key) : label
  }

  function getFuelStateColor(state: number) {
    if (state === 3) return 'error'
    if (state === 2) return 'warning'
    return 'success'
  }
</script>
