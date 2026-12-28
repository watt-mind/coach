import { readFileSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { it, expect } from 'vitest'

it('backfills manual completion only for completed plans without a visible recording', () => {
  const db = new DatabaseSync(':memory:')
  try {
    db.exec(`
      CREATE TABLE "PlannedWorkout" ("id" TEXT PRIMARY KEY, "completed" BOOLEAN);
      CREATE TABLE "Workout" ("plannedWorkoutId" TEXT, "isDuplicate" BOOLEAN);
      INSERT INTO "PlannedWorkout" VALUES
        ('done',TRUE), ('hidden',TRUE), ('open',FALSE), ('recorded',TRUE), ('unknown',NULL);
      INSERT INTO "Workout" VALUES
        ('hidden',TRUE), ('recorded',TRUE), ('recorded',FALSE), (NULL,FALSE);
    `)
    db.exec(
      readFileSync(
        'prisma/migrations/20261226160000_preserve_manual_completion/migration.sql',
        'utf8'
      )
    )
    const rows = db.prepare('SELECT "id", "completedManually" FROM "PlannedWorkout"').all()
    expect(Object.fromEntries(rows.map((row) => [row.id, row.completedManually]))).toEqual({
      done: 1,
      hidden: 1,
      open: null,
      recorded: null,
      unknown: null
    })
  } finally {
    db.close()
  }
})
