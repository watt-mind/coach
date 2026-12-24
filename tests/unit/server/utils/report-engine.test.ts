import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  convertStructuredToMarkdown,
  fetchReportContext
} from '../../../../server/utils/report-engine'
import { prisma } from '../../../../server/utils/db'
import { workoutRepository } from '../../../../server/utils/repositories/workoutRepository'
import { attachStreamsToWorkouts } from '../../../../server/utils/repositories/workoutStreamRepository'

vi.mock('../../../../server/utils/db', () => ({ prisma: { user: { findUnique: vi.fn() } } }))
vi.mock('../../../../server/utils/repositories/workoutRepository', () => ({
  workoutRepository: { getForUser: vi.fn() }
}))
vi.mock('../../../../server/utils/repositories/workoutStreamRepository', () => ({
  attachStreamsToWorkouts: vi.fn()
}))
vi.mock('../../../../server/utils/gemini', () => ({
  buildWorkoutSummary: vi.fn(() => ''),
  buildMetricsSummary: vi.fn(() => '')
}))

describe('fetchReportContext', () => {
  beforeEach(() => {
    vi.mocked(workoutRepository.getForUser).mockResolvedValue([])
    vi.mocked(attachStreamsToWorkouts).mockResolvedValue([
      { id: 'w1', streams: { time: [0], lapSplits: [{ pace: '5:00/km', paceSeconds: 300 }] } },
      { id: 'w2', streams: null }
    ] as any)
  })

  it.each([
    ['Miles', '8:03/mi'],
    ['Kilometers', '5:00/km']
  ])('gives stored lap paces in the unit of a %s athlete', async (distanceUnits, pace) => {
    vi.mocked(prisma.user.findUnique).mockResolvedValue({ id: 'u1', distanceUnits } as any)

    const context = await fetchReportContext('u1', {
      sources: [{ entity: 'workout', key: 'workouts' }]
    })

    expect(context.workouts[0].streams).toEqual({
      time: [0],
      lapSplits: [{ pace, paceSeconds: 300 }]
    })
    expect(context.workouts[1].streams).toBeNull()
  })
})

describe('convertStructuredToMarkdown', () => {
  const baseAnalysis = {
    title: 'Weekly Analysis',
    date: '2026-07-21 to 2026-07-27',
    executive_summary: 'Solid week overall.',
    metrics_summary: {
      total_duration_minutes: 320,
      total_tss: 410,
      avg_power: 210,
      avg_heart_rate: 145,
      total_distance_km: 42.195
    }
  }

  it('formats total distance in kilometers when the athlete prefers Kilometers', () => {
    const markdown = convertStructuredToMarkdown(baseAnalysis, 'Kilometers')

    expect(markdown).toContain('**Total Distance**: 42.20 km')
    expect(markdown).not.toMatch(/\bmi\b/)
  })

  it('formats total distance in kilometers when distanceUnits is not provided', () => {
    const markdown = convertStructuredToMarkdown(baseAnalysis)

    expect(markdown).toContain('**Total Distance**: 42.20 km')
  })

  it('formats total distance in miles when the athlete prefers Miles', () => {
    const markdown = convertStructuredToMarkdown(baseAnalysis, 'Miles')

    expect(markdown).toContain('**Total Distance**: 26.22 mi')
    expect(markdown).not.toContain('km')
  })

  it('omits the distance line entirely when no distance metric is present', () => {
    const analysisWithoutDistance = {
      ...baseAnalysis,
      metrics_summary: { ...baseAnalysis.metrics_summary, total_distance_km: undefined }
    }

    const markdown = convertStructuredToMarkdown(analysisWithoutDistance, 'Miles')

    expect(markdown).not.toContain('Total Distance')
  })
})
