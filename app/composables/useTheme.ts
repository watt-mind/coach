import { chartColors } from '~/utils/chart-colors'
export const useTheme = () => {
  const colorMode = useColorMode()

  const isDark = computed(() => colorMode.value === 'dark')

  // Helper to get hex color from Tailwind color name
  // This is a simplified mapping. For a full production system, you might want to use a library or a more complete map.
  // Using standard Tailwind 500/600 shades for light/dark modes
  const getHex = (colorName: string, shade: number = 500) => {
    // These are approximations for standard Tailwind colors to be used in Canvas/Charts
    // where CSS classes can't be used directly.
    const colors: Record<string, Record<number, string>> = {
      orange: { 400: chartColors.orange, 500: chartColors.orange, 600: chartColors.orange },
      indigo: { 400: chartColors.indigo, 500: chartColors.indigo, 600: chartColors.indigo },
      rose: { 400: chartColors.red, 500: chartColors.red, 600: chartColors.red },
      green: { 400: chartColors.green, 500: chartColors.green, 600: chartColors.green },
      amber: { 400: chartColors.amber, 500: chartColors.amber, 600: chartColors.amber },
      red: { 400: chartColors.red, 500: chartColors.red, 600: chartColors.red },
      blue: { 400: chartColors.blue, 500: chartColors.blue, 600: chartColors.blue },
      zinc: { 400: '#a1a1aa', 500: '#71717a', 600: '#52525b', 800: '#27272a' },
      purple: { 400: chartColors.purple, 500: chartColors.purple, 600: chartColors.purple },
      cyan: { 400: chartColors.cyan, 500: chartColors.cyan, 600: chartColors.cyan }
    }

    return colors[colorName]?.[shade] || colors.zinc?.[500] || '#71717a'
  }

  // Semantic color getters that adapt to light/dark mode
  const themeColors = computed(() => {
    // We default to the primary color configured in app.config
    const success = 'green'
    const warning = 'amber'
    const error = 'red'
    const info = 'blue'

    return {
      // The brand green of --ui-primary, as hex for canvas charts.
      primary: isDark.value ? '#6cbd96' : '#206a4a',
      success: isDark.value ? getHex(success, 400) : getHex(success, 600),
      warning: isDark.value ? getHex(warning, 400) : getHex(warning, 600),
      error: isDark.value ? getHex(error, 400) : getHex(error, 600),
      info: isDark.value ? getHex(info, 400) : getHex(info, 600),

      // Category Specific
      performance: isDark.value ? getHex('amber', 400) : getHex('amber', 600),
      wellness: isDark.value ? getHex('indigo', 400) : getHex('indigo', 600),
      nutrition: isDark.value ? getHex('purple', 400) : getHex('purple', 600),
      effort: isDark.value ? getHex('rose', 400) : getHex('rose', 600),

      // Chart specific
      chartGrid: isDark.value ? 'rgba(255, 255, 255, 0.06)' : 'rgba(0, 0, 0, 0.06)',
      chartText: isDark.value ? '#a9b2ac' : '#535d57', // the muted text color
      chartMuted: isDark.value ? '#949e98' : '#8b938e', // comparison lines
      chartTooltip: {
        backgroundColor: isDark.value ? '#2a312d' : '#ffffff',
        titleColor: isDark.value ? '#e8ece9' : '#1f2923',
        bodyColor: isDark.value ? '#d0d6d2' : '#535d57',
        borderColor: isDark.value ? '#465049' : '#dadfd8',
        borderWidth: 1,
        padding: 10,
        cornerRadius: 8
      },

      // Raw hex access for custom needs
      get: getHex
    }
  })

  return {
    isDark,
    colors: themeColors
  }
}
