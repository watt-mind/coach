import { z } from 'zod/v3'
import {
  PLAN_ACCESS_STATE_OPTIONS,
  PLAN_SKILL_LEVEL_OPTIONS,
  PLAN_VISIBILITY_OPTIONS,
  PLAN_VOLUME_BAND_OPTIONS,
  PUBLIC_PLAN_ACCESS_MODE_OPTIONS,
  missingPublicationFields,
  reservedPlanSlugs,
  slugifyPublicName,
  type PlanPublicationField
} from '../../shared/public-plans'

export const publicSocialLinksSchema = z
  .array(
    z.object({
      label: z.string().min(1).max(60),
      url: z.string().url()
    })
  )
  .max(6)

export const publicAuthorProfileSchema = z.object({
  visibility: z.enum(['Private', 'Public', 'Followers Only']).optional(),
  publicAuthorSlug: z.string().max(80).nullable().optional(),
  publicDisplayName: z.string().max(120).nullable().optional(),
  publicBio: z.string().max(4000).nullable().optional(),
  publicLocation: z.string().max(160).nullable().optional(),
  publicWebsiteUrl: z.string().url().nullable().optional(),
  publicCoachingBrand: z.string().max(160).nullable().optional(),
  publicSocialLinks: publicSocialLinksSchema.nullable().optional()
})

export const planPublicationSchema = z.object({
  visibility: z.enum(PLAN_VISIBILITY_OPTIONS).optional(),
  accessState: z.enum(PLAN_ACCESS_STATE_OPTIONS).optional(),
  slug: z.string().max(80).nullable().optional(),
  primarySport: z.string().max(60).nullable().optional(),
  sportSubtype: z.string().max(80).nullable().optional(),
  skillLevel: z.enum(PLAN_SKILL_LEVEL_OPTIONS).nullable().optional(),
  planLanguage: z.string().max(60).nullable().optional(),
  daysPerWeek: z.number().int().min(1).max(14).nullable().optional(),
  weeklyVolumeBand: z.enum(PLAN_VOLUME_BAND_OPTIONS).nullable().optional(),
  goalLabel: z.string().max(120).nullable().optional(),
  equipmentTags: z.array(z.string().max(60)).max(12).optional(),
  publicHeadline: z.string().max(200).nullable().optional(),
  publicDescription: z.string().max(8000).nullable().optional(),
  methodology: z.string().max(4000).nullable().optional(),
  whoItsFor: z.string().max(3000).nullable().optional(),
  faq: z.string().max(6000).nullable().optional(),
  extraContent: z.string().max(6000).nullable().optional(),
  isFeatured: z.boolean().optional(),
  teamId: z.string().nullable().optional(),
  sampleWeekIds: z.array(z.string()).max(24).optional()
})

export const publicPlansQuerySchema = z.object({
  sport: z.string().optional(),
  subtype: z.string().optional(),
  skillLevel: z.enum(PLAN_SKILL_LEVEL_OPTIONS).optional(),
  language: z.string().optional(),
  daysPerWeek: z.coerce.number().int().min(1).max(14).optional(),
  lengthWeeks: z.coerce.number().int().min(1).max(52).optional(),
  weeklyVolumeBand: z.enum(PLAN_VOLUME_BAND_OPTIONS).optional(),
  accessState: z.enum(PLAN_ACCESS_STATE_OPTIONS).optional(),
  sort: z
    .enum(['newest', 'featured', 'shortest', 'longest', 'easiest', 'hardest'])
    .default('featured'),
  q: z.string().optional()
})

export function normalizePublicAuthorSlug(value?: string | null) {
  return value && value.trim() ? slugifyPublicName(value) : null
}

export function normalizePublicPlanSlug(value?: string | null, fallbackName?: string | null) {
  const base = value && value.trim() ? value : fallbackName || ''
  const slug = slugifyPublicName(base)
  return slug || null
}

/** The slug itself, or with the first number behind it that no other plan has. */
export function firstFreePlanSlug(slug: string, takenSlugs: Iterable<string | null>) {
  const taken = new Set(takenSlugs)
  let candidate = slug
  for (let number = 2; taken.has(candidate) || reservedPlanSlugs.has(candidate); number += 1) {
    const suffix = `-${number}`
    candidate = `${slug.slice(0, 80 - suffix.length)}${suffix}`
  }
  return candidate
}

const PUBLICATION_FIELD_NAMES: Record<PlanPublicationField, string> = {
  accessState: 'free or restricted access',
  slug: 'page address',
  primarySport: 'primary sport',
  skillLevel: 'skill level',
  publicDescription: 'public description',
  sampleWeekIds: 'at least one sample week'
}

/** `missing` in the error's data holds the fields, for apps that mark or translate them. */
export function validatePublicationState(input: Parameters<typeof missingPublicationFields>[0]) {
  const missing = missingPublicationFields(input)
  if (missing.length === 0) return
  if (missing.length === 1 && missing[0] === 'accessState') {
    throw createError({
      statusCode: 400,
      message: 'Choose free or restricted access for a public plan.'
    })
  }
  const names = missing.map((field) => PUBLICATION_FIELD_NAMES[field]).join(', ')
  throw createError({
    statusCode: 400,
    message: `Still missing for a public plan: ${names}.`,
    data: { missing }
  })
}

export function resolveShareTokenAccessMode(value?: string | null) {
  return PUBLIC_PLAN_ACCESS_MODE_OPTIONS.includes(value as any) ? value : 'PREVIEW'
}
