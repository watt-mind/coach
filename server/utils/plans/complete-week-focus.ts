import { TRAINING_BLOCK_FOCUSES } from '../../../app/utils/training-constants'

type WeekFocus = { focusKey?: string; focusLabel?: string | null; isRecovery?: boolean }

function findFocus(name: string | null | undefined) {
  const comparable = (text: string) => text.toLowerCase().replace(/[\s_-]+/g, ' ')
  return TRAINING_BLOCK_FOCUSES.find(
    ({ value, label }) =>
      name != null && [value, label].some((text) => comparable(text) === comparable(name))
  )
}

/**
 * What follows from a new focus of a week and is not given in the change itself. The label is shown
 * before the key, and the recovery flag sets the load of the week, so neither may stay behind.
 */
export function completeWeekFocus(
  week: { focusKey?: string | null },
  { focusKey, focusLabel, isRecovery }: WeekFocus
): WeekFocus {
  const focus = findFocus(focusKey ?? focusLabel)
  // A focus that is only repeated leaves the flag: a week of any focus can be a recovery week.
  const isNewFocus =
    focusKey !== undefined ? focusKey !== week.focusKey : !!focus && focus.value !== week.focusKey
  return {
    ...(focusKey === undefined && focus && { focusKey: focus.value }),
    ...(focusKey !== undefined &&
      focusLabel === undefined &&
      isNewFocus && { focusLabel: focus?.label ?? null }),
    ...(isRecovery === undefined && isNewFocus && { isRecovery: focus?.value === 'RECOVERY' })
  }
}
