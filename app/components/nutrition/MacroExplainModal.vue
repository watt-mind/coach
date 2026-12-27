<template>
  <UModal
    v-model:open="isOpen"
    :ui="{
      content: 'sm:max-w-md z-[9999]',
      overlay: 'z-[9998]'
    }"
    :title="t('state_analysis_title', { state: t(`history_table_${label.toLowerCase()}`) })"
    :description="t('macro_modal_desc')"
  >
    <template #body>
      <div class="space-y-4">
        <p
          v-if="weightAssumed"
          class="rounded-lg bg-muted p-3 text-sm text-default"
          data-testid="assumed-weight"
        >
          {{ t('assumed_weight_note', { weight: formatWeight(weight || 75) }) }}
          <NuxtLink to="/profile/settings?tab=basic" class="font-semibold text-primary underline">
            {{ t('assumed_weight_link') }}
          </NuxtLink>
        </p>

        <div>
          <p class="text-3xl font-semibold tabular-nums text-highlighted">
            {{ formatNumber(actual) }} <span class="text-base text-muted">{{ unit }}</span>
          </p>
          <div class="mt-3 flex items-center justify-between text-sm">
            <span class="text-muted">{{ t('total_daily_target') }}</span>
            <span class="font-semibold text-highlighted"
              >{{ formatNumber(target) }} {{ unit }}</span
            >
          </div>
          <div class="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-accented">
            <div
              class="h-full rounded-full bg-primary"
              :style="{ width: `${Math.min((actual / target) * 100, 100)}%` }"
            />
          </div>
        </div>

        <div class="divide-y divide-default">
          <div
            v-for="item in breakdown"
            :key="item.label"
            class="flex items-start justify-between gap-3 py-3"
          >
            <div class="min-w-0">
              <div class="flex items-center gap-1.5 text-sm font-semibold text-default">
                <span>{{ item.label }}</span>
                <UTooltip v-if="item.badgeLabel && item.badgeTooltip" :text="item.badgeTooltip">
                  <UBadge
                    tabindex="0"
                    size="xs"
                    variant="subtle"
                    :color="(item.badgeColor as any) || 'neutral'"
                    class="font-semibold text-xs px-1.5 py-0.5 leading-none"
                  >
                    {{ item.badgeLabel }}
                  </UBadge>
                </UTooltip>
              </div>
              <p class="text-xs text-muted">{{ item.description }}</p>
            </div>
            <p class="whitespace-nowrap text-sm font-semibold text-highlighted">{{ item.value }}</p>
          </div>
        </div>

        <div class="rounded-lg bg-primary/10 p-3">
          <p class="text-xs font-semibold text-primary">{{ t('coach_insight') }}</p>
          <p class="mt-1 text-sm leading-relaxed text-default">{{ coachTip }}</p>
        </div>
      </div>
    </template>
  </UModal>
</template>

