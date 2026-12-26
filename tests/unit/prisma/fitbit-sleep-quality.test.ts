import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { expect, it } from 'vitest'

it('rescales only old quality percentages attributable to a Fitbit night', async () => {
  const db = new PGlite()
  const created = { source: 'fitbit', changes: 'created' }
  const garmin = { source: 'garmin', changes: 'created' }
  const quality = { sleepQuality: { old: null, new: 93 } }
  const cases = [
    [93, [created], 9],
    [95, [created, { source: 'garmin', changes: { hrv: { new: 55 } } }], 10],
    [11, [created], 1],
    [10, [created], 10],
    [93, [garmin, { source: 'fitbit', changes: quality }], 93],
    [93, [garmin, { source: 'fitbit', sleepSource: 'fitbit', changes: quality }], 9],
    [
      93,
      [garmin, { source: 'fitbit', changes: { ...quality, sleepSecs: { old: null, new: 25200 } } }],
      9
    ],
    [93, [created, { source: 'garmin', sleepSource: 'garmin', changes: {} }], 93],
    [93, [created, { source: 'whoop', sleepSource: null, changes: {} }], 93],
    [93, [created, { source: 'manual_edit', changes: quality }], 93],
    [93, [created, { source: 'fitbit', athleteEntry: true, changes: quality }], 93],
    [93, [created, { source: 'intervals', changes: quality }], 93],
    [93, [], 93],
    [93, null, 93],
    [93, {}, 93]
  ] as const
  try {
    await db.exec(
      'CREATE TABLE "Wellness" (id int PRIMARY KEY, "sleepQuality" int, history jsonb, "lastSource" text)'
    )
    for (const [id, [value, history]] of cases.entries()) {
      await db.query('INSERT INTO "Wellness" VALUES ($1,$2,$3,$4)', [
        id,
        value,
        JSON.stringify(history),
        history === null ? 'fitbit' : 'garmin'
      ])
    }
    const sql = readFileSync(
      'prisma/migrations/20261226190000_normalize_fitbit_sleep_quality/migration.sql',
      'utf8'
    )
    for (let i = 0; i < 2; i++) {
      await db.exec(sql)
      const { rows } = await db.query<{ sleepQuality: number }>(
        'SELECT "sleepQuality" FROM "Wellness" ORDER BY id'
      )
      expect(rows.map((row) => row.sleepQuality)).toEqual(cases.map((item) => item[2]))
    }
  } finally {
    await db.close()
  }
})
