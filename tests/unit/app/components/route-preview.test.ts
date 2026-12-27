// @vitest-environment nuxt
import { mountSuspended } from '@nuxt/test-utils/runtime'
import { encode } from '@googlemaps/polyline-codec'
import { expect, it } from 'vitest'
import RoutePreview from '../../../../app/components/ui/UiWorkoutRoutePreview.client.vue'

it('keeps the shape of a route far from the equator', async () => {
  // At 60° a degree of longitude is half as long as one of latitude
  const polyline = encode([
    [59.995, 10],
    [59.995, 10.02],
    [60.005, 10.02],
    [60.005, 10]
  ])
  const wrapper = await mountSuspended(RoutePreview, { props: { polyline } })
  const points = [
    ...wrapper
      .find('path')
      .attributes('d')!
      .matchAll(/([\d.]+),([\d.]+)/g)
  ]
  const span = (axis: number) => {
    const values = points.map((point) => Number(point[axis]))
    return Math.max(...values) - Math.min(...values)
  }
  expect(span(1)).toBeCloseTo(span(2), 0)
})
