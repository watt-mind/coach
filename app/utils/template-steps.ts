import { getCanonicalActivityType } from './activity-types'
/**
 * Steps of a workout template as the editor shows them: minutes and whole percents of FTP.
 * Stored are seconds (`durationSeconds`) and a share of FTP (`power.value`).
 */

const OLD_TYPES: Record<string, string> = {
  WORK: 'Active',
  REST: 'Rest',
  WARMUP: 'Warmup',
  COOLDOWN: 'Cooldown'
}

const MAX_PERCENT = 300

/** Earlier versions of the editor saved `duration` in minutes, `intensity` in percent and capitals. */
export function convertOldTemplateSteps(steps: any[] | null | undefined) {
  for (const step of steps ?? []) {
    const type = OLD_TYPES[step.type]
    if (!type) continue
    if (step.durationSeconds == null && step.intensity != null && step.duration != null) {
      setStepMinutes(step, step.duration)
    }
    step.type = type
    if (!step.power && step.intensity != null) step.power = { value: step.intensity / 100 }
  }
}

export function stepMinutes(step: any): number {
  const seconds = step.durationSeconds ?? step.duration ?? 0
  return Math.round((seconds / 60) * 100) / 100
}

export function setStepMinutes(step: any, minutes: number) {
  const seconds = Math.round(Math.max(0, minutes || 0) * 60)
  // A typed time replaces the distance, which would otherwise still set the length.
  if (seconds > 0 && seconds !== step.durationSeconds) delete step.distance
  step.durationSeconds = seconds
  if (step.duration != null) step.duration = step.durationSeconds
}

/**
 * Percent of FTP, or null when the step has another target: a range, watts, heart rate, none.
 * Synced steps say `%ftp` but hold either 90 or 0.9, so the size decides, as in the other readers.
 */
export function stepPercent(step: any): number | null {
  const { value, units } = step.power ?? {}
  if (typeof value !== 'number') return null
  if (!units) return value <= 3 ? Math.round(value * 100) : null
  if (units !== '%' && units !== '%ftp') return null
  return Math.round(value > 3 ? value : value * 100)
}

export function setStepPercent(step: any, percent: number) {
  step.power = {
    ...step.power,
    value: Math.min(MAX_PERCENT, Math.max(0, percent || 0)) / 100
  }
}

/** A type saved as "Gym" or "Cycling" is found under Weight Training or Ride. */
export function matchesTemplateType(type: string | null | undefined, selected: string) {
  return getCanonicalActivityType(type || '') === selected
}

/** `query` is in lower case. `label` is the name that the list shows for the type. */
export function matchesTemplateSearch(
  template: {
    title?: string | null
    type?: string | null
    category?: string | null
    tags?: string[] | null
  },
  query: string,
  label?: string
) {
  return [template.title, template.type, template.category, label, ...(template.tags || [])].some(
    (text) => text?.toLowerCase().includes(query)
  )
}

export function matchesTemplateDuration(seconds: number | null, range: string) {
  const minutes = (seconds || 0) / 60
  if (range === 'short') return minutes < 30
  if (range === 'medium') return minutes >= 30 && minutes < 60
  return range !== 'long' || minutes >= 60
}
