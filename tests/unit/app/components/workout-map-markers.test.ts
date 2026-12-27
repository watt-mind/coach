// @vitest-environment nuxt
import { mountSuspended } from '@nuxt/test-utils/runtime'
import { computed } from 'vue'
import { expect, it, vi } from 'vitest'
import WorkoutMap from '../../../../app/components/ui/WorkoutMap.vue'

vi.mock('@tolgee/vue', () => ({
  useTranslate: () => ({ t: computed(() => (key: string) => key) })
}))

vi.mock('~/utils/leaflet-components', () => ({
  LMap: { template: '<div><slot /></div>' },
  LCircleMarker: { props: ['latLng'], template: '<i :data-point="latLng.join()" />' },
  LPolyline: { template: '<div />' },
  LTileLayer: { template: '<div />' },
  LMarker: { props: ['latLng'], template: '<i :data-split="latLng.join()" />' },
  LTooltip: { template: '<div />' }
}))

it('marks the first and last GPS fix while preserving the original highlight index', async () => {
  const map = await mountSuspended(WorkoutMap, {
    props: { coordinates: [null, [47, 19], null, [48, 20], [49, 21], null], highlightIndex: 3 }
  })
  const markers = () => map.findAll('[data-point]').map((marker) => marker.attributes('data-point'))
  expect(markers()).toEqual(['47,19', '49,21', '48,20'])
  await map.setProps({ coordinates: [null, null], highlightIndex: null })
  expect(markers()).toEqual([])
  map.unmount()
})

it('walks a long recording once for all lap markers and keeps the first fix on ties', async () => {
  let reads = 0
  const samples = Array.from({ length: 5001 }, (_, i) => i * 2)
  const time = new Proxy(samples, {
    get(target, key) {
      if (typeof key === 'string' && /^\d+$/.test(key)) reads++
      return Reflect.get(target, key)
    }
  })
  const coordinates = samples.map((_, i) => [47, 19 + i / 10000])
  const lapSplits = Array.from({ length: 101 }, (_, i) => ({ endTime: i * 100 + 1 }))
  const map = await mountSuspended(WorkoutMap, {
    props: { coordinates, streams: { time, lapSplits } }
  })
  expect(map.findAll('[data-split]').map((m) => m.attributes('data-split'))).toEqual(
    lapSplits.slice(0, -1).map((_, i) => coordinates[i * 50]!.join())
  )
  map.unmount()
  expect(reads).toBeLessThan(samples.length * 4)
})
