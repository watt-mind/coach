import { describe, expect, it, vi } from 'vitest'

vi.mock('../../../../server/utils/db', () => ({ prisma: {} }))

const { isConnectRequest, isDeveloperAccount } =
  await import('../../../../server/utils/developer-account')

describe('isDeveloperAccount', () => {
  const now = new Date()

  it.each([
    [{ developerStatementAcceptedAt: now, healthConsentAcceptedAt: null }, true],
    [{ developerStatementAcceptedAt: now, healthConsentAcceptedAt: now }, false],
    [{ developerStatementAcceptedAt: null, healthConsentAcceptedAt: now }, false],
    [{ developerStatementAcceptedAt: null, healthConsentAcceptedAt: null }, false],
    [null, false]
  ])('reads %o as %s', (user, expected) => {
    expect(isDeveloperAccount(user)).toBe(expected)
  })
})

describe('isConnectRequest', () => {
  it.each([
    '/api/integrations/garmin/authorize',
    '/api/integrations/strava/callback?code=1',
    '/api/integrations/yazio/connect',
    '/api/integrations/intervals/sync-profile',
    '/api/integrations/intervals',
    '/api/integrations/hevy',
    '/api/integrations/liftosaur',
    '/api/integrations/sync',
    '/api/integrations/sync/',
    '/api/integrations/garmin/authorize/?x=a.js'
  ])('covers %s', (path) => expect(isConnectRequest(path)).toBe(true))

  it.each([
    '/api/integrations/status',
    '/api/integrations/strava/disconnect',
    '/api/integrations/telegram/link',
    '/api/integrations/intervals/webhook',
    '/api/workouts/upload-fit'
  ])('leaves %s alone', (path) => expect(isConnectRequest(path)).toBe(false))
})
