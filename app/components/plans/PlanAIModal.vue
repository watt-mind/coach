<template>
  <UiSaveModal
    :saving="!!loading"
    :open="modelValue"
    :title="t('ai_title')"
    :description="t('ai_description')"
    @update:open="$emit('update:modelValue', $event)"
  >
    <template #body>
      <div class="space-y-4">
        <div v-if="weekLabel" class="flex items-center gap-2 p-3 bg-muted text-primary rounded-lg">
          <UIcon name="i-ph-calendar-blank-bold" class="w-5 h-5 flex-shrink-0" />
          <div>
            <div class="text-xs font-semibold text-muted">{{ t('ai_planning_for') }}</div>
            <div class="font-medium">{{ weekLabel }}</div>
          </div>
        </div>

        <p class="text-sm text-muted">
          {{ t('ai_intro') }}
        </p>

        <UFormField :label="t('ai_instructions')">
          <UTextarea
            v-model="instructions"
            :placeholder="t('ai_instructions_placeholder')"
            class="w-full"
            :rows="4"
            autofocus
          />
        </UFormField>

        <UAlert
          v-if="loadState === 'failed'"
          color="error"
          variant="soft"
          icon="i-ph-warning-circle-bold"
          :title="t('ai_workouts_load_failed')"
          :actions="[
            {
              label: $t({ key: 'retry', ns: 'common' }),
              color: 'neutral',
              variant: 'outline',
              onClick: () => void fetchWorkouts()
            }
          ]"
        />

        <div v-if="workouts.length > 0" class="space-y-2">
          <label class="block text-sm font-medium">{{ t('ai_keep_workouts') }}</label>
          <p class="text-xs text-muted mb-2">
            {{ t('ai_keep_hint') }}
          </p>
          <div class="max-h-40 overflow-y-auto border border-default rounded-lg p-2 space-y-1">
            <div
              v-for="workout in workouts"
              :key="workout.id"
              data-mouse-shortcut
              class="flex items-center gap-2 p-2 hover:bg-muted rounded cursor-pointer"
              @click="
                () => {
                  void toggleAnchor(workout.id)
                }
              "
            >
              <UCheckbox
                :aria-label="workout.title"
                :model-value="selectedIds.includes(workout.id)"
                @update:model-value="toggleAnchor(workout.id)"
                @click.stop
              />
              <div class="flex-1 text-xs">
                <div class="flex justify-between gap-3">
                  <span class="font-medium line-clamp-2">{{ workout.title }}</span>
                  <span class="shrink-0 text-muted">{{
                    formatLocalizedDate(workout.date, {
                      month: 'short',
                      day: 'numeric',
                      timeZone: 'UTC'
                    })
                  }}</span>
                </div>
                <div class="text-muted truncate">{{ activityTypeLabel(workout.type) }}</div>
              </div>
            </div>
          </div>
        </div>

        <div class="flex justify-end gap-2 mt-4">
          <UButton
            color="neutral"
            variant="outline"
            @click="
              () => {
                void $emit('update:modelValue', false)
              }
            "
            >{{ t('dashboard_cancel') }}</UButton
          >
          <UButton
            color="primary"
            :loading="loading || loadState === 'loading'"
            :disabled="loadState !== 'ready'"
            icon="i-ph-sparkle-bold"
            @click="
              () => {
                void generatePlan()
              }
            "
          >
            {{ t('ai_generate') }}
          </UButton>
        </div>
      </div>
    </template>
  </UiSaveModal>
</template>

<script setup lang="ts">
  import { useEnumLabel } from '~/composables/useEnumLabel'
  import { useTranslate } from '@tolgee/vue'
  import { createLatestRequest } from '~/utils/latest-request'

  const { activityTypeLabel } = useEnumLabel()

  const { t } = useTranslate('plans')
  const { formatLocalizedDate } = useLocalizedDate()

  const props = defineProps<{
    modelValue: boolean
    loading?: boolean
    weekLabel?: string
    startDate?: string
    endDate?: string
  }>()

  const emit = defineEmits(['update:modelValue', 'generate'])

  const instructions = ref('')
  const workouts = ref<any[]>([])
  const selectedIds = ref<string[]>([])

  /** Without the workouts of the week, a new plan could replace one the athlete wants to keep. */
  const loadState = ref<'loading' | 'ready' | 'failed'>('loading')
  const weekRequests = createLatestRequest(() => `${props.startDate}|${props.endDate}`)

  async function fetchWorkouts() {
    const isCurrent = weekRequests.begin()
    workouts.value = []
    selectedIds.value = []
    if (!props.startDate || !props.endDate) {
      loadState.value = 'ready'
      return
    }
    loadState.value = 'loading'
    try {
      const data: any[] = await ($fetch as any)('/api/planned-workouts', {
        query: {
          startDate: props.startDate,
          endDate: props.endDate,
          limit: 50
        }
      })
      if (!isCurrent()) return
      // Completed workouts are never replaced, so there is nothing to choose for them.
      workouts.value = data.filter((workout) => !workout.completed)
      // Select all by default? No, user might want to replace them.
      // But if they are "Anchors", maybe select Independent ones by default?
      // Let's leave unchecked by default for explicit opt-in.
      loadState.value = 'ready'
    } catch (e) {
      if (!isCurrent()) return
      console.error(e)
      loadState.value = 'failed'
    }
  }

  watch(
    [() => props.modelValue, () => props.startDate, () => props.endDate],
    ([isOpen]) => {
      if (isOpen) void fetchWorkouts()
    },
    { immediate: true }
  )

  function toggleAnchor(id: string) {
    if (selectedIds.value.includes(id)) {
      selectedIds.value = selectedIds.value.filter((i) => i !== id)
    } else {
      selectedIds.value.push(id)
    }
  }

  function generate() {
    // allow empty instructions if anchors are selected? No, usually needs instruction.
    // But "Regenerate" might be enough.
    // if (!instructions.value.trim()) return

    emit('generate', instructions.value, selectedIds.value)
  }

  // Alias for button click
  const generatePlan = generate
</script>
