<template>
  <div class="space-y-4">
    <div class="flex justify-end">
      <UButton
        color="neutral"
        variant="outline"
        icon="i-ph-plus-bold"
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

    <div class="space-y-4">
      <div
        v-for="(block, index) in localBlocks"
        :key="block.id"
        class="border border-default rounded-lg p-4 bg-default relative group"
      >
        <!-- Reorder Handles -->
        <div
          class="absolute -left-2 top-1/2 -translate-y-1/2 flex flex-col gap-1 opacity-0 group-hover:opacity-100 transition-opacity"
        >
          <UButton
            v-if="index > 0"
            :aria-label="$t({ key: 'a11y_move_up', ns: 'common' })"
            icon="i-ph-caret-up-bold"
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
            icon="i-ph-caret-down-bold"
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
              <div class="text-2xs leading-tight text-muted mt-1 whitespace-normal">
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
              <div class="text-2xs leading-tight text-muted mt-1 whitespace-normal">
                {{ getFocusDescription(block.primaryFocus) }}
              </div>
            </template>
          </UFormField>

          <UFormField :label="t('editor_duration_weeks')">
            <UInputNumber
              v-model="block.durationWeeks"
              :min="1"
              :max="maxWeeks(block.id)"
              class="w-full"
            />
          </UFormField>
        </div>

        <div class="mt-4 flex justify-between items-center border-t border-default pt-3">
          <div class="text-xs text-muted font-medium">
            {{ t('wizard_starts', { date: formatStartDate(calculateBlockStartDate(index)) }) }}
          </div>
          <UButton
            color="error"
            variant="ghost"
            icon="i-ph-trash-bold"
            size="xs"
            @click="
              () => {
                void requestBlockRemoval(index)
              }
            "
          >
            {{ t('index_delete') }}
          </UButton>
        </div>
      </div>
    </div>

    <div
      class="sticky -bottom-4 z-10 -mx-4 -mb-4 flex justify-end gap-2 border-t border-default bg-default p-4 sm:-bottom-6 sm:-mx-6 sm:-mb-6 sm:px-6"
    >
      <UButton
        color="neutral"
        variant="outline"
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
            void requestSave()
          }
        "
        >{{ t('editor_save_structure') }}</UButton
      >
    </div>

    <PlanRemovalModal
      :open="Boolean(blockToRemove)"
      :title="`${t('architect_remove')}: ${blockToRemove?.name ?? ''}`"
      :description="t('architect_remove_block_description')"
      :confirm-label="t('architect_remove')"
      @cancel="blockToRemove = null"
      @confirm="confirmBlockRemoval"
    />
    <PlanRemovalModal
      :open="blocksToShorten.length > 0"
      :title="`${t('editor_save_structure')}: ${blocksToShorten.map(({ name }) => name).join(', ')}`"
      :description="t('editor_shorten_block_description')"
      :confirm-label="t('editor_save_structure')"
      @cancel="blocksToShorten = []"
      @confirm="saveChanges"
    />
  </div>
</template>

