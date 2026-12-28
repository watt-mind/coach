import { expect, it, vi } from 'vitest'
import { prisma } from '../../server/utils/db'
import { runGenerateAdHocWorkout } from '../../trigger/generate-ad-hoc-workout'

vi.mock('../../trigger/init', () => ({}))
vi.mock('../../server/utils/gemini', async (original) => ({
  ...(await original<object>()),
  generateStructuredAnalysis: async () => ({
    title: 'Ride',
    type: 'Ride',
    durationMinutes: 60,
    targetTss: 40,
    description: 'Easy spin',
    objective: 'Recovery',
    reasoningText: 'Rest'
  })
}))
const { dispatchTask } = vi.hoisted(() => ({ dispatchTask: vi.fn() }))
vi.mock('../../server/utils/task-dispatcher', () => ({ dispatchTask }))

it('reuses the structure job when a stalled ad-hoc workout retries before queue acknowledgement', async () => {
  const userId = 'adhoc-retry'
  const start = () =>
    runGenerateAdHocWorkout(
      { userId, date: '2026-10-12T08:00:00Z', preferences: { type: 'Ride' } },
      { runId: 'same-run' }
    )
  const accepted = Promise.withResolvers<undefined>()
  const resume = Promise.withResolvers<undefined>()
  const keys: string[] = []
  dispatchTask.mockImplementation(async (name, _payload, options) => {
    if (name !== 'generate-structured-workout') return { id: name }
    keys.push(options.id)
    if (keys.length === 1) {
      accepted.resolve(undefined)
      await resume.promise
    }
    return { id: options.id }
  })
  await prisma.user.create({
    data: { id: userId, email: userId + '@example.test', timezone: 'UTC' }
  })
  const first = start()
  try {
    await Promise.race([
      accepted.promise,
      first.then(() => {
        throw new Error('No structure queued')
      })
    ])
    const retry = await start()
    resume.resolve(undefined)
    expect(await first).toEqual(retry)
    expect(new Set(keys).size).toBe(1)
    expect(await prisma.plannedWorkout.count({ where: { userId } })).toBe(1)
    expect(
      await prisma.workoutStructureGenerationRun.findMany({ where: { userId } })
    ).toMatchObject([{ status: 'PENDING', triggerRunId: keys[0] }])
  } finally {
    resume.resolve(undefined)
    await Promise.allSettled([first])
    await prisma.user.delete({ where: { id: userId } })
  }
})
