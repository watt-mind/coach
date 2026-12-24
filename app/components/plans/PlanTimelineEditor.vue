<template>
  <div class="space-y-6 p-1">
    <div class="flex items-center justify-between">
      <h3 class="text-lg font-bold">{{ t('dashboard_edit_plan_structure') }}</h3>
      <UButton
        color="primary"
        variant="soft"
        icon="i-heroicons-plus"
        size="sm"
        @click="
          () => {
            void addBlockAtEnd()
          }
        "
      >
        {{ t('editor_add_block') }}
      </UButton>
    </div>

    <div class="space-y-4 max-h-[60vh] overflow-y-auto px-1">
      <div
        v-for="(block, index) in localBlocks"
        :key="block.id"
        class="border border-gray-200 dark:border-gray-700 rounded-lg p-4 bg-white dark:bg-gray-800 relative group"
      >
        <!-- Reorder Handles -->
        <div
          class="absolute -left-2 top-1/2 -translate-y-1/2 flex flex-col gap-1 opacity-0 group-hover:opacity-100 transition-opacity"
        >
          <UButton
            v-if="index > 0"
            :aria-label="$t({ key: 'a11y_move_up', ns: 'common' })"
            icon="i-heroicons-chevron-up"
            size="xs"
            color="neutral"
            variant="ghost"
            @click="
              () => {
                void moveBlock(index, -1)
              }
            "
          />
          <UButton
            v-if="index < localBlocks.length - 1"
            :aria-label="$t({ key: 'a11y_move_down', ns: 'common' })"
            icon="i-heroicons-chevron-down"
            size="xs"
            color="neutral"
            variant="ghost"
            @click="
              () => {
                void moveBlock(index, 1)
              }
            "
          />
        </div>

        <div class="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <UFormField :label="t('editor_block_name')">
            <UInput v-model="block.name" class="w-full" />
          </UFormField>

          <UFormField :label="t('dashboard_type')">
            <USelect v-model="block.type" :items="typeOptions" value-key="value" class="w-full" />
            <template #help>
              <div class="text-[10px] italic leading-tight text-muted mt-1 whitespace-normal">
                {{ getTypeDescription(block.type) }}
              </div>
            </template>
          </UFormField>

          <UFormField :label="t('editor_primary_focus')">
            <USelect
              v-model="block.primaryFocus"
              :items="focusOptions"
              value-key="value"
              class="w-full"
            />
            <template #help>
              <div class="text-[10px] italic leading-tight text-muted mt-1 whitespace-normal">
                {{ getFocusDescription(block.primaryFocus) }}
              </div>
            </template>
          </UFormField>

          <UFormField :label="t('editor_duration_weeks')">
            <UInputNumber v-model="block.durationWeeks" :min="1" :max="12" class="w-full" />
          </UFormField>
        </div>

        <div
          class="mt-4 flex justify-between items-center border-t border-gray-100 dark:border-gray-700 pt-3"
        >
          <div class="text-[10px] text-muted uppercase font-bold tracking-widest">
            {{ t('wizard_starts', { date: formatStartDate(calculateBlockStartDate(index)) }) }}
          </div>
          <UButton
            color="error"
            variant="ghost"
            icon="i-heroicons-trash"
            size="xs"
            @click="
              () => {
                void removeBlock(index)
              }
            "
          >
            {{ t('index_delete') }}
          </UButton>
        </div>
      </div>
    </div>

    <div class="flex justify-end gap-3 pt-4 border-t border-gray-100 dark:border-gray-800">
      <UButton
        color="neutral"
        variant="ghost"
        @click="
          () => {
            void emit('cancel')
          }
        "
        >{{ t('dashboard_cancel') }}</UButton
      >
      <UButton
        color="primary"
        :loading="saving"
        @click="
          () => {
            void saveChanges()
          }
        "
        >{{ t('editor_save_structure') }}</UButton
      >
    </div>
  </div>
</template>

<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'
  import { addWeeks } from 'date-fns'
  import { TRAINING_BLOCK_TYPES, TRAINING_BLOCK_FOCUSES } from '~/utils/training-constants'

  const { t } = useTranslate('plans')

  const props = defineProps<{
    planId: string
    blocks: any[]
    startDate: string | Date
  }>()

  const emit = defineEmits(['save', 'cancel'])
  const { formatLocalizedDate } = useLocalizedDate()
  const toast = useToast()

  const localBlocks = ref<any[]>(
    JSON.parse(JSON.stringify(props.blocks)).sort((a: any, b: any) => a.order - b.order)
  )
  const saving = ref(false)

  const typeOptions = computed(() =>
    TRAINING_BLOCK_TYPES.map((type) => ({
      value: type.value,
      label: t.value(`editor_type_${type.value.toLowerCase()}`)
    }))
  )
  const focusOptions = computed(() =>
    TRAINING_BLOCK_FOCUSES.map((focus) => ({
      value: focus.value,
      label: t.value(`dashboard_focus_option_${focus.value.toLowerCase()}`)
    }))
  )

  function getTypeDescription(value: string) {
    return TRAINING_BLOCK_TYPES.some((type) => type.value === value)
      ? t.value(`editor_type_${value.toLowerCase()}_desc`)
      : ''
  }

  function getFocusDescription(value: string) {
    return TRAINING_BLOCK_FOCUSES.some((focus) => focus.value === value)
      ? t.value(`editor_focus_${value.toLowerCase()}_desc`)
      : ''
  }

  function formatStartDate(date: Date) {
    return formatLocalizedDate(date, {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
      timeZone: 'UTC'
    })
  }

  function calculateBlockStartDate(index: number) {
    let start = new Date(props.startDate)
    for (let i = 0; i < index; i++) {
      start = addWeeks(start, localBlocks.value[i].durationWeeks)
    }
    return start
  }

  function addBlockAtEnd() {
    localBlocks.value.push({
      id: `new-${Date.now()}`,
      name: 'New Phase',
      type: 'BASE',
      primaryFocus: 'AEROBIC_ENDURANCE',
      durationWeeks: 4,
      order: localBlocks.value.length + 1,
      isNew: true
    })
  }

  function removeBlock(index: number) {
    if (localBlocks.value.length <= 1) {
      toast.add({ title: t.value('editor_min_one_block'), color: 'error' })
      return
    }
    localBlocks.value.splice(index, 1)
  }

  function moveBlock(index: number, delta: number) {
    const newIndex = index + delta
    if (newIndex < 0 || newIndex >= localBlocks.value.length) return

    const temp = localBlocks.value[index]
    localBlocks.value[index] = localBlocks.value[newIndex]
    localBlocks.value[newIndex] = temp
  }

  async function saveChanges() {
    saving.value = true
    try {
      await $fetch<any, string & {}>(`/api/plans/${props.planId}/replan-structure`, {
        method: 'POST',
        body: {
          blocks: localBlocks.value.map((b: any, idx: number) => ({
            ...b,
            order: idx + 1
          }))
        }
      })

      toast.add({ title: t.value('editor_structure_updated'), color: 'success' })
      emit('save')
    } catch (error: any) {
      toast.add({
        title: t.value('editor_update_failed'),
        description: error.data?.message || t.value('wizard_unknown_error'),
        color: 'error'
      })
    } finally {
      saving.value = false
    }
  }
</script>
