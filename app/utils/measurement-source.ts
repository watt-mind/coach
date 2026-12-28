export function normalizeSourceKey(source: string) {
  if (source === 'profile_manual' || source === 'profile_locked') return 'profile'
  if (source === 'manual_measurement' || source === 'manual' || source === 'manual_edit')
    return 'manual'
  if (source.startsWith('oauth:')) return 'oauth'
  return source
}

/** Where a body measurement comes from. `t` reads the `profile` namespace. */
export function measurementSourceLabel(source: string, t: (key: string) => string) {
  const normalized = normalizeSourceKey(source)
  if (normalized === 'profile') return t('measurements_source_profile')
  if (normalized === 'manual') return t('measurements_source_manual')
  if (normalized === 'oauth') return t('measurements_source_connected')

  return source
    .split(/[:_]/g)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ')
}
