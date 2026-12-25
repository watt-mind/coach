export interface CalendarSettings {
  /** 2: a day only shows its workouts, everything else is in the opened day. */
  version: number
  showMetabolicWave: boolean
  showFuelState: boolean
  showWeekSeparator: boolean
  reverseWeekOrder: boolean
  alignActivitiesByTime: boolean
  showWellness: boolean
  showNutrition: boolean
  showTrainingStress: boolean
}

export const DEFAULT_CALENDAR_SETTINGS: CalendarSettings = {
  version: 2,
  showMetabolicWave: false,
  showFuelState: false,
  showWeekSeparator: false,
  reverseWeekOrder: false,
  alignActivitiesByTime: false,
  showWellness: false,
  showNutrition: false,
  showTrainingStress: false
}

/**
 * The settings an athlete saved, over the defaults. Before version 2 saving any switch stored all
 * of them, so a stored "on" of the old defaults says nothing about what the athlete wanted.
 */
export function resolveCalendarSettings(
  stored?: Partial<CalendarSettings> | null
): CalendarSettings {
  if (!stored) return { ...DEFAULT_CALENDAR_SETTINGS }
  if ((stored.version ?? 1) >= 2) return { ...DEFAULT_CALENDAR_SETTINGS, ...stored }
  return {
    ...DEFAULT_CALENDAR_SETTINGS,
    showMetabolicWave: stored.showMetabolicWave ?? false,
    reverseWeekOrder: stored.reverseWeekOrder ?? false,
    alignActivitiesByTime: stored.alignActivitiesByTime ?? false,
    showTrainingStress: stored.showTrainingStress ?? false
  }
}
