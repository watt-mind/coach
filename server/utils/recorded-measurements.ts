// A wellness record names a day at UTC midnight, which starts up to 14 hours early east of UTC.
const WELLNESS_DAY_LEAD_MS = 14 * 60 * 60 * 1000
const CLOCK_SKEW_MS = 5 * 60 * 1000

/** Leaves out measurements dated ahead: they are not the current value until their time. */
export function measurementCutoffs(now: Date = new Date()) {
  return {
    instant: new Date(now.getTime() + CLOCK_SKEW_MS),
    wellness: new Date(now.getTime() + WELLNESS_DAY_LEAD_MS)
  }
}

export function recordedByNow(now: Date = new Date()) {
  const { instant, wellness } = measurementCutoffs(now)
  return {
    OR: [
      { recordedAt: { lte: instant } },
      {
        sourceRefType: 'wellness',
        recordedAt: { lte: wellness }
      }
    ]
  }
}

export function isRecordedByNow(
  entry: { recordedAt: Date; sourceRefType?: string | null },
  now: Date = new Date()
) {
  const lead = entry.sourceRefType === 'wellness' ? WELLNESS_DAY_LEAD_MS : CLOCK_SKEW_MS
  return entry.recordedAt.getTime() <= now.getTime() + lead
}

export function buildSourceWhereFilter(preferredSource: string) {
  if (preferredSource === 'profile') {
    return { in: ['profile', 'profile_manual', 'profile_locked'] }
  }
  if (preferredSource === 'manual') {
    return { in: ['manual', 'manual_measurement', 'manual_edit'] }
  }
  if (preferredSource === 'oauth') {
    return { startsWith: 'oauth:' }
  }
  if (preferredSource === 'unknown') {
    return { in: ['unknown', ''] }
  }
  return preferredSource
}
