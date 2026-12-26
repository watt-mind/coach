/**
 * Wheelchair pushing and handcycling are sports of their own: neither running, walking nor cycling,
 * although their names and providers can say so.
 */
export function adaptiveSport(type?: string | null): 'wheelchair' | 'handcycle' | null {
  const key = String(type || '').toLowerCase()
  if (/hand[\s_-]?(cycl|bik)/.test(key)) return 'handcycle'
  return key.includes('wheelchair') ? 'wheelchair' : null
}
