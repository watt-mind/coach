import { useTranslate } from '@tolgee/vue'
import { enumLabel as readableValue, formatActivityType } from '~/utils/enum-label'

/** Translated labels of stored values: statuses, priorities, step types and sport types. */
export function useEnumLabel() {
  const { t } = useTranslate('common')

  const translate = (prefix: string, value: string, fallback: string) => {
    // `IN_PROGRESS`, `In Progress` and `VirtualRide`, `Virtual Ride` share one key each.
    const key = prefix + value.toLowerCase().replace(/[^a-z0-9]/g, '')
    const label = t.value(key)
    return label && label !== key ? label : fallback
  }

  /** A value without a translation reads as written by `enumLabel` in `~/utils/enum-label`. */
  const enumLabel = (value: string | null | undefined) =>
    value ? translate('enum_', value, readableValue(value)) : ''

  const activityTypeLabel = (value: string | null | undefined) =>
    value ? translate('sport_', value === 'Row' ? 'Rowing' : value, formatActivityType(value)) : ''

  return { enumLabel, activityTypeLabel }
}
