import { describe, expect, it } from 'vitest'
import en from '../../../../app/i18n/en/dashboard.json'
import {
  backgroundTaskLabel,
  backgroundTaskStatusKey
} from '../../../../app/utils/background-task-label'

describe('background task labels', () => {
  it.each([
    ['ingest-strava-streams', 'task_name_sync_service', 'Strava'],
    ['poll-ultrahuman', 'task_name_sync_service', 'Ultrahuman'],
    ['garmin-backfill', 'task_name_sync_service', 'Garmin'],
    ['ingest-all', 'task_name_sync', undefined],
    ['analyze-last-3-workouts', 'task_name_workout_analysis', undefined],
    ['analyze-last-7-nutrition', 'task_name_nutrition', undefined],
    ['generate-weekly-plan', 'task_name_plan', undefined],
    ['generate-weekly-report', 'task_name_report', undefined],
    ['adjust-structured-workout', 'task_name_workout', undefined],
    ['something-new', 'task_name_other', undefined]
  ])('names %s', (id, key, service) => {
    const label = backgroundTaskLabel(id)
    expect(label).toEqual(service ? { key, service } : { key })
    expect(en).toHaveProperty(label.key)
  })

  it.each([
    ['QUEUED', 'task_status_waiting'],
    ['EXECUTING', 'task_status_running'],
    ['COMPLETED', 'task_status_done'],
    ['CRASHED', 'task_status_failed'],
    ['CANCELED', 'task_status_canceled']
  ])('names the state %s', (status, key) => {
    expect(backgroundTaskStatusKey(status)).toBe(key)
    expect(en).toHaveProperty(key)
  })
})
