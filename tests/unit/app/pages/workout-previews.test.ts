import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
it.each(['activities.vue', 'workouts/[id]/share.vue'])('omits recordings in %s', (path) => {
  expect(readFileSync('app/pages/' + path, 'utf8')).toMatch(
    /api\/workouts\/\$\{workoutId(?:\.value)?\}`[,]?\s*\{\s*query: \{ includeStreams: false \}/
  )
})
