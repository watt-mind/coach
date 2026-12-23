import { mapTileUrl } from '~/utils/map-tiles'

export function useMapTiles() {
  const colorMode = useColorMode()
  const { cartoApiKey } = useRuntimeConfig().public

  const tileUrl = computed(() => mapTileUrl(colorMode.value === 'dark', cartoApiKey))

  return { tileUrl }
}
