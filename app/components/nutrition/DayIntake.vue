<script setup lang="ts">
  /** What was logged of what the day's plan asks for. A row opens how its target was worked out. */
  import { useTranslate } from '@tolgee/vue'

  const props = defineProps<{
    nutrition: any
    settings?: any
    weight?: number
    fuelState: number
    /** Five numbers side by side instead of rows with bars. */
    compact?: boolean
  }>()

  const { t } = useTranslate('nutrition')

  const isFoodLogged = computed(
    () =>
      ['calories', 'carbs', 'protein', 'fat'].some((key) => props.nutrition?.[key] > 0) ||
      ['breakfast', 'lunch', 'dinner', 'snacks'].some((meal) => props.nutrition?.[meal]?.length > 0)
  )
  const isFluidLogged = computed(() => (props.nutrition?.waterMl || 0) > 0)

  // Solid food brings some assumed water, which the fluids total then includes
  const includesMealWater = computed(
    () =>
      isFluidLogged.value &&
      ['breakfast', 'lunch', 'dinner', 'snacks'].some((meal) =>
        props.nutrition?.[meal]?.some(
          (item: any) => item?.entryType !== 'HYDRATION' && !(item?.fluidMl > 0)
        )
      )
  )

  const MACROS = [
    { key: 'calories', label: 'Calories', unit: 'kcal' },
    { key: 'carbs', label: 'Carbs', unit: 'g' },
    { key: 'protein', label: 'Protein', unit: 'g' },
    { key: 'fat', label: 'Fat', unit: 'g' }
  ]

  const liters = (ml: number) => formatNumber(ml / 1000, 1)

  const rows = computed(() => {
    const macros = MACROS.map(({ key, label, unit }) => {
      const actual = Number(props.nutrition?.[key]) || 0
      const target = Number(props.nutrition?.[`${key}Goal`]) || 0
      return {
        key,
        label,
        unit,
        actual,
        target,
        title: t.value(`history_table_${key}`),
        isLogged: isFoodLogged.value,
        actualText: formatNumber(actual),
        targetText: formatNumber(target)
      }
    })

    const actual = Number(props.nutrition?.waterMl) || 0
    const target = Number(props.nutrition?.fuelingPlan?.dailyTotals?.fluid) || 2000
    const fluids = {
      key: 'fluids',
      label: 'Fluids',
      unit: 'L',
      actual,
      target,
      title: t.value('intake_fluids'),
      isLogged: isFluidLogged.value,
      actualText: liters(actual),
      targetText: liters(target)
    }

    return [...macros, fluids]
  })

  type Row = (typeof rows.value)[number]

  const barWidth = (row: Row) =>
    row.isLogged && row.target > 0 ? `${Math.min(100, (row.actual / row.target) * 100)}%` : '0%'

  const selectedMacro = ref<Row | null>(null)
  const isMacroOpen = ref(false)
  const isFluidsOpen = ref(false)

  function explain(row: Row) {
    if (row.key === 'fluids') {
      isFluidsOpen.value = true
      return
    }
    selectedMacro.value = row
    isMacroOpen.value = true
  }
</script>

<template>
  <div data-testid="day-intake">
    <p v-if="!isFoodLogged && !isFluidLogged" class="mb-2 text-sm text-muted">
      {{ t('intake_nothing_logged') }}
    </p>

    <div v-if="compact" class="grid grid-cols-3 items-start gap-x-4 gap-y-3">
      <button
        v-for="row in rows"
        :key="row.key"
        type="button"
        class="rounded-md text-left focus-visible:outline-2 focus-visible:outline-primary"
        @click="explain(row)"
      >
        <span class="block text-sm text-muted">{{ row.title }}</span>
        <span class="block text-base font-semibold tabular-nums text-highlighted">
          {{ row.isLogged ? row.actualText : '–' }}
          <span class="text-xs font-normal text-muted">
            {{ row.target ? `/ ${row.targetText} ${row.unit}` : row.unit }}
          </span>
        </span>
      </button>
    </div>

    <div v-else class="-mx-2">
      <button
        v-for="row in rows"
        :key="row.key"
        type="button"
        class="grid min-h-11 w-full grid-cols-[6.5rem_minmax(0,1fr)_auto] items-center gap-3 rounded-lg px-2 text-left transition-colors hover:bg-muted focus-visible:outline-2 focus-visible:outline-primary"
        @click="explain(row)"
      >
        <span class="truncate text-sm text-default">{{ row.title }}</span>
        <span class="h-1.5 overflow-hidden rounded-full bg-elevated">
          <span class="block h-full rounded-full bg-primary" :style="{ width: barWidth(row) }" />
        </span>
        <span class="min-w-28 text-right text-sm tabular-nums text-muted">
          <template v-if="row.isLogged">
            <span class="font-semibold text-highlighted">{{ row.actualText }}</span>
            {{ row.target ? `/ ${row.targetText} ${row.unit}` : row.unit }}
          </template>
          <template v-else-if="row.target">
            {{ t('intake_planned', { amount: `${row.targetText} ${row.unit}` }) }}
          </template>
          <template v-else>–</template>
        </span>
      </button>
    </div>

    <p v-if="includesMealWater" class="mt-2 text-xs text-muted">
      {{ t('intake_fluids_meal_water') }}
    </p>

    <NutritionMacroExplainModal
      v-if="selectedMacro"
      v-model="isMacroOpen"
      :label="selectedMacro.label"
      :actual="selectedMacro.actual"
      :target="selectedMacro.target"
      :unit="selectedMacro.unit"
      :fuel-state="fuelState"
      :settings="settings"
      :weight="weight || 75"
      :fueling-plan="nutrition?.fuelingPlan"
    />
    <DashboardHydrationExplainModal
      v-model="isFluidsOpen"
      :nutrition="nutrition"
      :settings="settings"
    />
  </div>
</template>
