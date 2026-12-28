import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { triggerInitialProviderIngest } from '../../../../server/utils/deferred-provider-ingest'

const { dispatchTask, integrationUpdateMany, getUserTimezone } = vi.hoisted(() => ({
  dispatchTask: vi.fn(),
  integrationUpdateMany: vi.fn(),
  getUserTimezone: vi.fn(async () => 'America/New_York')
}))

vi.mock('../../../../server/utils/db', () => ({
  prisma: {
    user: { findUnique: vi.fn(async () => ({ healthConsentAcceptedAt: new Date() })) },
    integration: { updateMany: integrationUpdateMany }
  }
}))
vi.mock('../../../../server/utils/task-dispatcher', () => ({ dispatchTask }))
vi.mock('../../../../server/utils/date', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../../server/utils/date')>()),
  getUserTimezone
}))

describe('triggerInitialProviderIngest date anchoring', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    // 14:30 UTC on July 21 = 10:30 EDT on July 21 in New York
    vi.useFakeTimers({ now: new Date('2026-07-21T14:30:00.000Z'), toFake: ['Date'] })
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it.each([
    ['wahoo', '2026-04-21T15:00:00.000Z'],
    ['oura', '2026-04-22T00:00:00.000Z']
  ])('anchors the first %s day in Tokyo', async (provider, startDate) => {
    getUserTimezone.mockResolvedValueOnce('Asia/Tokyo')
    await triggerInitialProviderIngest('user-1', provider)
    expect(dispatchTask.mock.calls[0]![1].startDate).toBe(startDate)
  })

  it('anchors startDate at local-day midnight so Yazio and Ultrahuman include today', async () => {
    await triggerInitialProviderIngest('user-1', 'yazio')
    expect(dispatchTask).toHaveBeenCalledWith(
      'ingest-yazio',
      {
        userId: 'user-1',
        startDate: '2026-07-16T00:00:00.000Z',
        endDate: '2026-07-21T00:00:00.000Z'
      },
      expect.anything()
    )

    dispatchTask.mockClear()
    await triggerInitialProviderIngest('user-1', 'ultrahuman')
    expect(dispatchTask).toHaveBeenCalledWith(
      'ingest-ultrahuman',
      {
        userId: 'user-1',
        startDate: '2026-07-14T00:00:00.000Z',
        endDate: '2026-07-21T00:00:00.000Z'
      },
      expect.anything()
    )
  })
})
