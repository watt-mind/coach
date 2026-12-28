import { afterEach, describe, expect, it, vi } from 'vitest'

const prod = {
  oAuthApp: { findUnique: vi.fn(async () => ({ id: 'app-1', ownerId: 'o' })) },
  $disconnect: vi.fn()
}
const Pool = vi.fn()
const end = vi.fn()
const regenerateSecret = vi.fn(async () => 'new-secret')

vi.mock('@prisma/client', () => ({
  PrismaClient: vi.fn(function () {
    return prod
  })
}))
vi.mock('@prisma/adapter-pg', () => ({ PrismaPg: vi.fn(function () {}) }))
vi.mock('pg', () => ({
  default: {
    Pool: vi.fn(function (options: unknown) {
      Pool(options)
      return { end }
    })
  }
}))
vi.mock('../../../server/utils/db', () => ({
  prisma: new Proxy({}, { get: (_t, name) => (globalThis as any).prismaGlobalV2[name] })
}))
vi.mock('../../../server/utils/repositories/oauthRepository', () => ({
  oauthRepository: { regenerateSecret }
}))

const { default: command } = await import('../../../cli/oauth/rotate-secret')

describe('oauth rotate-secret --prod (CW-1163)', () => {
  const previous = (globalThis as any).prismaGlobalV2
  afterEach(() => {
    ;(globalThis as any).prismaGlobalV2 = previous
    vi.unstubAllEnvs()
    vi.restoreAllMocks()
  })

  it('works on the production database', async () => {
    vi.stubEnv('DATABASE_URL_PROD', 'postgresql://prod')
    vi.spyOn(console, 'log').mockImplementation(() => {})

    await command.parseAsync(['--client-id', 'client-1', '--prod'], { from: 'user' })

    expect(Pool).toHaveBeenCalledWith({ connectionString: 'postgresql://prod' })
    expect(prod.oAuthApp.findUnique).toHaveBeenCalledWith({ where: { clientId: 'client-1' } })
    expect(end).toHaveBeenCalledOnce()
    expect(prod.$disconnect).toHaveBeenCalledOnce()
    expect(regenerateSecret).toHaveBeenCalledWith('app-1', 'o')
  })
})
