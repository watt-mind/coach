import { setDarkChartColors } from '~/utils/chart-colors'

/** Lets `chartColors` follow the colour mode, after hydration: the server drew the light ones. */
export default defineNuxtPlugin((nuxtApp) => {
  const { isDark } = useTheme()
  nuxtApp.hooks.hookOnce('app:suspense:resolve', () => {
    watch(isDark, setDarkChartColors, { immediate: true })
  })
})
