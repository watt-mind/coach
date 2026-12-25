import { useTranslate } from '@tolgee/vue'

import type { CalendarActivity } from '~/types/calendar'

import { personalBestLabel, personalBestTime } from '~/utils/personal-bests'

/** Names and values of the goals, threshold changes and personal bests shown in the calendar. */
export function useMilestoneText() {
  const { t } = useTranslate('profile')
  const { elevationUnit, elevationValue } = useDistanceUnits()

  function milestoneName(milestone: CalendarActivity) {
    return milestone.source === 'pb' && milestone.metric
      ? personalBestLabel(t.value, milestone.metric)
      : milestone.title
  }

  function milestoneValue(milestone: CalendarActivity, value = milestone.value) {
    if (value == null) return ''
    const unit = milestone.unit || ''
    if (unit === 's') return personalBestTime(value)
    if (unit === '/km') return `${personalBestTime(value)} /km`
    if (unit === 'm') return `${elevationValue(value)} ${elevationUnit.value}`
    return `${Math.round(value * 10) / 10} ${unit}`.trim()
  }

  /** Name and value in one line, for the small labels in the calendar. */
  function milestoneTitle(milestone: CalendarActivity) {
    return milestone.source === 'pb' && milestone.value != null
      ? `${milestoneName(milestone)}: ${milestoneValue(milestone)}`
      : milestoneName(milestone)
  }

  return { milestoneName, milestoneValue, milestoneTitle }
}
