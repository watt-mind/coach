import { describe, expect, it, vi } from 'vitest'
import { runGenerateReport } from '../../../trigger/generate-report'
import { nutritionRepository } from '../../../server/utils/repositories/nutritionRepository'
import { prisma } from '../../../server/utils/db'
import { generateStructuredAnalysis } from '../../../server/utils/gemini'
import { releaseReportUsage } from '../../../server/utils/quotas/run-usage'

const linkDays = vi.hoisted(() => vi.fn())
const linkWorkouts = vi.hoisted(() => vi.fn())
vi.mock('../../../server/utils/repositories/workoutRepository', () => ({
  workoutRepository: {
    getForUser: async () => [{ id: 'ride', type: 'Ride', date: new Date('2026-05-08'), tss: 50 }]
  }
}))
vi.mock('../../../server/utils/repositories/workoutStreamRepository', () => ({
  attachStreamsToWorkouts: async (workouts: unknown[]) => workouts
}))
vi.mock('../../../server/utils/repositories/nutritionRepository', () => ({
  nutritionRepository: {
    getForUser: vi.fn(async () => [{ id: 'n1', date: new Date(), calories: 2000 }])
  }
}))
vi.mock('@trigger.dev/sdk/v3', () => ({
  AbortTaskRunError: Error,
  logger: { log: vi.fn(), warn: vi.fn(), error: vi.fn() },
  task: (config: unknown) => config,
  queue: (config: unknown) => config
}))
vi.mock('../../../trigger/init', () => ({}))
vi.mock('../../../server/utils/task-registry', () => ({ registerTaskHandler: vi.fn() }))
vi.mock('../../../server/utils/quotas/engine', () => ({ checkQuota: vi.fn() }))
vi.mock('../../../server/utils/quotas/run-usage', () => ({ releaseReportUsage: vi.fn() }))
vi.mock('../../../server/utils/gemini', () => ({
  generateStructuredAnalysis: vi.fn().mockResolvedValue({ title: 'Week', executive_summary: '' }),
  buildWorkoutSummary: vi.fn(),
  buildMetricsSummary: vi.fn()
}))
vi.mock('../../../server/utils/db', () => {
  const user = {
    nutritionTrackingEnabled: true,
    id: 'user-1',
    name: 'Alex Example',
    nickname: 'Lex',
    ftp: 250,
    timezone: 'UTC'
  }
  const report = { update: vi.fn(), findUnique: vi.fn() }
  return {
    prisma: {
      // Like the database: only the selected fields
      user: {
        findUnique: vi.fn(async ({ select }) =>
          Object.fromEntries(Object.entries(user).filter(([key]) => select[key]))
        )
      },
      report,
      reportTemplate: { findFirst: vi.fn(async () => null) },
      reportNutrition: { createMany: linkDays },
      bodyMeasurementEntry: { findFirst: vi.fn(async () => null) },
      goal: { findMany: vi.fn(async () => []) },
      $transaction: (run: (client: unknown) => unknown) =>
        run({
          report,
          reportNutrition: { createMany: linkDays },
          reportWorkout: { createMany: linkWorkouts }
        })
    }
  }
})

it("adds the athlete's name to a prompt from a stored template (CW-764)", async () => {
  vi.mocked(prisma.report.findUnique).mockResolvedValue({
    id: 'report-1',
    status: 'PENDING',
    template: {
      id: 'template-1',
      isSystem: true,
      name: 'Weekly Training Analysis',
      inputConfig: { sources: [] },
      outputConfig: { promptTemplate: 'Analyze this week. FTP: {{user.ftp}}', schema: {} }
    }
  } as any)

  await runGenerateReport({ userId: 'user-1', reportId: 'report-1' })

  const prompt = vi.mocked(generateStructuredAnalysis).mock.calls[0]![0]
  expect(prompt).toContain('Analyze this week. FTP: 250')
  expect(prompt).toContain('- Name: Alex Example\n- Nickname: Lex\n')
  expect(prompt).toContain('use only "Lex"')
})

it('stores the range that was analyzed', async () => {
  vi.mocked(prisma.report.findUnique).mockResolvedValue({
    id: 'report-2',
    status: 'PENDING',
    dateRangeEnd: new Date('2026-05-10T23:59:00Z'),
    template: {
      id: 'template-2',
      isSystem: true,
      name: 'Weekly Training Analysis',
      inputConfig: { sources: [{ entity: 'goal' }, { range: { type: 'days', value: 7 } }] },
      outputConfig: { promptTemplate: '', schema: {} }
    }
  } as any)
  vi.mocked(prisma.report.update).mockClear()

  await runGenerateReport({ userId: 'user-1', reportId: 'report-2' })

  expect(vi.mocked(prisma.report.update).mock.calls.at(-1)![0].data).toMatchObject({
    status: 'COMPLETED',
    dateRangeStart: new Date('2026-05-04T00:00:00Z'),
    dateRangeEnd: new Date('2026-05-10T23:59:00Z')
  })
})

