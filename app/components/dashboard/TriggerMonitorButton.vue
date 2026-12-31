<template>
  <UTooltip :text="t('navbar_tasks_tooltip')" :content="{ side: 'bottom' }">
    <UButton
      color="neutral"
      variant="ghost"
      size="sm"
      icon="i-ph-queue-bold"
      class="relative"
      :aria-label="
        activeRunCount > 0 ? `${t('navbar_tasks')}, ${activeRunCount}` : t('navbar_tasks')
      "
      @click="
        () => {
          void toggle()
        }
      "
    >
      <template v-if="activeRunCount > 0" #trailing>
        <UBadge
          color="primary"
          size="xs"
          :ui="{ base: 'rounded-full' }"
          class="absolute -right-1 -top-1"
        >
          {{ activeRunCount }}
        </UBadge>
      </template>
    </UButton>
  </UTooltip>
</template>

<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'

  const { t } = useTranslate('dashboard')
  const { activeRunCount: liveRunCount } = useUserRunsState()
  // The server knows no runs, and the count can arrive before this button is hydrated.
  const mounted = ref(false)
  onMounted(() => {
    mounted.value = true
  })
  const activeRunCount = computed(() => (mounted.value ? liveRunCount.value : 0))
  const { toggle } = useTriggerMonitor()
</script>
