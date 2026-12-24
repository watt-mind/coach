<template>
  <UModal
    v-model:open="isOpen"
    :ui="{
      content: 'sm:max-w-md z-[9999]',
      overlay: 'z-[9998]'
    }"
    :title="t('macro_modal_title')"
    :description="t('macro_modal_desc')"
  >
    <template #content>
      <div class="p-6 space-y-6">
        <!-- Header -->
        <div class="flex items-center justify-between">
          <div class="flex items-center gap-2">
            <UIcon :name="macroInfo.icon" class="w-6 h-6" :class="macroInfo.iconColor" />
            <h3 class="text-lg font-black uppercase tracking-tight text-gray-900 dark:text-white">
              {{ t('state_analysis_title', { state: t(`history_table_${label.toLowerCase()}`) }) }}
            </h3>
          </div>
          <div class="text-2xl font-black" :class="macroInfo.iconColor">
            {{ Math.round(actual) }}{{ unit }}
          </div>
        </div>

        <!-- Target Summary -->
        <div
          class="bg-gray-50 dark:bg-gray-900/50 p-4 rounded-xl border border-gray-100 dark:border-gray-800"
        >
          <div class="flex justify-between items-center mb-1">
            <span class="text-xs font-bold text-gray-400 uppercase tracking-widest">{{
              t('total_daily_target')
            }}</span>
            <span class="text-sm font-black text-gray-900 dark:text-white"
              >{{ Math.round(target) }}{{ unit }}</span
            >
          </div>
          <div class="h-1.5 w-full bg-gray-200 dark:bg-gray-800 rounded-full overflow-hidden mt-2">
            <div
              class="h-full bg-primary-500 rounded-full"
              :style="{ width: `${Math.min((actual / target) * 100, 100)}%` }"
            />
          </div>
        </div>

        <!-- Logic Breakdown -->
        <div class="space-y-4">
          <h4
            class="text-[10px] font-black uppercase text-gray-400 tracking-widest flex items-center gap-1"
          >
            <UIcon name="i-heroicons-cpu-chip" class="w-3.5 h-3.5" />
            {{ t('calc_logic') }}
          </h4>

          <div
            v-for="item in breakdown"
            :key="item.label"
            class="flex items-start justify-between py-2 border-b border-gray-100 dark:border-gray-800 last:border-0"
          >
            <div class="space-y-0.5">
              <div
                class="text-sm font-bold text-gray-700 dark:text-gray-200 flex items-center gap-1.5"
              >
                <span>{{ item.label }}</span>
                <UTooltip v-if="item.badgeLabel && item.badgeTooltip" :text="item.badgeTooltip">
                  <UBadge
                    size="xs"
                    variant="subtle"
                    :color="(item.badgeColor as any) || 'neutral'"
                    class="font-black uppercase tracking-wide text-[9px] px-1.5 py-0.5 leading-none"
                  >
                    {{ item.badgeLabel }}
                  </UBadge>
                </UTooltip>
              </div>
              <div class="text-[10px] text-gray-400 font-medium leading-tight max-w-[220px]">
                {{ item.description }}
              </div>
            </div>
            <div class="text-sm font-black text-gray-900 dark:text-white whitespace-nowrap">
              {{ item.value }}
            </div>
          </div>
        </div>

        <!-- Coach Tip -->
        <div
          class="bg-primary-50 dark:bg-primary-950/20 p-4 rounded-xl border border-primary-100 dark:border-primary-900"
        >
          <p
            class="text-sm font-bold text-primary-700 dark:text-primary-300 flex items-center gap-2"
          >
            <UIcon name="i-heroicons-light-bulb" class="w-4 h-4" />
            {{ t('coach_insight') }}
          </p>
          <p class="text-xs text-primary-600 dark:text-primary-400 mt-1 leading-relaxed italic">
            {{ coachTip }}
          </p>
        </div>

        <UButton
          color="neutral"
          variant="soft"
          block
          class="font-bold uppercase tracking-tight text-xs"
          @click="
            () => {
              isOpen = false
            }
          "
        >
          {{ $t({ key: 'a11y_close', ns: 'common' }) }}
        </UButton>
      </div>
    </template>
  </UModal>
</template>

