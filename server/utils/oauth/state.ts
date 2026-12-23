import { randomBytes } from 'node:crypto'

/** Unguessable `state` value for connecting an integration over OAuth. */
export function generateOAuthState(): string {
  return randomBytes(32).toString('hex')
}
