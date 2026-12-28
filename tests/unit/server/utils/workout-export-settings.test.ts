import { describe, expect, it } from 'vitest'

import {
  resolveWorkoutExportContext,
  workoutExportThresholds
} from '../../../../server/utils/workout-export-settings'

describe('workout export settings', () => {
  it('prefers generation snapshot FTP over live user FTP', () => {
    const context = resolveWorkoutExportContext({
      workout: {
        lastGenerationSettingsSnapshot: {
          thresholds: { ftp: 260, lthr: 170, thresholdPace: 2.8 },
          zones: { pace: [{ min: 2.2, max: 2.4, name: 'Z2' }] },
          targetPolicy: { fallbackOrder: ['pace', 'heartRate'] }
        },
        user: { ftp: 300 }
      },
      liveUserFtp: 300
    })

    expect(context.ftp).toBe(260)
    expect(context.generationSettingsSnapshot?.thresholds).toMatchObject({ ftp: 260 })
    expect(context.sportSettings?.targetPolicy).toBeTruthy()
  })

  it('ignores a cycling FTP in the snapshot of another sport', () => {
    const ftpOf = (type: string, profile: object) =>
      resolveWorkoutExportContext({
        workout: { type, lastGenerationSettingsSnapshot: { thresholds: { ftp: 260 }, profile } }
      }).ftp
    expect(ftpOf('Run', { isDefault: true, types: [] })).toBeNull()
    expect(ftpOf('Run', { isDefault: false, types: ['Run'] })).toBe(260)
    expect(ftpOf('Ride', { isDefault: true, types: [] })).toBe(260)
  })
})

it('returns only the resolved thresholds and zones for detail views', () => {
  expect(
    workoutExportThresholds({
      type: 'VirtualRide',
      liveUserFtp: 250,
      liveSportSettings: { indoorFtp: 200, lthr: 162 }
    })
  ).toMatchObject({ ftp: 200, lthr: 162 })
})
