<template>
  <UModal
    v-model:open="isOpen"
    :title="t('wellness_edit_title')"
    :description="t('wellness_edit_description')"
    :ui="{ content: 'sm:max-w-3xl' }"
  >
    <template #body>
      <UForm
        :id="formId"
        :schema="schema"
        :validate="findErrors"
        :state="state"
        class="space-y-8"
        @submit="onSubmit"
      >
        <section class="space-y-4">
          <h3 class="text-base font-semibold text-highlighted">
            {{ t('wellness_edit_section_metadata') }}
          </h3>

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
          <h3 class="text-base font-semibold text-highlighted">
            {{ t('wellness_edit_section_recovery') }}
          </h3>

          <div class="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-4">
            <UFormField
              :label="t('wellness_edit_readiness')"
              name="readiness"
              :description="t('wellness_edit_readiness_help')"
            >
              <UInput v-model="state.readiness" type="number" class="w-full">
                <template #trailing>
                  <span class="text-xs text-muted pr-2">%</span>
                </template>
              </UInput>
            </UFormField>
            <UFormField
              :label="t('wellness_edit_recovery_score')"
              name="recoveryScore"
              :description="t('wellness_edit_recovery_score_help')"
            >
              <UInput v-model="state.recoveryScore" type="number" class="w-full">
                <template #trailing>
                  <span class="text-xs text-muted pr-2">%</span>
                </template>
              </UInput>
            </UFormField>
            <UFormField
              :label="t('wellness_edit_sleep_hours')"
              name="sleepHours"
              :description="t('wellness_edit_sleep_hours_help')"
            >
              <UInput v-model="state.sleepHours" inputmode="decimal" class="w-full">
                <template #trailing>
                  <span class="text-xs text-muted pr-2">h</span>
                </template>
              </UInput>
            </UFormField>
            <UFormField
              :label="t('wellness_edit_sleep_score')"
              name="sleepScore"
              :description="t('wellness_edit_sleep_score_help')"
            >
              <UInput v-model="state.sleepScore" type="number" class="w-full">
                <template #trailing>
                  <span class="text-xs text-muted pr-2">{{ t('wellness_edit_unit_pts') }}</span>
                </template>
              </UInput>
            </UFormField>
            <UFormField
              :label="t('wellness_edit_sleep_quality')"
              name="sleepQuality"
              :description="t('wellness_edit_sleep_quality_help')"
            >
              <UInput v-model="state.sleepQuality" type="number" class="w-full">
                <template #trailing>
                  <span class="text-xs text-muted pr-2">{{ sleepQualityUnit }}</span>
                </template>
              </UInput>
            </UFormField>
          </div>
        </section>

        <section class="space-y-4">
          <h3 class="text-base font-semibold text-highlighted">
            {{ t('wellness_edit_section_cardio') }}
          </h3>

          <div class="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-4">
            <UFormField label="HRV (rMSSD)" name="hrv" :description="t('wellness_edit_hrv_help')">
              <UInput v-model="state.hrv" inputmode="decimal" class="w-full">
                <template #trailing>
                  <span class="text-xs text-muted pr-2">ms</span>
                </template>
              </UInput>
            </UFormField>
            <UFormField label="HRV SDNN" name="hrvSdnn" :description="t('wellness_edit_sdnn_help')">
              <UInput v-model="state.hrvSdnn" inputmode="decimal" class="w-full">
                <template #trailing>
                  <span class="text-xs text-muted pr-2">ms</span>
                </template>
              </UInput>
            </UFormField>
            <UFormField
              :label="t('wellness_edit_resting_hr')"
              name="restingHr"
              :description="t('wellness_edit_resting_hr_help')"
            >
              <UInput v-model="state.restingHr" type="number" step="1" class="w-full">
                <template #trailing>
                  <span class="text-xs text-muted pr-2">bpm</span>
                </template>
              </UInput>
            </UFormField>
            <UFormField
              :label="t('wellness_edit_sleeping_hr')"
              name="avgSleepingHr"
              :description="t('wellness_edit_sleeping_hr_help')"
            >
              <UInput v-model="state.avgSleepingHr" type="number" step="1" class="w-full">
                <template #trailing>
                  <span class="text-xs text-muted pr-2">bpm</span>
                </template>
              </UInput>
            </UFormField>
            <UFormField
              :label="t('wellness_edit_respiration')"
              name="respiration"
              :description="t('wellness_edit_respiration_help')"
            >
              <UInput v-model="state.respiration" inputmode="decimal" class="w-full">
                <template #trailing>
                  <span class="text-xs text-muted pr-2">br/min</span>
                </template>
              </UInput>
            </UFormField>
            <UFormField label="SpO2 %" name="spO2" :description="t('wellness_edit_spo2_help')">
              <UInput v-model="state.spO2" inputmode="decimal" class="w-full">
                <template #trailing>
                  <span class="text-xs text-muted pr-2">%</span>
                </template>
              </UInput>
            </UFormField>
            <UFormField
              :label="t('wellness_edit_systolic')"
              name="systolic"
              :description="t('wellness_edit_systolic_help')"
            >
              <UInput v-model="state.systolic" type="number" step="1" class="w-full">
                <template #trailing>
                  <span class="text-xs text-muted pr-2">mmHg</span>
                </template>
              </UInput>
            </UFormField>
            <UFormField
              :label="t('wellness_edit_diastolic')"
              name="diastolic"
              :description="t('wellness_edit_diastolic_help')"
            >
              <UInput v-model="state.diastolic" type="number" step="1" class="w-full">
                <template #trailing>
                  <span class="text-xs text-muted pr-2">mmHg</span>
                </template>
              </UInput>
            </UFormField>
          </div>
        </section>

        <section class="space-y-4">
          <h3 class="text-base font-semibold text-highlighted">
            {{ t('wellness_edit_section_subjective') }}
          </h3>

          <div class="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-5 gap-4">
            <UFormField
              :label="t('wellness_edit_soreness')"
              name="soreness"
              :description="t('wellness_edit_soreness_help')"
            >
              <UInput v-model="state.soreness" type="number" class="w-full">
                <template #trailing>
                  <span class="text-xs text-muted pr-2">/10</span>
                </template>
              </UInput>
            </UFormField>
            <UFormField
              :label="t('wellness_edit_fatigue')"
              name="fatigue"
              :description="t('wellness_edit_fatigue_help')"
            >
              <UInput v-model="state.fatigue" type="number" class="w-full">
                <template #trailing>
                  <span class="text-xs text-muted pr-2">/10</span>
                </template>
              </UInput>
            </UFormField>
            <UFormField
              :label="t('wellness_edit_stress')"
              name="stress"
              :description="t('wellness_edit_stress_help')"
            >
              <UInput v-model="state.stress" type="number" class="w-full">
                <template #trailing>
                  <span class="text-xs text-muted pr-2">/10</span>
                </template>
              </UInput>
            </UFormField>
            <UFormField
              :label="t('wellness_edit_mood')"
              name="mood"
              :description="t('wellness_edit_mood_help')"
            >
              <UInput v-model="state.mood" type="number" class="w-full">
                <template #trailing>
                  <span class="text-xs text-muted pr-2">/10</span>
                </template>
              </UInput>
            </UFormField>
            <UFormField
              :label="t('wellness_edit_motivation')"
              name="motivation"
              :description="t('wellness_edit_motivation_help')"
            >
              <UInput v-model="state.motivation" type="number" class="w-full">
                <template #trailing>
                  <span class="text-xs text-muted pr-2">/10</span>
                </template>
              </UInput>
            </UFormField>
          </div>
        </section>

        <section class="space-y-4">
          <h3 class="text-base font-semibold text-highlighted">
            {{ t('wellness_edit_section_body') }}
          </h3>

          <div class="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-4">
            <UFormField :label="t('wellness_edit_weight')" name="weight">
              <UInput v-model="state.weight" inputmode="decimal" class="w-full">
                <template #trailing>
                  <span class="text-xs text-muted pr-2">{{ units.weight.label }}</span>
                </template>
              </UInput>
            </UFormField>
            <UFormField
              :label="t('wellness_edit_body_fat')"
              name="bodyFat"
              :description="t('wellness_edit_body_fat_help')"
            >
              <UInput v-model="state.bodyFat" inputmode="decimal" class="w-full">
                <template #trailing>
                  <span class="text-xs text-muted pr-2">%</span>
                </template>
              </UInput>
            </UFormField>
            <UFormField
              :label="t('wellness_edit_abdomen')"
              name="abdomen"
              :description="t('wellness_edit_abdomen_help')"
            >
              <UInput v-model="state.abdomen" inputmode="decimal" class="w-full">
                <template #trailing>
                  <span class="text-xs text-muted pr-2">{{ units.abdomen.label }}</span>
                </template>
              </UInput>
            </UFormField>
            <UFormField
              :label="t('wellness_edit_glucose')"
              name="bloodGlucose"
              :description="t('wellness_edit_glucose_help')"
            >
              <UInput v-model="state.bloodGlucose" inputmode="decimal" class="w-full">
                <template #trailing>
                  <span class="text-xs text-muted pr-2">{{ t('wellness_edit_unit_glucose') }}</span>
                </template>
              </UInput>
            </UFormField>
            <UFormField
              :label="t('wellness_edit_skin_temp')"
              name="skinTemp"
              :description="t('wellness_edit_skin_temp_help')"
            >
              <UInput v-model="state.skinTemp" inputmode="decimal" class="w-full">
                <template #trailing>
                  <span class="text-xs text-muted pr-2">{{ units.skinTemp.label }}</span>
                </template>
              </UInput>
            </UFormField>
            <UFormField label="VO2 Max" name="vo2max" :description="t('wellness_edit_vo2max_help')">
              <UInput v-model="state.vo2max" inputmode="decimal" class="w-full">
                <template #trailing>
                  <span class="text-xs text-muted pr-2">ml/kg/min</span>
                </template>
              </UInput>
            </UFormField>
            <UFormField
              :label="t('wellness_edit_lactate')"
              name="lactate"
              :description="t('wellness_edit_lactate_help')"
            >
              <UInput v-model="state.lactate" inputmode="decimal" class="w-full">
                <template #trailing>
                  <span class="text-xs text-muted pr-2">mmol/L</span>
                </template>
              </UInput>
            </UFormField>
            <UFormField label="CTL" name="ctl" :description="t('wellness_edit_ctl_help')">
              <UInput v-model="state.ctl" inputmode="decimal" class="w-full">
                <template #trailing>
                  <span class="text-xs text-muted pr-2">{{ t('wellness_edit_unit_load') }}</span>
                </template>
              </UInput>
            </UFormField>
            <UFormField label="ATL" name="atl" :description="t('wellness_edit_atl_help')">
              <UInput v-model="state.atl" inputmode="decimal" class="w-full">
                <template #trailing>
                  <span class="text-xs text-muted pr-2">{{ t('wellness_edit_unit_load') }}</span>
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
              <UInput v-model="state.hydrationVolume" inputmode="decimal" class="w-full">
                <template #trailing>
                  <span class="text-xs text-muted pr-2">{{ t('wellness_edit_unit_volume') }}</span>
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
      </UForm>
    </template>

    <template #footer>
      <UButton
        :label="t('wellness_edit_cancel')"
        color="neutral"
        variant="outline"
        @click="
          () => {
            isOpen = false
          }
        "
      />
      <UButton
        type="submit"
        :form="formId"
        :label="t('wellness_edit_save')"
        color="primary"
        :loading="saving"
      />
    </template>
  </UModal>
