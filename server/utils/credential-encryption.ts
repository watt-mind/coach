import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'node:crypto'
import { getInternalApiToken } from './internal-api-token'

const PREFIX = 'enc:v1:'

/** The web and worker services share INTERNAL_API_TOKEN, so it works when no own key is set. */
function getKey(): Buffer | null {
  const secret = process.env.INTEGRATION_ENCRYPTION_KEY || getInternalApiToken()
  if (!secret) return null
  return Buffer.from(hkdfSync('sha256', secret, '', 'coach-watts:integration-credentials', 32))
}

export function isEncryptedCredential(value: string): boolean {
  return value.startsWith(PREFIX)
}

/** Returns `enc:v1:<iv>:<tag>:<data>`, or the value itself when no key is configured. */
export function encryptCredential(value: string): string {
  const key = getKey()
  if (!key) {
    console.warn(
      '[Credentials] No INTEGRATION_ENCRYPTION_KEY or INTERNAL_API_TOKEN; storing without encryption'
    )
    return value
  }
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', key, iv)
  const data = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()])
  return PREFIX + [iv, cipher.getAuthTag(), data].map((part) => part.toString('base64')).join(':')
}

/** Values without the prefix were stored before encryption and are returned as they are. */
export function decryptCredential(value: string): string {
  if (!isEncryptedCredential(value)) return value
  const key = getKey()
  if (!key) throw new Error('No key to decrypt the stored credential')
  const [iv, tag, data] = value
    .slice(PREFIX.length)
    .split(':')
    .map((part) => Buffer.from(part, 'base64'))
  const decipher = createDecipheriv('aes-256-gcm', key, iv ?? '', { authTagLength: 16 })
  decipher.setAuthTag(tag ?? Buffer.alloc(0))
  return Buffer.concat([decipher.update(data ?? Buffer.alloc(0)), decipher.final()]).toString(
    'utf8'
  )
}
