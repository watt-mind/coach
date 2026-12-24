<template>
  <UModal
    v-model:open="isOpen"
    :title="t('wellness_edit_title')"
    :description="t('wellness_edit_description')"
    :ui="{ content: 'sm:max-w-3xl', body: 'p-0' }"
  >
    <template #content>
      <UForm :schema="schema" :state="state" @submit="onSubmit">
        <div class="p-6 space-y-8 max-h-[75vh] overflow-y-auto">
          <section class="space-y-4">
            <div
              class="flex items-center gap-2 mb-4 border-b border-gray-100 dark:border-gray-800 pb-2"
            >
              <UIcon name="i-heroicons-calendar-days" class="w-4 h-4 text-primary" />
              <h4 class="text-sm font-bold text-gray-900 dark:text-white uppercase tracking-tight">
                {{ t('wellness_edit_section_metadata') }}
              </h4>
            </div>

            <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
              <UFormField
                :label="t('wellness_edit_date')"
                name="date"
                required
                :description="t('wellness_edit_date_help')"
              >
                <UInput v-model="state.date" type="date" class="w-full" />
              </UFormField>
              <UFormField
                :label="t('wellness_edit_tags')"
                name="tags"
                :description="t('wellness_edit_tags_help')"
              >
                <UInput
                  v-model="state.tags"
                  :placeholder="t('wellness_edit_tags_placeholder')"
                  class="w-full"
                />
              </UFormField>
            </div>

            <UFormField
              :label="t('wellness_edit_comments')"
              name="comments"
              :description="t('wellness_edit_comments_help')"
            >
              <UTextarea
                v-model="state.comments"
                :rows="3"
                :placeholder="t('wellness_edit_comments_placeholder')"
                class="w-full"
              />
            </UFormField>
          </section>

          <section class="space-y-4">
            <div
              class="flex items-center gap-2 mb-4 border-b border-gray-100 dark:border-gray-800 pb-2"
            >
              <UIcon name="i-heroicons-moon" class="w-4 h-4 text-primary" />
              <h4 class="text-sm font-bold text-gray-900 dark:text-white uppercase tracking-tight">
                {{ t('wellness_edit_section_recovery') }}
              </h4>
            </div>

            <div class="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-4">
              <UFormField
                :label="t('wellness_edit_readiness')"
                name="readiness"
                :description="t('wellness_edit_readiness_help')"
              >
                <UInput v-model="state.readiness" type="number" min="0" max="100" class="w-full">
                  <template #trailing>
                    <span class="text-xs text-gray-500 pr-2">%</span>
                  </template>
                </UInput>
              </UFormField>
              <UFormField
                :label="t('wellness_edit_recovery_score')"
                name="recoveryScore"
                :description="t('wellness_edit_recovery_score_help')"
              >
                <UInput
                  v-model="state.recoveryScore"
                  type="number"
                  min="0"
                  max="100"
                  class="w-full"
                >
                  <template #trailing>
                    <span class="text-xs text-gray-500 pr-2">%</span>
                  </template>
                </UInput>
              </UFormField>
              <UFormField
                :label="t('wellness_edit_sleep_hours')"
                name="sleepHours"
                :description="t('wellness_edit_sleep_hours_help')"
              >
                <UInput v-model="state.sleepHours" type="number" step="any" min="0" class="w-full">
                  <template #trailing>
                    <span class="text-xs text-gray-500 pr-2">h</span>
                  </template>
                </UInput>
              </UFormField>
              <UFormField
                :label="t('wellness_edit_sleep_secs')"
                name="sleepSecs"
                :description="t('wellness_edit_sleep_secs_help')"
              >
                <UInput v-model="state.sleepSecs" type="number" min="0" step="1" class="w-full">
                  <template #trailing>
                    <span class="text-xs text-gray-500 pr-2">{{
                      t('wellness_edit_unit_sec')
                    }}</span>
                  </template>
                </UInput>
              </UFormField>
              <UFormField
                :label="t('wellness_edit_sleep_score')"
                name="sleepScore"
                :description="t('wellness_edit_sleep_score_help')"
              >
                <UInput v-model="state.sleepScore" type="number" min="0" max="100" class="w-full">
                  <template #trailing>
                    <span class="text-xs text-gray-500 pr-2">{{
                      t('wellness_edit_unit_pts')
                    }}</span>
                  </template>
                </UInput>
              </UFormField>
              <UFormField
                :label="t('wellness_edit_sleep_quality')"
                name="sleepQuality"
                :description="t('wellness_edit_sleep_quality_help')"
              >
                <UInput v-model="state.sleepQuality" type="number" min="1" max="10" class="w-full">
                  <template #trailing>
                    <span class="text-xs text-gray-500 pr-2">/10</span>
                  </template>
                </UInput>
              </UFormField>
            </div>
          </section>

          <section class="space-y-4">
            <div
              class="flex items-center gap-2 mb-4 border-b border-gray-100 dark:border-gray-800 pb-2"
            >
              <UIcon name="i-heroicons-heart" class="w-4 h-4 text-primary" />
              <h4 class="text-sm font-bold text-gray-900 dark:text-white uppercase tracking-tight">
                {{ t('wellness_edit_section_cardio') }}
              </h4>
            </div>

            <div class="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-4">
              <UFormField label="HRV (rMSSD)" name="hrv" :description="t('wellness_edit_hrv_help')">
                <UInput v-model="state.hrv" type="number" step="any" min="0" class="w-full">
                  <template #trailing>
                    <span class="text-xs text-gray-500 pr-2">ms</span>
                  </template>
                </UInput>
              </UFormField>
              <UFormField
                label="HRV SDNN"
                name="hrvSdnn"
                :description="t('wellness_edit_sdnn_help')"
              >
                <UInput v-model="state.hrvSdnn" type="number" step="any" min="0" class="w-full">
                  <template #trailing>
                    <span class="text-xs text-gray-500 pr-2">ms</span>
                  </template>
                </UInput>
              </UFormField>
              <UFormField
                :label="t('wellness_edit_resting_hr')"
                name="restingHr"
                :description="t('wellness_edit_resting_hr_help')"
              >
                <UInput v-model="state.restingHr" type="number" min="0" step="1" class="w-full">
                  <template #trailing>
                    <span class="text-xs text-gray-500 pr-2">bpm</span>
                  </template>
                </UInput>
              </UFormField>
              <UFormField
                :label="t('wellness_edit_sleeping_hr')"
                name="avgSleepingHr"
                :description="t('wellness_edit_sleeping_hr_help')"
              >
                <UInput v-model="state.avgSleepingHr" type="number" min="0" step="1" class="w-full">
                  <template #trailing>
                    <span class="text-xs text-gray-500 pr-2">bpm</span>
                  </template>
                </UInput>
              </UFormField>
              <UFormField
                :label="t('wellness_edit_respiration')"
                name="respiration"
                :description="t('wellness_edit_respiration_help')"
              >
                <UInput v-model="state.respiration" type="number" step="any" min="0" class="w-full">
                  <template #trailing>
                    <span class="text-xs text-gray-500 pr-2">br/min</span>
                  </template>
                </UInput>
              </UFormField>
              <UFormField label="SpO2 %" name="spO2" :description="t('wellness_edit_spo2_help')">
                <UInput v-model="state.spO2" type="number" step="any" min="0" class="w-full">
                  <template #trailing>
                    <span class="text-xs text-gray-500 pr-2">%</span>
                  </template>
                </UInput>
              </UFormField>
              <UFormField
                :label="t('wellness_edit_systolic')"
                name="systolic"
                :description="t('wellness_edit_systolic_help')"
              >
                <UInput v-model="state.systolic" type="number" min="0" step="1" class="w-full">
                  <template #trailing>
                    <span class="text-xs text-gray-500 pr-2">mmHg</span>
                  </template>
                </UInput>
              </UFormField>
              <UFormField
                :label="t('wellness_edit_diastolic')"
                name="diastolic"
                :description="t('wellness_edit_diastolic_help')"
              >
                <UInput v-model="state.diastolic" type="number" min="0" step="1" class="w-full">
                  <template #trailing>
                    <span class="text-xs text-gray-500 pr-2">mmHg</span>
                  </template>
                </UInput>
              </UFormField>
            </div>
          </section>

          <section class="space-y-4">
            <div
              class="flex items-center gap-2 mb-4 border-b border-gray-100 dark:border-gray-800 pb-2"
            >
              <UIcon name="i-heroicons-face-smile" class="w-4 h-4 text-primary" />
              <h4 class="text-sm font-bold text-gray-900 dark:text-white uppercase tracking-tight">
                {{ t('wellness_edit_section_subjective') }}
              </h4>
            </div>

            <div class="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-5 gap-4">
              <UFormField
                :label="t('wellness_edit_soreness')"
                name="soreness"
                :description="t('wellness_edit_soreness_help')"
              >
                <UInput v-model="state.soreness" type="number" min="1" max="10" class="w-full">
                  <template #trailing>
                    <span class="text-xs text-gray-500 pr-2">/10</span>
                  </template>
                </UInput>
              </UFormField>
              <UFormField
                :label="t('wellness_edit_fatigue')"
                name="fatigue"
                :description="t('wellness_edit_fatigue_help')"
              >
                <UInput v-model="state.fatigue" type="number" min="1" max="10" class="w-full">
                  <template #trailing>
                    <span class="text-xs text-gray-500 pr-2">/10</span>
                  </template>
                </UInput>
              </UFormField>
              <UFormField
                :label="t('wellness_edit_stress')"
                name="stress"
                :description="t('wellness_edit_stress_help')"
              >
                <UInput v-model="state.stress" type="number" min="1" max="10" class="w-full">
                  <template #trailing>
                    <span class="text-xs text-gray-500 pr-2">/10</span>
                  </template>
                </UInput>
              </UFormField>
              <UFormField
                :label="t('wellness_edit_mood')"
                name="mood"
                :description="t('wellness_edit_mood_help')"
              >
                <UInput v-model="state.mood" type="number" min="1" max="10" class="w-full">
                  <template #trailing>
                    <span class="text-xs text-gray-500 pr-2">/10</span>
                  </template>
                </UInput>
              </UFormField>
              <UFormField
                :label="t('wellness_edit_motivation')"
                name="motivation"
                :description="t('wellness_edit_motivation_help')"
              >
                <UInput v-model="state.motivation" type="number" min="1" max="10" class="w-full">
                  <template #trailing>
                    <span class="text-xs text-gray-500 pr-2">/10</span>
                  </template>
                </UInput>
              </UFormField>
            </div>
          </section>

          <section class="space-y-4">
            <div
              class="flex items-center gap-2 mb-4 border-b border-gray-100 dark:border-gray-800 pb-2"
            >
              <UIcon name="i-heroicons-beaker" class="w-4 h-4 text-primary" />
              <h4 class="text-sm font-bold text-gray-900 dark:text-white uppercase tracking-tight">
                {{ t('wellness_edit_section_body') }}
              </h4>
            </div>

            <div class="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-4">
              <UFormField
                :label="t('wellness_edit_weight')"
                name="weight"
                :description="t('wellness_edit_weight_help')"
              >
                <UInput v-model="state.weight" type="number" step="any" min="0" class="w-full">
                  <template #trailing>
                    <span class="text-xs text-gray-500 pr-2">kg</span>
                  </template>
                </UInput>
              </UFormField>
              <UFormField
                :label="t('wellness_edit_body_fat')"
                name="bodyFat"
                :description="t('wellness_edit_body_fat_help')"
              >
                <UInput v-model="state.bodyFat" type="number" step="any" min="0" class="w-full">
                  <template #trailing>
                    <span class="text-xs text-gray-500 pr-2">%</span>
                  </template>
                </UInput>
              </UFormField>
              <UFormField
                :label="t('wellness_edit_abdomen')"
                name="abdomen"
                :description="t('wellness_edit_abdomen_help')"
              >
                <UInput v-model="state.abdomen" type="number" step="any" min="0" class="w-full">
                  <template #trailing>
                    <span class="text-xs text-gray-500 pr-2">cm</span>
                  </template>
                </UInput>
              </UFormField>
              <UFormField
                :label="t('wellness_edit_glucose')"
                name="bloodGlucose"
                :description="t('wellness_edit_glucose_help')"
              >
                <UInput
                  v-model="state.bloodGlucose"
                  type="number"
                  step="any"
                  min="0"
                  class="w-full"
                >
                  <template #trailing>
                    <span class="text-xs text-gray-500 pr-2">{{
                      t('wellness_edit_unit_glucose')
                    }}</span>
                  </template>
                </UInput>
              </UFormField>
              <UFormField
                :label="t('wellness_edit_skin_temp')"
                name="skinTemp"
                :description="t('wellness_edit_skin_temp_help')"
              >
                <UInput v-model="state.skinTemp" type="number" step="any" class="w-full">
                  <template #trailing>
                    <span class="text-xs text-gray-500 pr-2">{{
                      t('wellness_edit_unit_deg')
                    }}</span>
                  </template>
                </UInput>
              </UFormField>
              <UFormField
                label="VO2 Max"
                name="vo2max"
                :description="t('wellness_edit_vo2max_help')"
              >
                <UInput v-model="state.vo2max" type="number" step="any" min="0" class="w-full">
                  <template #trailing>
                    <span class="text-xs text-gray-500 pr-2">ml/kg/min</span>
                  </template>
                </UInput>
              </UFormField>
              <UFormField
                :label="t('wellness_edit_lactate')"
                name="lactate"
                :description="t('wellness_edit_lactate_help')"
              >
                <UInput v-model="state.lactate" type="number" step="any" min="0" class="w-full">
                  <template #trailing>
                    <span class="text-xs text-gray-500 pr-2">mmol/L</span>
                  </template>
                </UInput>
              </UFormField>
              <UFormField label="CTL" name="ctl" :description="t('wellness_edit_ctl_help')">
                <UInput v-model="state.ctl" type="number" step="any" min="0" class="w-full">
                  <template #trailing>
                    <span class="text-xs text-gray-500 pr-2">{{
                      t('wellness_edit_unit_load')
                    }}</span>
                  </template>
                </UInput>
              </UFormField>
              <UFormField label="ATL" name="atl" :description="t('wellness_edit_atl_help')">
                <UInput v-model="state.atl" type="number" step="any" min="0" class="w-full">
                  <template #trailing>
                    <span class="text-xs text-gray-500 pr-2">{{
                      t('wellness_edit_unit_load')
                    }}</span>
                  </template>
                </UInput>
              </UFormField>
              <UFormField
                :label="t('wellness_edit_hydration')"
                name="hydration"
                :description="t('wellness_edit_hydration_help')"
              >
                <UInput
                  v-model="state.hydration"
                  :placeholder="t('wellness_edit_hydration_placeholder')"
                  class="w-full"
                />
              </UFormField>
              <UFormField
                :label="t('wellness_edit_volume')"
                name="hydrationVolume"
                :description="t('wellness_edit_volume_help')"
              >
                <UInput
                  v-model="state.hydrationVolume"
                  type="number"
                  step="any"
                  min="0"
                  class="w-full"
                >
                  <template #trailing>
                    <span class="text-xs text-gray-500 pr-2">{{
                      t('wellness_edit_unit_volume')
                    }}</span>
                  </template>
                </UInput>
              </UFormField>
              <UFormField
                :label="t('wellness_edit_phase')"
                name="menstrualPhase"
                :description="t('wellness_edit_phase_help')"
              >
                <UInput
                  v-model="state.menstrualPhase"
                  :placeholder="t('wellness_edit_phase_placeholder')"
                  class="w-full"
                />
              </UFormField>
              <UFormField
                :label="t('wellness_edit_injury')"
                name="injury"
                class="sm:col-span-2 md:col-span-3"
                :description="t('wellness_edit_injury_help')"
              >
                <UInput
                  v-model="state.injury"
                  :placeholder="t('wellness_edit_injury_placeholder')"
                  class="w-full"
                />
              </UFormField>
            </div>
          </section>
        </div>

        <div
          class="flex items-center justify-end gap-3 p-6 border-t border-gray-100 dark:border-gray-800 bg-gray-50/50 dark:bg-gray-900/50"
        >
          <UButton
            :label="t('wellness_edit_cancel')"
            color="neutral"
            variant="ghost"
            @click="
              () => {
                isOpen = false
              }
            "
          />
          <UButton
            type="submit"
            :label="t('wellness_edit_save')"
            color="primary"
            class="px-6 font-bold"
            :loading="saving"
          />
        </div>
      </UForm>
    </template>
  </UModal>
