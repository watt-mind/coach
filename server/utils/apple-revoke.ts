import { prisma } from './db'
import { resolveAppleClientSecret } from './apple-client-secret'

const APPLE_REVOKE_URL = 'https://appleid.apple.com/auth/revoke'
const TIMEOUT_MS = 5_000

export type AppleToken = { token: string; hint: 'refresh_token' | 'access_token' }

export async function getAppleTokens(userId: string): Promise<AppleToken[]> {
  const accounts = await prisma.account.findMany({
    where: { userId, provider: 'apple' },
    select: { refresh_token: true, access_token: true }
  })
  return accounts.flatMap<AppleToken>(({ refresh_token, access_token }) => {
    if (refresh_token) return [{ token: refresh_token, hint: 'refresh_token' }]
    return access_token ? [{ token: access_token, hint: 'access_token' }] : []
  })
}

/**
 * End "Sign in with Apple" for a deleted account, as App Store guideline 5.1.1(v) asks.
 * Never throws: a failure at Apple must not stop the deletion.
 *
 * @see https://developer.apple.com/documentation/sign_in_with_apple/revoke_tokens
 */
export async function revokeAppleTokens(userId: string, tokens: AppleToken[]): Promise<void> {
  for (const { token, hint } of tokens) {
    try {
      const clientId = process.env.APPLE_ID || process.env.APPLE_CLIENT_ID
      const clientSecret = resolveAppleClientSecret()
      if (!clientId || !clientSecret) throw new Error('Sign in with Apple is not configured')

      const response = await fetch(APPLE_REVOKE_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          client_id: clientId,
          client_secret: clientSecret,
          token,
          token_type_hint: hint
        }),
        signal: AbortSignal.timeout(TIMEOUT_MS)
      })
      if (!response.ok) throw new Error(`Apple answered ${response.status}`)
    } catch (error) {
      console.error('Could not revoke Sign in with Apple for a deleted account', {
        userId,
        error: error instanceof Error ? error.message : String(error)
      })
    }
  }
}
