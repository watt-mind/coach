import { findSportProfile } from '../../shared/sport-family'

/**
 * Get the applicable sport settings for a specific activity type.
 * Falls back to Default if no specific match found.
 * Mirrors logic in server/utils/repositories/sportSettingsRepository.ts
 */
export function getSportSettingsForActivity(allSettings: any[], activityType: string) {
  if (!allSettings || allSettings.length === 0) return null

  // Ensure activityType is valid
  return findSportProfile<any>(allSettings, activityType)
}

export function getDefaultSportSettings(allSettings: any[]) {
  if (!allSettings) return null
  return allSettings.find((s: any) => s.isDefault) || null
}

/**
 * Determine the preferred metric (hr, power, or pace) based on sport settings preference
 * and available data streams.
 */
export function getPreferredMetric(
  settings: any,
  availableData: { hasHr: boolean; hasPower: boolean; hasPace?: boolean }
): 'hr' | 'power' | 'pace' {
  const { hasHr, hasPower, hasPace } = availableData
  const toMetricToken = (value: unknown): 'HR' | 'POWER' | 'PACE' | null => {
    if (typeof value !== 'string') return null
    const normalized = value.trim().toLowerCase()
    if (normalized === 'hr' || normalized === 'heart_rate' || normalized === 'heartrate') {
      return 'HR'
    }
    if (normalized === 'power') return 'POWER'
    if (normalized === 'pace') return 'PACE'
    return null
  }

  const order: Array<'HR' | 'POWER' | 'PACE'> = []
  const fallbackOrder = Array.isArray(settings?.targetPolicy?.fallbackOrder)
    ? settings.targetPolicy.fallbackOrder
    : []
  for (const item of fallbackOrder) {
    const metric = toMetricToken(item)
    if (metric && !order.includes(metric)) order.push(metric)
  }

  if (order.length === 0) {
    const legacy = String(settings?.loadPreference || 'HR_PACE_POWER')
      .split('_')
      .map((token) => token.trim().toUpperCase())
    for (const token of legacy) {
      if ((token === 'HR' || token === 'POWER' || token === 'PACE') && !order.includes(token)) {
        order.push(token)
      }
    }
  }

  const primaryMetric = toMetricToken(settings?.targetPolicy?.primaryMetric)
  if (primaryMetric) {
    const rest = order.filter((metric) => metric !== primaryMetric)
    order.splice(0, order.length, primaryMetric, ...rest)
  }

  for (const metric of ['HR', 'PACE', 'POWER'] as const) {
    if (!order.includes(metric)) order.push(metric)
  }

  for (const metric of order) {
    if (metric === 'HR' && hasHr) return 'hr'
    if (metric === 'POWER' && hasPower) return 'power'
    if (metric === 'PACE' && hasPace) return 'pace'
  }

  // Fallbacks if preferred not available
  if (hasHr) return 'hr'
  if (hasPower) return 'power'
  if (hasPace) return 'pace'

  return 'hr' // Final fallback
}

const isEmptyValue = (value: unknown) =>
  value === null || value === undefined || (Array.isArray(value) && value.length === 0)

/** A cleared number field holds '', which the server does not take for "no value". */
const emptyToNull = (profile: any): Record<string, any> =>
  Object.fromEntries(
    Object.entries(profile).map(([key, value]) => [key, value === '' ? null : value])
  )

/** The fields of `edited` that differ from `original`. */
export function changedFields(original: any, edited: any): Record<string, any> {
  return Object.fromEntries(
    Object.entries(emptyToNull(edited)).filter(([key, value]) => {
      const before = original[key]
      if (isEmptyValue(value) && isEmptyValue(before)) return false
      return JSON.stringify(value) !== JSON.stringify(before)
    })
  )
}

const isSameProfile = (a: any, b: any) =>
  a.id && b.id ? a.id === b.id : !!a.externalId && a.externalId === b.externalId

/**
 * What to save of a list of sport profiles: new ones, and only the changes of stored ones, so that
 * values changed elsewhere since `loaded` was read are kept. `unconfirmed` names, per profile ID,
 * the fields of a save whose answer never came: the server may hold either value, so they are sent.
 */
export function sportSettingsChanges(
  loaded: any[],
  edited: any[],
  unconfirmed?: Map<string, Set<string>>
): any[] {
  return edited.flatMap((profile) => {
    const before = profile.id && loaded.find((other) => other.id === profile.id)
    if (!before) return [emptyToNull(profile)]
    const resent = [...(unconfirmed?.get(profile.id) ?? [])]
    const current = emptyToNull(profile)
    const changes = {
      ...changedFields(before, profile),
      ...Object.fromEntries(
        resent.filter((key) => key in current).map((key) => [key, current[key]])
      )
    }
    return Object.keys(changes).length > 0 ? [{ ...changes, id: profile.id }] : []
  })
}

/**
 * `list` with the answer to a save of `sent`: what `list` has as it was sent becomes what the server
 * stored for it, such as zones that follow a new threshold. Later changes in `list` stay.
 */
export function takeOverSaved(list: any[], sent: any[], saved: any[]): any[] {
  return list.map((profile) => {
    const before = sent.find((other) => isSameProfile(other, profile))
    const stored = saved.find((other) => isSameProfile(other, profile))
    if (!before || !stored) return profile
    const unchanged = Object.entries(stored).filter(
      ([key]) => JSON.stringify(profile[key]) === JSON.stringify(before[key])
    )
    return { ...profile, ...Object.fromEntries(unchanged) }
  })
}

/** The list with the profiles that a save returned, which are only the sent ones. */
export function mergeSavedSportSettings(list: any[], saved: any[]): any[] {
  return list.map((profile) => saved.find((other) => isSameProfile(other, profile)) ?? profile)
}
