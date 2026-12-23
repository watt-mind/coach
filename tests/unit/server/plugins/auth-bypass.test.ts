import { afterEach, describe, expect, it, vi } from 'vitest'
import plugin from '../../../../server/plugins/auth-bypass'

vi.mock('nitropack/runtime', () => ({ defineNitroPlugin: (plugin: unknown) => plugin }))
vi.mock('../../../../server/utils/db', () => ({ prisma: {} }))

describe('auth bypass', () => {
  afterEach(() => vi.unstubAllEnvs())

  it('does nothing outside the dev server, even when a user is set', () => {
    vi.stubEnv('AUTH_BYPASS_USER', 'dev@coachwatts.test')
    const hook = vi.fn()

    plugin({ hooks: { hook } } as any)

    expect(hook).not.toHaveBeenCalled()
  })
})
