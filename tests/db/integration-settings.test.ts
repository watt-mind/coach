import { afterAll, beforeAll, expect, it } from 'vitest'
import { prisma } from '../../server/utils/db'
import { changeIntegrationSettings } from '../../server/utils/integration-settings-write'

const userId = 'integration-settings'
const clean = () => prisma.user.deleteMany({ where: { id: userId } })

beforeAll(async () => {
  await clean()
  await prisma.user.create({
    data: {
      id: userId,
      email: `${userId}@example.test`,
      integrations: { create: { provider: 'intervals', accessToken: 'token', settings: {} } }
    }
  })
})
afterAll(async () => {
  await clean()
  await prisma.$disconnect()
})

it('keeps what two saves at the same time change', async () => {
  const add = (key: string) =>
    changeIntegrationSettings(userId, 'intervals', (settings) => ({ ...settings, [key]: true }))

  await Promise.all([add('a'), add('b'), add('c')])

  const row = await prisma.integration.findUniqueOrThrow({
    where: { userId_provider: { userId, provider: 'intervals' } }
  })
  expect(row.settings).toEqual({ a: true, b: true, c: true })
})

it('does nothing for a provider that is not connected', async () => {
  await changeIntegrationSettings(userId, 'strava', () => ({ a: true }))

  await expect(prisma.integration.count({ where: { userId } })).resolves.toBe(1)
})
