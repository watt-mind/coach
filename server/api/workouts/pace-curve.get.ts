import { defineEventHandler } from 'h3'
import { readBestEffortCurves, type CurvePoint } from '../../utils/analytics/best-effort-curve'
import {
  getBestRunTimesByWorkout,
  PACE_CURVE_DISTANCES
} from '../../utils/analytics/workout-best-run-times'
import { hasRunningPace, sportTypeFilter } from '../../../shared/sport-family'
import { containsText } from '../../../shared/text-filter'

/** Every type that can be a run; `hasRunningPace` leaves out the others among them. */
const POSSIBLE_RUNS = { OR: ['run', 'treadmill'].map((word) => ({ type: containsText(word) })) }

defineRouteMeta({
  openAPI: {
    tags: ['Workouts'],
    summary: 'Get aggregate pace curve',
    description:
      'Returns the fastest times over running distances (current period vs all-time) for the athlete.',
    inputSchema: [
      {
        name: 'days',
        in: 'query',
        schema: { type: ['integer', 'string'], default: 90 }
      },
      {
        name: 'sport',
        in: 'query',
        schema: { type: 'string' }
      },
      {
        name: 'tags',
        in: 'query',
        schema: { type: 'string' }
      }
    ],
    responses: {
      200: {
        description: 'Success',
        content: {
          'application/json': {
            schema: {
              type: 'object',
              properties: {
                current: {
                  type: 'array',
                  items: {
                    type: 'object',
                    properties: {
                      distance: { type: 'integer', description: 'Meters' },
                      seconds: { type: 'integer' }
                    }
                  }
                },
                allTime: {
                  type: 'array',
                  items: {
                    type: 'object',
                    properties: {
                      distance: { type: 'integer', description: 'Meters' },
                      seconds: { type: 'integer' }
                    }
                  }
                }
              }
            }
          }
        }
      },
      401: { description: 'Unauthorized' }
    }
  }
})

export default defineEventHandler(async (event) => {
  const { current, allTime, freshness } = await readBestEffortCurves(event, {
    targets: PACE_CURVE_DISTANCES,
    where: (sport) => (sport ? sportTypeFilter(sport) : POSSIBLE_RUNS),
    counts: hasRunningPace,
    // As speeds, of which the higher one is better
    readValues: async (userId, workoutIds) => {
      const times = await getBestRunTimesByWorkout(userId, workoutIds)
      return new Map(
        [...times].map(([id, seconds]) => [
          id,
          PACE_CURVE_DISTANCES.map((meters, i) => (seconds[i] ? meters / seconds[i] : 0))
        ])
      )
    }
  })
  const inSeconds = ({ target, value, ...point }: CurvePoint) => ({
    distance: target,
    seconds: Math.round(target / value),
    ...point
  })

  return { current: current.map(inSeconds), allTime: allTime.map(inSeconds), freshness }
})
