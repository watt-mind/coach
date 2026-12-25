import { describe, expect, it } from 'vitest'
import {
  DEFAULT_CALENDAR_SETTINGS,
  resolveCalendarSettings
} from '../../../../app/utils/calendar-settings'

describe('resolveCalendarSettings', () => {
  it('shows only the workouts by default', () => {
    expect(resolveCalendarSettings(null)).toEqual(DEFAULT_CALENDAR_SETTINGS)
  })

  it('drops the old defaults that were saved along with another switch', () => {
    const settings = resolveCalendarSettings({
      showFuelState: true,
      showWeekSeparator: true,
      showWellness: true,
      showNutrition: true,
      reverseWeekOrder: true,
      showTrainingStress: true
    })

    expect(settings).toEqual({
      ...DEFAULT_CALENDAR_SETTINGS,
      reverseWeekOrder: true,
      showTrainingStress: true
    })
  })

  it('keeps what the athlete switched on in the new settings', () => {
    expect(resolveCalendarSettings({ version: 2, showWellness: true })).toEqual({
      ...DEFAULT_CALENDAR_SETTINGS,
      showWellness: true
    })
  })
})
