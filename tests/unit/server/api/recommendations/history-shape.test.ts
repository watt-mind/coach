import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const { repository, applyThreshold, prismaMock } = vi.hoisted(() => {
  const prismaMock: any = {
    user: { findUnique: async () => ({ id: 'user-1' }) },
    recommendation: { findUnique: vi.fn(), update: vi.fn() },
    llmUsage: { findMany: vi.fn(async () => []) },
    $queryRaw: vi.fn(),
    $transaction: async (run: any) => run(prismaMock)
  }
  return {
    repository: {
      list: vi.fn(),
      count: vi.fn(),
      findById: vi.fn(),
      update: vi.fn(),
      updateVersion: vi.fn()
    },
    applyThreshold: vi.fn(),
    prismaMock
  }
})

vi.stubGlobal('defineEventHandler', (handler: unknown) => handler)
vi.stubGlobal('defineRouteMeta', () => {})
vi.stubGlobal('getQuery', () => ({}))
vi.stubGlobal('getRouterParam', () => 'rec-1')
vi.stubGlobal('createError', (error: any) => Object.assign(new Error(error.message), error))
const requestBody = vi.hoisted(() => ({ value: { status: 'COMPLETED' } as object }))
vi.stubGlobal('readBody', async () => requestBody.value)
vi.mock('../../../../../server/utils/first-power-loads', () => ({
  scheduleFirstPowerLoads: vi.fn()
}))
vi.mock('../../../../../server/utils/repositories/sportSettingsRepository', () => ({
  sportSettingsRepository: { getByUserId: vi.fn(async () => []) }
}))
vi.mock('../../../../../server/utils/db', () => ({
  prisma: prismaMock
}))
vi.mock('../../../../../server/utils/auth-guard', () => ({
  requireAuth: async () => ({ id: 'user-1' })
}))
vi.mock('../../../../../server/utils/session', () => ({
  getServerSession: async () => ({ user: { email: 'athlete@example.com' } })
}))
vi.mock('../../../../../server/utils/repositories/recommendationRepository', () => ({
  recommendationRepository: repository
}))
vi.mock('../../../../../server/utils/athleteMetricsService', () => ({
  athleteMetricsService: { applyThresholdRecommendation: applyThreshold },
  ThresholdConflictError: class ThresholdConflictError extends Error {}
}))

const load = {
  list: async () => {
    const { default: handler } = await import('../../../../../server/api/recommendations/index.get')
    return ((await (handler as any)({})) as any[])[0]
  },
  detail: async () => {
    const { default: handler } = await import('../../../../../server/api/recommendations/[id].get')
    return (handler as any)({})
  },
  update: async () => {
    const { default: handler } =
      await import('../../../../../server/api/recommendations/[id].patch')
    return (handler as any)({})
  }
}

const stored = (history: unknown) => {
  const row = { id: 'rec-1', metric: 'FTP', history }
  repository.list.mockResolvedValue([row])
  repository.findById.mockResolvedValue(row)
  repository.update.mockResolvedValue(row)
  prismaMock.recommendation.findUnique.mockResolvedValue(row)
  return row
}

const versions = [{ date: '2026-08-01', title: 'Old', description: 'Text', reason: 'New data' }]
const change = { oldValue: 250, newValue: 262, workoutId: 'workout-1', sportName: 'Ride' }

describe.each(Object.entries(load))('recommendation history in the %s response', (_name, get) => {
  beforeEach(() => vi.clearAllMocks())

  it.each([
    ['earlier versions', versions, versions, null],
    ['a threshold change', change, [], change],
    ['nothing', null, [], null]
  ])('is always an array when %s is stored (CW-773)', async (_case, value, history, threshold) => {
    stored(value)
    expect(await get()).toEqual({
      id: 'rec-1',
      metric: 'FTP',
      history,
      thresholdChange: threshold
    })
  })
})

it('applies a completed threshold from the stored row', async () => {
  const row = stored(change)
  await load.update()
  expect(applyThreshold).toHaveBeenCalledWith(row, prismaMock)
  expect(prismaMock.recommendation.update).toHaveBeenCalledWith({
    where: { id: 'rec-1', userId: 'user-1' },
    data: { status: 'COMPLETED', completedAt: expect.any(Date) }
  })
})

it('answers 409 and leaves the recommendation open when the threshold is stale (CW-1327)', async () => {
  vi.clearAllMocks()
  stored(change)
  const { ThresholdConflictError } =
    await import('../../../../../server/utils/athleteMetricsService')
  applyThreshold.mockRejectedValueOnce(new ThresholdConflictError('Value kept'))

  await expect(load.update()).rejects.toMatchObject({ statusCode: 409, message: 'Value kept' })
  expect(prismaMock.recommendation.update).not.toHaveBeenCalled()
  expect(repository.update).not.toHaveBeenCalled()
})

it('lists only closed recommendations for the history (CW-1327)', async () => {
  const { recommendationRepository } = await vi.importActual<
    typeof import('../../../../../server/utils/repositories/recommendationRepository')
  >('../../../../../server/utils/repositories/recommendationRepository')
  prismaMock.recommendation.findMany = vi.fn(async () => [])

  await recommendationRepository.list('user-1', { status: 'CLOSED', limit: 50 })

  expect(prismaMock.recommendation.findMany).toHaveBeenCalledWith(
    expect.objectContaining({
      where: { userId: 'user-1', status: { in: ['COMPLETED', 'DISMISSED'] } },
      take: 50
    })
  )
})

