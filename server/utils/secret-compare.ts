import { timingSafeEqual } from 'node:crypto'

/** Constant-time comparison of a received value with the expected secret or signature. */
export function secretsMatch(received: unknown, expected: string): boolean {
  if (typeof received !== 'string' || !received || !expected) return false

  const expectedBuffer = Buffer.from(expected)
  const receivedBuffer = Buffer.from(received)
  return (
    expectedBuffer.length === receivedBuffer.length &&
    timingSafeEqual(expectedBuffer, receivedBuffer)
  )
}
