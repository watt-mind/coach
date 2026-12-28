import crypto from 'crypto'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { prisma } from '../../../../../server/utils/db'
import { dispatchTask } from '../../../../../server/utils/task-dispatcher'

const { parts } = vi.hoisted(() => ({ parts: vi.fn() }))

vi.mock('h3', async (importOriginal) => ({
  ...(await importOriginal<typeof import('h3')>()),
  defineEventHandler: (fn: unknown) => fn,
  readMultipartFormData: parts
}))
vi.hoisted(() => vi.stubGlobal('defineRouteMeta', () => {}))
vi.mock('../../../../../server/utils/auth-guard', () => ({
  requireAuth: async () => ({ id: 'user-1' })
}))
vi.mock('../../../../../server/utils/db', () => ({
  prisma: {
    $transaction(fn: any) {
      return fn(this)
    },
    $executeRaw: vi.fn(),
    workout: { findUnique: vi.fn(), updateMany: vi.fn() },
    fitFile: { findFirst: vi.fn(), create: vi.fn(), updateMany: vi.fn() }
  }
}))
vi.mock('../../../../../server/utils/task-dispatcher', () => ({ dispatchTask: vi.fn() }))

const upload = async (refreshExisting?: string) => {
  parts.mockResolvedValue([
    { name: 'file', filename: 'run.fit', data: Buffer.from('new') },
    {
      name: 'metadata',
      data: Buffer.from(JSON.stringify({ source: 'healthkit', platformSessionId: 's1' }))
    },
    ...(refreshExisting ? [{ name: 'refreshExisting', data: Buffer.from(refreshExisting) }] : [])
  ])
  const handler = (await import('../../../../../server/api/workouts/upload-fit.post')).default
  return (await handler({ context: {} } as any)) as any
}
const stored = (hash: string) =>
  vi.mocked(prisma.workout.findUnique).mockResolvedValue({
    id: 'w1',
    fitFile: { id: 'f1', hash, createdAt: new Date() }
  } as any)