<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'
  import { TRAINING_BLOCK_TYPES, TRAINING_BLOCK_FOCUSES } from '~/utils/training-constants'
  import { planBlockStarts } from '#shared/plan-week-dates'
  import PlanRemovalModal from '~/components/plans/PlanRemovalModal.vue'
  import { openGeneratedWorkouts } from '~/utils/open-generated-workouts'

  const { serverError } = useServerMessage()

  const { t } = useTranslate('plans')

  const props = defineProps<{
    planId: string
    blocks: any[]
    startDate: string | Date
  }>()

  const emit = defineEmits(['save', 'cancel'])
  const { formatLocalizedDate } = useLocalizedDate()
  const { getUserLocalDate } = useFormat()
  const toast = useToast()

  const localBlocks = ref<any[]>(
    JSON.parse(JSON.stringify(props.blocks)).sort((a: any, b: any) => a.order - b.order)
  )
  // What the edit starts from, so that the server can refuse one of an older timeline.
  const baseBlocks = props.blocks.every((block) => block.updatedAt)
    ? props.blocks.map(({ id, updatedAt }) => ({ id, updatedAt }))
    : undefined
  const saving = ref(false)

  /** 12 weeks, or the length of a block that an older release made longer. */
  const maxWeeks = (blockId: string) =>
    Math.max(12, props.blocks.find(({ id }) => id === blockId)?.durationWeeks ?? 0)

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
    return planBlockStarts(props.startDate, props.blocks, localBlocks.value, getUserLocalDate())[
      index
    ]!
  }

  function addBlockAtEnd() {
    localBlocks.value.push({
      id: `new-${Date.now()}`,
      name: t.value('architect_default_phase'),
      type: 'BASE',
      primaryFocus: 'AEROBIC_ENDURANCE',
      durationWeeks: 4,
      order: localBlocks.value.length + 1,
      isNew: true
    })
  }

  /**
   * The generated sessions of removed blocks that the athlete was asked about. The server takes no
   * others from the calendar, for example those generated in another tab since.
   */
  const removedGeneratedIds = new Set<string>()

  /** The block that waits for a confirmation, as its open sessions leave the calendar on save. */
  const blockToRemove = ref<any | null>(null)

  function requestBlockRemoval(index: number) {
    if (localBlocks.value.length <= 1) {
      toast.add({ title: t.value('editor_min_one_block'), color: 'error' })
      return
    }
    const block = localBlocks.value[index]
    if (openGeneratedWorkouts(block.weeks, getUserLocalDate()).length) blockToRemove.value = block
    else removeBlock(block)
  }

  function confirmBlockRemoval() {
    for (const { id } of openGeneratedWorkouts(blockToRemove.value.weeks, getUserLocalDate())) {
      removedGeneratedIds.add(id)
    }
    removeBlock(blockToRemove.value)
    blockToRemove.value = null
  }

  function removeBlock(block: any) {
    localBlocks.value = localBlocks.value.filter((entry) => entry !== block)
  }

  function moveBlock(index: number, delta: number) {
    const newIndex = index + delta
    if (newIndex < 0 || newIndex >= localBlocks.value.length) return

    const temp = localBlocks.value[index]
    localBlocks.value[index] = localBlocks.value[newIndex]
    localBlocks.value[newIndex] = temp
  }

  /** Blocks that wait for a confirmation, as the open sessions of their cut weeks go on save. */
  const blocksToShorten = ref<any[]>([])

  function workoutsOfCutWeeks({ weeks, durationWeeks }: any) {
    const cutWeeks = (weeks || []).filter((week: any) => week.weekNumber > durationWeeks)
    return openGeneratedWorkouts(cutWeeks, getUserLocalDate())
  }

  async function requestSave() {
    blocksToShorten.value = localBlocks.value.filter((block) => workoutsOfCutWeeks(block).length)
    if (!blocksToShorten.value.length) await saveChanges()
  }

  async function saveChanges() {
    const cutIds = blocksToShorten.value.flatMap(workoutsOfCutWeeks).map(({ id }) => id)
    blocksToShorten.value = []
    saving.value = true
    try {
      const answer = await $fetch<any, string & {}>(`/api/plans/${props.planId}/replan-structure`, {
        method: 'POST',
        body: {
          blocks: localBlocks.value.map((b: any, idx: number) => ({
            ...b,
            order: idx + 1
          })),
          baseBlocks,
          removedGeneratedIds: [...removedGeneratedIds, ...cutIds]
        }
      })

      toast.add({
        title: t.value('editor_structure_updated'),
        ...(answer?.workoutsNotMoved && {
          description: t.value('editor_workouts_not_moved', { count: answer.workoutsNotMoved })
        }),
        color: 'success'
      })
      emit('save')
    } catch (error: any) {
      toast.add({
        title: t.value('editor_update_failed'),
        description: serverError(error) || t.value('wizard_unknown_error'),
        color: 'error'
      })
    } finally {
      saving.value = false
    }
  }
</script>
