import { useTranslate } from '@tolgee/vue'

/** The names that calculated zones are stored with, after their number. */
const DEFAULT_NAMES: Record<string, string> = {
  'Active Recovery': 'active_recovery',
  Recovery: 'recovery',
  Easy: 'easy',
  Endurance: 'endurance',
  Aerobic: 'aerobic',
  Tempo: 'tempo',
  Threshold: 'threshold',
  SubThreshold: 'sub_threshold',
  SuperThreshold: 'super_threshold',
  VO2: 'vo2max',
  'VO2 Max': 'vo2max',
  'Aerobic Capacity': 'aerobic_capacity',
  Anaerobic: 'anaerobic_hr',
  Neuromuscular: 'neuromuscular',
  Fast: 'fast',
  Speed: 'speed',
  'Sweet Spot': 'sweet_spot'
}

const NUMBER = /^(?:Z\d[a-c]?|SS)\s*/

/** Translates the names of calculated zones. A name that the athlete typed stays as it is. */
export function useZoneLabel() {
  const { t } = useTranslate('workout')

  return (name: string | null | undefined): string => {
    const number = name?.match(NUMBER)?.[0]
    const key = number && DEFAULT_NAMES[name!.slice(number.length)]
    return key ? number + t.value(`zone_name_${key}`).replace(NUMBER, '') : (name ?? '')
  }
}