it('rejects templates owned by another user in the background job', async () => {
  vi.mocked(prisma.report.findUnique).mockResolvedValue({
    id: 'report-3',
    status: 'PENDING',
    template: {
      id: 'private-template',
      isSystem: false,
      userId: 'other-user',
      name: 'Private Coach Template',
      inputConfig: { sources: [] },
      outputConfig: { promptTemplate: 'secret', schema: {} }
    }
  } as any)
  vi.mocked(prisma.reportTemplate.findFirst).mockResolvedValueOnce(null)

  await expect(
    runGenerateReport({ userId: 'user-1', reportId: 'report-3', templateId: 'private-template' })
  ).rejects.toThrow(/Report template not found/)
  expect(prisma.reportTemplate.findFirst).toHaveBeenCalledWith({
    where: {
      id: 'private-template',
      OR: [{ isSystem: true }, { userId: 'user-1' }]
    }
  })
})

it('links and tracks workouts read through the default template key', async () => {
  vi.mocked(prisma.report.findUnique).mockResolvedValue({
    id: 'rides',
    dateRangeEnd: new Date('2026-05-10'),
    template: {
      id: 't',
      isSystem: false,
      userId: 'user-1',
      name: 'Rides',
      inputConfig: { sources: [{ entity: 'workout', limit: 3 }] },
      outputConfig: { promptTemplate: '{{data_summary}}', schema: {} }
    }
  } as any)
  await runGenerateReport({ userId: 'user-1', reportId: 'rides' })
  expect(linkWorkouts).toHaveBeenCalledWith({
    data: [{ reportId: 'rides', workoutId: 'ride' }],
    skipDuplicates: true
  })
  expect(vi.mocked(prisma.report.update).mock.calls.at(-1)![0].data.analysisJson).toMatchObject({
    record_figures: { ride: ['Ride', null, null, null, 50, null, null, null, null] }
  })
})

it('links the nutrition days included by a named template source', async () => {
  vi.mocked(prisma.report.findUnique).mockResolvedValue({
    id: 'r',
    template: {
      id: 't',
      isSystem: true,
      name: 'Nutrition',
      inputConfig: { sources: [{ entity: 'nutrition', key: 'meals' }] },
      outputConfig: { promptTemplate: 'Meals', schema: {} }
    }
  } as any)
  await runGenerateReport({ userId: 'user-1', reportId: 'r' })
  expect(linkDays).toHaveBeenCalledWith({
    data: [{ reportId: 'r', nutritionId: 'n1' }],
    skipDuplicates: true
  })
})

it('fails a report without records instead of asking the model', async () => {
  vi.mocked(prisma.report.findUnique).mockResolvedValue({
    id: 'empty',
    template: {
      id: 't',
      isSystem: true,
      name: 'Nutrition',
      inputConfig: { sources: [{ entity: 'nutrition', key: 'meals' }, { entity: 'goal' }] },
      outputConfig: { promptTemplate: 'Meals', schema: {} }
    }
  } as any)
  vi.mocked(nutritionRepository.getForUser).mockResolvedValueOnce([])
  vi.mocked(generateStructuredAnalysis).mockClear()

  await expect(runGenerateReport({ userId: 'user-1', reportId: 'empty' })).resolves.toMatchObject({
    success: false,
    reason: 'NO_DATA'
  })

  expect(prisma.report.update).toHaveBeenLastCalledWith({
    where: { id: 'empty', status: 'PROCESSING', updatedAt: expect.any(Date) },
    data: { status: 'FAILED' }
  })
  expect(generateStructuredAnalysis).not.toHaveBeenCalled()
})

describe('an answer without an analysis', () => {
  const schema = { properties: { title: {}, executive_summary: {}, sections: {} } }
  const section = { title: 'Pacing', analysis_points: ['Even splits'] }
  const run = async (answer: object) => {
    vi.mocked(prisma.report.findUnique).mockResolvedValue({
      id: 'r',
      template: {
        id: 't',
        isSystem: true,
        name: 'Last 3 Workouts',
        inputConfig: { sources: [] },
        outputConfig: { promptTemplate: '', schema }
      }
    } as any)
    vi.mocked(prisma.report.update).mockClear()
    vi.mocked(releaseReportUsage).mockClear()
    vi.mocked(generateStructuredAnalysis).mockResolvedValueOnce(answer)
    return runGenerateReport({ userId: 'user-1', reportId: 'r' })
  }

  it.each([
    { title: '', executive_summary: '', sections: [] },
    { executive_summary: ' ', sections: [section] },
    { executive_summary: 'Good', sections: [] },
    { executive_summary: 'Good', sections: [{ title: 'Pacing', analysis_points: [' '] }] }
  ])('fails the report and gives the allowance back: %j', async (answer) => {
    await expect(run(answer)).rejects.toThrow('without an analysis')
    expect(vi.mocked(prisma.report.update).mock.lastCall![0].data).toEqual({ status: 'FAILED' })
    expect(releaseReportUsage).toHaveBeenCalledWith('r')
  })

  it('saves one that says something', async () => {
    await expect(run({ executive_summary: 'Good', sections: [section] })).resolves.toMatchObject({
      success: true
    })
    expect(releaseReportUsage).not.toHaveBeenCalled()
  })
})
