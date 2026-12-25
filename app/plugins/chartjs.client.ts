import { Chart as ChartJS, Legend, Tooltip, defaults } from 'chart.js'
import { currentDateLocale } from '~/utils/date-locale'
import { chartDescriptionPlugin } from '~/utils/chart-description'
import { ensureChartJsAnnotationDefaults } from '~/utils/chartjs-annotation'

export default defineNuxtPlugin((nuxtApp) => {
  ensureChartJsAnnotationDefaults()

  // Canvas text does not inherit the page's font, so charts need it set here.
  ChartJS.register(Legend, Tooltip)

  // Read when a chart is drawn: the plugin that brings the translations starts after this one.
  const tolgee = () => nuxtApp.$tolgee
  ChartJS.register(
    chartDescriptionPlugin(
      (key, params) => tolgee().t({ key, ns: 'a11y', params }),
      () => tolgee().getLanguage() ?? 'en'
    )
  )

  // Axes and tooltips write their numbers the way the interface language does.
  nuxtApp.hook('app:created', () => {
    const setLocale = () => {
      defaults.locale = currentDateLocale().code
    }
    setLocale()
    tolgee().on('language', setLocale)
  })

  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) defaults.animation = false

  defaults.font.family = "'Inter Variable', system-ui, sans-serif"
  defaults.font.size = 12
  defaults.plugins.legend.labels.usePointStyle = true
  defaults.plugins.legend.labels.pointStyle = 'circle'
  defaults.plugins.legend.labels.boxWidth = 6
  defaults.plugins.legend.labels.boxHeight = 6
  defaults.plugins.legend.labels.padding = 14
  defaults.plugins.tooltip.cornerRadius = 8
  defaults.plugins.tooltip.padding = 10

  const { isDark, colors } = useTheme()
  watch(
    isDark,
    () => {
      defaults.color = colors.value.chartText
      defaults.borderColor = colors.value.chartGrid
    },
    { immediate: true }
  )
})
