import { it, expect, vi } from 'vitest'
import { profileTools } from '../../../../../server/utils/ai-tools/profile'
import { availabilityTools } from '../../../../../server/utils/ai-tools/availability'
import { metricTools } from '../../../../../server/utils/ai-tools/metric-tools'
import { temporalTools } from '../../../../../server/utils/ai-tools/temporal'
import { integrationTools } from '../../../../../server/utils/ai-tools/integrations'
import { analysisTools } from '../../../../../server/utils/ai-tools/analysis'

const { profiles, dispatch } = vi.hoisted(() => ({
  profiles: [
    {
      id: 'run',
      name: 'Running',
      types: ['Run', 'TrailRun'],
      thresholdPace: 4,
      paceZones: [{ name: 'Easy', min: 2, max: 3.1 }]
    },
    {
      id: 'ride',
      name: 'Cycling',
      types: ['Ride'],
      ftp: 250,
      powerZones: [{ name: 'Tempo', min: 181, max: 223 }],
      hrZones: [{ name: 'Tempo', min: 141, max: 159 }]
    }
  ],
  dispatch: vi.fn(async () => ({ id: 'job' }))
}))
vi.mock('../../../../../server/utils/db', () => ({ prisma: {} }))
vi.mock('../../../../../server/utils/task-dispatcher', () => ({ dispatchTask: dispatch }))
vi.mock('../../../../../server/utils/repositories/sportSettingsRepository', () => ({
  sportSettingsRepository: { getByUserId: async () => profiles }
}))
vi.mock('../../../../../server/utils/repositories/availabilityRepository', () => ({
  availabilityRepository: {
    getFullSchedule: async () => [
      { dayOfWeek: 4, slots: [{ name: 'Club ride', startTime: '18:00', duration: 90 }] }
    ]
  }
}))
vi.mock('../../../../../server/utils/integration-status', () => ({
  getUserIntegrationStatus: async () => ({
    integrations: [{ provider: 'garmin', syncStatus: 'SUCCESS' }]
  })
}))
const user = 'runner'
const timezone = 'America/Denver'
const settings = { nutritionTrackingEnabled: true, aiRequireToolApproval: true } as any

it('returns custom zones for each sport instead of only the thresholds', async () => {
  const result = await profileTools(user, timezone, settings).get_sport_settings.execute!(
    {},
    {} as any
  )
  expect(result).toMatchObject({
    profiles: [
      { id: 'run', pace_zones_mps: profiles[0]!.paceZones },
      { id: 'ride', power_zones_watts: profiles[1]!.powerZones, hr_zones_bpm: profiles[1]!.hrZones }
    ]
  })
})

it('uses the athlete’s local day at New Year and the recorded Thursday training slot', async () => {
  vi.useFakeTimers({ now: new Date('2027-01-01T04:30:00Z'), toFake: ['Date'] })
  try {
    const time = temporalTools(user, timezone)
    for (const [reference, resolved_date] of [
      ['today', '2026-12-31'],
      ['tomorrow', '2027-01-01']
    ]) {
      expect(
        await time.resolve_temporal_reference.execute!({ reference }, {} as any)
      ).toMatchObject({ resolved_date })
    }
    expect(
      await availabilityTools(user, settings).get_training_availability.execute!({}, {} as any)
    ).toMatchObject({ availability: [{ day: 'Thursday', slots: [{ duration: 90 }] }] })
    expect(
      await integrationTools(user).get_integrations_status.execute!({}, {} as any)
    ).toMatchObject({ integrations: [{ provider: 'garmin', syncStatus: 'SUCCESS' }] })
    const result = await analysisTools(user, timezone, settings).sync_data.execute!(
      { days: 3 },
      {} as any
    )
    expect(result).toMatchObject({ success: true, run_id: 'job' })
    expect(dispatch).toHaveBeenCalledWith(
      'ingest-all',
      expect.objectContaining({ userId: user, endDate: '2026-12-31' }),
      expect.anything()
    )
  } finally {
    vi.useRealTimers()
  }
})
it('reports speed in miles as well as kilometres for a half-hour 5K', async () => {
  const result = await metricTools(user, timezone).calculate_training_metrics.execute!(
    { operation: 'calculate_pace', distance_meters: 5000, duration_seconds: 1800 },
    {} as any
  )
  expect(result).toMatchObject({
    pace_min_per_km: 6,
    speed_kmh: 10,
    speed_mph: expect.closeTo(6.21, 2)
  })
})

it('applies the offset after resolving the phrase', async () => {
  expect(
    await temporalTools(user, timezone).resolve_temporal_reference.execute!(
      { base_date: '2027-01-01', reference: 'yesterday', offset_days: -2 },
      {} as any
    )
  ).toMatchObject({
    resolved_date: '2026-12-29',
    offset_days: -2,
    explanation: expect.stringContaining('2026-12-29')
  })
})
