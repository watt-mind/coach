import { Chart as ChartJS, Legend, Tooltip, defaults, type Plugin } from 'chart.js'
import { effectScope, watch } from 'vue'
import { currentDateLocale } from '~/utils/date-locale'
import { chartDescriptionPlugin } from '~/utils/chart-description'
import { ensureChartJsAnnotationDefaults } from '~/utils/chartjs-annotation'
import { getActiveNuxtApp } from '~/utils/nuxt-app-ref'

export * from 'vue-chartjs'

let baseInitialized = false
let nuxtBindingsInitialized = false

function ensureNuxtChartBindings() {
  if (nuxtBindingsInitialized || typeof window === 'undefined') return

  const nuxtApp =
    (typeof tryUseNuxtApp === 'function' ? tryUseNuxtApp() : null) ?? getActiveNuxtApp()
  // This file can be loaded before the plugin that brings the translations has finished. The
  // first chart tries again then.
  if (!nuxtApp || !(nuxtApp as any).$tolgee) return

  nuxtBindingsInitialized = true

  // Not tied to the chart that happens to be drawn first.
  const bind = () => {
    const tolgee = () => (nuxtApp as any).$tolgee
    ChartJS.register(
      chartDescriptionPlugin(
        (key, params) => tolgee().t({ key, ns: 'a11y', params }),
        () => tolgee().getLanguage() ?? 'en'
      )
    )

    const setLocale = () => {
      defaults.locale = currentDateLocale().code
    }
    setLocale()
    tolgee().on('language', setLocale)

    if (typeof useTheme === 'function') {
      const { isDark, colors } = useTheme()
      watch(
        isDark,
        () => {
          defaults.color = colors.value.chartText
          defaults.borderColor = colors.value.chartGrid
        },
        { immediate: true }
      )
    }
  }
  effectScope(true).run(() => nuxtApp.runWithContext(bind))
}

const lazyNuxtChartSetupPlugin: Plugin = {
  id: 'coach-watts-nuxt-chart-setup',
  beforeInit() {
    ensureNuxtChartBindings()
  }
}

export function ensureChartJsInitialized() {
  if (typeof window === 'undefined') return

  if (!baseInitialized) {
    baseInitialized = true
    ensureChartJsAnnotationDefaults()
    ChartJS.register(Legend, Tooltip, lazyNuxtChartSetupPlugin)

    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
      defaults.animation = false
    } else if (defaults.animation) {
      // Charts appear finished with the page. Growing lines and bars look like a page that is
      // still loading. Hover effects keep their own duration.
      defaults.animation.duration = 0
    }

    defaults.font.family = "'Inter Variable', system-ui, sans-serif"
    defaults.font.size = 12
    defaults.plugins.legend.labels.usePointStyle = true
    defaults.plugins.legend.labels.pointStyle = 'circle'
    defaults.plugins.legend.labels.boxWidth = 6
    defaults.plugins.legend.labels.boxHeight = 6
    defaults.plugins.legend.labels.padding = 14
    defaults.plugins.tooltip.cornerRadius = 8
    defaults.plugins.tooltip.padding = 10
  }

  ensureNuxtChartBindings()
}

// Initializes lazily when the first chart module is loaded on the client.
ensureChartJsInitialized()
