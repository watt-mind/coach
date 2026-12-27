import { afterAll, expect, it, vi } from 'vitest'
import { prisma } from '../../server/utils/db'
import { EmailDeliveryService } from '../../server/utils/services/emailDeliveryService'

vi.mock('../../server/utils/email', () => ({ getResend: () => null }))

const userId = crypto.randomUUID()
afterAll(async () => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
  await prisma.emailDelivery.deleteMany({ where: { userId } })
  await prisma.user.deleteMany({ where: { id: userId } })
  await prisma.$disconnect()
})

it('reserves only one workout insight when two templates finish rendering together', async () => {
  vi.stubEnv('DISABLE_EMAILS', 'true')
  vi.stubEnv('INTERNAL_API_TOKEN', 'test')
  vi.stubEnv('NUXT_AUTH_SECRET', 'test')
  await prisma.user.create({ data: { id: userId, email: `${userId}@example.test` } })

  let renders = 0
  const ready = Promise.withResolvers<undefined>()
  vi.stubGlobal('fetch', async () => {
    if (++renders === 2) ready.resolve(undefined)
    await ready.promise
    return Response.json({ html: '<p>Ride</p>', text: 'Ride' })
  })

  const queue = (templateKey: string) =>
    EmailDeliveryService.runSendEmail({
      userId,
      templateKey,
      audience: 'ENGAGEMENT',
      subject: 'Ride',
      eventKey: templateKey,
      idempotencyKey: `${templateKey}:${userId}`,
      props: {
        workoutTitle: 'Ride',
        metricLabel: 'FTP',
        oldValue: 200,
        newValue: 210,
        unit: 'W',
        peakValue: 220
      }
    })
  await Promise.all([queue('WorkoutAnalysisReady'), queue('ThresholdUpdateDetected')])

  const rows = await prisma.emailDelivery.findMany({ where: { userId }, select: { status: true } })
  expect(rows).toEqual([{ status: 'QUEUED' }])
})
