<template>
  <UModal
    :open="Boolean(placement)"
    :title="placement?.kind === 'add' ? t('architect_add_to_plan') : t('architect_move_to')"
    :description="placement?.title"
    @update:open="(open) => !open && $emit('close')"
  >
    <template #body>
      <div class="grid gap-4 sm:grid-cols-2">
        <UFormField :label="t('architect_week')">
          <USelect v-model="weekId" :items="weekItems" class="w-full" />
        </UFormField>
        <UFormField :label="t('dashboard_day')">
          <USelect v-model="dayIndex" :items="dayItems" class="w-full" />
        </UFormField>
      </div>
    </template>
    <template #footer>
      <UButton color="neutral" variant="outline" @click="$emit('close')">
        {{ tLibrary('architect_cancel') }}
      </UButton>
      <UButton color="primary" @click="$emit('confirm', { weekId, dayIndex })">
        {{ tLibrary('architect_apply') }}
      </UButton>
    </template>
  </UModal>
</template>

<script lang="ts">
  import { useTranslate } from '@tolgee/vue'

  export type PlanPlacement = { weekId: string; dayIndex: number; title?: string } & (
    { kind: 'move'; workoutId: string } | { kind: 'add'; template: any }
  )
</script>

<script setup lang="ts">
  const props = defineProps<{
    placement: PlanPlacement | null
    weeks: Array<{ id: string; label: string; blockName?: string }>
  }>()

  defineEmits<{
    close: []
    confirm: [target: { weekId: string; dayIndex: number }]
  }>()

  const { t } = useTranslate('plans')
  const { t: tLibrary } = useTranslate('library')
  const { formatLocalizedDate } = useLocalizedDate()

  const weekId = ref('')
  const dayIndex = ref(0)

  watch(
    () => props.placement,
    (placement) => {
      if (!placement) return
      weekId.value = placement.weekId
      dayIndex.value = placement.dayIndex
    },
    { immediate: true }
  )

  const weekItems = computed(() =>
    props.weeks.map((week) => ({
      value: week.id,
      label: week.blockName ? `${week.blockName} · ${week.label}` : week.label
    }))
  )

  // Monday first, as in the table; 2024-01-01 was a Monday.
  const dayItems = computed(() =>
    Array.from({ length: 7 }, (_, index) => ({
      value: index,
      label: formatLocalizedDate(new Date(Date.UTC(2024, 0, 1 + index)), {
        weekday: 'long',
        timeZone: 'UTC'
      })
    }))
  )
</script>
