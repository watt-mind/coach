import { existsSync, readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { findBreakingChanges } from '../../../scripts/deploy/migration-safety'

const migrationsDir = path.resolve(__dirname, '../../../prisma/migrations')
// The newest migration from before blue-green releases. Older ones are not checked.
const LAST_UNCHECKED = '20260731180902_add_integration_provider_external_user_unique'

describe('findBreakingChanges', () => {
  it.each([
    'ALTER TABLE "User" DROP COLUMN "name";',
    'DROP TABLE "User";',
    'ALTER TABLE "User" RENAME COLUMN "a" TO "b";',
    'ALTER TABLE "User" ALTER COLUMN "name" SET NOT NULL;',
    'ALTER TABLE "User" ALTER COLUMN "age" SET DATA TYPE TEXT;',
    'ALTER TABLE "User" ADD COLUMN "name" TEXT NOT NULL;'
  ])('reports %s', (sql) => {
    expect(findBreakingChanges(sql)).toHaveLength(1)
  })

  it.each([
    'CREATE TABLE "New" ("id" TEXT NOT NULL);',
    'ALTER TABLE "User" ADD COLUMN "name" TEXT;',
    `ALTER TABLE "User" ADD COLUMN "name" TEXT NOT NULL DEFAULT '';`,
    'ALTER TABLE "User" ALTER COLUMN "name" DROP NOT NULL;',
    '-- DROP TABLE "User"\nSELECT 1;',
    '-- blue-green-safe: unused since the release before\nDROP TABLE "Old";'
  ])('accepts %s', (sql) => {
    expect(findBreakingChanges(sql)).toEqual([])
  })
})

describe('new migrations', () => {
  const migrations = readdirSync(migrationsDir)
    .filter((name) => name > LAST_UNCHECKED)
    .map((name) => ({ name, file: path.join(migrationsDir, name, 'migration.sql') }))
    .filter(({ file }) => existsSync(file))

  it('do not break the version that is still running', () => {
    const problems = migrations.flatMap(({ name, file }) =>
      findBreakingChanges(readFileSync(file, 'utf8')).map((what) => `${name}: ${what}`)
    )
    expect(
      problems,
      'Split this into two releases, or explain in the migration why it is safe: "-- blue-green-safe: <reason>". See docs/04-guides/deployment.md.'
    ).toEqual([])
  })
})
