<template>
  <div v-if="summaryItems.length > 0" class="grid grid-cols-2 gap-4 lg:grid-cols-4">
    <template v-for="cat in summaryItems" :key="cat.id">
      <UiStatCard
        v-if="cat.pb"
        clickable
        :label="formatType(cat.pb.type)"
        :value="formatValue(cat.pb)"
        :unit="cat.pb.unit === 's' ? undefined : cat.pb.unit === 'm' ? elevationUnit : cat.pb.unit"
        :icon="isRecent(cat.pb.date) ? 'i-heroicons-trophy' : undefined"
        @click="navigateTo('/performance/bests')"
      />
    </template>

    <NuxtLink
      to="/performance/bests"
      class="group flex items-center justify-between gap-2 rounded-xl border border-default bg-default p-4 text-sm font-medium text-highlighted transition-colors hover:border-accented"
    >
      {{ t('bests_summary_full_case') }}
      <UIcon name="i-heroicons-arrow-right" class="size-4 text-dimmed group-hover:text-primary" />
    </NuxtLink>
  </div>
</template>

<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'

  const { t } = useTranslate('performance')

  const { elevationUnit, elevationValue } = useDistanceUnits()
  const props = defineProps<{
    personalBests: any[]
  }>()

  const categories = computed(() => [
    { id: 'RUN', label: t.value('bests_summary_running') },
    { id: 'CYCLE', label: t.value('bests_summary_cycling') },
    { id: 'SWIM', label: t.value('bests_summary_swimming') }
  ])

  const summaryItems = computed(() => {
    if (!props.personalBests?.length) return []

    return categories.value
      .map((cat) => {
        const pbs = props.personalBests.filter((pb) => pb.category === cat.id)
        if (!pbs.length) return null

        let bestPb = null
        if (cat.id === 'RUN') {
          bestPb =
            pbs.find((p) => p.type === 'RUN_5K') || pbs.find((p) => p.type === 'RUN_1K') || pbs[0]
        } else if (cat.id === 'CYCLE') {
          bestPb =
            pbs.find((p) => p.type === 'POWER_20M') ||
            pbs.find((p) => p.type === 'POWER_60M') ||
            pbs[0]
        } else {
          bestPb = pbs[0]
        }

        return {
          ...cat,
          pb: bestPb
        }
      })
      .filter(Boolean) as any[]
  })

  function isRecent(date: string | Date) {
    const d = new Date(date)
    const thirtyDaysAgo = new Date()
    thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30)
    return d > thirtyDaysAgo
  }

  function formatValue(pb: any) {
    if (pb.unit === 'm') return `${elevationValue(pb.value)}`
    if (pb.unit === 's') {
      const mins = Math.floor(pb.value / 60)
      const secs = Math.floor(pb.value % 60)
      return `${mins}:${secs.toString().padStart(2, '0')}`
    }
    return `${Math.round(pb.value)}`
  }

  function formatType(type: string) {
    return type
      .replace(/_/g, ' ')
      .replace('RUN ', '')
      .replace(/POWER (.*)/, (_, value) => t.value('bests_summary_peak', { value }))
      .replace('ELEVATION GAIN', t.value('bests_summary_max_climb'))
  }
</script>
