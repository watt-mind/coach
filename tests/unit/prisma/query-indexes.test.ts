import { existsSync, readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

const prismaDir = path.resolve(__dirname, '../../../prisma')
const schema = readFileSync(path.join(prismaDir, 'schema.prisma'), 'utf8')
const model = (name: string) => schema.match(new RegExp(`^model ${name} \\{[^}]*^\\}`, 'ms'))![0]

const migrations = readdirSync(path.join(prismaDir, 'migrations'))
  .map((name) => path.join(prismaDir, 'migrations', name, 'migration.sql'))
  .filter((file) => existsSync(file))
  .map((file) =>
    readFileSync(file, 'utf8')
      .replace(/--.*$/gm, '')
      .split(';')
      .map((statement) => statement.trim())
      .filter(Boolean)
  )

describe('query indexes', () => {
  it('serves usage lookups by entity', () => {
    expect(model('LlmUsage')).toContain('@@index([entityId, entityType, createdAt])')
  })

  it('serves the webhook claim query', () => {
    expect(model('WebhookLog')).toContain('@@index([status, createdAt])')
    expect(model('WebhookLog')).not.toContain('@@index([status])')
  })

  // Postgres runs a multi-statement string as one transaction, which CONCURRENTLY refuses.
  it('keeps every concurrent index change alone in its migration', () => {
    const concurrent = migrations.filter((all) => all.some((s) => /\bCONCURRENTLY\b/i.test(s)))

    expect(concurrent.length).toBeGreaterThanOrEqual(3)
    expect(concurrent.filter((all) => all.length > 1)).toEqual([])
  })
})