</template>

<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'
  import { parseNumberInput } from '~/utils/number-format'
  import { z } from 'zod'
  import { readinessPercent } from '#shared/readiness'
  import { isSleepEfficiency } from '#shared/sleep-quality'
  import {
    bodyValue,
    bodyValueToStored,
    bodyLengthUnit,
    bodyWeightUnit,
    skinTemperatureUnit
  } from '~/utils/display-units'
  import { isAbsoluteSkinTemperature } from '~/utils/metrics'
  import type { BodyUnit } from '~/utils/display-units'
  import { BODY_RANGES, impossibleFields, isOutOfRange } from '#shared/body-ranges'

  const { errorText } = useServerMessage()

  const props = defineProps<{
    wellness: Record<string, any> | null
  }>()

  const emit = defineEmits<{
    updated: []
  }>()

  const isOpen = defineModel<boolean>('open', { default: false })
  const toast = useToast()
  const { t } = useTranslate('fitness')
  const { t: common } = useTranslate('common')
  const { formatDateUTC } = useFormat()
  const userStore = useUserStore()
  const units = computed(() => ({
    skinTemp: skinTemperatureUnit(userStore.profile?.temperatureUnits),
    weight: bodyWeightUnit(userStore.profile?.weightUnits),
    abdomen: bodyLengthUnit(userStore.profile?.heightUnits)
  }))
  const saving = ref(false)
  const formId = useId()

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

  // What the form showed when it opened. Saving sends only what differs from it, so a reading
  // that a device synced in the meantime is neither overwritten nor marked as a manual one.
  let openedBody: ReturnType<typeof formBody> | null = null

  // The record in the form, and what its fields were filled with
  let openedId: string | undefined
  let openedState: typeof state | null = null

  watch(
    [isOpen, () => props.wellness, units],
    ([open], [wasOpen, , openedUnits]) => {
      if (!open || !props.wellness) return

      // A reload of the record that is being edited keeps what the athlete typed
      const unsaved =
        wasOpen && props.wellness.id === openedId
          ? Object.fromEntries(
              Object.entries(state).filter(
                ([key, value]) => value !== openedState?.[key as keyof typeof state]
              )
            )
          : {}

      state.date = formatDateUTC(props.wellness.date, 'yyyy-MM-dd')
      state.comments = stringOrEmpty(props.wellness.comments)
      state.tags = stringOrEmpty(props.wellness.tags)
      state.hrv = numberOrEmpty(props.wellness.hrv)
      state.hrvSdnn = numberOrEmpty(props.wellness.hrvSdnn)
      state.restingHr = numberOrEmpty(props.wellness.restingHr)
      state.avgSleepingHr = numberOrEmpty(props.wellness.avgSleepingHr)
      state.sleepHours = numberOrEmpty(props.wellness.sleepHours)
      state.sleepScore = numberOrEmpty(props.wellness.sleepScore)
      state.sleepQuality = numberOrEmpty(props.wellness.sleepQuality)
      state.readiness = numberOrEmpty(
        props.wellness.readiness && readinessPercent(props.wellness.readiness, props.wellness)
      )
      state.recoveryScore = numberOrEmpty(props.wellness.recoveryScore)
      state.soreness = numberOrEmpty(props.wellness.soreness)
      state.fatigue = numberOrEmpty(props.wellness.fatigue)
      state.stress = numberOrEmpty(props.wellness.stress)
      state.mood = numberOrEmpty(props.wellness.mood)
      state.motivation = numberOrEmpty(props.wellness.motivation)
      state.weight = measurementOrEmpty(props.wellness.weight, units.value.weight)
      state.spO2 = numberOrEmpty(props.wellness.spO2)
      state.ctl = numberOrEmpty(props.wellness.ctl, 1)
      state.atl = numberOrEmpty(props.wellness.atl, 1)
      state.abdomen = measurementOrEmpty(props.wellness.abdomen, units.value.abdomen)
      state.bloodGlucose = numberOrEmpty(props.wellness.bloodGlucose)
      state.bodyFat = numberOrEmpty(props.wellness.bodyFat)
      state.diastolic = numberOrEmpty(props.wellness.diastolic)
      state.hydration = stringOrEmpty(props.wellness.hydration)
      state.hydrationVolume = numberOrEmpty(props.wellness.hydrationVolume)
      state.injury = stringOrEmpty(props.wellness.injury)
      state.lactate = numberOrEmpty(props.wellness.lactate)
      state.menstrualPhase = stringOrEmpty(props.wellness.menstrualPhase)
      state.respiration = numberOrEmpty(props.wellness.respiration)
      state.skinTemp = measurementOrEmpty(props.wellness.skinTemp, units.value.skinTemp)
      state.systolic = numberOrEmpty(props.wellness.systolic)
      state.vo2max = numberOrEmpty(props.wellness.vo2max)
      openedBody = formBody()
      openedId = props.wellness.id
      openedState = { ...state }
      // Units that arrive late change the fields, not what the athlete measured
      for (const key of ['weight', 'abdomen', 'skinTemp'] as const) {
        if (!openedUnits || !(key in unsaved)) continue
        if (openedUnits[key].factor === units.value[key].factor) continue
        unsaved[key] = measurementOrEmpty(
          parseMeasurement(unsaved[key], openedUnits[key]),
          units.value[key]
        )
      }
      Object.assign(state, unsaved)
    },
    { immediate: true }
  )

  /** Calculated values have many decimals. What the field shows is not sent unless it changes. */
  function numberOrEmpty(value: number | null | undefined, decimals = 2) {
    return value == null ? '' : String(Number(value.toFixed(decimals)))
  }

  function measurementOrEmpty(value: number | null | undefined, unit: BodyUnit) {
    return numberOrEmpty(value == null ? value : bodyValue(value, unit))
  }

  /** Fitbit's efficiency is a percentage; what the athlete enters is out of 10. */
  const sleepQualityUnit = computed(() => {
    const stored = props.wellness?.sleepQuality
    const isStored = stored != null && parseIntOrNull(state.sleepQuality) === stored
    return isStored && isSleepEfficiency(stored) ? '%' : '/10'
  })

  function stringOrEmpty(value: string | null | undefined) {
    return value ?? ''
  }

  function normalizeInput(value: unknown) {
    if (value == null) return ''
    return typeof value === 'string' ? value : String(value)
  }

  function parseMeasurement(value: unknown, unit: BodyUnit) {
    const typed = parseNumberInput(value)
    return typed === null ? null : bodyValueToStored(typed, unit)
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

  /** The form asks for hours only. The stored seconds are kept unless the hours were changed. */
  function sleepSecsFor(hours: number | null) {
    if (hours === (props.wellness?.sleepHours ?? null)) return props.wellness?.sleepSecs ?? null
    return hours === null ? null : Math.round(hours * 3600)
  }

  function formBody() {
    return {
      date: state.date,
      comments: parseStringOrNull(state.comments),
      tags: parseStringOrNull(state.tags),
      hrv: parseNumberInput(state.hrv),
      hrvSdnn: parseNumberInput(state.hrvSdnn),
      restingHr: parseIntOrNull(state.restingHr),
      avgSleepingHr: parseIntOrNull(state.avgSleepingHr),
      sleepSecs: sleepSecsFor(parseNumberInput(state.sleepHours)),
      sleepHours: parseNumberInput(state.sleepHours),
      sleepScore: parseIntOrNull(state.sleepScore),
      sleepQuality: parseIntOrNull(state.sleepQuality),
      readiness: parseIntOrNull(state.readiness),
      recoveryScore: parseIntOrNull(state.recoveryScore),
      soreness: parseIntOrNull(state.soreness),
      fatigue: parseIntOrNull(state.fatigue),
      stress: parseIntOrNull(state.stress),
      mood: parseIntOrNull(state.mood),
      motivation: parseIntOrNull(state.motivation),
      weight: parseMeasurement(state.weight, units.value.weight),
      spO2: parseNumberInput(state.spO2),
      ctl: parseNumberInput(state.ctl),
      atl: parseNumberInput(state.atl),
      abdomen: parseMeasurement(state.abdomen, units.value.abdomen),
      bloodGlucose: parseNumberInput(state.bloodGlucose),
      bodyFat: parseNumberInput(state.bodyFat),
      diastolic: parseIntOrNull(state.diastolic),
      hydration: parseStringOrNull(state.hydration),
      hydrationVolume: parseNumberInput(state.hydrationVolume),
      injury: parseStringOrNull(state.injury),
      lactate: parseNumberInput(state.lactate),
      menstrualPhase: parseStringOrNull(state.menstrualPhase),
      respiration: parseNumberInput(state.respiration),
      skinTemp: parseMeasurement(state.skinTemp, units.value.skinTemp),
      systolic: parseIntOrNull(state.systolic),
      vo2max: parseNumberInput(state.vo2max)
    }
  }

  function changedSinceOpened() {
    return Object.fromEntries(
      Object.entries(formBody()).filter(
        ([key, value]) => value !== openedBody?.[key as keyof typeof openedBody]
      )
    )
  }

  const SCORES = ['sleepQuality', 'soreness', 'fatigue', 'stress', 'mood', 'motivation'] as const

  /** The limits in the unit of the field, rounded so that both of them are accepted. */
  function shownRange(field: keyof typeof BODY_RANGES) {
    const { min, max } = BODY_RANGES[field]
    const { factor } = field === 'weight' ? units.value.weight : { factor: 1 }
    return { min: Math.ceil(min / factor), max: Math.floor(max / factor) }
  }

  /** Only for what was changed: an old odd value must not stop the athlete from saving the rest. */
  function findErrors() {
    const body = formBody()
    const range = (name: string, { min, max }: { min: number; max: number }) => ({
      name,
      message: t.value('wellness_edit_error_range', { min, max })
    })

    const errors: { name: string; message: string }[] = impossibleFields(body, openedBody)
      // Follows from the hours, which are the field of the form.
      .filter((field) => field !== 'sleepSecs' && field !== 'height' && !Number.isNaN(body[field]))
      .map((field) =>
        isOutOfRange(field, body[field as keyof typeof body])
          ? range(field, shownRange(field))
          : { name: field as string, message: t.value('wellness_edit_error_pressure') }
      )
    for (const [name, value] of Object.entries(body)) {
      if (name !== 'sleepSecs' && Number.isNaN(value))
        errors.push({ name, message: common.value('validation_number') })
    }
    for (const name of [
      'hrv',
      'hrvSdnn',
      'respiration',
      'abdomen',
      'bloodGlucose',
      'vo2max',
      'lactate',
      'ctl',
      'atl',
      'hydrationVolume'
    ] as const) {
      const value = body[name]
      if (value !== null && value < 0 && value !== openedBody?.[name]) {
        errors.push({ name, message: common.value('validation_min', { limit: 0 }) })
      }
    }
    const skin = body.skinTemp
    if (
      skin != null &&
      isAbsoluteSkinTemperature(skin) &&
      state.skinTemp !== openedState?.skinTemp
    ) {
      const unit = units.value.skinTemp
      const min = bodyValue(15, unit)
      const max = bodyValue(45, unit)
      const typed = parseNumberInput(state.skinTemp)
      if (typed !== null && (typed < min || typed > max)) {
        errors.push(range('skinTemp', { min, max }))
      }
    }
    for (const field of SCORES) {
      const value = body[field]
      if (value !== null && value !== openedBody?.[field] && (value < 1 || value > 10)) {
        errors.push(range(field, { min: 1, max: 10 }))
      }
    }
    return errors
  }

  async function onSubmit() {
    if (!props.wellness?.id) return

    saving.value = true
    try {
      await $fetch<any, string & {}>(`/api/wellness/${props.wellness.id}`, {
        method: 'PATCH',
        body: changedSinceOpened()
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
        description: errorText(error) || t.value('wellness_edit_toast_failed_description'),
        color: 'error'
      })
    } finally {
      saving.value = false
    }
  }
</script>
