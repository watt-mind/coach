import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { attachStreamToWorkout } from '../../../../../server/utils/repositories/workoutStreamRepository'
import { workoutRepository } from '../../../../../server/utils/repositories/workoutRepository'
import { imageGenerator } from '../../../../../server/utils/sharing/image-generator'
import {
  buildWorkoutImageCacheKey,
  getCachedWorkoutImage,
  setCachedWorkoutImage
} from '../../../../../server/utils/sharing/image-cache'

const setResponseHeaderMock = vi.fn()
const prismaMock = {
  shareToken: {
    findUnique: vi.fn()
  }
}

vi.stubGlobal('defineEventHandler', (fn: any) => fn)
vi.stubGlobal('defineRouteMeta', () => {})
vi.stubGlobal('getRouterParam', (event: any, key: string) => event.params?.[key])
vi.stubGlobal('getQuery', (event: any) => event.query || {})
vi.stubGlobal('setResponseHeader', setResponseHeaderMock)
vi.stubGlobal('prisma', prismaMock)
vi.stubGlobal('createError', (err: any) => {
  const error = new Error(err.message)
  // @ts-expect-error test-only statusCode assignment
  error.statusCode = err.statusCode
  return error
})

vi.mock('../../../../../server/utils/repositories/workoutStreamRepository', () => ({
  attachStreamToWorkout: vi.fn(async (workout, options) =>
    options.fields && workout.streams
      ? { ...workout, streams: { id: 's', updatedAt: new Date() } }
      : workout
  )
}))

vi.mock('../../../../../server/utils/repositories/workoutRepository', () => ({
  workoutRepository: {
    getById: vi.fn()
  }
}))

vi.mock('../../../../../server/utils/sharing/image-generator', () => ({
  normalizeWorkoutImageRatio: vi.fn((value?: string | null) =>
    value === 'square' || value === 'post' ? value : 'story'
  ),
  normalizeWorkoutImageStyle: vi.fn((value?: string | null) =>
    value === 'poster' || value === 'crest' || value === 'pulse' ? value : 'map'
  ),
  normalizeWorkoutImageVariant: vi.fn((value?: string | null) =>
    value === 'transparent' || value === 'flat' ? value : 'default'
  ),
  imageGenerator: {
    generateWorkoutImage: vi.fn()
  }
}))

vi.mock('../../../../../server/utils/sharing/image-cache', () => ({
  buildWorkoutImageCacheKey: vi.fn(() => 'share:image:test-key'),
  getCachedWorkoutImage: vi.fn(),
  setCachedWorkoutImage: vi.fn()
}))

const getHandler = async () => {
  const mod = await import('../../../../../server/api/share/workouts/[token]/image.get')
  return mod.default
}

