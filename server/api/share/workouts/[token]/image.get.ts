import {
  imageGenerator,
  normalizeWorkoutImageRatio,
  normalizeWorkoutImageStyle,
  normalizeWorkoutImageVariant
} from '../../../../utils/sharing/image-generator'
import {
  buildWorkoutImageCacheKey,
  getCachedWorkoutImage,
  setCachedWorkoutImage
} from '../../../../utils/sharing/image-cache'
import { workoutRepository } from '../../../../utils/repositories/workoutRepository'
import { attachStreamToWorkout } from '../../../../utils/repositories/workoutStreamRepository'

defineRouteMeta({
  openAPI: {
    tags: ['Public'],
    summary: 'Get workout share image',
    description: 'Generates and returns a PNG image for a shared workout.',
    inputSchema: [
      {
        name: 'token',
        in: 'path',
        required: true,
        schema: { type: 'string' }
      }
    ],
    responses: {
      200: {
        description: 'Success',
        content: {
          'image/png': {
            schema: { type: 'string', format: 'binary' }
          }
        }
      },
      404: { description: 'Workout not found' }
    }
  }
})

// A cached copy must not outlive the share link: at most an hour, never past expiry.
function shareImageCacheControl(expiresAt: Date | null) {
  if (!expiresAt) return 'public, max-age=3600'
  const secondsLeft = Math.floor((expiresAt.getTime() - Date.now()) / 1000)
  return secondsLeft < 1 ? 'no-store' : `public, max-age=${Math.min(secondsLeft, 3600)}`
}

export default defineEventHandler(async (event) => {
  const token = getRouterParam(event, 'token')
  const query = getQuery(event)

  if (!token) {
    throw createError({ statusCode: 400, message: 'Token is required' })
  }

  const variant = normalizeWorkoutImageVariant(
    typeof query.variant === 'string' ? query.variant : null
  )
  const style = normalizeWorkoutImageStyle(typeof query.style === 'string' ? query.style : null)
  const ratio = normalizeWorkoutImageRatio(typeof query.ratio === 'string' ? query.ratio : null)

  const shareToken = await prisma.shareToken.findUnique({
    where: { token },
    include: { user: { select: { deactivatedAt: true, distanceUnits: true } } }
  })

  if (!shareToken || shareToken.resourceType !== 'WORKOUT' || shareToken.user?.deactivatedAt) {
    throw createError({ statusCode: 404, message: 'Workout share link not found' })
  }

  // Check expiration if needed
  if (shareToken.expiresAt && new Date() > shareToken.expiresAt) {
    throw createError({ statusCode: 410, message: 'Share link has expired' })
  }

  const workoutRecord = await workoutRepository.getById(shareToken.resourceId, shareToken.userId)

  if (!workoutRecord) {
    throw createError({ statusCode: 404, message: 'Workout not found' })
  }

  const workout = {
    ...(await attachStreamToWorkout(workoutRecord, { fields: [] })),
    distanceUnits: shareToken.user.distanceUnits
  }

  try {
    const cacheKey = buildWorkoutImageCacheKey({
      workout: workout as any,
      style,
      variant,
      ratio
    })
    const cachedPngBuffer = await getCachedWorkoutImage(cacheKey)

    if (cachedPngBuffer) {
      setResponseHeader(event, 'Content-Type', 'image/png')
      setResponseHeader(event, 'Cache-Control', shareImageCacheControl(shareToken.expiresAt))
      setResponseHeader(event, 'X-Share-Image-Cache', 'hit')
      return cachedPngBuffer
    }

    const needsSamples = workout.streams?.hasMapOrHeartRate
    const renderWorkout = needsSamples
      ? await attachStreamToWorkout(workout, { series: ['latlng', 'heartrate', 'time'] })
      : workout
    const pngBuffer = await imageGenerator.generateWorkoutImage(renderWorkout as any, {
      variant,
      style,
      ratio
    })
    const cacheable =
      !needsSamples ||
      renderWorkout.streams?.latlng?.length ||
      renderWorkout.streams?.heartrate?.length
    if (cacheable) {
      await setCachedWorkoutImage(cacheKey, pngBuffer)
    }

    // Computed after generation, which takes time off the link's remaining validity
    setResponseHeader(event, 'Content-Type', 'image/png')
    setResponseHeader(
      event,
      'Cache-Control',
      cacheable ? shareImageCacheControl(shareToken.expiresAt) : 'no-store'
    )
    setResponseHeader(event, 'X-Share-Image-Cache', 'miss')

    return pngBuffer
  } catch (error) {
    console.error('[WorkoutImageAPI] Failed to generate image', error)
    throw createError({ statusCode: 500, message: 'Failed to generate share image' })
  }
})
