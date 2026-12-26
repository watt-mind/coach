import type { PlanPublicationField } from '#shared/public-plans'

const FIELD_LABELS: Record<PlanPublicationField, string> = {
  accessState: 'public_access',
  slug: 'public_slug',
  primarySport: 'public_primary_sport',
  skillLevel: 'public_skill_level',
  publicDescription: 'public_description',
  sampleWeekIds: 'public_sample_weeks'
}

/** Names the fields a plan still needs to be public; `t` reads the `plans` texts. */
export function missingPublicationText(
  t: (key: string, params?: Record<string, string>) => string,
  missing?: PlanPublicationField[]
) {
  const labels = (missing ?? []).map((field) => FIELD_LABELS[field]).filter(Boolean)
  if (labels.length === 0) return undefined
  return t('public_missing', { fields: labels.map((label) => t(label)).join(', ') })
}
