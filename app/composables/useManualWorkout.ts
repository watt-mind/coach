import { useTranslate } from '@tolgee/vue'
import {
  isPossibleSpeed,
  isWithinWorkoutLimit,
  WORKOUT_LIMITS,
  type LimitedWorkoutField
} from '#shared/workout-limits'
import { distanceInputToKm } from '~/utils/display-units'
import { convertDistance } from '~/utils/metrics'

const emptyDraft = () => ({
  title: '',
  durationMinutes: '',
  distanceKm: '',
  tss: '',
  rpe: '',
  notes: ''
})

export type ManualWorkoutDraft = ReturnType<typeof emptyDraft>
export type ManualWorkoutErrors = Partial<Record<keyof ManualWorkoutDraft, string>>

/** Null for an empty input. A decimal comma counts as a point. */
function toNumber(value: string | number | null | undefined) {
  const text = String(value ?? '').trim()
  return text ? Number(text.replace(',', '.')) : null
}

/** The form for a workout that is entered by hand, with the values that the API takes. */
export function useManualWorkout(type: () => string | null | undefined) {
  const { t } = useTranslate('workout')
  const { units } = useDistanceUnits()
  const draft = ref(emptyDraft())
  let entryId = crypto.randomUUID()
  let sent = ''
  let isCorrection = false

  const values = computed(() => {
    const minutes = toNumber(draft.value.durationMinutes)
    const kilometers = distanceInputToKm(toNumber(draft.value.distanceKm), units.value)
    return {
      title: draft.value.title.trim(),
      // Minutes may have decimals: 30.5 minutes are 1830 seconds.
      durationSec: minutes === null ? null : Math.round(minutes * 60),
      distanceMeters: kilometers === null ? null : kilometers * 1000,
      tss: toNumber(draft.value.tss),
      rpe: toNumber(draft.value.rpe),
      notes: draft.value.notes || undefined
    }
  })

  /** What is wrong with the values entered so far. An empty field is missing, not wrong. */
  const errors = computed<ManualWorkoutErrors>(() => {
    const isWrong = (field: LimitedWorkoutField, value: number | null) =>
      value !== null && !isWithinWorkoutLimit(field, value)
    const range = (field: LimitedWorkoutField, max: number = WORKOUT_LIMITS[field].max) =>
      t.value('editor_error_number_range', {
        min: formatNumber(WORKOUT_LIMITS[field].min),
        max: formatNumber(max)
      })
    const { durationSec, distanceMeters, tss, rpe } = values.value
    const maxDistance = Math.floor(convertDistance(WORKOUT_LIMITS.distanceMeters.max, units.value))
    return {
      ...(isWrong('durationSec', durationSec) && {
        durationMinutes: t.value('editor_error_duration')
      }),
      ...(!isPossibleSpeed(type(), distanceMeters, durationSec) && {
        distanceKm: t.value('editor_error_speed')
      }),
      ...(isWrong('distanceMeters', distanceMeters) && {
        distanceKm: range('distanceMeters', maxDistance)
      }),
      ...(isWrong('tss', tss) && { tss: range('tss') }),
      ...(isWrong('rpe', rpe) && { rpe: range('rpe') })
    }
  })

  const isValid = computed(
    () =>
      values.value.title !== '' &&
      values.value.durationSec !== null &&
      !Object.keys(errors.value).length
  )

  /**
   * The body with an id that stays the same until the form is reset, so that a lost answer does not
   * save the entry twice. Values that changed since it was sent then replace the saved ones.
   */
  function withEntryId<T extends object>(body: T) {
    const content = JSON.stringify(body)
    if (sent && sent !== content) isCorrection = true
    sent = content
    return { ...body, entryId, ...(isCorrection && { isCorrection }) }
  }

  function reset() {
    draft.value = emptyDraft()
    entryId = crypto.randomUUID()
    sent = ''
    isCorrection = false
  }

  return { draft, values, errors, isValid, withEntryId, reset }
}
