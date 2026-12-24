<template>
  <UModal
    v-model:open="isOpen"
    :title="t('sections_modal_title')"
    :description="t('sections_modal_description')"
  >
    <template #content>
      <UCard :ui="{ body: 'p-0 sm:p-6' }">
        <template #header>
          <div class="flex items-center justify-between">
            <h3 class="text-base font-semibold text-highlighted">
              {{ t('sections_modal_heading') }}
            </h3>
            <UButton
              :aria-label="$t({ key: 'a11y_close', ns: 'common' })"
              icon="i-ph-x-bold"
              color="neutral"
              variant="ghost"
              @click="
                () => {
                  isOpen = false
                }
              "
            />
          </div>
        </template>

        <div class="p-4 sm:p-0 space-y-4 overflow-y-auto max-h-[70vh]">
          <p class="text-sm text-muted">{{ t('sections_modal_hint') }}</p>

          <div class="divide-y overflow-hidden">
            <draggable
              v-model="items"
              item-key="key"
              handle=".drag-handle"
              :animation="200"
              ghost-class="opacity-50"
            >
              <template #item="{ element: section }">
                <div class="flex items-center justify-between p-3 hover:bg-muted transition-colors">
                  <div class="flex items-center gap-3 min-w-0">
                    <UIcon
                      v-if="section.pinned"
                      name="i-ph-push-pin-bold"
                      class="size-4 text-dimmed"
                    />
                    <UIcon
                      v-else
                      name="i-ph-dots-six-vertical-bold"
                      class="drag-handle w-4 h-4 text-dimmed cursor-move"
                    />
                    <UIcon :name="section.icon" class="w-4 h-4 text-primary" />
                    <div class="flex flex-col min-w-0">
                      <span class="text-sm font-medium text-highlighted truncate">
                        {{ section.label }}
                      </span>
                      <span v-if="!section.available" class="text-2xs text-warning font-mono">
                        {{ t('sections_modal_unavailable') }}
                      </span>
                    </div>
                  </div>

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
        </div>

        <template #footer>
          <div class="flex justify-end gap-3">
            <UButton
              color="neutral"
              variant="ghost"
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
          </div>
        </template>
      </UCard>
    </template>
  </UModal>
</template>

<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'
  import draggable from 'vuedraggable'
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

  const saveSettings = useDebounceFn(async () => {
    if (!items.value.length) return

    const nextSettings = items.value.reduce(
      (acc, section, index) => {
        acc[section.key] = {
          visible: section.locked ? true : section.visible,
          order: index
        }
        return acc
      },
      {} as Record<string, WorkoutSectionState>
    )

    const currentDashboardSettings = userStore.user?.dashboardSettings || {}
    await userStore.updateDashboardSettings({
      ...currentDashboardSettings,
      [props.settingsKey]: nextSettings
    })
  }, 400)

  watch(
    () => isOpen.value,
    (open) => {
      if (open) hydrateItems()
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
