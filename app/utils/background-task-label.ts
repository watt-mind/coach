/** What a background task does, as a key of the dashboard texts. The first match wins. */
const TASK_LABELS: [pattern: RegExp, key: string][] = [
  [/chat/, 'task_name_chat'],
  [/report/, 'task_name_report'],
  [/recommend/, 'task_name_recommendations'],
  [/check-?in|daily-coach/, 'task_name_checkin'],
  [/score/, 'task_name_scores'],
  [/profile/, 'task_name_profile'],
  [/analyze-(?:last-\d+-)?workout|workout-messages/, 'task_name_workout_analysis'],
  [/nutrition|fuel|meal/, 'task_name_nutrition'],
  [/wellness/, 'task_name_wellness'],
  [/structured-workout|ad-hoc-workout|workout-structure/, 'task_name_workout'],
  [/plan|training-block/, 'task_name_plan']
]

const SERVICE_NAMES: Record<string, string> = {
  fitbit: 'Fitbit',
  garmin: 'Garmin',
  hevy: 'Hevy',
  intervals: 'Intervals.icu',
  liftosaur: 'Liftosaur',
  oura: 'Oura',
  polar: 'Polar',
  rouvy: 'ROUVY',
  strava: 'Strava',
  ultrahuman: 'Ultrahuman',
  wahoo: 'Wahoo',
  whoop: 'WHOOP',
  withings: 'Withings',
  yazio: 'Yazio'
}

export function backgroundTaskLabel(taskId: string): { key: string; service?: string } {
  const service = taskId.match(/^(?:(?:ingest|poll)-([a-z]+)|([a-z]+)-backfill)/)
  const name = SERVICE_NAMES[service?.[1] ?? service?.[2] ?? '']
  if (name) return { key: 'task_name_sync_service', service: name }
  if (taskId.startsWith('ingest') || taskId.includes('sync')) return { key: 'task_name_sync' }
  return { key: TASK_LABELS.find(([pattern]) => pattern.test(taskId))?.[1] ?? 'task_name_other' }
}

const FAILED = ['FAILED', 'TIMED_OUT', 'CRASHED', 'SYSTEM_FAILURE', 'EXPIRED']

/** The states of the queue in five words a reader knows. */
export function backgroundTaskStatusKey(status: string): string {
  if (status === 'COMPLETED') return 'task_status_done'
  if (status === 'CANCELED') return 'task_status_canceled'
  if (FAILED.includes(status)) return 'task_status_failed'
  return status === 'EXECUTING' || status === 'REATTEMPTING'
    ? 'task_status_running'
    : 'task_status_waiting'
}
