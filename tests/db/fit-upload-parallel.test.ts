import type { H3Event } from 'h3'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { generateSampleFitBuffer } from '../../e2e/helpers/fit-fixture'
import { prisma } from '../../server/utils/db'
import { runIngestFitFile } from '../../trigger/ingest-fit-file'

vi.mock('#auth', () => ({ getServerSession: async () => ({ user: { id: 'fit-parallel' } }) }))
vi.mock('../../trigger/init', () => ({}))
vi.mock('../../server/utils/task-dispatcher', () => ({
  dispatchTask: vi.fn(async () => ({ id: 'job' }))
}))
vi.stubGlobal('defineRouteMeta', () => {})
const upload = (await import('../../server/api/workouts/upload-fit.post')).default
const userId = 'fit-parallel'
beforeEach(async () => {
  await prisma.user.create({ data: { id: userId, email: userId + '@example.test' } })
})
afterEach(async () => {
  await prisma.user.deleteMany({ where: { id: userId } })
})

function send(file: Buffer, name: string) {
  const body = Buffer.concat([
    Buffer.from(
      `--ride\r\nContent-Disposition: form-data; name="file"; filename="${name}"\r\nContent-Type: application/octet-stream\r\n\r\n`
    ),
    file,
    Buffer.from('\r\n--ride--\r\n')
  ])
  return upload({
    method: 'POST',
    context: {},
    node: { req: { headers: { 'content-type': 'multipart/form-data; boundary=ride' }, body } }
  } as unknown as H3Event)
}

it('shares the file and workout when both devices upload before the first insert finishes', async () => {
  const file = generateSampleFitBuffer()
  const requests: ReturnType<typeof send>[] = []
  await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`LOCK TABLE "FitFile" IN SHARE MODE`
    requests.push(send(file, 'ride.fit'), send(file, 'copy.fit'))
    await vi.waitFor(
      async () => {
        const waits = await prisma.$queryRaw<
          unknown[]
        >`SELECT 1 FROM pg_stat_activity WHERE datname=current_database() AND wait_event_type='Lock'`
        expect(waits).toHaveLength(2)
      },
      { timeout: 3000 }
    )
  })
  const results = await Promise.all(requests)
  expect(results).toMatchObject([{ success: true }, { success: true }])
  const ids = results.map((result) => result.results.items[0]!.fitFileId!)
  expect(new Set(ids).size).toBe(1)
  for (const fitFileId of ids)
    await expect(runIngestFitFile({ userId, fitFileId })).resolves.toMatchObject({ success: true })
  expect(await prisma.workout.count({ where: { userId } })).toBe(1)
  expect(await prisma.fitFile.count({ where: { userId, workoutId: { not: null } } })).toBe(1)
})
