import { enumLabel } from './enum-label'

/** Stored event type and sub-type values, mapped to their keys in the `events` namespace. */
const EVENT_TYPE_KEYS: Record<string, string> = {
  Run: 'type_run',
  Ride: 'type_ride',
  Swim: 'type_swim',
  Triathlon: 'type_triathlon',
  Other: 'type_other',
  'Running (5k)': 'type_running_5k',
  'Running (10k)': 'type_running_10k',
  'Half Marathon': 'type_half_marathon',
  Marathon: 'type_marathon',
  Ultra: 'type_ultra',
  'Trail Run': 'type_trail_run',
  'Road Race': 'type_road_race',
  Criterium: 'type_criterium',
  'Time Trial': 'type_time_trial',
  'Gran Fondo': 'type_gran_fondo',
  'MTB (XC)': 'type_mtb_xc',
  'MTB (Marathon)': 'type_mtb_marathon',
  Gravel: 'type_gravel',
  Cyclocross: 'type_cyclocross',
  'Social Ride': 'type_social_ride',
  Cyclotour: 'type_cyclotour',
  'Pool Race': 'type_pool_race',
  'Open Water': 'type_open_water',
  'Triathlon (Sprint)': 'type_triathlon_sprint',
  'Triathlon (Olympic)': 'type_triathlon_olympic',
  'Triathlon (70.3)': 'type_triathlon_70_3',
  'Triathlon (Full)': 'type_triathlon_full',
  Duathlon: 'type_duathlon',
  Aquathlon: 'type_aquathlon',
  Race: 'type_race',
  'Running Race': 'type_running_race'
}

/** Translates a known event type with an `events` namespace `t`; other values show as stored. */
export function eventTypeLabel(t: (key: string) => string, value: string) {
  // Imported events store some types in snake case: `gran_fondo` is `Gran Fondo`.
  const spelled = value?.toLowerCase().replaceAll('_', ' ')
  const known = Object.keys(EVENT_TYPE_KEYS).find((type) => type.toLowerCase() === spelled)
  if (known) return t(EVENT_TYPE_KEYS[known]!)
  return value?.includes('_') ? enumLabel(value) : value
}
