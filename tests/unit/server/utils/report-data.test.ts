import { expect, it, vi } from 'vitest'
import { hasReportData, hasTemplateData } from '../../../../server/utils/report-data'
import { workoutRepository } from '../../../../server/utils/repositories/workoutRepository'

vi.mock('../../../../server/utils/repositories/workoutRepository', () => ({
  workoutRepository: { getForUser: vi.fn() }
}))
vi.mock('../../../../server/utils/repositories/wellnessRepository', () => ({
  wellnessRepository: {}
}))
vi.mock('../../../../server/utils/repositories/nutritionRepository', () => ({
  nutritionRepository: {}
}))

it.each(['Running', 'TrailRun', 'VirtualRun'])(
  'finds a %s for a report about runs',
  async (type) => {
    vi.mocked(workoutRepository.getForUser).mockImplementation((async (
      _id: string,
      options: any
    ) => (options.where.type.in.includes(type) ? [{ id: 'w' }] : [])) as any)
    const range = { dateRangeStart: new Date('2026-12-01'), dateRangeEnd: new Date('2026-12-26') }
    expect(
      await hasReportData('u', 'UTC', { dataType: 'workouts', workoutTypes: ['Run'], ...range })
    ).toBe(true)
    const sources = [{ entity: 'workout', filter: { type: 'Run' } }]
    expect(await hasTemplateData('u', 'UTC', { sources })).toBe(true)
  }
)
