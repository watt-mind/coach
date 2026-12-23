import bcrypt from 'bcrypt'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const prisma = {
  user: { findUnique: vi.fn() },
  oAuthApp: { findUnique: vi.fn(), create: vi.fn(), update: vi.fn() },
  $disconnect: vi.fn()
}

vi.mock('@prisma/client', () => ({
  PrismaClient: vi.fn(function () {
    return prisma
  })
}))
vi.mock('@prisma/adapter-pg', () => ({ PrismaPg: vi.fn(function () {}) }))
vi.mock('pg', () => ({
  default: {
    Pool: vi.fn(function () {
      return { end: vi.fn() }
    })
  }
}))

const { default: command } = await import('../../../cli/oauth/create-system-app')

const STORED = '$2b$12$storedhashstoredhashstoredhash'
let output: string

const run = (...args: string[]) =>
  command.parseAsync(['--name', 'App', '--owner-email', 'owner@example.com', ...args], {
    from: 'user'
  })

describe('oauth create-system-app', () => {
  beforeEach(() => {
    output = ''
    vi.stubEnv('DATABASE_URL', 'postgresql://unused')
    vi.spyOn(console, 'log').mockImplementation((...args) => {
      output += `${args.join(' ')}\n`
    })
    prisma.user.findUnique.mockResolvedValue({ id: 'owner-1' })
    prisma.oAuthApp.findUnique.mockResolvedValue(null)
    prisma.oAuthApp.create.mockImplementation(async ({ data }) => data)
    prisma.oAuthApp.update.mockImplementation(async ({ where, data }) => ({
      ...data,
      clientId: where.clientId,
      clientSecret: STORED
    }))
  })

  afterEach(() => {
    vi.clearAllMocks()
    vi.restoreAllMocks()
    vi.unstubAllEnvs()
  })

  it('stores a hash of the secret it prints once', async () => {
    await run('--client-id', 'client-1')

    const stored = prisma.oAuthApp.create.mock.calls[0]![0].data.clientSecret
    const printed = output.match(/Client Secret:\S*\s+\S*?([0-9a-f]{64})/)?.[1]
    expect(printed).toBeDefined()
    expect(bcrypt.getRounds(stored)).toBe(12)
    expect(await bcrypt.compare(printed!, stored)).toBe(true)
  })

  it('leaves the secret of an existing app alone and says how to rotate it', async () => {
    prisma.oAuthApp.findUnique.mockResolvedValue({ clientId: 'client-1', redirectUris: [] })

    await run('--client-id', 'client-1')

    expect(prisma.oAuthApp.update.mock.calls[0]![0].data).not.toHaveProperty('clientSecret')
    expect(output).not.toContain(STORED)
    expect(output).toContain('unchanged')
    expect(output).toContain('oauth rotate-secret --client-id client-1')
  })

  it('prints no secret for a new public client', async () => {
    await run('--client-id', 'client-1', '--public-client')

    expect(output).not.toContain('Client Secret')
    expect(output).not.toMatch(/[0-9a-f]{64}|\$2b\$/)
  })
})
