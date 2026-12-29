<template>
  <UModal
    v-model:open="open"
    :title="t('dashboard_week_targets')"
    :description="t('dashboard_focus_hint')"
  >
    <template #body>
      <div class="space-y-4">
        <UFormField :label="t('dashboard_focus')">
          <USelect
            :model-value="week.focusKey || week.focus"
            :items="focusOptions"
            value-key="value"
            class="w-full"
            @update:model-value="emit('focus', $event as string)"
          />
        </UFormField>
        <div class="grid grid-cols-2 gap-3">
          <UFormField :label="t('dashboard_target_hours')">
            <UInput
              :model-value="held?.field === 'hours' ? held.value : hours"
              type="number"
              step="0.5"
              min="0"
              class="w-full"
              :model-modifiers="{ lazy: true }"
              @focus="held = { field: 'hours', value: hours }"
              @blur="held = null"
              @update:model-value="emit('volume', $event)"
            />
          </UFormField>
          <UFormField :label="t('dashboard_target_tss')">
            <UInput
              :model-value="held?.field === 'tss' ? held.value : week.tssTarget"
              type="number"
              min="0"
              class="w-full"
              :model-modifiers="{ lazy: true }"
              @focus="held = { field: 'tss', value: week.tssTarget }"
              @blur="held = null"
              @update:model-value="emit('tss', $event)"
            />
          </UFormField>
        </div>
        <USwitch
          :model-value="week.isRecovery"
          :label="t('dashboard_recovery_week')"
          @update:model-value="emit('recovery')"
        />
      </div>
    </template>
    <template #footer>
      <div class="flex w-full justify-end">
        <UButton
          color="neutral"
          variant="outline"
          @click="
            () => {
              open = false
            }
          "
        >
          {{ $t({ key: 'common_close', ns: 'common' }) }}
        </UButton>
      </div>
    </template>
  </UModal>
</template>

<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'

  const props = defineProps<{ week: any; focusOptions: { value: string; label: string }[] }>()
  const open = defineModel<boolean>('open', { required: true })
  const emit = defineEmits<{
    focus: [value: string]
    volume: [value: unknown]
    tss: [value: unknown]
    recovery: []
  }>()

  const { t } = useTranslate('plans')

  const hours = computed(() => Math.round((props.week.volumeTargetMinutes / 60) * 10) / 10)

  // Saving the hours changes the TSS as well. The field in use keeps its value while the plan
  // reloads, else the new one would replace what is being typed.
  const held = ref<{ field: 'hours' | 'tss'; value: number } | null>(null)
  watch(open, () => {
    held.value = null
  })
</script>
