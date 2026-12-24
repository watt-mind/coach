import { normalizeYouTubeUrl } from '~/utils/strengthExerciseLibrary'

type PublicRole = 'coach' | 'athlete'

/** Translates a key of the `common` namespace. */
type Translate = (key: string) => string

export type PublicPresenceValidationErrors = Record<string, string>

function isBlank(value: unknown) {
  return typeof value !== 'string' || !value.trim()
}

function isValidHttpUrl(value: string) {
  try {
    const url = new URL(value)
    return url.protocol === 'http:' || url.protocol === 'https:'
  } catch {
    return false
  }
}

function isValidEmail(value: string) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)
}

function isValidPhone(value: string) {
  return /^[+\d()[\]\-.\s]{6,}$/.test(value)
}

function addOptionalUrlError(
  errors: PublicPresenceValidationErrors,
  path: string,
  t: Translate,
  value?: string | null
) {
  if (isBlank(value)) return
  if (!isValidHttpUrl(value!.trim())) {
    errors[path] = t('validation_url')
  }
}

function addOptionalYouTubeError(
  errors: PublicPresenceValidationErrors,
  path: string,
  t: Translate,
  value?: string | null
) {
  if (isBlank(value)) return
  if (!normalizeYouTubeUrl(value!.trim())) {
    errors[path] = t('validation_youtube')
  }
}

function addContactMethodError(
  errors: PublicPresenceValidationErrors,
  path: string,
  t: Translate,
  type?: string | null,
  value?: string | null
) {
  if (isBlank(value)) return
  const trimmedValue = value!.trim()

  if (type === 'email' && !isValidEmail(trimmedValue)) {
    errors[path] = t('validation_email')
    return
  }

  if (type === 'phone' && !isValidPhone(trimmedValue)) {
    errors[path] = t('validation_phone')
    return
  }

  if ((type === 'link' || !type) && !isValidHttpUrl(trimmedValue)) {
    errors[path] = t('validation_url')
  }
}

export function validatePublicPresenceSettings(
  profile: any,
  role: PublicRole,
  t: Translate
): PublicPresenceValidationErrors {
  const errors: PublicPresenceValidationErrors = {}
  addOptionalUrlError(errors, 'settings.ctaUrl', t, profile?.settings?.ctaUrl)

  if (role === 'coach') {
    addOptionalUrlError(errors, 'settings.websiteUrl', t, profile?.settings?.websiteUrl)
  }

  return errors
}

export function validatePublicProfileDraft(
  profile: any,
  role: PublicRole,
  t: Translate
): PublicPresenceValidationErrors {
  const errors = validatePublicPresenceSettings(profile, role, t)

  addOptionalUrlError(errors, 'settings.websiteUrl', t, profile?.settings?.websiteUrl)

  for (const [index, link] of (profile?.settings?.socialLinks || []).entries()) {
    addOptionalUrlError(errors, `settings.socialLinks.${index}.url`, t, link?.url)
  }

  for (const [index, media] of (profile?.media || []).entries()) {
    if (media?.type === 'external') {
      addOptionalUrlError(errors, `media.${index}.url`, t, media?.url)
    }
  }

  for (const [sectionIndex, section] of (profile?.sections || []).entries()) {
    if (section?.type === 'videoIntro') {
      addOptionalYouTubeError(
        errors,
        `sections.${sectionIndex}.content.videoUrl`,
        t,
        section?.content?.videoUrl
      )
    }

    if (section?.type === 'contact') {
      for (const [methodIndex, method] of (section?.content?.methods || []).entries()) {
        addContactMethodError(
          errors,
          `sections.${sectionIndex}.content.methods.${methodIndex}.value`,
          t,
          method?.type,
          method?.value
        )
      }
    }
  }

  return errors
}

export function validateCoachStartPageDraft(
  startPage: any,
  t: Translate
): PublicPresenceValidationErrors {
  const errors: PublicPresenceValidationErrors = {}

  addOptionalUrlError(errors, 'settings.heroImageUrl', t, startPage?.settings?.heroImageUrl)

  for (const [sectionIndex, section] of (startPage?.sections || []).entries()) {
    if (section?.type !== 'pricing') continue

    for (const [offerIndex, offer] of (section?.content?.offers || []).entries()) {
      addOptionalUrlError(
        errors,
        `sections.${sectionIndex}.content.offers.${offerIndex}.ctaUrl`,
        t,
        offer?.ctaUrl
      )
    }
  }

  return errors
}

function humanizePath(path: string) {
  const normalized = path
    .replace(/\.\d+\./g, '.')
    .replace(/\.\d+$/g, '')
    .replace(/^settings\./, '')
    .replace(/^sections\./, '')
    .replace(/^media\./, '')
    .replace(/^content\./, '')

  const labels: Record<string, string> = {
    ctaUrl: 'Primary CTA URL',
    websiteUrl: 'Website',
    videoUrl: 'Video URL',
    url: 'URL',
    value: 'Value'
  }

  const lastSegment = normalized.split('.').filter(Boolean).pop() || normalized
  return (
    labels[lastSegment] ||
    lastSegment.replace(/([A-Z])/g, ' $1').replace(/^./, (m) => m.toUpperCase())
  )
}

export function getFirstValidationMessage(errors: PublicPresenceValidationErrors, t: Translate) {
  return Object.values(errors)[0] || t('validation_review_fields')
}

export function formatPublicPresenceApiError(error: any, fallback: string) {
  const rawMessage = error?.data?.message || error?.data?.statusMessage || error?.message
  if (!rawMessage || typeof rawMessage !== 'string') {
    return fallback
  }

  try {
    const parsed = JSON.parse(rawMessage)
    if (Array.isArray(parsed) && parsed.length) {
      const issue = parsed[0]
      if (issue?.message) {
        const label =
          Array.isArray(issue.path) && issue.path.length
            ? `${humanizePath(issue.path.join('.'))}: `
            : ''
        return `${label}${issue.message}`
      }
    }
  } catch {
    return rawMessage
  }

  return rawMessage
}
