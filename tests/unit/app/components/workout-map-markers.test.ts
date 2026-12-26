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
  LMarker: { template: '<div />' },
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
