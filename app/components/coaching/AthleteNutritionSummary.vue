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
      icon="i-heroicons-exclamation-triangle"
      :title="t('nutrition_error_title')"
      :description="error.message || t('nutrition_error_desc')"
    />

    <template v-else-if="nutrition">
      <div class="grid grid-cols-1 md:grid-cols-3 xl:grid-cols-4 gap-4">
        <UCard :ui="mobileListCardUi">
          <template #header>
            <h3 class="text-base font-semibold text-highlighted">
              {{ t('nutrition_goal_profile') }}
            </h3>
          </template>
          <p class="text-2xl font-bold capitalize">
            {{ formatGoalProfile(nutrition.targets.goalProfile) }}
          </p>
        </UCard>

        <UCard :ui="mobileListCardUi">
          <template #header>
            <h3 class="text-base font-semibold text-highlighted">
              {{ t('nutrition_carb_target') }}
            </h3>
          </template>
          <p class="text-2xl font-bold">
            {{ nutrition.targets.currentCarbMaxPerHour ?? '--' }}
            <span class="text-sm font-normal text-muted">
              {{
                t('nutrition_goal_value', {
                  value: nutrition.targets.ultimateCarbGoalPerHour ?? '--'
                })
              }}
            </span>
          </p>
        </UCard>

        <UCard :ui="mobileListCardUi">
          <template #header>
            <h3 class="text-base font-semibold text-highlighted">
              {{ t('nutrition_sodium_target') }}
            </h3>
          </template>
          <p class="text-2xl font-bold">
            {{ nutrition.targets.sodiumTargetMgPerHour ?? '--' }}
            <span class="text-sm font-normal text-muted">mg/hr</span>
          </p>
        </UCard>

        <UCard :ui="mobileListCardUi">
          <template #header>
            <h3 class="text-base font-semibold text-highlighted">
              {{ t('nutrition_protein_fat') }}
            </h3>
          </template>
          <p class="text-2xl font-bold">
            {{ nutrition.targets.proteinPerKg ?? '--' }}g
            <span class="text-sm font-normal text-muted">
              / {{ nutrition.targets.fatPerKg ?? '--' }}g
            </span>
          </p>
        </UCard>
      </div>

      <UCard :ui="mobileListCardUi">
        <template #header>
          <div>
            <h3 class="text-base font-semibold text-highlighted">
              {{ t('nutrition_plan_title') }}
            </h3>
            <p class="text-xs text-muted">
              {{ t('nutrition_plan_desc', { count: nutrition.upcomingFuelingPlan.length }) }}
            </p>
          </div>
        </template>

        <div
          v-if="nutrition.upcomingFuelingPlan?.length"
          class="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-3"
        >
          <div
            v-for="day in nutrition.upcomingFuelingPlan"
            :key="day.date"
            class="rounded-lg border border-default p-3 text-center"
          >
            <p class="text-xs font-medium text-muted">
              {{ formatDayShort(day.date) }}
            </p>
            <UBadge
              :color="getFuelStateColor(day.state)"
              variant="subtle"
              class="mt-1 font-semibold"
            >
              {{ fuelLabel(day.label) }}
            </UBadge>
            <p class="mt-2 text-lg font-semibold">
              {{ day.carbsTarget ?? '--' }}
              <span class="text-xs font-normal text-muted">{{ t('nutrition_g_carbs') }}</span>
            </p>
            <p v-if="day.isRest" class="text-xs text-muted mt-1">
              {{ t('nutrition_rest_day') }}
            </p>
          </div>
        </div>
        <div v-else class="text-center py-8 text-muted">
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
    targets: {
      goalProfile: string | null
      targetAdjustmentPercent: number | null
      carbsPerHour: { low: number | null; medium: number | null; high: number | null }
      currentCarbMaxPerHour: number | null
      ultimateCarbGoalPerHour: number | null
      sodiumTargetMgPerHour: number | null
      proteinPerKg: number | null
      fatPerKg: number | null
      preWorkoutWindowMinutes: number | null
      postWorkoutWindowMinutes: number | null
    }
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
    if (!profile) return '--'
    const key = GOAL_PROFILE_KEYS[profile]
    return key ? t.value(key) : profile.toLowerCase().replace(/_/g, ' ')
  }

  const GOAL_PROFILE_KEYS: Record<string, string> = {
    LOSE: 'nutrition_profile_lose',
    MAINTAIN: 'nutrition_profile_maintain',
    GAIN: 'nutrition_profile_gain'
  }

  const FUEL_LABEL_KEYS: Record<string, string> = {
    Performance: 'status_form_performance',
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
