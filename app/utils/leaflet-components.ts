import { defineAsyncComponent } from 'vue'

let leafletInitPromise: Promise<typeof import('@vue-leaflet/vue-leaflet')> | null = null

async function loadVueLeaflet() {
  if (!leafletInitPromise) {
    leafletInitPromise = (async () => {
      const [L] = await Promise.all([import('leaflet'), import('leaflet/dist/leaflet.css')])

      type DefaultIcon = L.Icon.Default & {
        _getIconUrl?: string
      }

      const icon = L.Icon.Default.prototype as DefaultIcon
      if (icon._getIconUrl) {
        delete icon._getIconUrl
      }

      L.Icon.Default.mergeOptions({
        iconRetinaUrl: '/images/leaflet/marker-icon-2x.png',
        iconUrl: '/images/leaflet/marker-icon.png',
        shadowUrl: '/images/leaflet/marker-shadow.png'
      })

      return import('@vue-leaflet/vue-leaflet')
    })()
  }

  return leafletInitPromise
}

export const LMap = defineAsyncComponent(() => loadVueLeaflet().then((m) => m.LMap))
export const LTileLayer = defineAsyncComponent(() => loadVueLeaflet().then((m) => m.LTileLayer))
export const LPolyline = defineAsyncComponent(() => loadVueLeaflet().then((m) => m.LPolyline))
export const LCircleMarker = defineAsyncComponent(() =>
  loadVueLeaflet().then((m) => m.LCircleMarker)
)
export const LMarker = defineAsyncComponent(() => loadVueLeaflet().then((m) => m.LMarker))
export const LTooltip = defineAsyncComponent(() => loadVueLeaflet().then((m) => m.LTooltip))
