<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'
  import { profileSettingsCardUi } from '~/utils/mobile-surface-ui'
  import { z } from 'zod'
  import type { FormErrorEvent, FormSubmitEvent } from '#ui/types'

  const { serverError } = useServerMessage()

  const { t } = useTranslate('profile')
  const tr = (key: string, fallback: string, params?: Record<string, any>) =>
    typeof t.value === 'function' ? t.value(key, params) : fallback

  const toast = useToast()

  const daysEnums = [
    'MONDAY',
    'TUESDAY',
    'WEDNESDAY',
    'THURSDAY',
    'FRIDAY',
    'SATURDAY',
    'SUNDAY'
  ] as const
  type Day = (typeof daysEnums)[number]

  const days = computed<{ label: string; value: Day }[]>(() => [
    { label: tr('comm_day_mon', 'Mon'), value: 'MONDAY' },
    { label: tr('comm_day_tue', 'Tue'), value: 'TUESDAY' },
    { label: tr('comm_day_wed', 'Wed'), value: 'WEDNESDAY' },
    { label: tr('comm_day_thu', 'Thu'), value: 'THURSDAY' },
    { label: tr('comm_day_fri', 'Fri'), value: 'FRIDAY' },
    { label: tr('comm_day_sat', 'Sat'), value: 'SATURDAY' },
    { label: tr('comm_day_sun', 'Sun'), value: 'SUNDAY' }
  ])

  const optionalDailyCoachTime = z.preprocess(
    (value) => (value === '' || value == null ? undefined : value),
    z
      .string()
      .regex(/^([01]\d|2[0-3]):([0-5]\d)$/)
      .optional()
  )

  const schema = z.object({
    workoutAnalysis: z.boolean(),
    thresholdUpdates: z.boolean(),
    planUpdates: z.boolean(),
    billing: z.boolean(),
    productUpdates: z.boolean(),
    retentionNudges: z.boolean(),
    dailyCoach: z.boolean(),
    dailyCoachTime: optionalDailyCoachTime,
    dailyCoachDays: z.array(z.enum(daysEnums)),
    marketing: z.boolean(),
    globalUnsubscribe: z.boolean()
  })

  type Schema = z.output<typeof schema>

  const state = reactive<Schema>({
    workoutAnalysis: true,
    thresholdUpdates: true,
    planUpdates: true,
    billing: true,
    productUpdates: true,
    retentionNudges: true,
    dailyCoach: false,
    dailyCoachTime: '07:00',
    dailyCoachDays: ['MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY', 'FRIDAY', 'SATURDAY', 'SUNDAY'],
    marketing: false,
    globalUnsubscribe: false
  })

  const isLoading = ref(true)
  const isSaving = ref(false)
  const isRetrying = ref(false)
  const loadError = ref(false)
  /** Per preference, the value last taken from or sent to the server. */
  let savedValues: Record<string, string> = {}

  function snapshot(values: Record<string, any>) {
    return Object.fromEntries(
      Object.entries(values).map(([key, value]) => [key, JSON.stringify(value)])
    )
  }

  async function fetchPreferences() {
    try {
      const data = (await $fetch<any, string & {}>('/api/profile/email-preferences')) as any
      if (data) {
        state.workoutAnalysis = data.workoutAnalysis ?? true
        state.thresholdUpdates = data.thresholdUpdates ?? true
        state.planUpdates = data.planUpdates ?? true
        state.billing = data.billing ?? true
        state.productUpdates = data.productUpdates ?? true
        state.retentionNudges = data.retentionNudges ?? true
        state.dailyCoach = data.dailyCoach ?? false
        state.dailyCoachTime = data.dailyCoachTime ?? '07:00'
        state.dailyCoachDays = data.dailyCoachDays ?? [
          'MONDAY',
          'TUESDAY',
          'WEDNESDAY',
          'THURSDAY',
          'FRIDAY',
          'SATURDAY',
          'SUNDAY'
        ]
        state.marketing = data.marketing ?? false
        state.globalUnsubscribe = data.globalUnsubscribe ?? false
        savedValues = snapshot(state)
      }
      loadError.value = false
    } catch (error) {
      console.error('Failed to load preferences', error)
      loadError.value = true
    } finally {
      isLoading.value = false
    }
  }

  async function retryLoadPreferences() {
    isRetrying.value = true
    try {
      await fetchPreferences()
    } finally {
      isRetrying.value = false
    }
  }

  onMounted(async () => {
    await fetchPreferences()
  })

  function onValidationError(event: FormErrorEvent) {
    const firstError = event.errors[0]?.message
    toast.add({
      title: tr('comm_toast_failed_title', 'Save failed'),
      description:
        firstError ||
        tr('comm_toast_validation_desc', 'Please fix the highlighted fields and try again.'),
      color: 'error'
    })
  }

  async function onSubmit(event: FormSubmitEvent<Schema>) {
    if (loadError.value) {
      return
    }
    isSaving.value = true
    try {
      const submitted = snapshot(event.data)
      // Only what was changed here, so that a page opened earlier can't undo an opt-out made
      // elsewhere, such as by an unsubscribe link.
      await $fetch<any, string & {}>('/api/profile/email-preferences', {
        method: 'PUT',
        body: Object.fromEntries(
          Object.entries(event.data).filter(([key]) => submitted[key] !== savedValues[key])
        )
      })
      savedValues = { ...savedValues, ...submitted }
      toast.add({
        title: t.value('comm_toast_updated_title'),
        description: t.value('comm_toast_updated_desc'),
        color: 'success'
      })
    } catch (error: any) {
      console.error('Failed to save preferences', error)
      toast.add({
        title: t.value('comm_toast_failed_title'),
        description: serverError(error) || t.value('comm_toast_failed_desc'),
        color: 'error'
      })
    } finally {
      isSaving.value = false
    }
  }

  function toggleDay(dayValue: Day) {
    const index = state.dailyCoachDays.indexOf(dayValue)
    if (index === -1) {
      state.dailyCoachDays.push(dayValue)
    } else {
      state.dailyCoachDays.splice(index, 1)
    }
  }

  function isDaySelected(dayValue: Day) {
    return state.dailyCoachDays.includes(dayValue)
  }
