import { beforeEach, describe, expect, it, vi } from 'vitest'

import { sendExpoPushToUser } from '../../../../server/utils/expo-push'

const { findMany, deleteMany, isMobilePushTypeEnabled } = vi.hoisted(() => ({
  findMany: vi.fn(),
  deleteMany: vi.fn(),
  isMobilePushTypeEnabled: vi.fn()
}))

vi.mock('../../../../server/utils/db', () => ({
  prisma: {
    mobilePushDevice: { findMany, deleteMany }
  }
}))

vi.mock('../../../../server/utils/mobile-push-preferences', () => ({
  isMobilePushTypeEnabled
}))

describe('sendExpoPushToUser', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.stubGlobal('fetch', vi.fn())
    vi.spyOn(console, 'info').mockImplementation(() => {})
    vi.spyOn(console, 'warn').mockImplementation(() => {})
  })

  it('skips send when preference is disabled', async () => {
    isMobilePushTypeEnabled.mockResolvedValue(false)

    await sendExpoPushToUser('user-1', {
      title: 'Ready',
      body: 'Go',
      type: 'RECOMMENDATION_READY',
      path: '/today'
    })

    expect(findMany).not.toHaveBeenCalled()
    expect(fetch).not.toHaveBeenCalled()
    expect(console.info).toHaveBeenCalledWith(
      expect.stringContaining('preference disabled'),
      expect.objectContaining({ type: 'RECOMMENDATION_READY', reason: 'preference_disabled' })
    )
  })

  it('sends to registered devices when preference is enabled', async () => {
    isMobilePushTypeEnabled.mockResolvedValue(true)
    findMany.mockResolvedValue([{ id: 'd1', token: 'ExponentPushToken[abc]' }])
    vi.mocked(fetch).mockResolvedValue({
      ok: true,
      json: async () => ({ data: [{ status: 'ok' }] })
    } as Response)

    await sendExpoPushToUser('user-1', {
      title: 'Ready',
      body: 'Go',
      type: 'RECOMMENDATION_READY',
      path: '/today',
      notificationId: 'n1'
    })

    expect(fetch).toHaveBeenCalledWith(
      'https://exp.host/--/api/v2/push/send',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify([
          {
            to: 'ExponentPushToken[abc]',
            sound: 'default',
            title: 'Ready',
            body: 'Go',
            data: {
              type: 'RECOMMENDATION_READY',
              path: '/today',
              notificationId: 'n1'
            }
          }
        ])
      })
    )
  })

  it('prunes DeviceNotRegistered tokens', async () => {
    isMobilePushTypeEnabled.mockResolvedValue(true)
    findMany.mockResolvedValue([
      { id: 'd1', token: 'token-stale' },
      { id: 'd2', token: 'token-ok' }
    ])
    vi.mocked(fetch).mockResolvedValue({
      ok: true,
      json: async () => ({
        data: [{ status: 'error', details: { error: 'DeviceNotRegistered' } }, { status: 'ok' }]
      })
    } as Response)

    await sendExpoPushToUser('user-1', {
      title: 'Ready',
      body: 'Go',
      type: 'COACH_MESSAGE'
    })

    expect(deleteMany).toHaveBeenCalledWith({
      where: { token: { in: ['token-stale'] } }
    })
  })

  const manyDevices = (count: number) =>
    Array.from({ length: count }, (_, i) => ({ id: `d${i}`, token: `token-${i}` }))

  // Every batch reports its first device as gone and the rest as delivered.
  const firstIsStale = async (_url: unknown, init?: RequestInit) =>
    ({
      ok: true,
      json: async () => ({
        data: JSON.parse(String(init?.body)).map((_: unknown, i: number) =>
          i === 0
            ? { status: 'error', details: { error: 'DeviceNotRegistered' } }
            : { status: 'ok' }
        )
      })
    }) as Response

  const sentBatches = () =>
    vi
      .mocked(fetch)
      .mock.calls.map(([, init]) => JSON.parse(String(init?.body)).map((m: any) => m.to))

  it.each([
    [100, [100], ['token-0']],
    [101, [100, 1], ['token-0', 'token-100']]
  ])('sends %i devices in batches of at most 100', async (count, sizes, stale) => {
    isMobilePushTypeEnabled.mockResolvedValue(true)
    findMany.mockResolvedValue(manyDevices(count))
    vi.mocked(fetch).mockImplementation(firstIsStale)

    await sendExpoPushToUser('user-1', { title: 'Ready', body: 'Go', type: 'COACH_MESSAGE' })

    expect(sentBatches().map((batch) => batch.length)).toEqual(sizes)
    expect(sentBatches().flat()).toEqual(manyDevices(count).map((device) => device.token))
    expect(deleteMany).toHaveBeenCalledWith({ where: { token: { in: stale } } })
  })

  it.each(['HTTP', 'network'])('sends the other batches after a %s failure', async (kind) => {
    isMobilePushTypeEnabled.mockResolvedValue(true)
    findMany.mockResolvedValue(manyDevices(101))
    vi.mocked(fetch).mockImplementationOnce(async () => {
      if (kind === 'network') throw new TypeError('fetch failed')
      return { ok: false, status: 500 } as Response
    })
    vi.mocked(fetch).mockImplementation(firstIsStale)

    await expect(
      sendExpoPushToUser('user-1', { title: 'Ready', body: 'Go', type: 'COACH_MESSAGE' })
    ).resolves.toBeUndefined()

    expect(fetch).toHaveBeenCalledTimes(2)
    expect(deleteMany).toHaveBeenCalledWith({ where: { token: { in: ['token-100'] } } })
    expect(console.info).toHaveBeenCalledWith(
      'Expo push send completed',
      expect.objectContaining({ deviceCount: 101, pruned: 1, failedBatches: 1 })
    )
  })

  it('leaves out devices whose app is too old for the message', async () => {
    isMobilePushTypeEnabled.mockResolvedValue(true)
    findMany.mockResolvedValue(
      [null, '0.1.2', '0.1.3', '0.1.10', '1.0.0'].map((appVersion) => ({
        id: String(appVersion),
        token: String(appVersion),
        appVersion
      }))
    )
    vi.mocked(fetch).mockResolvedValue({ ok: true, json: async () => ({}) } as Response)

    await sendExpoPushToUser('user-1', {
      title: 'Plan',
      body: 'Look',
      type: 'COACH_MESSAGE',
      minAppVersion: '0.1.3'
    })

    expect(sentBatches()).toEqual([['0.1.3', '0.1.10', '1.0.0']])
  })
})
