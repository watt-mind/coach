<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'

  const props = defineProps<{ workouts: any[] }>()

  const { t } = useTranslate('nutrition')

  const links = computed(() =>
    props.workouts.map((workout) => ({
      label: workout.title,
      to: `/workouts/planned/${workout.id}`
    }))
  )
</script>

<template>
  <div
    v-if="links.length"
    class="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-sm text-muted"
  >
    <span>{{ t('missing_start_note') }}</span>
    <UButton
      v-if="links.length === 1"
      :to="links[0]!.to"
      color="neutral"
      variant="link"
      size="sm"
      class="px-0"
      icon="i-ph-clock-bold"
    >
      {{ t('missing_start_action') }}
    </UButton>
    <UDropdownMenu v-else :items="links">
      <UButton
        color="neutral"
        variant="link"
        size="sm"
        class="px-0"
        icon="i-ph-clock-bold"
        trailing-icon="i-ph-caret-down-bold"
      >
        {{ t('missing_start_action') }}
      </UButton>
    </UDropdownMenu>
  </div>
</template>