</script>

<template>
  <div v-if="!isLoading" class="space-y-6">
    <UAlert
      v-if="loadError"
      icon="i-ph-warning-bold"
      color="error"
      variant="soft"
      :title="t('comm_load_failed_title')"
      :description="t('comm_load_failed_desc')"
      :actions="[
        {
          label: t('comm_retry'),
          color: 'error',
          variant: 'solid',
          icon: 'i-ph-arrows-clockwise-bold',
          loading: isRetrying,
          onClick: () => {
            void retryLoadPreferences()
          }
        }
      ]"
    />
    <UForm :schema="schema" :state="state" @submit="onSubmit" @error="onValidationError">
      <div class="space-y-6">
        <!-- Global Override Card -->
        <UCard :ui="profileSettingsCardUi">
          <template #header>
            <div class="flex items-center gap-2">
              <UIcon name="i-ph-prohibit-bold" class="w-5 h-5 text-primary" />
              <h2 class="text-base font-semibold text-highlighted">
                {{ t('comm_header_override') }}
              </h2>
            </div>
          </template>

          <UFormField name="globalUnsubscribe">
            <UCheckbox
              v-model="state.globalUnsubscribe"
              :label="t('comm_label_unsubscribe_all')"
              :description="t('comm_desc_unsubscribe_all')"
              color="error"
            />
          </UFormField>
        </UCard>

        <!-- Training Insights Card -->
        <UCard :ui="profileSettingsCardUi">
          <template #header>
            <div class="flex items-center gap-2">
              <UIcon name="i-ph-graduation-cap-bold" class="w-5 h-5 text-primary" />
              <h2 class="text-base font-semibold text-highlighted">
                {{ t('comm_header_insights') }}
              </h2>
            </div>
          </template>

          <div class="space-y-6">
            <!-- Daily Coach -->
            <div class="space-y-4">
              <UFormField name="dailyCoach">
                <UCheckbox
                  v-model="state.dailyCoach"
                  :label="t('comm_label_daily_coach')"
                  :description="t('comm_desc_daily_coach')"
                  :disabled="state.globalUnsubscribe"
                />
              </UFormField>

              <div v-if="state.dailyCoach && !state.globalUnsubscribe" class="ml-7 space-y-4">
                <div class="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <UFormField
                    :label="t('comm_label_daily_time')"
                    name="dailyCoachTime"
                    :help="t('comm_help_daily_time')"
                  >
                    <UInput v-model="state.dailyCoachTime" type="time" class="w-32" />
                  </UFormField>
                </div>

                <UFormField :label="t('comm_label_daily_days')" name="dailyCoachDays">
                  <div class="flex flex-wrap gap-2 pt-1">
                    <UButton
                      v-for="day in days"
                      :key="day.value"
                      :aria-pressed="isDaySelected(day.value)"
                      :variant="isDaySelected(day.value) ? 'soft' : 'outline'"
                      :color="isDaySelected(day.value) ? 'primary' : 'neutral'"
                      size="xs"
                      @click="
                        () => {
                          void toggleDay(day.value)
                        }
                      "
                    >
                      {{ day.label }}
                    </UButton>
                  </div>
                </UFormField>
              </div>
            </div>

            <UFormField name="workoutAnalysis">
              <UCheckbox
                v-model="state.workoutAnalysis"
                :label="t('comm_label_workout_analysis')"
                :description="t('comm_desc_workout_analysis')"
                :disabled="state.globalUnsubscribe"
              />
            </UFormField>
            <UFormField name="thresholdUpdates">
              <UCheckbox
                v-model="state.thresholdUpdates"
                :label="t('comm_label_threshold_updates')"
                :description="t('comm_desc_threshold_updates')"
                :disabled="state.globalUnsubscribe"
              />
            </UFormField>
            <UFormField name="planUpdates">
              <UCheckbox
                v-model="state.planUpdates"
                :aria-label="t('comm_label_plan_updates')"
                :description="t('comm_desc_plan_updates')"
                :disabled="state.globalUnsubscribe"
              >
                <template #label>
                  <span class="inline-flex flex-wrap items-center gap-2">
                    {{ t('comm_label_plan_updates') }}
                    <UBadge color="neutral" variant="subtle" size="xs">{{
                      t('comm_coming_soon')
                    }}</UBadge>
                  </span>
                </template>
              </UCheckbox>
            </UFormField>
            <UFormField name="retentionNudges">
              <UCheckbox
                v-model="state.retentionNudges"
                :label="t('comm_label_retention')"
                :description="t('comm_desc_retention')"
                :disabled="state.globalUnsubscribe"
              />
            </UFormField>
          </div>
        </UCard>

        <!-- Product & Marketing Card -->
        <UCard :ui="profileSettingsCardUi">
          <template #header>
            <div class="flex items-center gap-2">
              <UIcon name="i-ph-megaphone-bold" class="w-5 h-5 text-primary" />
              <h2 class="text-base font-semibold text-highlighted">
                {{ t('comm_header_product_marketing') }}
              </h2>
            </div>
          </template>

          <div class="space-y-6">
            <UFormField name="productUpdates">
              <UCheckbox
                v-model="state.productUpdates"
                :aria-label="t('comm_label_product_updates')"
                :description="t('comm_desc_product_updates')"
                :disabled="state.globalUnsubscribe"
              >
                <template #label>
                  <span class="inline-flex flex-wrap items-center gap-2">
                    {{ t('comm_label_product_updates') }}
                    <UBadge color="neutral" variant="subtle" size="xs">{{
                      t('comm_coming_soon')
                    }}</UBadge>
                  </span>
                </template>
              </UCheckbox>
            </UFormField>
            <UFormField name="marketing">
              <UCheckbox
                v-model="state.marketing"
                :label="t('comm_label_marketing')"
                :description="t('comm_desc_marketing')"
                :disabled="state.globalUnsubscribe"
              />
            </UFormField>
          </div>
        </UCard>

        <!-- Required Card -->
        <UCard :ui="profileSettingsCardUi">
          <template #header>
            <div class="flex items-center gap-2">
              <UIcon name="i-ph-credit-card-bold" class="w-5 h-5 text-primary" />
              <h2 class="text-base font-semibold text-highlighted">
                {{ t('comm_header_account') }}
              </h2>
            </div>
          </template>

          <UFormField name="billing">
            <UCheckbox
              v-model="state.billing"
              :label="t('comm_label_billing')"
              :description="t('comm_desc_billing')"
              disabled
            />
          </UFormField>
        </UCard>

        <!-- Action Bar -->
        <div class="flex justify-end pt-2">
          <UButton
            type="submit"
            color="primary"
            size="lg"
            :loading="isSaving"
            :disabled="loadError"
            icon="i-ph-check-bold"
          >
            {{ t('comm_button_save') }}
          </UButton>
        </div>
      </div>
    </UForm>
  </div>
  <div v-else class="flex justify-center p-12">
    <UIcon name="i-ph-circle-notch-bold" class="w-10 h-10 animate-spin text-muted" />
  </div>
</template>
