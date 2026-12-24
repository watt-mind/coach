<template>
  <div class="space-y-6">
    <!-- Fuel State Banner -->
    <div
      v-if="!hideBanner"
      class="rounded-xl p-4 sm:p-6 border transition-all duration-500"
      :class="[
        fuelState === 3
          ? 'bg-error/10 border-error/25'
          : fuelState === 2
            ? 'bg-warning/10 border-warning/25'
            : 'bg-elevated border-default'
      ]"
    >
      <div class="flex items-start justify-between">
        <div class="space-y-1">
          <div class="flex items-center gap-2">
            <h2
              class="text-lg font-semibold"
              :class="[
                fuelState === 3 ? 'text-error' : fuelState === 2 ? 'text-warning' : 'text-info'
              ]"
            >
              {{ t('fuel_state_banner', { state: fuelState, label: stateLabel }) }}
            </h2>
            <UTooltip v-if="isLocked" :text="t('manual_lock_tooltip')">
              <UIcon name="i-ph-lock-simple-bold" class="w-5 h-5 text-dimmed" />
            </UTooltip>
          </div>
          <p class="text-sm text-toned font-medium">
            {{ stateDescription }}
          </p>
        </div>

        <!-- Goal Profile Offset -->
        <div v-if="goalAdjustment !== 0" class="text-right">
          <div class="text-xs font-medium text-muted mb-1">
            {{ t('goal_offset') }}
          </div>
          <UBadge
            variant="soft"
            :color="goalAdjustment < 0 ? 'error' : 'success'"
            class="font-semibold"
          >
            {{ goalAdjustment > 0 ? '+' : '' }}{{ goalAdjustment }}%
          </UBadge>
        </div>
      </div>
    </div>

    <!-- Macro Summary Charts -->
    <div class="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4 px-1 sm:px-0">
      <div
        v-for="macro in macros"
        :key="macro.label"
        class="bg-default p-3 sm:p-4 rounded-xl border border-default overflow-hidden relative group cursor-pointer hover:border-primary/25 transition-colors"
        @click="
          () => {
            void showMacroExplain(macro)
          }
        "
      >
        <div class="flex items-center justify-between mb-2 sm:mb-3">
          <div class="flex items-center gap-1.5 sm:gap-2">
            <UIcon :name="macro.icon" class="w-4 h-4 sm:w-5 sm:h-5" :class="macro.iconColor" />
            <span class="text-xs font-medium text-muted">{{
              t(`history_table_${macro.label.toLowerCase()}`)
            }}</span>
          </div>
          <span class="text-2xs font-semibold" :class="macro.statusColor"
            >{{ macro.percentage }}%</span
          >
        </div>

        <div class="flex items-baseline gap-1 mb-1 sm:mb-2">
          <span class="text-xl sm:text-2xl font-semibold text-highlighted">{{
            Math.round(macro.actual)
          }}</span>
          <span class="text-2xs sm:text-sm font-semibold text-muted"
            >/ {{ Math.round(macro.target) }}{{ macro.unit }}</span
          >
        </div>

        <!-- Progress Bar -->
        <div class="h-2 w-full bg-elevated rounded-full overflow-hidden">
          <div
            class="h-full transition-all duration-1000 ease-out rounded-full"
            :class="macro.barColor"
            :style="{ width: `${Math.min(macro.percentage, 100)}%` }"
          />
        </div>

        <!-- Hover indicator -->
        <div
          class="absolute bottom-0 left-0 h-0.5 bg-primary w-full transform scale-x-0 group-hover:scale-x-100 transition-transform duration-300"
        />
      </div>
    </div>

    <NutritionMacroExplainModal
      v-if="selectedMacro"
      v-model="isExplainOpen"
      :label="selectedMacro.label"
      :actual="selectedMacro.actual"
      :target="selectedMacro.target"
      :unit="selectedMacro.unit"
      :fuel-state="fuelState"
      :settings="settings"
      :weight="weight"
      :fueling-plan="fuelingPlan"
    />
  </div>
</template>

<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'

  const { t } = useTranslate('nutrition')
  const props = withDefaults(
    defineProps<{
      fuelState: number
      isLocked?: boolean
      goalAdjustment?: number
      settings: any
      weight: number
      targets: {
        calories: number
        carbs: number
        protein: number
        fat: number
      }
      actuals: {
        calories: number
        carbs: number
        protein: number
        fat: number
      }
      fuelingPlan?: any
      hideBanner?: boolean
    }>(),
    {
      isLocked: false,
      goalAdjustment: 0,
      fuelingPlan: undefined,
      hideBanner: false
    }
  )
  const isExplainOpen = ref(false)
  const selectedMacro = ref<any>(null)

  function showMacroExplain(macro: any) {
    selectedMacro.value = macro
    isExplainOpen.value = true
  }

  const stateLabel = computed(() => {
    switch (props.fuelState) {
      case 3:
        return t.value('state_performance')
      case 2:
        return t.value('state_steady')
      default:
        return t.value('state_eco')
    }
  })

  const stateDescription = computed(() => {
    switch (props.fuelState) {
      case 3:
        return t.value('header_desc_3')
      case 2:
        return t.value('header_desc_2')
      default:
        return t.value('header_desc_1')
    }
  })

  const macros = computed(() => [
    {
      label: 'Calories',
      actual: props.actuals.calories,
      target: props.targets.calories,
      unit: '',
      icon: 'i-ph-fire-bold',
      iconColor: 'text-warning',
      barColor: 'bg-data-orange',
      percentage: Math.round((props.actuals.calories / props.targets.calories) * 100) || 0,
      statusColor: getStatusColor(props.actuals.calories / props.targets.calories)
    },
    {
      label: 'Carbs',
      actual: props.actuals.carbs,
      target: props.targets.carbs,
      unit: 'g',
      icon: 'i-ph-bread-bold',
      iconColor: 'text-warning',
      barColor: 'bg-data-amber',
      percentage: Math.round((props.actuals.carbs / props.targets.carbs) * 100) || 0,
      statusColor: getStatusColor(props.actuals.carbs / props.targets.carbs)
    },
    {
      label: 'Protein',
      actual: props.actuals.protein,
      target: props.targets.protein,
      unit: 'g',
      icon: 'i-ph-egg-bold',
      iconColor: 'text-info',
      barColor: 'bg-data-blue',
      percentage: Math.round((props.actuals.protein / props.targets.protein) * 100) || 0,
      statusColor: getStatusColor(props.actuals.protein / props.targets.protein)
    },
    {
      label: 'Fat',
      actual: props.actuals.fat,
      target: props.targets.fat,
      unit: 'g',
      icon: 'i-ph-drop-bold',
      iconColor: 'text-success',
      barColor: 'bg-data-green',
      percentage: Math.round((props.actuals.fat / props.targets.fat) * 100) || 0,
      statusColor: getStatusColor(props.actuals.fat / props.targets.fat)
    }
  ])

  function getStatusColor(ratio: number) {
    if (ratio > 1.1) return 'text-error'
    if (ratio > 0.9) return 'text-success'
    if (ratio > 0.7) return 'text-warning'
    return 'text-muted'
  }
</script>
