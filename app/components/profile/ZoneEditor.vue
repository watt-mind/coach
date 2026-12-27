<template>
  <div class="space-y-3">
    <div class="flex flex-wrap items-center justify-between gap-2">
      <h4 class="text-sm font-medium text-default flex items-center gap-2">
        <UIcon :name="icon" class="w-4 h-4" :class="iconColor" />
        {{ title }}
      </h4>
      <div class="flex gap-2">
        <slot name="actions"></slot>
        <UButton
          size="xs"
          color="neutral"
          variant="outline"
          icon="i-ph-plus-bold"
          @click="
            () => {
              void addZone()
            }
          "
          >{{ t('zones_button_add') }}</UButton
        >
      </div>
    </div>

    <div
      class="border rounded-lg divide-y border-default divide-default overflow-hidden bg-default"
    >
      <!-- Header -->
      <div class="grid grid-cols-12 gap-2 bg-muted p-2 text-xs font-medium text-muted">
        <div class="col-span-4 pl-1">{{ t('zones_header_name') }}</div>
        <div class="col-span-3">{{ t('zones_header_min', { unit: displayUnits || units }) }}</div>
        <div class="col-span-3">{{ t('zones_header_max', { unit: displayUnits || units }) }}</div>
        <div class="col-span-2"></div>
      </div>

      <!-- Rows -->
      <draggable
        v-if="modelValue.length"
        v-model="zones"
        item-key="id"
        handle=".drag-handle"
        :animation="200"
        ghost-class="opacity-50"
        data-reorder-list
      >
        <template #item="{ element: zone, index }">
          <div
            class="grid grid-cols-12 gap-2 p-2 items-center group hover:bg-muted transition-colors"
          >
            <div class="col-span-4 flex items-center gap-2">
              <UIcon
                name="i-ph-dots-six-vertical-bold"
                class="drag-handle w-4 h-4 text-dimmed cursor-move opacity-0 group-hover:opacity-100 transition-opacity"
              />
              <UInput
                v-model="zone.name"
                :aria-label="`${index + 1}: ${t('zones_header_name')}`"
                size="xs"
                class="w-full"
                :placeholder="t('zones_header_name')"
              />
            </div>
            <div class="col-span-3">
              <UInput
                :aria-label="`${zone.name || index + 1}: ${t('zones_header_min', { unit: displayUnits || units })}`"
                :model-value="getDraftValue(index, 'min', zone.min)"
                :type="usesFormattedInputs ? 'text' : 'number'"
                size="xs"
                class="w-full"
                @update:model-value="setDraftValue(index, 'min', $event)"
                @blur="commitDraftValue(index, 'min')"
                @keydown.enter.prevent="commitDraftValue(index, 'min')"
              />
            </div>
            <div class="col-span-3">
              <UInput
                :aria-label="`${zone.name || index + 1}: ${t('zones_header_max', { unit: displayUnits || units })}`"
                :model-value="getDraftValue(index, 'max', zone.max)"
                :type="usesFormattedInputs ? 'text' : 'number'"
                size="xs"
                class="w-full"
                @update:model-value="setDraftValue(index, 'max', $event)"
                @blur="commitDraftValue(index, 'max')"
                @keydown.enter.prevent="commitDraftValue(index, 'max')"
              />
            </div>
            <div class="col-span-2 flex items-center justify-end">
              <UiReorderButtons
                :index="index"
                :length="zones.length"
                :label="zone.name || String(index + 1)"
                @move="zones = moveItem(zones, index, $event)"
              />
              <UButton
                :aria-label="$t({ key: 'a11y_delete', ns: 'common' })"
                icon="i-ph-trash-bold"
                color="error"
                variant="ghost"
                size="xs"
                tabindex="-1"
                @click="
                  () => {
                    void removeZone(index)
                  }
                "
              />
            </div>
          </div>
        </template>
      </draggable>

      <div v-if="!modelValue.length" class="p-6 text-center text-sm text-muted">
        {{ t('zones_empty') }}
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'
  import draggable from 'vuedraggable'
  import UiReorderButtons from '~/components/ui/ReorderButtons.vue'
  import { moveItem } from '~/utils/reorder'

  const { t } = useTranslate('profile')

  const props = defineProps<{
    modelValue: any[]
    title: string
    units: string
    displayUnits?: string
    icon: string
    iconColor?: string
    formatValue?: ((value: number | null | undefined) => string) | null
    parseValue?: ((value: string) => number | null) | null
  }>()

  const emit = defineEmits(['update:modelValue'])

  const zones = computed({
    get: () => props.modelValue || [],
    set: (val) => emit('update:modelValue', val)
  })

  const usesFormattedInputs = computed(() => Boolean(props.formatValue && props.parseValue))
  const drafts = ref<Array<{ min: string; max: string }>>([])

  function formatDraftValue(value: number | null | undefined) {
    if (props.formatValue) return props.formatValue(value)
    if (value === null || value === undefined) return ''
    return String(value)
  }

  function syncDrafts() {
    drafts.value = (props.modelValue || []).map((zone) => ({
      min: formatDraftValue(zone?.min),
      max: formatDraftValue(zone?.max)
    }))
  }

  watch([() => props.modelValue, () => props.displayUnits], () => syncDrafts(), {
    deep: true,
    immediate: true
  })

  function getDraftValue(index: number, key: 'min' | 'max', rawValue: number | null | undefined) {
    if (!usesFormattedInputs.value) {
      return rawValue === null || rawValue === undefined ? '' : String(rawValue)
    }

    if (!drafts.value[index]) {
      drafts.value[index] = {
        min: formatDraftValue(props.modelValue?.[index]?.min),
        max: formatDraftValue(props.modelValue?.[index]?.max)
      }
    }

    return drafts.value[index]?.[key] ?? ''
  }

  function setDraftValue(index: number, key: 'min' | 'max', value: string | number) {
    if (!drafts.value[index]) {
      drafts.value[index] = {
        min: formatDraftValue(props.modelValue?.[index]?.min),
        max: formatDraftValue(props.modelValue?.[index]?.max)
      }
    }

    drafts.value[index][key] = String(value ?? '')

    if (!usesFormattedInputs.value) {
      commitDraftValue(index, key)
    }
  }

  function commitDraftValue(index: number, key: 'min' | 'max') {
    const zone = props.modelValue?.[index]
    if (!zone) return

    const raw = drafts.value[index]?.[key] ?? ''
    // An untouched field keeps the stored value instead of its rounded text.
    if (usesFormattedInputs.value && raw === formatDraftValue(zone[key])) return

    // An emptied number is no zero: it stays empty, and saving it is refused
    const parsed = props.parseValue ? props.parseValue(raw) : raw.trim() === '' ? null : Number(raw)

    if ((parsed === null && props.parseValue) || Number.isNaN(parsed)) {
      if (drafts.value[index]) drafts.value[index][key] = formatDraftValue(zone[key])
      return
    }

    const nextZones = [...zones.value]
    nextZones[index] = {
      ...nextZones[index],
      [key]: parsed
    }
    emit('update:modelValue', nextZones)

    if (drafts.value[index]) drafts.value[index][key] = formatDraftValue(parsed)
  }

  function addZone() {
    const newZone = {
      name: `Zone ${zones.value.length + 1}`,
      min: 0,
      max: 0
    }
    emit('update:modelValue', [...zones.value, newZone])
  }

  function removeZone(index: number) {
    const newZones = [...zones.value]
    newZones.splice(index, 1)
    emit('update:modelValue', newZones)
  }
</script>
