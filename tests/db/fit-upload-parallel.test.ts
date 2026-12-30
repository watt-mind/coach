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

function send(file: Buffer, ...names: string[]) {
  const body = Buffer.concat([
    ...names.flatMap((name) => [
      Buffer.from(
        `--ride\r\nContent-Disposition: form-data; name="file"; filename="${name}"\r\nContent-Type: application/octet-stream\r\n\r\n`
      ),
      file,
      Buffer.from('\r\n')
    ]),
    Buffer.from('--ride--\r\n')
  ])
  return upload({
    method: 'POST',
    context: {},
    node: { req: { headers: { 'content-type': 'multipart/form-data; boundary=ride' }, body } }
  } as unknown as H3Event)
}

it('queues identical recordings in one web upload only once', async () => {
  const { dispatchTask } = await import('../../server/utils/task-dispatcher')
  vi.mocked(dispatchTask).mockClear()
  const { results } = await send(generateSampleFitBuffer(), 'ride.fit', 'copy.fit')
  expect(results).toMatchObject({
    processed: 1,
    duplicates: 1,
    items: [
      { filename: 'ride.fit', state: 'queued', jobId: 'job' },
      { filename: 'copy.fit', state: 'queued', jobId: 'job' }
    ]
  })
  expect(dispatchTask).toHaveBeenCalledOnce()
})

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

it('recognizes two files of one session when imports run inline', async () => {
  vi.stubEnv('TASK_QUEUE_DRIVER', 'inline')
  try {
    const { FitWriter } = await import('@markw65/fit-file-writer')
    async function prepare(number: number) {
      const writer = new FitWriter()
      const start = 1100000000
      writer.writeMessage('file_id', {
        type: 'activity',
        number,
        time_created: start,
        manufacturer: 'garmin',
        product: 1,
        serial_number: 123,
        product_name: 'Device ' + number
      })
      writer.writeMessage('session', {
        timestamp: start + 60,
        start_time: start,
        total_elapsed_time: 60,
        total_timer_time: 60,
        total_distance: 400,
        sport: 'cycling'
      })
      for (let i = 0; i < 60; i++)
        writer.writeMessage('record', {
          timestamp: start + i,
          distance: i * 6,
          power: 215,
          heart_rate: 145
        })
      const bytes = writer.finish()
      const response = await send(
        Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength),
        number + '.fit'
      )
      return { userId, fitFileId: response.results.items[0]!.fitFileId! }
    }
    const files = await Promise.all([prepare(1), prepare(2)])
    expect(files[0]!.fitFileId).not.toEqual(files[1]!.fitFileId)
    const imports: ReturnType<typeof runIngestFitFile>[] = []
    await prisma.$transaction(async (tx) => {
      await tx.$executeRaw`LOCK TABLE "Workout" IN SHARE MODE`
      imports.push(...files.map((file) => runIngestFitFile(file)))
      await vi.waitFor(
        async () => {
          const waits = await prisma.$queryRaw<
            unknown[]
          >`SELECT 1 FROM pg_stat_activity WHERE datname=current_database() AND wait_event_type='Lock'`
          expect(waits.length).toBeGreaterThan(0)
        },
        { timeout: 3000 }
      )
    })
    const results = await Promise.all(imports)
    expect(results).toMatchObject([{ success: true }, { success: true }])
    expect(await prisma.workout.count({ where: { userId } })).toBe(1)
    expect(await prisma.fitFile.count({ where: { userId } })).toBe(1)
  } finally {
    vi.unstubAllEnvs()
  }
})
