import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const ROOT = resolve(__dirname, '../../..')

const AI_COACHING_TRIGGER_FILES = [
  'trigger/recommend-today-activity.ts',
  'trigger/generate-athlete-profile.ts',
  'trigger/generate-recommendations.ts',
  'trigger/analyze-last-3-workouts.ts'
]

describe('AI coaching trigger tasks hydrate WorkoutStreamV2 instead of legacy V1 streams', () => {
  it.each(AI_COACHING_TRIGGER_FILES)(
    '%s uses attachZoneTimesToWorkouts and never includes the legacy V1 streams relation',
    (relPath) => {
      const source = readFileSync(resolve(ROOT, relPath), 'utf8')
      expect(source).not.toMatch(/\bstreams\s*:\s*\{/)
      expect(source).toContain('attachZoneTimesToWorkouts')
    }
  )
})
