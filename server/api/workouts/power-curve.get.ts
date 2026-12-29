import { defineEventHandler } from 'h3'
import { readBestEffortCurves, type CurvePoint } from '../../utils/analytics/best-effort-curve'
import {
  getBestPowersByWorkout,
  POWER_CURVE_DURATIONS
} from '../../utils/analytics/workout-best-powers'
import { sportTypeFilter } from '../../../shared/sport-family'

defineRouteMeta({
  openAPI: {
    tags: ['Workouts'],
    summary: 'Get aggregate power curve',
    description: 'Returns the power curve (current period vs all-time) for the athlete.',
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
                      duration: { type: 'integer' },
                      watts: { type: 'number' }
                    }
                  }
                },
                allTime: {
                  type: 'array',
                  items: {
                    type: 'object',
                    properties: {
                      duration: { type: 'integer' },
                      watts: { type: 'number' }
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
    targets: POWER_CURVE_DURATIONS,
    where: sportTypeFilter,
    readValues: getBestPowersByWorkout
  })
  const inWatts = ({ target, value, ...point }: CurvePoint) => ({
    duration: target,
    watts: value,
    ...point
  })

  return { current: current.map(inWatts), allTime: allTime.map(inWatts), freshness }
})
