<template>
  <FitnessToday
    v-if="wellness.length || loading"
    compact
    :wellness="wellness"
    :loading="loading"
    :baseline-days="baselineDays"
    :deviations="deviations"
  />
</template>

<script setup lang="ts">
  import FitnessToday from '~/components/fitness/FitnessToday.vue'

  const userStore = useUserStore()
  const integrationStore = useIntegrationStore()
  const { getUserLocalDate } = useFormat()

  const settings = computed(() => userStore.user?.dashboardSettings?.fitnessCharts?.hrvRhrDual)
  const baselineDays = computed(() => settings.value?.baselineDays || 30)
  const deviations = computed(() => settings.value?.stdDevMultiplier || 1)

  const wellness = ref<any[]>([])
  const loading = ref(true)

  async function load() {
    const endDate = getUserLocalDate()
    const startDate = new Date(endDate)
    startDate.setUTCDate(endDate.getUTCDate() - baselineDays.value)
    try {
      wellness.value = await $fetch<any, string & {}>('/api/wellness', {
        query: { startDate: startDate.toISOString(), endDate: endDate.toISOString() }
      })
    } catch (error) {
      // The card is left out; the Wellness page reports loading problems.
      console.error('Failed to load recovery:', error)
    } finally {
      loading.value = false
    }
  }

  onMounted(load)
  watch(
    () => integrationStore.syncingData,
    (syncing) => {
      if (!syncing) void load()
    }
  )
</script>
