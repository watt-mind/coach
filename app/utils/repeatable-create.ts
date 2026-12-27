import { safeRandomUUID } from './uuid'

/**
 * Hands a request that creates something its id. Trying the same again after a lost answer sends
 * the same id, so that the server finds what it has saved; after a success the id is a new one.
 */
export function createRepeatable() {
  const ids = new Map<string, string>()

  return async function send<T>(key: string, create: (creationId: string) => Promise<T>) {
    const id = ids.get(key) ?? safeRandomUUID()
    ids.set(key, id)
    try {
      const result = await create(id)
      ids.delete(key)
      return result
    } catch (error: any) {
      // The id belongs to somebody else, such as the athlete a coach acted for before.
      if (error?.statusCode === 409) ids.delete(key)
      throw error
    }
  }
}
