/** CARTO basemap tile URL. Without a key CARTO stamps "API KEY REQUIRED" on the tiles. */
export function mapTileUrl(dark: boolean, apiKey?: string) {
  const style = dark ? 'dark_all' : 'light_all'
  const query = apiKey ? `?key=${encodeURIComponent(apiKey)}` : ''
  return `https://{s}.basemaps.cartocdn.com/${style}/{z}/{x}/{y}{r}.png${query}`
}
