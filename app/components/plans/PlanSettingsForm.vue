<template>
  <div class="space-y-5">
    <div>
      <h3 class="font-semibold">{{ t('settings_title') }}</h3>
      <p class="text-sm text-muted">{{ t('settings_hint') }}</p>
    </div>

    <UFormField :label="`${t('wizard_weekly_volume')} (${t('wizard_hours_per_week')})`">
      <UInput v-model.number="volumeHours" type="number" min="1" max="40" step="0.5" />
    </UFormField>

    <UFormField :label="t('wizard_recovery_cycle')">
      <USelect v-model="recoveryRhythm" :items="rhythmOptions" class="w-full" />
    </UFormField>

    <UFormField :label="t('wizard_training_approach')">
      <USelect v-model="strategy" :items="strategyOptions" class="w-full" />
    </UFormField>

    <UFormField :label="t('wizard_custom_instructions')">
      <UTextarea
        v-model="customInstructions"
        :placeholder="t('wizard_instructions_placeholder')"
        :maxlength="5000"
        :rows="4"
        class="w-full"
      />
    </UFormField>

    <div>
      <UButton
        color="neutral"
        variant="outline"
        icon="i-heroicons-calendar-days"
        :loading="loadingAvailability"
        :aria-expanded="!!availability"
        @click="
          () => {
            void toggleAvailability()
          }
        "
      >
        {{ t('settings_availability') }}
      </UButton>
      <AvailabilitySettings
        v-if="availability"
        class="mt-4"
        :initial-availability="availability"
        :loading="savingAvailability"
        @save="saveAvailability"
      />
    </div>

    <div class="flex flex-wrap justify-end gap-2">
      <UButton
        color="neutral"
        variant="outline"
        :disabled="!isValid || saving"
        @click="
          () => {
            void save(false)
          }
        "
      >
        {{ t('settings_save') }}
      </UButton>
      <UButton
        color="primary"
        icon="i-heroicons-sparkles"
        :disabled="!isValid"
        :loading="saving"
        @click="
          () => {
            void save(true)
          }
        "
      >
        {{ t('settings_save_regenerate') }}
      </UButton>
    </div>
  </div>
</template>

<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'
  import AvailabilitySettings from '~/components/settings/AvailabilitySettings.vue'

  const props = defineProps<{ plan: any }>()
  const emit = defineEmits<{ saved: [regenerate: boolean] }>()

  const { t } = useTranslate('plans')
  const { getUserLocalDate } = useFormat()
  const toast = useToast()

  const RHYTHMS = { 2: 'return', 3: 'high', 4: 'standard', 5: 'pro' }
  const rhythmOptions = computed(() =>
    Object.entries(RHYTHMS).map(([value, name]) => ({
      value: Number(value),
      label: `${Number(value) - 1}:1 · ${t.value(`wizard_rhythm_${name}`)}`
    }))
  )
  const strategyOptions = computed(() =>
    ['LINEAR', 'POLARIZED', 'BLOCK', 'UNDULATING', 'REVERSE', 'MAINTENANCE'].map((value) => ({
      value,
      label: t.value(`wizard_strategy_${value.toLowerCase()}`)
    }))
  )

  /** The highest coming loading week stands in for a volume chosen in the wizard, which is not stored. */
  function plannedHours() {
    if (props.plan.weeklyVolumeMinutes) return props.plan.weeklyVolumeMinutes / 60
    const today = getUserLocalDate().getTime()
    const minutes = (props.plan.blocks || [])
      .flatMap((block: any) => block.weeks || [])
      .filter((week: any) => !week.isRecovery && new Date(week.endDate).getTime() >= today)
      .map((week: any) => week.volumeTargetMinutes || 0)
    return Math.round((Math.max(0, ...minutes) / 60) * 10) / 10
  }

  const initialHours = plannedHours()
  const volumeHours = ref<number | string>(initialHours)
  const recoveryRhythm = ref<number>(props.plan.recoveryRhythm || 4)
  const strategy = ref<string>(props.plan.strategy || 'LINEAR')
  const customInstructions = ref<string>(props.plan.customInstructions || '')

  const volumeChanged = computed(() => volumeHours.value !== initialHours)
  const isValid = computed(() => {
    const hours = volumeHours.value
    return !volumeChanged.value || (typeof hours === 'number' && hours >= 1 && hours <= 40)
  })

  const saving = ref(false)
  async function save(regenerate: boolean) {
    saving.value = true
    try {
      await $fetch<any, string & {}>(`/api/plans/${props.plan.id}/settings`, {
        method: 'PATCH',
        body: {
          // Sent only when changed, because it replaces targets set for single weeks.
          volumeHours: volumeChanged.value ? volumeHours.value : undefined,
          recoveryRhythm: recoveryRhythm.value,
          strategy: strategy.value,
          customInstructions: customInstructions.value
        }
      })
      toast.add({ title: t.value('settings_saved'), color: 'success' })
      emit('saved', regenerate)
    } catch (error: any) {
      toast.add({
        title: t.value('settings_save_failed'),
        description: error.data?.message,
        color: 'error'
      })
    } finally {
      saving.value = false
    }
  }

  const availability = ref<any[] | null>(null)
  const loadingAvailability = ref(false)
  const savingAvailability = ref(false)

  async function toggleAvailability() {
    if (availability.value) {
      availability.value = null
      return
    }
    loadingAvailability.value = true
    try {
      availability.value = await $fetch<any, string & {}>('/api/availability')
    } catch (error: any) {
      toast.add({
        title: t.value('settings_availability_load_failed'),
        description: error.data?.message,
        color: 'error'
      })
    } finally {
      loadingAvailability.value = false
    }
  }

  async function saveAvailability(days: any[]) {
    savingAvailability.value = true
    try {
      await $fetch<any, string & {}>('/api/availability', {
        method: 'POST',
        body: { availability: days }
      })
      toast.add({ title: t.value('settings_availability_saved'), color: 'success' })
      availability.value = null
    } catch (error: any) {
      toast.add({
        title: t.value('settings_save_failed'),
        description: error.data?.message,
        color: 'error'
      })
    } finally {
      savingAvailability.value = false
    }
  }
</script>
