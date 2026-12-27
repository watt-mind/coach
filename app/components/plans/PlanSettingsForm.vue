<template>
  <div class="space-y-5">
    <!-- Saving closes the dialog, so nothing is changed while it runs. The selects need their own
      lock: they open on pointerdown, which browsers still send inside a disabled fieldset. -->
    <fieldset :disabled="isLocked" class="min-w-0 space-y-5">
      <div>
        <h3 class="font-semibold">{{ t('settings_title') }}</h3>
        <p class="text-sm text-muted">{{ t('settings_hint') }}</p>
      </div>

      <UFormField :label="`${t('wizard_weekly_volume')} (${t('wizard_hours_per_week')})`">
        <UInput v-model.number="volumeHours" type="number" min="1" max="40" step="0.5" />
      </UFormField>

      <UFormField :label="t('wizard_recovery_cycle')">
        <USelect
          v-model="recoveryRhythm"
          :items="rhythmOptions"
          :disabled="isLocked"
          class="w-full"
        />
      </UFormField>

      <UFormField :label="t('wizard_training_approach')">
        <USelect v-model="strategy" :items="strategyOptions" :disabled="isLocked" class="w-full" />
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
          icon="i-ph-calendar-dots-bold"
          :loading="loadingAvailability"
          :aria-expanded="showAvailability"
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
          v-show="showAvailability"
          ref="availabilityForm"
          class="mt-4"
          :initial-availability="availability"
          :loading="savingAvailability"
          @save="
            (days: any[]) => {
              void saveAvailability(days)
            }
          "
        />
      </div>
    </fieldset>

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
        v-if="canRegenerate"
        color="primary"
        icon="i-ph-sparkle-bold"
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

  const { serverError } = useServerMessage()

  const props = defineProps<{ plan: any; canRegenerate?: boolean }>()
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
  const STRATEGIES = ['LINEAR', 'POLARIZED', 'BLOCK', 'UNDULATING', 'REVERSE', 'MAINTENANCE']
  const strategyOptions = computed(() => {
    const options = STRATEGIES.map((value) => ({
      value,
      label: t.value(`wizard_strategy_${value.toLowerCase()}`)
    }))
    // Plans built in the architect can have one that the wizard doesn't offer.
    if (!STRATEGIES.includes(initial.strategy)) {
      const label = initial.strategy.charAt(0) + initial.strategy.slice(1).toLowerCase()
      options.unshift({ value: initial.strategy, label: label.replaceAll('_', ' ') })
    }
    return options
  })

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

  const initial = {
    volumeHours: plannedHours(),
    recoveryRhythm: (props.plan.recoveryRhythm || 4) as number,
    strategy: (props.plan.strategy || 'LINEAR') as string,
    customInstructions: (props.plan.customInstructions || '') as string
  }
  const volumeHours = ref<number | string>(initial.volumeHours)
  const recoveryRhythm = ref(initial.recoveryRhythm)
  const strategy = ref(initial.strategy)
  const customInstructions = ref(initial.customInstructions)

  const volumeChanged = computed(() => volumeHours.value !== initial.volumeHours)
  const isValid = computed(() => {
    const hours = volumeHours.value
    return !volumeChanged.value || (typeof hours === 'number' && hours >= 1 && hours <= 40)
  })

  const saving = ref(false)
  async function save(regenerate: boolean) {
    saving.value = true
    try {
      if (availabilityForm.value) {
        const days = availabilityForm.value.getChangedDays()
        // An invalid session is named in a message, so show where to correct it
        if (!days) showAvailability.value = true
        if (!days || !(await saveAvailability(days))) return
      }

      const values = {
        volumeHours: volumeHours.value,
        recoveryRhythm: recoveryRhythm.value,
        strategy: strategy.value,
        customInstructions: customInstructions.value
      }
      await $fetch<any, string & {}>(`/api/plans/${props.plan.id}/settings`, {
        method: 'PATCH',
        // Only what changed: new hours or a new rhythm replace targets set for single weeks.
        body: Object.fromEntries(
          Object.entries(values).filter(
            ([key, value]) => value !== initial[key as keyof typeof initial]
          )
        )
      })
      toast.add({ title: t.value('settings_saved'), color: 'success' })
      emit('saved', regenerate)
    } catch (error: any) {
      toast.add({
        title: t.value('settings_save_failed'),
        description: serverError(error),
        color: 'error'
      })
    } finally {
      saving.value = false
    }
  }

  const availability = ref<any[] | null>(null)
  const showAvailability = ref(false)
  const availabilityForm = ref<InstanceType<typeof AvailabilitySettings> | null>(null)
  const loadingAvailability = ref(false)
  const savingAvailability = ref(false)
  const isLocked = computed(() => saving.value || savingAvailability.value)

  async function toggleAvailability() {
    // Collapsing only hides the editor, so that its changes are still saved
    if (availability.value) {
      showAvailability.value = !showAvailability.value
      return
    }
    loadingAvailability.value = true
    try {
      availability.value = await $fetch<any, string & {}>('/api/availability')
      showAvailability.value = true
    } catch (error: any) {
      toast.add({
        title: t.value('settings_availability_load_failed'),
        description: serverError(error),
        color: 'error'
      })
    } finally {
      loadingAvailability.value = false
    }
  }

  async function saveAvailability(days: any[]): Promise<boolean> {
    savingAvailability.value = true
    try {
      await $fetch<any, string & {}>('/api/availability', {
        method: 'PATCH',
        body: { availability: days }
      })
      toast.add({ title: t.value('settings_availability_saved'), color: 'success' })
      availability.value = null
      showAvailability.value = false
      return true
    } catch (error: any) {
      toast.add({
        title: t.value('settings_save_failed'),
        description: serverError(error),
        color: 'error'
      })
      return false
    } finally {
      savingAvailability.value = false
    }
  }
</script>
