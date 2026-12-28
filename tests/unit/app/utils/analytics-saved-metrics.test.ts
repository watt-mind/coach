import { describe, expect, it } from 'vitest'
import {
  ANALYTICS_SYSTEM_PRESETS,
  resolveChartMetrics
} from '../../../../app/utils/analytics-presets'

const readiness = ANALYTICS_SYSTEM_PRESETS.find(({ id }) => id === 'system-readiness-estimate')!
const recovery = [{ field: 'recoveryScore', aggregation: 'avg' as const }]

describe('the readiness chart (CW-1458)', () => {
  it('charts readiness, also when it was saved with the recovery score', () => {
    expect(resolveChartMetrics(readiness)![0]!.field).toBe('readiness')
    expect(resolveChartMetrics({ ...readiness, metrics: recovery })![0]!.field).toBe('readiness')
  })

  it('leaves the recovery score of other charts', () => {
    expect(resolveChartMetrics({ id: 'system-recovery-trajectory', metrics: recovery })).toBe(
      recovery
    )
  })
})
