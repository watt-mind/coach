// @vitest-environment nuxt
import { expect, it, vi } from 'vitest'
import { computed } from 'vue'
import {
  useJourneyEventName,
  useRecoveryContextLabels
} from '../../../../app/composables/useRecoveryContext'

vi.mock('@tolgee/vue', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@tolgee/vue')>()),
  useTranslate: () => ({ t: computed(() => (key: string) => `[${key}]`) })
}))

const label = (item: object) => useRecoveryContextLabels()([item as any])[0]!

it('shows no English text of the server', () => {
  expect(
    label({
      kind: 'journey_event',
      category: 'FATIGUE',
      severity: 6,
      description: 'Logged manually',
      hasDefaultDescription: true,
      origin: 'Logged manually',
      originKey: 'manual'
    })
  ).toMatchObject({ description: null, origin: '[recovery_context_origin_manual]' })
  expect(
    label({ kind: 'wellness', label: 'Sick', origin: 'x', originKey: 'imported_calendar' })
  ).toMatchObject({ label: 'Sick', origin: '[recovery_context_origin_calendar]' })
  expect(
    label({
      kind: 'daily_checkin',
      label: 'Daily Check-in',
      description: 'Submitted via daily check-in',
      hasDefaultDescription: true,
      origin: 'Submitted via daily check-in'
    })
  ).toMatchObject({ label: '[recovery_source_daily_checkin]', description: null, origin: '' })
})

it('names a logged event as the form does', () => {
  const name = useJourneyEventName()
  expect(name({ category: 'MUSCLE_PAIN', eventType: 'WELLNESS_CHECK' })).toBe(
    '[recovery_context_option_injury_title]'
  )
  expect(name({ category: 'GI_DISTRESS', eventType: 'SYMPTOM' })).toBe(
    '[recovery_context_option_gi_title]'
  )
  expect(name({ category: null })).toBeNull()
})

it("keeps the athlete's own words", () => {
  expect(
    label({ kind: 'daily_checkin', description: 'Sore?: Yes • Notes: Tired', userNotes: 'Tired' })
      .description
  ).toBe('Sore?: Yes • Tired')
  expect(label({ kind: 'journey_event', description: 'Knee' }).description).toBe('Knee')
})

it.each([
  ['WELLNESS_CHECK', 'injury'],
  ['SYMPTOM', 'soreness']
])('labels a muscle pain entry as %s according to its stored type', (eventType, key) => {
  const item = {
    kind: 'journey_event',
    category: 'MUSCLE_PAIN',
    severity: 5,
    metadata: { eventType }
  }
  expect(label(item).label).toBe(`[recovery_context_option_${key}_title] 5/10`)
})
