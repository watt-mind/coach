import { z } from 'zod'

/**
 * `creationId` becomes the id of the record, so that a request repeated after a lost answer gets the
 * saved one instead of adding another.
 */
export async function createOnce<T extends { userId: string } | { ownerId: string }>(
  creationId: unknown,
  userId: string,
  find: (id: string) => PromiseLike<T | null>,
  create: (id: string | undefined) => PromiseLike<T>
): Promise<T> {
  const parsed = z.uuid().nullish().safeParse(creationId)
  if (!parsed.success) {
    throw createError({ statusCode: 400, message: 'Invalid creation ID.' })
  }
  const id = parsed.data ?? undefined
  if (!id) return create(undefined)

  const own = (record: T) => {
    const owner = 'userId' in record ? record.userId : record.ownerId
    if (owner !== userId) {
      throw createError({ statusCode: 409, message: 'This creation ID is already in use.' })
    }
    return record
  }
  const earlier = await find(id)
  if (earlier) return own(earlier)
  try {
    return await create(id)
  } catch (error: any) {
    // The first request can save it in the meantime.
    const saved = error?.code === 'P2002' ? await find(id) : null
    if (!saved) throw error
    return own(saved)
  }
}