<script setup lang="ts">
  import { bodyWeightUnit } from '~/utils/display-units'
  import { useTranslate } from '@tolgee/vue'

  const { t } = useTranslate('nutrition')
  const props = defineProps<{
    modelValue: boolean
    label: string
    actual: number
    target: number
    unit: string
    fuelState: number
    settings: any
    weight: number
    fuelingPlan?: any
  }>()

  const emit = defineEmits<{
    'update:modelValue': [value: boolean]
  }>()

  const DEFAULT_CARB_RANGES = { 1: [2.5, 4.0], 2: [4.5, 6.5], 3: [7.0, 10.0] } as const

  const userStore = useUserStore()
  const { formatWeight } = useFormat()
  function perWeight(gramsPerKg: number, trimZeros = false) {
    const unit = bodyWeightUnit(userStore.profile?.weightUnits)
    const amount = formatNumber(gramsPerKg * unit.factor, 2, { trimZeros })
    return amount + (unit.label === 'lbs' ? ' g/lb' : ' g/kg')
  }
  // Without a known weight the targets are calculated for a standard one.
  const weightAssumed = computed(() => Boolean(userStore.profile) && !userStore.currentWeightKg)
  const weightDescription = computed(() =>
    t.value(weightAssumed.value ? 'item_weight_assumed_desc' : 'item_weight_desc')
  )

  const isOpen = computed({
    get: () => props.modelValue,
    set: (val) => emit('update:modelValue', val)
  })

  const breakdown = computed(() => {
    const items = []
    const s = props.settings || {}
    const w = props.weight || 75
    const safeWeight = Math.max(1, w)
    const target = Math.max(0, Number(props.target || 0))
    const actual = Math.max(0, Number(props.actual || 0))
    const adjustmentMultiplier = 1 + (s.targetAdjustmentPercent || 0) / 100

    const windows = Array.isArray(props.fuelingPlan?.windows) ? props.fuelingPlan.windows : []
    const sumWindowMacro = (
      macroKey: 'targetCarbs' | 'targetProtein' | 'targetFat',
      types?: string[]
    ) =>
      windows
        .filter((win: any) => !types || types.includes(win.type))
        .reduce((sum: number, win: any) => sum + Math.max(0, Number(win?.[macroKey] || 0)), 0)

    if (props.label === 'Carbs') {
      const sensitivity = s.fuelingSensitivity || 1.0
      const scaling = s.carbScalingFactor || 1.0
      const weight = safeWeight

      // The middle of the fuel state's range, as in server/utils/nutrition-domain/day-plan.ts.
      const state = props.fuelState >= 3 ? 3 : props.fuelState === 2 ? 2 : 1
      const [min, max] = DEFAULT_CARB_RANGES[state]
      const base = ((s[`fuelState${state}Min`] ?? min) + (s[`fuelState${state}Max`] ?? max)) / 2
      // A cap, a locked or loading day: what the factors alone do not explain.
      const other = target - weight * base * sensitivity * scaling * adjustmentMultiplier
      const workoutAllocation = sumWindowMacro('targetCarbs', [
        'PRE_WORKOUT',
        'INTRA_WORKOUT',
        'POST_WORKOUT',
        'TRANSITION'
      ])
      const baseAllocation = sumWindowMacro('targetCarbs', ['DAILY_BASE'])
      const fallbackBaseAllocation = Math.max(0, target - workoutAllocation)
      const totalAllocation = sumWindowMacro('targetCarbs')

      items.push({
        label: t.value('item_metabolic_baseline'),
        description: t.value('item_metabolic_baseline_desc', { state: props.fuelState }),
        value: perWeight(base, true)
      })
      items.push({
        label: t.value('item_sensitivity'),
        description: t.value('item_sensitivity_desc'),
        value: `× ${formatNumber(sensitivity, 2, { trimZeros: true })}`
      })
      if (scaling !== 1) {
        items.push({
          label: t.value('item_carb_scaling'),
          description: t.value('item_carb_scaling_desc'),
          value: `× ${formatNumber(scaling, 2, { trimZeros: true })}`
        })
      }
      if (s.targetAdjustmentPercent) {
        items.push({
          label: t.value('item_goal_adjustment'),
          description: t.value('item_goal_adjustment_desc'),
          value: `${s.targetAdjustmentPercent > 0 ? '+' : ''}${s.targetAdjustmentPercent}%`
        })
      }
      // Rounding of the day's windows stays within a few grams
      if (Math.abs(other) > 5) {
        items.push({
          label: t.value('item_carb_other'),
          description: t.value('item_carb_other_desc'),
          value: `${other > 0 ? '+' : ''}${formatNumber(other)} g`
        })
      }

      if (totalAllocation > 0) {
        items.push({
          label: t.value('item_window_alloc'),
          description: t.value('item_window_alloc_carbs_desc'),
          value: `${formatNumber(workoutAllocation)} g`
        })
        if (baseAllocation > 0) {
          items.push({
            label: t.value('item_daily_base_alloc'),
            description: t.value('item_daily_base_alloc_desc'),
            value: `${formatNumber(baseAllocation)} g`
          })
        } else if (fallbackBaseAllocation > 0) {
          items.push({
            label: t.value('item_unassigned'),
            description: t.value('item_unassigned_carbs_desc'),
            value: `${formatNumber(fallbackBaseAllocation)} g`
          })
        }
      }

      const finalGkg = target / weight
      items.push({
        label: t.value('item_final_intensity'),
        description: t.value('item_final_intensity_carbs_desc'),
        value: perWeight(finalGkg)
      })
      items.push({
        label: t.value('item_energy'),
        description: t.value('item_energy_carbs_desc'),
        value: `${formatNumber(target * 4)} kcal`
      })
      items.push({
        label: t.value('item_progress'),
        description: t.value('item_progress_desc'),
        value:
          actual >= target
            ? t.value('grams_above', { grams: formatNumber(actual - target) })
            : t.value('grams_remaining', { grams: formatNumber(target - actual) })
      })
    } else if (props.label === 'Protein') {
      const workoutAllocation = sumWindowMacro('targetProtein', [
        'PRE_WORKOUT',
        'INTRA_WORKOUT',
        'POST_WORKOUT',
        'TRANSITION'
      ])
      const baseAllocation = sumWindowMacro('targetProtein', ['DAILY_BASE'])
      const fallbackBaseAllocation = Math.max(0, target - workoutAllocation)
      const totalAllocation = sumWindowMacro('targetProtein')
      const finalGkg = target / safeWeight

      items.push({
        label: t.value('item_muscle'),
        description: t.value('item_muscle_desc'),
        value: perWeight(s.baseProteinPerKg || 1.6, true)
      })
      items.push({
        label: t.value('item_weight'),
        description: weightDescription.value,
        value: formatWeight(w)
      })
      if (totalAllocation > 0) {
        items.push({
          label: t.value('item_recovery_alloc'),
          description: t.value('item_recovery_alloc_desc'),
          value: `${formatNumber(workoutAllocation)} g`
        })
        if (baseAllocation > 0) {
          items.push({
            label: t.value('item_meal_alloc'),
            description: t.value('item_meal_alloc_protein_desc'),
            value: `${formatNumber(baseAllocation)} g`
          })
        } else if (fallbackBaseAllocation > 0) {
          items.push({
            label: t.value('item_unassigned'),
            description: t.value('item_unassigned_protein_desc'),
            value: `${formatNumber(fallbackBaseAllocation)} g`
          })
        }
      }
      items.push({
        label: t.value('item_final_intensity'),
        description: t.value('item_final_intensity_desc'),
        value: perWeight(finalGkg)
      })
      items.push({
        label: t.value('item_energy'),
        description: t.value('item_energy_protein_desc'),
        value: `${formatNumber(target * 4)} kcal`
      })
      items.push({
        label: t.value('item_progress'),
        description: t.value('item_progress_desc'),
        value:
          actual >= target
            ? t.value('grams_above', { grams: formatNumber(actual - target) })
            : t.value('grams_remaining', { grams: formatNumber(target - actual) })
      })
    } else if (props.label === 'Fat') {
      const workoutAllocation = sumWindowMacro('targetFat', [
        'PRE_WORKOUT',
        'INTRA_WORKOUT',
        'POST_WORKOUT',
        'TRANSITION'
      ])
      const baseAllocation = sumWindowMacro('targetFat', ['DAILY_BASE'])
      const fallbackBaseAllocation = Math.max(0, target - workoutAllocation)
      const totalAllocation = sumWindowMacro('targetFat')
      const finalGkg = target / safeWeight

      items.push({
        label: t.value('item_hormonal'),
        description: t.value('item_hormonal_desc'),
        value: perWeight(s.baseFatPerKg || 1.0, true)
      })
      items.push({
        label: t.value('item_weight'),
        description: weightDescription.value,
        value: formatWeight(w)
      })
      if (totalAllocation > 0) {
        items.push({
          label: t.value('item_window_alloc'),
          description: t.value('item_window_alloc_fat_desc'),
          value: `${formatNumber(workoutAllocation)} g`
        })
        if (baseAllocation > 0) {
          items.push({
            label: t.value('item_meal_alloc'),
            description: t.value('item_meal_alloc_fat_desc'),
            value: `${formatNumber(baseAllocation)} g`
          })
        } else if (fallbackBaseAllocation > 0) {
          items.push({
            label: t.value('item_unassigned'),
            description: t.value('item_unassigned_fat_desc'),
            value: `${formatNumber(fallbackBaseAllocation)} g`
          })
        }
      }
      items.push({
        label: t.value('item_final_intensity'),
        description: t.value('item_final_intensity_desc'),
        value: perWeight(finalGkg)
      })
      items.push({
        label: t.value('item_energy'),
        description: t.value('item_energy_fat_desc'),
        value: `${formatNumber(target * 9)} kcal`
      })
      items.push({
        label: t.value('item_progress'),
        description: t.value('item_progress_desc'),
        value:
          actual >= target
            ? t.value('grams_above', { grams: formatNumber(actual - target) })
            : t.value('grams_remaining', { grams: formatNumber(target - actual) })
      })
    } else if (props.label === 'Calories') {
      const fp = props.fuelingPlan?.dailyTotals || props.settings?.fuelingPlan?.dailyTotals || {}
      const bmrBase = Math.round(s.bmr || 1600)
      const baseCaloriesMode =
        fp.baseCaloriesMode ||
        (s.baseCaloriesMode === 'MANUAL_NON_EXERCISE' ? 'MANUAL_NON_EXERCISE' : 'AUTO')
      const activityMultipliers: Record<string, number> = {
        SEDENTARY: 1.2,
        LIGHTLY_ACTIVE: 1.375,
        ACTIVE: 1.55,
        MODERATELY_ACTIVE: 1.725,
        VERY_ACTIVE: 1.9,
        EXTRA_ACTIVE: 2.1
      }
      const fallbackBaseCalories =
        baseCaloriesMode === 'MANUAL_NON_EXERCISE'
          ? Number(s.nonExerciseBaseCalories || 0)
          : bmrBase * (activityMultipliers[s.activityLevel || 'ACTIVE'] || 1.55)
      const baseCalories = Math.round(fp.baseCalories || fallbackBaseCalories)

      if (baseCaloriesMode === 'MANUAL_NON_EXERCISE') {
        items.push({
          label: t.value('item_manual_baseline'),
          description: t.value('item_manual_baseline_desc'),
          value: `${formatNumber(baseCalories)} kcal`
        })
      } else {
        items.push({
          label: t.value('item_base_auto'),
          description: t.value('item_base_auto_desc'),
          value: `${formatNumber(baseCalories)} kcal`
        })
        items.push({
          label: t.value('item_bmr'),
          description: t.value('item_bmr_desc'),
          value: `${formatNumber(bmrBase)} kcal`
        })
      }

      // Show specific workouts if present
      if (fp.workoutCalories && fp.workoutCalories.length > 0) {
        fp.workoutCalories.forEach((w: any) => {
          const sourceType = w?.sourceType === 'actual' ? 'actual' : 'estimated'
          items.push({
            label: w.title || t.value('item_training_demand'),
            description:
              sourceType === 'actual' ? t.value('item_actual_desc') : t.value('item_est_desc'),
            value: `+${formatNumber(w.calories)} kcal`,
            badgeLabel: sourceType === 'actual' ? t.value('badge_actual') : t.value('badge_est'),
            badgeColor: sourceType === 'actual' ? 'success' : 'neutral',
            badgeTooltip:
              sourceType === 'actual' ? t.value('item_actual_tooltip') : t.value('item_est_tooltip')
          })
        })
      } else if (fp.activityCalories > 5) {
        items.push({
          label: t.value('item_training_demand'),
          description: t.value('item_today_desc'),
          value: `+${formatNumber(fp.activityCalories)} kcal`,
          badgeLabel: t.value('badge_est'),
          badgeColor: 'neutral',
          badgeTooltip: t.value('item_planned_tooltip')
        })
      }

      // Adjustment (Handle missing granular data explicitly)
      let adjustmentValue = fp.adjustmentCalories

      if (adjustmentValue === undefined) {
        // Fallback: estimate based on percent if missing from plan
        if (s.targetAdjustmentPercent) {
          const subtotal = baseCalories + (fp.activityCalories || 0)
          adjustmentValue = Math.round(subtotal * (s.targetAdjustmentPercent / 100))
        } else {
          // If no targetAdjustmentPercent, calculate the difference to reach the target
          adjustmentValue = props.target - baseCalories - (fp.activityCalories || 0)
        }
      }

      if (Math.abs(adjustmentValue) > 5) {
        items.push({
          label: t.value('item_goal_adjustment'),
          description: t.value('item_goal_applied_desc'),
          value: `${adjustmentValue > 0 ? '+' : ''}${formatNumber(adjustmentValue)} kcal`
        })
      }

      // The day's calorie target is the higher of its energy budget and what its macro targets
      // already imply. When the macros win, the lines above stop adding up to the number on screen,
      // so the difference is named rather than left as an unexplained gap.
      const energyBudget = baseCalories + Number(fp.activityCalories || 0) + Number(adjustmentValue)
      const macroFloor = Math.round(Number(props.target || 0) - energyBudget)
      if (macroFloor > 5) {
        items.push({
          label: t.value('item_macro_floor'),
          description: t.value('item_macro_floor_desc'),
          value: `+${formatNumber(macroFloor)} kcal`
        })
      }
    }

    return items
  })

  const coachTip = computed(() => {
    if (props.label === 'Carbs') {
      if (props.actual >= props.target) {
        return t.value('tip_carbs_reached')
      }
      return props.fuelState === 3 ? t.value('tip_carbs_high') : t.value('tip_carbs_low')
    }
    if (props.label === 'Protein') {
      return props.actual >= props.target
        ? t.value('tip_protein_reached')
        : t.value('tip_protein_spread')
    }
    if (props.label === 'Fat') {
      return props.actual >= props.target ? t.value('tip_fat_high') : t.value('tip_fat_quality')
    }
    return t.value('tip_default')
  })
</script>
