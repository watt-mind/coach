import type { RangedField } from '../../shared/body-ranges'

/** For the athlete, when a value they entered is outside `BODY_RANGES`. */
export const BODY_RANGE_ERRORS = {
  weight: 'Weight must be between 20 and 350 kg (45 and 771 lb).',
  height: 'Height must be between 90 and 250 cm (3 ft and 8 ft 2 in).',
  bodyFat: 'Body fat must be between 0 and 80%.',
  measurement: 'This value cannot be right for this measurement. Check the number.',
  dob: 'Enter a date of birth in the past.'
}

export function impossibleWellnessError(fields: RangedField[]) {
  return createError({
    statusCode: 400,
    message:
      'Some of the values cannot be right. Check weight, sleep, heart rate and blood pressure.',
    data: fields.map((field) => ({ path: [field], code: 'out_of_range' }))
  })
}