describe('POST /api/workouts/upload-fit for a stored session', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    stored('old')
    vi.mocked(prisma.fitFile.findFirst).mockResolvedValue(null)
    vi.mocked(prisma.fitFile.create).mockResolvedValue({ id: 'f2' } as any)
    vi.mocked(prisma.fitFile.updateMany).mockResolvedValue({ count: 1 })
    vi.mocked(dispatchTask).mockResolvedValue({ id: 'job-1' } as any)
  })

  it.each([undefined, 'false'])('stays a duplicate with refreshExisting=%s', async (flag) => {
    const result = await upload(flag)
    expect(result).toMatchObject({ success: true, results: { duplicates: 1, processed: 0 } })
    expect(result).not.toHaveProperty('refreshed')
    expect(dispatchTask).not.toHaveBeenCalled()
  })

  it("processes the file again into the user's own workout on request", async () => {
    const result = await upload('true')
    expect(result).toMatchObject({
      success: true,
      results: { items: [{ state: 'queued', workoutId: 'w1', jobId: 'job-1' }] }
    })
    // Not before the file is processed
    expect(result).not.toHaveProperty('refreshed')
    expect(result.results.items[0]).not.toHaveProperty('refreshed')
    expect(vi.mocked(prisma.workout.findUnique).mock.calls[0]![0].where).toEqual({
      userId_source_externalId: {
        userId: 'user-1',
        source: 'fit_file',
        externalId: 'health_healthkit_s1'
      }
    })
    expect(dispatchTask).toHaveBeenCalledWith(
      'ingest-fit-file',
      expect.objectContaining({
        fitFileId: 'f2',
        externalId: 'health_healthkit_s1',
        refresh: true
      }),
      expect.anything()
    )
  })

  it('has nothing to process when the file is unchanged', async () => {
    stored(crypto.createHash('sha256').update('new').digest('hex'))
    await expect(upload('true')).resolves.toMatchObject({
      refreshed: true,
      results: { duplicates: 1, items: [{ state: 'stored', workoutId: 'w1' }] }
    })
    expect(dispatchTask).not.toHaveBeenCalled()
  })

  it('queues the same file again while an earlier attempt has not finished', async () => {
    vi.mocked(prisma.fitFile.findFirst).mockResolvedValue({
      id: 'f2',
      workoutId: null,
      createdAt: new Date()
    } as any)
    await expect(upload('true')).resolves.toMatchObject({
      results: { items: [{ state: 'queued', fitFileId: 'f2', workoutId: 'w1' }] }
    })
    expect(prisma.fitFile.create).not.toHaveBeenCalled()
    // It counts as the latest file again
    expect(prisma.fitFile.updateMany).toHaveBeenCalledWith({
      where: { id: 'f2' },
      data: { createdAt: expect.any(Date) }
    })
    expect(dispatchTask).toHaveBeenCalledOnce()
  })

  it('tells that a refused file failed instead of queueing it again', async () => {
    vi.mocked(prisma.fitFile.findFirst).mockResolvedValue({
      id: 'f2',
      workoutId: null,
      createdAt: new Date(1)
    } as any)

    await expect(upload('true')).resolves.toMatchObject({
      results: { failed: 1, items: [{ state: 'failed' }] }
    })
    expect(dispatchTask).not.toHaveBeenCalled()

    // An upload without the flag tries it once more
    vi.mocked(prisma.workout.findUnique).mockResolvedValue({ id: 'w1', fitFile: null } as any)
    await expect(upload()).resolves.toMatchObject({ results: { items: [{ state: 'queued' }] } })
  })

  it('finishes an import that stopped halfway, also without refreshExisting', async () => {
    vi.mocked(prisma.workout.findUnique).mockResolvedValue({ id: 'w1', fitFile: null } as any)
    vi.mocked(prisma.fitFile.findFirst).mockResolvedValue({ id: 'f2', workoutId: null } as any)
    await expect(upload()).resolves.toMatchObject({
      success: true,
      results: { items: [{ state: 'queued', jobId: 'job-1' }] }
    })
    expect(dispatchTask).toHaveBeenCalledOnce()
  })

  it('is an ordinary import when the session is not stored yet', async () => {
    vi.mocked(prisma.workout.findUnique).mockResolvedValue(null)
    await expect(upload('true')).resolves.not.toHaveProperty('refreshed')
    expect(vi.mocked(dispatchTask).mock.calls[0]![1]).not.toHaveProperty('refresh')
  })

  it('enforces file count and size limits while supporting bulk uploads', async () => {
    const mod = await import('../../../../../server/api/workouts/upload-fit.post')
    const handler = mod.default

    // Bulk upload of 25 files succeeds
    parts.mockResolvedValueOnce(
      Array.from({ length: 25 }, (_, i) => ({
        name: 'file',
        filename: `ride-${i}.fit`,
        data: Buffer.from(`fit-${i}`)
      }))
    )
    await expect(handler({ context: {} } as any)).resolves.toMatchObject({
      success: true,
      results: { total: 25, processed: 25 }
    })

    // Rejects Content-Length above total limit before reading body
    await expect(
      handler({
        context: {},
        node: { req: { headers: { 'content-length': String(mod.MAX_FIT_UPLOAD_TOTAL_BYTES + 1) } } }
      } as any)
    ).rejects.toMatchObject({ statusCode: 413 })

    // Rejects more than MAX_FIT_FILES_PER_REQUEST files
    parts.mockResolvedValueOnce(
      Array.from({ length: mod.MAX_FIT_FILES_PER_REQUEST + 1 }, (_, i) => ({
        name: 'file',
        filename: `ride-${i}.fit`,
        data: Buffer.from('x')
      }))
    )
    await expect(handler({ context: {} } as any)).rejects.toMatchObject({ statusCode: 400 })

    // Rejects a single file exceeding MAX_FIT_FILE_BYTES
    parts.mockResolvedValueOnce([
      {
        name: 'file',
        filename: 'huge.fit',
        data: Buffer.alloc(mod.MAX_FIT_FILE_BYTES + 1)
      }
    ])
    await expect(handler({ context: {} } as any)).rejects.toMatchObject({ statusCode: 413 })
  })
})