<script setup lang="ts">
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

  const isOpen = computed({
    get: () => props.modelValue,
    set: (val) => emit('update:modelValue', val)
  })

  const macroInfo = computed(() => {
    switch (props.label) {
      case 'Carbs':
        return { icon: 'i-tabler-bread', iconColor: 'text-yellow-500' }
      case 'Protein':
        return { icon: 'i-tabler-egg', iconColor: 'text-blue-500' }
      case 'Fat':
        return { icon: 'i-tabler-droplet', iconColor: 'text-green-500' }
      default:
        return { icon: 'i-tabler-flame', iconColor: 'text-orange-500' }
    }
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
      // Calculate the "Reverse Base" that led to this target
      // This ensures the numbers in the breakdown always lead to the 'target' shown
      const sensitivity = s.fuelingSensitivity || 1.0
      const weight = safeWeight

      // target = weight * base * sensitivity * adjustment
      // base = target / (weight * sensitivity * adjustment)
      const base = target / (weight * sensitivity * adjustmentMultiplier)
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
        value: `${base.toFixed(1)} g/kg`
      })
      items.push({
        label: t.value('item_sensitivity'),
        description: t.value('item_sensitivity_desc'),
        value: `x${s.fuelingSensitivity || 1.0}`
      })
      if (s.targetAdjustmentPercent !== 0) {
        items.push({
          label: t.value('item_goal_adjustment'),
          description: t.value('item_goal_adjustment_desc', { goal: s.goalProfile }),
          value: `${s.targetAdjustmentPercent > 0 ? '+' : ''}${s.targetAdjustmentPercent}%`
        })
      }

      if (totalAllocation > 0) {
        items.push({
          label: t.value('item_window_alloc'),
          description: t.value('item_window_alloc_carbs_desc'),
          value: `${Math.round(workoutAllocation)} g`
        })
        if (baseAllocation > 0) {
          items.push({
            label: t.value('item_daily_base_alloc'),
            description: t.value('item_daily_base_alloc_desc'),
            value: `${Math.round(baseAllocation)} g`
          })
        } else if (fallbackBaseAllocation > 0) {
          items.push({
            label: t.value('item_unassigned'),
            description: t.value('item_unassigned_carbs_desc'),
            value: `${Math.round(fallbackBaseAllocation)} g`
          })
        }
      }

      const finalGkg = target / weight
      items.push({
        label: t.value('item_final_intensity'),
        description: t.value('item_final_intensity_carbs_desc'),
        value: `${finalGkg.toFixed(2)} g/kg`
      })
      items.push({
        label: t.value('item_energy'),
        description: t.value('item_energy_carbs_desc'),
        value: `${Math.round(target * 4)} kcal`
      })
      items.push({
        label: t.value('item_progress'),
        description: t.value('item_progress_desc'),
        value:
          actual >= target
            ? t.value('grams_above', { grams: Math.round(actual - target) })
            : t.value('grams_remaining', { grams: Math.round(target - actual) })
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
        value: `${s.baseProteinPerKg || 1.6} g/kg`
      })
      items.push({
        label: t.value('item_weight'),
        description: t.value('item_weight_desc'),
        value: `${w.toFixed(1)} kg`
      })
      if (totalAllocation > 0) {
        items.push({
          label: t.value('item_recovery_alloc'),
          description: t.value('item_recovery_alloc_desc'),
          value: `${Math.round(workoutAllocation)} g`
        })
        if (baseAllocation > 0) {
          items.push({
            label: t.value('item_meal_alloc'),
            description: t.value('item_meal_alloc_protein_desc'),
            value: `${Math.round(baseAllocation)} g`
          })
        } else if (fallbackBaseAllocation > 0) {
          items.push({
            label: t.value('item_unassigned'),
            description: t.value('item_unassigned_protein_desc'),
            value: `${Math.round(fallbackBaseAllocation)} g`
          })
        }
      }
      items.push({
        label: t.value('item_final_intensity'),
        description: t.value('item_final_intensity_desc'),
        value: `${finalGkg.toFixed(2)} g/kg`
      })
      items.push({
        label: t.value('item_energy'),
        description: t.value('item_energy_protein_desc'),
        value: `${Math.round(target * 4)} kcal`
      })
      items.push({
        label: t.value('item_progress'),
        description: t.value('item_progress_desc'),
        value:
          actual >= target
            ? t.value('grams_above', { grams: Math.round(actual - target) })
            : t.value('grams_remaining', { grams: Math.round(target - actual) })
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
        value: `${s.baseFatPerKg || 1.0} g/kg`
      })
      items.push({
        label: t.value('item_weight'),
        description: t.value('item_weight_desc'),
        value: `${w.toFixed(1)} kg`
      })
      if (totalAllocation > 0) {
        items.push({
          label: t.value('item_window_alloc'),
          description: t.value('item_window_alloc_fat_desc'),
          value: `${Math.round(workoutAllocation)} g`
        })
        if (baseAllocation > 0) {
          items.push({
            label: t.value('item_meal_alloc'),
            description: t.value('item_meal_alloc_fat_desc'),
            value: `${Math.round(baseAllocation)} g`
          })
        } else if (fallbackBaseAllocation > 0) {
          items.push({
            label: t.value('item_unassigned'),
            description: t.value('item_unassigned_fat_desc'),
            value: `${Math.round(fallbackBaseAllocation)} g`
          })
        }
      }
      items.push({
        label: t.value('item_final_intensity'),
        description: t.value('item_final_intensity_desc'),
        value: `${finalGkg.toFixed(2)} g/kg`
      })
      items.push({
        label: t.value('item_energy'),
        description: t.value('item_energy_fat_desc'),
        value: `${Math.round(target * 9)} kcal`
      })
      items.push({
        label: t.value('item_progress'),
        description: t.value('item_progress_desc'),
        value:
          actual >= target
            ? t.value('grams_above', { grams: Math.round(actual - target) })
            : t.value('grams_remaining', { grams: Math.round(target - actual) })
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
          value: `${baseCalories} kcal`
        })
      } else {
        items.push({
          label: t.value('item_base_auto'),
          description: t.value('item_base_auto_desc'),
          value: `${baseCalories} kcal`
        })
        items.push({
          label: t.value('item_bmr'),
          description: t.value('item_bmr_desc'),
          value: `${bmrBase} kcal`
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
            value: `+${Math.round(w.calories)} kcal`,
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
          value: `+${Math.round(fp.activityCalories)} kcal`,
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
          label: t.value('item_goal_adjustment_named', { goal: s.goalProfile || 'MAINTAIN' }),
          description: t.value('item_goal_applied_desc'),
          value: `${adjustmentValue > 0 ? '+' : ''}${Math.round(adjustmentValue)} kcal`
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
          value: `+${macroFloor} kcal`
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
