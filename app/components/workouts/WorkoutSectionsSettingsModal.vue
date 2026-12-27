<template>
  <UModal
    v-model:open="isOpen"
    :title="t('sections_modal_title')"
    :description="t('sections_modal_description')"
  >
    <template #body>
      <div class="space-y-4">
        <p class="text-sm text-muted">{{ t('sections_modal_hint') }}</p>

        <draggable
          v-model="items"
          item-key="key"
          handle=".drag-handle"
          :animation="200"
          ghost-class="opacity-50"
          class="divide-y divide-default"
          data-reorder-list
        >
          <template #item="{ element: section, index }">
            <div class="flex items-center justify-between gap-4 py-3">
              <div class="flex items-center gap-3 min-w-0">
                <UIcon v-if="section.pinned" name="i-ph-push-pin-bold" class="size-4 text-dimmed" />
                <UIcon
                  v-else
                  name="i-ph-dots-six-vertical-bold"
                  class="drag-handle w-4 h-4 text-dimmed cursor-move"
                />
                <UIcon :name="section.icon" class="w-4 h-4 text-muted" />
                <div class="flex flex-col min-w-0">
                  <span class="text-sm font-medium text-highlighted truncate">
                    {{ section.label }}
                  </span>
                  <span v-if="!section.available" class="text-xs text-muted">
                    {{ t('sections_modal_unavailable') }}
                  </span>
                </div>
              </div>

              <UiReorderButtons
                v-if="!section.pinned"
                class="ml-auto"
                :index="index - pinnedCount"
                :length="items.length - pinnedCount"
                :label="section.label"
                @move="items = moveItem(items, index, $event + pinnedCount)"
              />
              <USwitch
                :aria-label="section.label"
                :model-value="section.visible"
                :disabled="section.locked"
                @update:model-value="section.visible = Boolean($event)"
              />
            </div>
          </template>
        </draggable>
      </div>
    </template>

    <template #footer>
      <UButton
        color="neutral"
        variant="ghost"
        class="me-auto"
        @click="
          () => {
            void resetDefaults()
          }
        "
      >
        {{ t('sections_modal_reset') }}
      </UButton>
      <UButton
        color="primary"
        @click="
          () => {
            isOpen = false
          }
        "
      >
        {{ t('sections_modal_done') }}
      </UButton>
    </template>
  </UModal>
</template>

<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'
  import draggable from 'vuedraggable'
  import UiReorderButtons from '~/components/ui/ReorderButtons.vue'
  import { moveItem } from '~/utils/reorder'
  import { useDebounceFn } from '@vueuse/core'

  const { t } = useTranslate('workout')

  type WorkoutSectionOption = {
    key: string
    label: string
    icon: string
    available?: boolean
    defaultVisible?: boolean
    locked?: boolean
    /** Has a fixed place at the top of the page: it can be hidden, but not moved. */
    pinned?: boolean
  }

  type WorkoutSectionState = {
    visible: boolean
    order: number
  }

  const props = withDefaults(
    defineProps<{
      sections: WorkoutSectionOption[]
      settingsKey?: string
    }>(),
    {
      settingsKey: 'workoutDetailSections'
    }
  )

  const isOpen = defineModel<boolean>('open', { default: false })
  const userStore = useUserStore()
  const items = ref<Array<WorkoutSectionOption & { visible: boolean; order: number }>>([])

  // Pinned sections stay on top and can't be moved.
  const pinnedCount = computed(() => items.value.filter((item) => item.pinned).length)

  function buildDefaultMap() {
    return props.sections.reduce(
      (acc, section, index) => {
        acc[section.key] = {
          visible: section.defaultVisible !== false,
          order: index
        }
        return acc
      },
      {} as Record<string, WorkoutSectionState>
    )
  }

  function hydrateItems() {
    const defaultMap = buildDefaultMap()
    const savedMap =
      (userStore.user?.dashboardSettings?.[props.settingsKey] as
        Record<string, WorkoutSectionState> | undefined) || {}

    items.value = props.sections
      .map((section, index) => {
        const merged = {
          ...defaultMap[section.key],
          ...(savedMap[section.key] || {})
        }

        return {
          ...section,
          visible: Boolean(section.locked ? true : merged.visible),
          order: typeof merged.order === 'number' ? merged.order : index
        }
      })
      .sort((a, b) => Number(b.pinned ?? false) - Number(a.pinned ?? false) || a.order - b.order)
  }

  function toSettings() {
    return items.value.reduce(
      (acc, section, index) => {
        acc[section.key] = {
          visible: section.locked ? true : section.visible,
          order: index
        }
        return acc
      },
      {} as Record<string, WorkoutSectionState>
    )
  }

  // Filling the list is no change to save, so only what differs from it is sent
  let saved = ''

  const saveSettings = useDebounceFn(async () => {
    if (!items.value.length) return

    const nextSettings = toSettings()
    if (JSON.stringify(nextSettings) === saved) return
    saved = JSON.stringify(nextSettings)
    await userStore.updateDashboardSettings({
      [props.settingsKey]: nextSettings
    })
  }, 400)

  watch(
    () => isOpen.value,
    (open) => {
      if (!open) return
      hydrateItems()
      saved = JSON.stringify(toSettings())
    }
  )

  watch(
    items,
    () => {
      if (isOpen.value) saveSettings()
    },
    { deep: true }
  )

  function resetDefaults() {
    items.value = props.sections.map((section, index) => ({
      ...section,
      visible: Boolean(section.defaultVisible !== false),
      order: index
    }))
  }
</script>
