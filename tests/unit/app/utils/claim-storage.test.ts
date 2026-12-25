import { describe, expect, it } from 'vitest'
import { clearClaimFlag, readClaimFlag, writeClaimFlag } from '../../../../app/utils/claim-storage'

function createMemoryStorage() {
  const map = new Map<string, string>()
  return {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => {
      map.set(key, value)
    },
    removeItem: (key: string) => {
      map.delete(key)
    }
  }
}

describe('claim-storage', () => {
  it('persists, reads, and clears claim flags cleanly', () => {
    const storage = createMemoryStorage()
    const key = 'cw_account_created_claimed_u1'

    expect(readClaimFlag(key, storage)).toBe(false)
    writeClaimFlag(key, storage)
    expect(readClaimFlag(key, storage)).toBe(true)
    clearClaimFlag(key, storage)
    expect(readClaimFlag(key, storage)).toBe(false)
  })

  it('handles throwing storage gracefully', () => {
    const brokenStorage = {
      getItem: () => {
        throw new Error('SecurityError')
      },
      setItem: () => {
        throw new Error('QuotaExceededError')
      },
      removeItem: () => {
        throw new Error('SecurityError')
      }
    }

    expect(readClaimFlag('k', brokenStorage)).toBe(false)
    expect(() => writeClaimFlag('k', brokenStorage)).not.toThrow()
    expect(() => clearClaimFlag('k', brokenStorage)).not.toThrow()
  })
})
