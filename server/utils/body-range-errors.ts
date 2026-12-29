import { createError } from 'h3'
import type { RangedField } from '../../shared/body-ranges'
import type { SportSettingField } from '../../shared/sport-setting-ranges'

/** For the athlete, when a value they entered is outside `BODY_RANGES`. */
export const BODY_RANGE_ERRORS = {
  weight: 'Weight must be between 20 and 350 kg (45 and 771 lb).',
  height: 'Height must be between 90 and 250 cm (3 ft and 8 ft 2 in).',
  bodyFat: 'Body fat must be between 0 and 80%.',
  measurement: 'This value cannot be right for this measurement. Check the number.',
  dob: 'This date of birth cannot be right. Check the year.'
}

const FTP = 'FTP must be between 20 and 700 W.'
const WARMUP = 'Warm-up and cool-down must be between 0 and 600 minutes.'

/** The same for `SPORT_SETTING_RANGES`. */
export const SPORT_SETTING_ERRORS: Record<SportSettingField, string> = {
  ftp: FTP,
  eFtp: FTP,
  indoorFtp: FTP,
  wPrime: "W' must be between 500 and 100000 J.",
  pMax: 'Pmax must be between 50 and 3500 W.',
  powerSpikeThreshold: 'Power spikes must be between 1 and 1000%.',
  lthr: 'Threshold heart rate must be between 50 and 230 bpm.',
  maxHr: 'Maximum heart rate must be between 60 and 250 bpm.',
  restingHr: 'Resting heart rate must be between 20 and 200 bpm.',
  warmupTime: WARMUP,
  cooldownTime: WARMUP
}

export const LTHR_ABOVE_MAX_HR_ERROR =
  'The threshold heart rate must not be higher than the maximum heart rate.'
export const ZONE_BOUNDS_ERROR =
  'Each zone needs a lower and an upper limit, in ascending order and without overlaps.'
export const THRESHOLD_PACE_ERROR =
  'This threshold pace cannot be right for this sport. Check the pace and its unit.'

export function impossibleWellnessError(fields: RangedField[]) {
  return createError({
    statusCode: 400,
    message:
      'Some of the values cannot be right. Check weight, sleep, heart rate and blood pressure.',
    data: fields.map((field) => ({ path: [field], code: 'out_of_range' }))
  })
}
