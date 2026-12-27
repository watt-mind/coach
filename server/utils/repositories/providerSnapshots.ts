import { workoutRepository } from './workoutRepository'

export async function* withProviderSnapshots<T extends { id: string | number }>(
  userId: string,
  source: 'strava' | 'polar',
  items: AsyncIterable<T> | T[]
) {
  const batch = new Map<string, T>()

  async function* flush() {
    const rows = await workoutRepository.getForUser(userId, {
      includeDuplicates: true,
      where: { source, externalId: { in: [...batch.keys()] } },
      select: { externalId: true, rawJson: true }
    })
    const snapshots = new Map(rows.map((row) => [row.externalId, row]))
    for (const [id, item] of batch) yield { item, existing: snapshots.get(id) }
    batch.clear()
  }

  for await (const item of items) {
    const id = String(item.id)
    // A repeated ID must see the write from its first occurrence.
    if (batch.has(id)) yield* flush()
    batch.set(id, item)
    if (batch.size === 100) yield* flush()
  }
  if (batch.size) yield* flush()
}
