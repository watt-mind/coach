import { isDeepStrictEqual } from 'node:util'
import { INTAKE_FIELDS } from '../../../shared/nutrition-intake'

type IntakeField = (typeof INTAKE_FIELDS)[number]

/** Int columns, which store a fraction as a whole number. */
const WHOLE_NUMBER_FIELDS: readonly IntakeField[] = ['calories', 'waterMl']

/** Imported food stored before it had a `name` holds the same text as its product name only. */
const withName = (items: unknown) =>
  Array.isArray(items)
    ? items.map((item) =>
        item?.product_name && item.name === undefined ? { ...item, name: item.product_name } : item
      )
    : items

/** Whether two values of an intake field, written or stored, are the same food and drink. */
export function isSameIntake(field: IntakeField, next: unknown, prev: unknown): boolean {
  if (next === undefined || prev === undefined) return next === prev
  if (typeof next === 'number' && typeof prev === 'number') {
    // Sums of the same foods can differ in their last digits
    return Math.abs(next - prev) < (WHOLE_NUMBER_FIELDS.includes(field) ? 1 : 1e-6)
  }
  // Stored JSON has no undefined values, and its object keys in any order
  return isDeepStrictEqual(withName(JSON.parse(JSON.stringify(next))), withName(prev))
}

/** The same for two versions of a whole day. */
export function isSameDayIntake(next: object, prev: object): boolean {
  return INTAKE_FIELDS.every((field) =>
    isSameIntake(field, (next as any)[field], (prev as any)[field])
  )
}
