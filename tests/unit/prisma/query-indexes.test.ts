import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

const prismaDir = path.resolve(__dirname, '../../../prisma')
const schema = readFileSync(path.join(prismaDir, 'schema.prisma'), 'utf8')
const model = (name: string) => schema.match(new RegExp(`^model ${name} \\{[^}]*^\\}`, 'ms'))![0]

describe('query indexes', () => {
  it('serves usage lookups by entity', () => {
    expect(model('LlmUsage')).toContain('@@index([entityId, entityType, createdAt])')
  })

  it('serves the webhook claim query', () => {
    expect(model('WebhookLog')).toContain('@@index([status, createdAt])')
    expect(model('WebhookLog')).not.toContain('@@index([status])')
  })
})