describe('completing the displayed version (CW-1338)', () => {
  const generatedAt = new Date('2026-08-10T10:00:00.123Z')

  beforeEach(() => {
    vi.clearAllMocks()
    prismaMock.recommendation.findUnique.mockResolvedValue({ ...stored(change), generatedAt })
  })
  afterEach(() => {
    requestBody.value = { status: 'COMPLETED' }
  })

  it('answers 409 without changing anything when it was updated since', async () => {
    requestBody.value = { status: 'COMPLETED', generatedAt: '2026-08-09T10:00:00.000Z' }

    await expect(load.update()).rejects.toMatchObject({ statusCode: 409 })
    expect(applyThreshold).not.toHaveBeenCalled()
    expect(repository.update).not.toHaveBeenCalled()
  })

  it.each([
    ['the current version', { generatedAt: generatedAt.toISOString() }],
    ['no version, as an older client', {}]
  ])('applies %s', async (_case, version) => {
    requestBody.value = { status: 'COMPLETED', ...version }

    await load.update()
    expect(applyThreshold).toHaveBeenCalledTimes(1)
  })
})

it('keeps large guide and history fields out of card requests', async () => {
  vi.stubGlobal('getQuery', () => ({ view: 'summary' }))
  try {
    const row = {
      ...stored([{ title: 'old' }]),
      implementationGuide: { key_actions: ['long'] },
      title: 'Advice'
    }
    repository.list.mockImplementationOnce(async (_user, filters) => [
      Object.fromEntries(
        Object.entries(row).filter(([key]) => !filters.select || filters.select[key])
      )
    ])
    const card = await load.list()
    expect(card.title).toBe('Advice')
    expect(card).not.toHaveProperty('history')
    expect(card).not.toHaveProperty('implementationGuide')
  } finally {
    vi.stubGlobal('getQuery', () => ({}))
  }
})

describe.each(['DISMISSED', 'ACTIVE'])('changing the displayed version to %s', (status) => {
  const generatedAt = '2026-08-10T10:00:00.123Z'
  beforeEach(() => {
    vi.clearAllMocks()
    stored(null)
  })
  afterEach(() => {
    requestBody.value = { status: 'COMPLETED' }
  })

  it('answers 409 when it was updated since', async () => {
    requestBody.value = { status, generatedAt }
    repository.updateVersion.mockResolvedValueOnce(false)

    await expect(load.update()).rejects.toMatchObject({ statusCode: 409 })
    expect(repository.updateVersion).toHaveBeenCalledWith(
      'rec-1',
      'user-1',
      new Date(generatedAt),
      { status }
    )
    expect(repository.update).not.toHaveBeenCalled()
  })

  it('still works without a version, as from an older client', async () => {
    requestBody.value = { status }
    await load.update()
    expect(repository.update).toHaveBeenCalledWith('rec-1', 'user-1', { status })
  })
})

describe('the list of cards', () => {
  const query = (value: object) => vi.stubGlobal('getQuery', () => value)
  const list = async () => {
    const { default: handler } = await import('../../../../../server/api/recommendations/index.get')
    return (handler as any)({}) as Promise<any>
  }
  afterEach(() => query({}))

  it('shows the rating of a generation on all its cards', async () => {
    query({ view: 'summary' })
    repository.list.mockResolvedValue([
      { id: 'a', llmUsageId: 'usage-1' },
      { id: 'b', llmUsageId: 'usage-1' },
      { id: 'c', llmUsageId: null }
    ])
    prismaMock.llmUsage.findMany.mockResolvedValueOnce([
      { id: 'usage-1', feedback: 'THUMBS_UP', feedbackText: null }
    ])

    expect(await list()).toEqual([
      { id: 'a', llmUsageId: 'usage-1', feedback: 'THUMBS_UP', feedbackText: null },
      { id: 'b', llmUsageId: 'usage-1', feedback: 'THUMBS_UP', feedbackText: null },
      { id: 'c', llmUsageId: null }
    ])
  })

  it('comes with the total when a page is asked for', async () => {
    query({ status: 'CLOSED', page: '3', limit: '20' })
    repository.list.mockResolvedValue([])
    repository.count.mockResolvedValue(57)

    expect(await list()).toEqual({ recommendations: [], total: 57 })
    expect(repository.list).toHaveBeenLastCalledWith(
      'user-1',
      expect.objectContaining({ status: 'CLOSED', limit: 20, skip: 40 })
    )
    expect(repository.count).toHaveBeenCalledWith(
      'user-1',
      expect.objectContaining({ status: 'CLOSED' })
    )
  })
})

it('answers with the rating of the action plan beside that of the recommendation', async () => {
  repository.findById.mockResolvedValue({
    ...stored(null),
    llmUsageId: 'usage-1',
    implementationGuide: { steps: [], llmUsageId: 'usage-2' }
  })
  prismaMock.llmUsage.findMany.mockResolvedValueOnce([
    { id: 'usage-1', feedback: 'THUMBS_UP', feedbackText: null },
    { id: 'usage-2', feedback: 'THUMBS_DOWN', feedbackText: 'Too long' }
  ])

  expect(await load.detail()).toMatchObject({
    feedback: 'THUMBS_UP',
    implementationGuide: { steps: [], feedback: 'THUMBS_DOWN', feedbackText: 'Too long' }
  })
})