</template>

<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'
  import { z } from 'zod'

  const props = defineProps<{
    wellness: Record<string, any> | null
  }>()

  const emit = defineEmits<{
    updated: []
  }>()

  const isOpen = defineModel<boolean>('open', { default: false })
  const toast = useToast()
  const { t } = useTranslate('fitness')
  const { formatDateUTC } = useFormat()
  const saving = ref(false)

  const schema = computed(() =>
    z.object({
      date: z.string().min(1, t.value('wellness_edit_date_required'))
    })
  )

  const state = reactive({
    date: '',
    comments: '',
    tags: '',
    hrv: '',
    hrvSdnn: '',
    restingHr: '',
    avgSleepingHr: '',
    sleepSecs: '',
    sleepHours: '',
    sleepScore: '',
    sleepQuality: '',
    readiness: '',
    recoveryScore: '',
    soreness: '',
    fatigue: '',
    stress: '',
    mood: '',
    motivation: '',
    weight: '',
    spO2: '',
    ctl: '',
    atl: '',
    abdomen: '',
    bloodGlucose: '',
    bodyFat: '',
    diastolic: '',
    hydration: '',
    hydrationVolume: '',
    injury: '',
    lactate: '',
    menstrualPhase: '',
    respiration: '',
    skinTemp: '',
    systolic: '',
    vo2max: ''
  })

  watch(
    [isOpen, () => props.wellness],
    ([open]) => {
      if (!open || !props.wellness) return

      state.date = formatDateUTC(props.wellness.date, 'yyyy-MM-dd')
      state.comments = stringOrEmpty(props.wellness.comments)
      state.tags = stringOrEmpty(props.wellness.tags)
      state.hrv = numberOrEmpty(props.wellness.hrv)
      state.hrvSdnn = numberOrEmpty(props.wellness.hrvSdnn)
      state.restingHr = numberOrEmpty(props.wellness.restingHr)
      state.avgSleepingHr = numberOrEmpty(props.wellness.avgSleepingHr)
      state.sleepSecs = numberOrEmpty(props.wellness.sleepSecs)
      state.sleepHours = numberOrEmpty(props.wellness.sleepHours)
      state.sleepScore = numberOrEmpty(props.wellness.sleepScore)
      state.sleepQuality = numberOrEmpty(props.wellness.sleepQuality)
      state.readiness = numberOrEmpty(props.wellness.readiness)
      state.recoveryScore = numberOrEmpty(props.wellness.recoveryScore)
      state.soreness = numberOrEmpty(props.wellness.soreness)
      state.fatigue = numberOrEmpty(props.wellness.fatigue)
      state.stress = numberOrEmpty(props.wellness.stress)
      state.mood = numberOrEmpty(props.wellness.mood)
      state.motivation = numberOrEmpty(props.wellness.motivation)
      state.weight = numberOrEmpty(props.wellness.weight)
      state.spO2 = numberOrEmpty(props.wellness.spO2)
      state.ctl = numberOrEmpty(props.wellness.ctl)
      state.atl = numberOrEmpty(props.wellness.atl)
      state.abdomen = numberOrEmpty(props.wellness.abdomen)
      state.bloodGlucose = numberOrEmpty(props.wellness.bloodGlucose)
      state.bodyFat = numberOrEmpty(props.wellness.bodyFat)
      state.diastolic = numberOrEmpty(props.wellness.diastolic)
      state.hydration = stringOrEmpty(props.wellness.hydration)
      state.hydrationVolume = numberOrEmpty(props.wellness.hydrationVolume)
      state.injury = stringOrEmpty(props.wellness.injury)
      state.lactate = numberOrEmpty(props.wellness.lactate)
      state.menstrualPhase = stringOrEmpty(props.wellness.menstrualPhase)
      state.respiration = numberOrEmpty(props.wellness.respiration)
      state.skinTemp = numberOrEmpty(props.wellness.skinTemp)
      state.systolic = numberOrEmpty(props.wellness.systolic)
      state.vo2max = numberOrEmpty(props.wellness.vo2max)
    },
    { immediate: true }
  )

  function numberOrEmpty(value: number | null | undefined) {
    return value == null ? '' : String(value)
  }

  function stringOrEmpty(value: string | null | undefined) {
    return value ?? ''
  }

  function normalizeInput(value: unknown) {
    if (value == null) return ''
    return typeof value === 'string' ? value : String(value)
  }

  function parseFloatOrNull(value: unknown) {
    const normalized = normalizeInput(value).trim()
    if (!normalized) return null
    const parsed = Number(normalized)
    return Number.isFinite(parsed) ? parsed : null
  }

  function parseIntOrNull(value: unknown) {
    const normalized = normalizeInput(value).trim()
    if (!normalized) return null
    const parsed = Number.parseInt(normalized, 10)
    return Number.isFinite(parsed) ? parsed : null
  }

  function parseStringOrNull(value: unknown) {
    const trimmed = normalizeInput(value).trim()
    return trimmed.length > 0 ? trimmed : null
  }

  async function onSubmit() {
    if (!props.wellness?.id) return

    saving.value = true
    try {
      await $fetch<any, string & {}>(`/api/wellness/${props.wellness.id}`, {
        method: 'PATCH',
        body: {
          date: state.date,
          comments: parseStringOrNull(state.comments),
          tags: parseStringOrNull(state.tags),
          hrv: parseFloatOrNull(state.hrv),
          hrvSdnn: parseFloatOrNull(state.hrvSdnn),
          restingHr: parseIntOrNull(state.restingHr),
          avgSleepingHr: parseIntOrNull(state.avgSleepingHr),
          sleepSecs: parseIntOrNull(state.sleepSecs),
          sleepHours: parseFloatOrNull(state.sleepHours),
          sleepScore: parseIntOrNull(state.sleepScore),
          sleepQuality: parseIntOrNull(state.sleepQuality),
          readiness: parseIntOrNull(state.readiness),
          recoveryScore: parseIntOrNull(state.recoveryScore),
          soreness: parseIntOrNull(state.soreness),
          fatigue: parseIntOrNull(state.fatigue),
          stress: parseIntOrNull(state.stress),
          mood: parseIntOrNull(state.mood),
          motivation: parseIntOrNull(state.motivation),
          weight: parseFloatOrNull(state.weight),
          spO2: parseFloatOrNull(state.spO2),
          ctl: parseFloatOrNull(state.ctl),
          atl: parseFloatOrNull(state.atl),
          abdomen: parseFloatOrNull(state.abdomen),
          bloodGlucose: parseFloatOrNull(state.bloodGlucose),
          bodyFat: parseFloatOrNull(state.bodyFat),
          diastolic: parseIntOrNull(state.diastolic),
          hydration: parseStringOrNull(state.hydration),
          hydrationVolume: parseFloatOrNull(state.hydrationVolume),
          injury: parseStringOrNull(state.injury),
          lactate: parseFloatOrNull(state.lactate),
          menstrualPhase: parseStringOrNull(state.menstrualPhase),
          respiration: parseFloatOrNull(state.respiration),
          skinTemp: parseFloatOrNull(state.skinTemp),
          systolic: parseIntOrNull(state.systolic),
          vo2max: parseFloatOrNull(state.vo2max)
        }
      })

      toast.add({
        title: t.value('wellness_edit_toast_saved_title'),
        description: t.value('wellness_edit_toast_saved_description'),
        color: 'success'
      })
      isOpen.value = false
      emit('updated')
    } catch (error: any) {
      toast.add({
        title: t.value('wellness_edit_toast_failed_title'),
        description:
          error?.data?.message ||
          error?.message ||
          t.value('wellness_edit_toast_failed_description'),
        color: 'error'
      })
    } finally {
      saving.value = false
    }
  }
</script>
