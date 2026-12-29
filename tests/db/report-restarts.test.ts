import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { prisma } from '../../server/utils/db'
import { generateStructuredAnalysis } from '../../server/utils/gemini'
import { analyzeLast3WorkoutsTask } from '../../trigger/analyze-last-3-workouts'
import { analyzeLast3NutritionTask } from '../../trigger/analyze-last-3-nutrition'
import { analyzeLast7NutritionTask } from '../../trigger/analyze-last-7-nutrition'
import { generateCustomReportTask } from '../../trigger/generate-custom-report'
import { runGenerateAthleteProfile } from '../../trigger/generate-athlete-profile'
import { runGenerateReport } from '../../trigger/generate-report'

vi.mock('../../trigger/init', () => ({}))
vi.mock('@trigger.dev/sdk/v3', async (original) => ({
  ...(await original<object>()),
  logger: { log: vi.fn(), warn: vi.fn(), error: vi.fn() },
  task: (definition: any) => definition
}))
vi.mock('../../server/utils/gemini', async (original) => ({
  ...(await original<object>()),
  generateStructuredAnalysis: vi.fn()
}))

const userId = 'report-restarts'
const day = new Date('2026-10-12')
const payload = { userId, reportId: userId, config: { dataType: 'both' } }
const generate = vi.mocked(generateStructuredAnalysis)
const answer = (summary: string) => ({
  executive_summary: summary,
  sections: [{ title: 'Load', analysis_points: [summary] }],
  athlete_scores: { current_fitness: summary === 'new' ? 8 : 2 }
})
const read = () =>
  prisma.report.findUnique({ where: { id: userId }, include: { workouts: true, nutrition: true } })
beforeEach(async () => {
  generate.mockReset()
  await prisma.user.create({
    data: {
      id: userId,
      email: userId + '@example.test',
      timezone: 'UTC',
      workouts: {
        create: {
          title: 'Ride',
          date: day,
          source: 'manual',
          externalId: userId,
          type: 'Ride',
          durationSec: 3600
        }
      },
      nutrition: { create: { date: day, calories: 2000 } }
    }
  })
  await prisma.report.create({
    data: {
      id: userId,
      user: { connect: { id: userId } },
      status: 'PENDING',
      type: 'CUSTOM',
      dateRangeStart: day,
      dateRangeEnd: new Date('2026-10-12T23:59:59Z'),
      template: {
        create: {
          userId,
          name: 'Training',
          inputConfig: { sources: [] },
          outputConfig: { promptTemplate: 'Analyze', schema: {} }
        }
      }
    }
  })
})
afterEach(async () => {
  await prisma.llmUsage.deleteMany({ where: { userId } })
  await prisma.user.deleteMany({ where: { id: userId } })
})

const jobs = {
  custom: (generateCustomReportTask as any).run,
  workouts: (analyzeLast3WorkoutsTask as any).run,
  threeDays: (analyzeLast3NutritionTask as any).run,
  sevenDays: (analyzeLast7NutritionTask as any).run,
  profile: runGenerateAthleteProfile,
  template: runGenerateReport
}

it.each(Object.entries(jobs))('only the replacement saves the %s report', async (name, run) => {
  const old = Promise.withResolvers<ReturnType<typeof answer>>()
  const fresh = Promise.withResolvers<ReturnType<typeof answer>>()
  generate.mockReturnValueOnce(old.promise).mockReturnValueOnce(fresh.promise)
  const first = run(payload)
  await vi.waitFor(() => expect(generate).toHaveBeenCalledTimes(1))
  const restart = run(payload, { isRestart: true })
  await vi.waitFor(() => expect(generate).toHaveBeenCalledTimes(2))
  old.resolve(answer('old'))
  const result = await first
  const during = await read()
  fresh.resolve(answer('new'))
  await expect(restart).resolves.toMatchObject({ success: true })
  expect(result).toMatchObject({ skipped: true })
  expect(during).toMatchObject({ status: 'PROCESSING', workouts: [], nutrition: [] })
  const report = await read()
  expect(report).toMatchObject({ status: 'COMPLETED', analysisJson: { executive_summary: 'new' } })
  expect(report?.workouts).toHaveLength(['custom', 'workouts'].includes(name) ? 1 : 0)
  expect(report?.nutrition).toHaveLength(
    ['custom', 'threeDays', 'sevenDays'].includes(name) ? 1 : 0
  )
  if (name === 'profile')
    expect(await prisma.user.findUnique({ where: { id: userId } })).toMatchObject({
      currentFitnessScore: 8
    })
})

it('discards a result after the report is deleted', async () => {
  const old = Promise.withResolvers<ReturnType<typeof answer>>()
  generate.mockReturnValueOnce(old.promise)
  const first = jobs.custom(payload)
  await vi.waitFor(() => expect(generate).toHaveBeenCalledTimes(1))
  await prisma.report.delete({ where: { id: userId } })
  old.resolve(answer('old'))
  await expect(first).resolves.toMatchObject({ skipped: true })
  expect(await read()).toBeNull()
})

it('keeps the result and usage of the replacement when a stalled worker returns last', async () => {
  const old = Promise.withResolvers<ReturnType<typeof answer>>()
  generate.mockReturnValueOnce(old.promise).mockResolvedValueOnce(answer('new'))
  const first = jobs.custom(payload)
  await vi.waitFor(() => expect(generate).toHaveBeenCalledTimes(1))
  await expect(jobs.custom(payload, { isRestart: true })).resolves.toMatchObject({ success: true })
  for (const [index, id] of ['old', 'new'].entries()) {
    await prisma.llmUsage.create({
      data: {
        id,
        userId,
        provider: 'google',
        model: 'flash',
        operation: 'custom_report_generation',
        entityType: 'Report',
        entityId: userId,
        success: true
      }
    })
    await generate.mock.calls[index]![3]?.onUsageLogged?.(id)
  }
  old.resolve(answer('old'))
  await expect(first).resolves.toMatchObject({ skipped: true })
  expect(await read()).toMatchObject({
    status: 'COMPLETED',
    analysisJson: { executive_summary: 'new' }
  })
  expect(
    await prisma.llmUsage.findMany({ where: { userId, counted: true }, select: { id: true } })
  ).toEqual([{ id: 'new' }])
})