describe('POST /api/workouts/upload-fit with several files', () => {
  const send = async (...metadata: object[]) => {
    parts.mockResolvedValue([
      { name: 'file', filename: 'a.fit', data: Buffer.from('a') },
      { name: 'file', filename: 'b.fit', data: Buffer.from('b') },
      ...metadata.map((part) => ({ name: 'metadata', data: Buffer.from(JSON.stringify(part)) }))
    ])
    const handler = (await import('../../../../../server/api/workouts/upload-fit.post')).default
    return (await handler({ context: {} } as any)) as any
  }
  const health = (platformSessionId: string) => ({ source: 'healthkit', platformSessionId })
  const sent = () =>
    vi
      .mocked(dispatchTask)
      .mock.calls.map(([, { externalId, rawJson }]: any) => [externalId, rawJson])

  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(prisma.workout.findUnique).mockResolvedValue(null)
    vi.mocked(prisma.fitFile.findFirst).mockResolvedValue(null)
    vi.mocked(prisma.fitFile.create).mockResolvedValue({ id: 'f' } as any)
    vi.mocked(dispatchTask).mockResolvedValue({ id: 'job-1' } as any)
  })

  it('gives each file its own metadata', async () => {
    await expect(send(health('A'), health('B'))).resolves.toMatchObject({
      results: { processed: 2 }
    })
    expect(sent()).toEqual([
      ['health_healthkit_A', health('A')],
      ['health_healthkit_B', health('B')]
    ])
  })

  it('shares metadata that names no session', async () => {
    await send({ app: 'x' })
    expect(sent()).toEqual([
      [undefined, { app: 'x' }],
      [undefined, { app: 'x' }]
    ])
  })

  it.each([
    ['one session for both', [health('A')]],
    ['the same session twice', [health('A'), health('A')]],
    ['more parts than files', [{}, {}, {}]]
  ])('refuses %s', async (_name, metadata) => {
    await expect(send(...metadata)).rejects.toMatchObject({ statusCode: 400 })
    expect(prisma.fitFile.create).not.toHaveBeenCalled()
  })
})

describe('POST /api/workouts/upload-fit for a file that was sent before', () => {
  const send = async (authType: string) => {
    parts.mockResolvedValue([{ name: 'file', filename: 'race.fit', data: Buffer.from('race') }])
    const handler = (await import('../../../../../server/api/workouts/upload-fit.post')).default
    return (await handler({ context: { authType } } as any)) as any
  }
  const file = (workoutId: string | null, workout: object | null) =>
    vi.mocked(prisma.fitFile.findFirst).mockResolvedValue({ id: 'f1', workoutId, workout } as any)
  const linked = { source: 'fit_file', externalId: 'fit_1_race_fit' }

  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(prisma.fitFile.updateMany).mockResolvedValue({ count: 1 })
    vi.mocked(dispatchTask).mockResolvedValue({ id: 'job-1' } as any)
  })

  it('does not call a file already there whose import failed', async () => {
    file(null, null)
    await expect(send('session')).resolves.toMatchObject({
      results: { processed: 1, duplicates: 0, items: [{ state: 'queued' }] }
    })
  })

  it('looks for deleted sessions when the athlete uploads it', async () => {
    file('w1', linked)
    await expect(send('session')).resolves.toMatchObject({
      results: { processed: 0, duplicates: 1, items: [{ state: 'stored', workoutId: 'w1' }] }
    })
    expect(vi.mocked(dispatchTask).mock.calls[0]![1]).toMatchObject({
      fitFileId: 'f1',
      restoreDeleted: true
    })
  })

  it.each([
    ['an app sends it', 'oauth', linked],
    ['a script sends it', 'api_key', linked],
    ['another source has it', 'session', { source: 'garmin', externalId: '1' }],
    ['a health app has it', 'session', { source: 'fit_file', externalId: 'health_healthkit_1' }]
  ])('leaves deleted sessions alone when %s', async (_name, authType, workout) => {
    file('w1', workout)
    await send(authType)
    expect(dispatchTask).not.toHaveBeenCalled()
  })
})

describe('POST /api/workouts/upload-fit for the file of another session', () => {
  it('only gives an id to a workout that no health session has', async () => {
    vi.clearAllMocks()
    vi.mocked(prisma.workout.findUnique).mockResolvedValue(null)
    vi.mocked(prisma.fitFile.updateMany).mockResolvedValue({ count: 1 })
    vi.mocked(prisma.fitFile.findFirst).mockResolvedValue({ id: 'f1', workoutId: 'w1' } as any)

    await expect(upload()).resolves.toMatchObject({
      results: { duplicates: 1, items: [{ state: 'stored', workoutId: 'w1' }] }
    })
    expect(prisma.workout.updateMany).toHaveBeenCalledExactlyOnceWith({
      where: {
        id: 'w1',
        userId: 'user-1',
        source: 'fit_file',
        NOT: { externalId: { startsWith: 'health_' } }
      },
      data: { externalId: 'health_healthkit_s1' }
    })
  })
})