describe('GET /api/share/workouts/[token]/image', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it.each([null, { latlng: null, heartrate: [] }])(
    'does not cache a missing series read %j',
    async (streams) => {
      const handler = await getHandler()
      prismaMock.shareToken.findUnique.mockResolvedValue({
        resourceType: 'WORKOUT',
        user: {},
        resourceId: 'w',
        userId: 'owner'
      })
      vi.mocked(workoutRepository.getById).mockResolvedValue({ id: 'w' } as any)
      vi.mocked(getCachedWorkoutImage).mockResolvedValue(null)
      vi.mocked(attachStreamToWorkout)
        .mockResolvedValueOnce({ id: 'w', streams: { id: 's', hasMapOrHeartRate: true } } as any)
        .mockResolvedValueOnce({ id: 'w', streams } as any)
      vi.mocked(imageGenerator.generateWorkoutImage).mockResolvedValue(Buffer.from('fallback'))
      await handler({ params: { token: 'link' } } as any)
      expect(imageGenerator.generateWorkoutImage).toHaveBeenCalledOnce()
      expect(setCachedWorkoutImage).not.toHaveBeenCalled()
      expect(setResponseHeaderMock).toHaveBeenCalledWith(
        expect.anything(),
        'Cache-Control',
        'no-store'
      )
    }
  )
  it('caches a power-only recording without trying to load unavailable samples', async () => {
    const handler = await getHandler()
    prismaMock.shareToken.findUnique.mockResolvedValue({
      resourceType: 'WORKOUT',
      user: {},
      resourceId: 'indoor',
      userId: 'owner'
    })
    vi.mocked(workoutRepository.getById).mockResolvedValue({ id: 'indoor' } as any)
    vi.mocked(getCachedWorkoutImage).mockResolvedValue(null)
    vi.mocked(attachStreamToWorkout).mockResolvedValueOnce({
      id: 'indoor',
      streams: { id: 's', hasMapOrHeartRate: false }
    } as any)
    const png = Buffer.from('power')
    vi.mocked(imageGenerator.generateWorkoutImage).mockResolvedValue(png)
    await handler({ params: { token: 'link' } } as any)
    expect(setCachedWorkoutImage).toHaveBeenCalledWith(expect.any(String), png)
    expect(attachStreamToWorkout).toHaveBeenCalledOnce()
    expect(setResponseHeaderMock).toHaveBeenCalledWith(
      expect.anything(),
      'Cache-Control',
      'public, max-age=3600'
    )
  })
  it('returns a png buffer and sets headers for workouts with gps data', async () => {
    const handler = await getHandler()
    const pngBuffer = Buffer.from('png-binary')
    vi.mocked(getCachedWorkoutImage).mockResolvedValue(null)

    vi.mocked(prismaMock.shareToken.findUnique).mockResolvedValue({
      token: 'share-123',
      resourceType: 'WORKOUT',
      user: { distanceUnits: 'Miles' },
      resourceId: 'workout-1',
      userId: 'user-1',
      expiresAt: null
    } as any)
    vi.mocked(workoutRepository.getById).mockResolvedValue({
      id: 'workout-1',
      title: 'Route Ride',
      streams: {
        latlng: [
          [47.5, 19.04],
          [47.5005, 19.041]
        ]
      }
    } as any)
    vi.mocked(attachStreamToWorkout)
      .mockImplementationOnce(
        async (workout) => ({ ...workout, streams: { id: 's', hasMapOrHeartRate: true } }) as any
      )
      .mockImplementationOnce(
        async (workout) =>
          ({
            ...workout,
            streams: {
              latlng: [
                [47.5, 19.04],
                [47.5005, 19.041]
              ]
            }
          }) as any
      )
    vi.mocked(imageGenerator.generateWorkoutImage).mockResolvedValue(pngBuffer)

    const result = await handler({ params: { token: 'share-123' } } as any)

    expect(workoutRepository.getById).toHaveBeenCalledWith('workout-1', 'user-1')
    expect(imageGenerator.generateWorkoutImage).toHaveBeenCalledWith(expect.anything(), {
      variant: 'default',
      style: 'map',
      ratio: 'story'
    })
    expect(attachStreamToWorkout).toHaveBeenLastCalledWith(
      expect.objectContaining({ id: 'workout-1' }),
      { series: ['latlng', 'heartrate', 'time'] }
    )
    expect(buildWorkoutImageCacheKey).toHaveBeenCalled()
    expect(vi.mocked(imageGenerator.generateWorkoutImage).mock.calls[0]?.[0]).toMatchObject({
      distanceUnits: 'Miles'
    })
    expect(setCachedWorkoutImage).toHaveBeenCalledWith('share:image:test-key', pngBuffer)
    expect(setResponseHeaderMock).toHaveBeenCalledWith(
      { params: { token: 'share-123' } },
      'Content-Type',
      'image/png'
    )
    expect(setResponseHeaderMock).toHaveBeenCalledWith(
      { params: { token: 'share-123' } },
      'Cache-Control',
      'public, max-age=3600'
    )
    expect(setResponseHeaderMock).toHaveBeenCalledWith(
      { params: { token: 'share-123' } },
      'X-Share-Image-Cache',
      'miss'
    )
    expect(result).toBe(pngBuffer)
  })

  it('still returns a png when the workout has no gps data and the generator falls back', async () => {
    const handler = await getHandler()
    const pngBuffer = Buffer.from('fallback-png')
    vi.mocked(getCachedWorkoutImage).mockResolvedValue(null)

    vi.mocked(prismaMock.shareToken.findUnique).mockResolvedValue({
      token: 'share-123',
      resourceType: 'WORKOUT',
      user: { distanceUnits: 'Miles' },
      resourceId: 'workout-1',
      userId: 'user-1',
      expiresAt: null
    } as any)
    vi.mocked(workoutRepository.getById).mockResolvedValue({
      id: 'workout-1',
      title: 'Gym Session',
      streams: null
    } as any)
    vi.mocked(imageGenerator.generateWorkoutImage).mockResolvedValue(pngBuffer)

    const result = await handler({
      params: { token: 'share-123' },
      query: { variant: 'transparent', style: 'pulse', ratio: 'square' }
    } as any)

    expect(result).toBe(pngBuffer)
    expect(imageGenerator.generateWorkoutImage).toHaveBeenCalledWith(
      expect.objectContaining({ streams: null }),
      { variant: 'transparent', style: 'pulse', ratio: 'square' }
    )
  })

  it('returns a cached png buffer without regenerating the image', async () => {
    const handler = await getHandler()
    const cachedPng = Buffer.from('cached-png')

    vi.mocked(prismaMock.shareToken.findUnique).mockResolvedValue({
      token: 'share-123',
      resourceType: 'WORKOUT',
      user: { distanceUnits: 'Miles' },
      resourceId: 'workout-1',
      userId: 'user-1',
      expiresAt: null
    } as any)
    vi.mocked(workoutRepository.getById).mockResolvedValue({
      id: 'workout-1',
      title: 'Route Ride',
      streams: {
        latlng: [
          [47.5, 19.04],
          [47.5005, 19.041]
        ]
      }
    } as any)
    vi.mocked(getCachedWorkoutImage).mockResolvedValue(cachedPng)

    const result = await handler({ params: { token: 'share-123' } } as any)

    expect(attachStreamToWorkout).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ id: 'workout-1' }),
      { fields: [] }
    )
    expect(result).toBe(cachedPng)
    expect(imageGenerator.generateWorkoutImage).not.toHaveBeenCalled()
    expect(setCachedWorkoutImage).not.toHaveBeenCalled()
    expect(setResponseHeaderMock).toHaveBeenCalledWith(
      { params: { token: 'share-123' } },
      'X-Share-Image-Cache',
      'hit'
    )
  })

  it('returns 410 for expired share links', async () => {
    const handler = await getHandler()

    vi.mocked(prismaMock.shareToken.findUnique).mockResolvedValue({
      token: 'share-123',
      resourceType: 'WORKOUT',
      user: { distanceUnits: 'Miles' },
      resourceId: 'workout-1',
      userId: 'user-1',
      expiresAt: new Date('2026-03-07T00:00:00Z')
    } as any)

    await expect(handler({ params: { token: 'share-123' } } as any)).rejects.toMatchObject({
      message: 'Share link has expired',
      statusCode: 410
    })
  })

  it('returns 404 for invalid share links', async () => {
    const handler = await getHandler()

    vi.mocked(prismaMock.shareToken.findUnique).mockResolvedValue(null)

    await expect(handler({ params: { token: 'missing' } } as any)).rejects.toMatchObject({
      message: 'Workout share link not found',
      statusCode: 404
    })
  })

  describe.each(['hit', 'miss'])('cache lifetime on a cache %s', (cache) => {
    afterEach(() => {
      vi.useRealTimers()
    })

    it.each([
      [60_000, 'public, max-age=57'],
      [2_999, 'no-store'],
      [2 * 86_400_000, 'public, max-age=3600']
    ])('a link valid for %i ms more gets %s', async (validForMs, header) => {
      vi.useFakeTimers()
      vi.setSystemTime(new Date('2026-03-07T00:00:00Z'))
      const handler = await getHandler()
      vi.mocked(prismaMock.shareToken.findUnique).mockResolvedValue({
        token: 'share-123',
        resourceType: 'WORKOUT',
        user: { distanceUnits: 'Miles' },
        resourceId: 'workout-1',
        userId: 'user-1',
        expiresAt: new Date(Date.now() + validForMs)
      } as any)
      vi.mocked(workoutRepository.getById).mockResolvedValue({ id: 'workout-1' } as any)
      // Both paths spend 2.001 s before the response is sent
      const slowly = async (result: Buffer | null) => {
        vi.advanceTimersByTime(2_001)
        return result
      }
      vi.mocked(getCachedWorkoutImage).mockImplementation(() =>
        cache === 'hit' ? slowly(Buffer.from('png')) : Promise.resolve(null)
      )
      vi.mocked(imageGenerator.generateWorkoutImage).mockImplementation(
        async () => (await slowly(Buffer.from('png')))!
      )

      await handler({ params: { token: 'share-123' } } as any)

      expect(setResponseHeaderMock).toHaveBeenCalledWith(expect.anything(), 'Cache-Control', header)
    })
  })
})
